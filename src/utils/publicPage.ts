/**
 * Which browser pages may leave the phone for a free outside service (Google Translate, the
 * reader service), and Page info's checks: is this the school's own website, and is the
 * connection secure.
 *
 * Only public pages go out: news, notices and other pages anyone can open. A portal page can hold
 * a matric number, a session in its address or a result, so it never leaves the phone: anything
 * on a school's portal address, any address with a sign-in or payment word in its path, and any
 * address with query parameters other than a few harmless ones (like `?p=12` on news sites).
 */
import type { Institution } from '@/data/institutions';
import { hostOf } from '@/utils/portal';
import { SITE_URL } from '@/utils/website';

/** Query parameters news and notice pages use, which say nothing about the student. */
const SAFE_PARAMS = new Set(['p', 'page', 'page_id', 'paged', 'cat', 'category', 'tag', 'lang', 'id', 'post', 'news', 'article', 'slug']);

/** Path words of pages behind a sign-in, forms and payments. */
const PRIVATE_PATH =
  /(^|[/._-])(login|log-in|logon|signin|sign-in|signup|sign-up|register|registration|portal|eportal|myportal|dashboard|student|students|profile|account|accounts|result|results|transcript|payment|payments|pay|remita|invoice|receipt|admin|apply|application|applicant|courseform|course-form|coursereg|course-reg|checkout|cart|session|auth|oauth|sso|password|reset|otp|verify|staff|ecampus|e-campus|clearance|hostel|biodata|bursary|fees)([/._-]|$)/i;

/** Hosts that are always a portal, like portal.school.edu.ng or ug.school.edu.ng. */
const PRIVATE_HOST =
  /^(portal|eportal|myportal|ug|pg|ugportal|pgportal|student|students|studentportal|erp|sis|elearning|lms|cbt|apply|application|admission-portal|payment|pay|result|results|staff|sso|auth|login|accounts|ecampus|spgs-portal|putme)\d*\./i;

const PORTAL_FIELDS = ['loginUrl', 'courseRegUrl', 'resultsUrl', 'applicantPortalUrl', 'postgradPortalUrl', 'staffPortalUrl'] as const;

/** The hosts of a school's portals (never public). */
function portalHosts(school?: Institution | null) {
  if (!school) return [] as string[];
  return PORTAL_FIELDS.map((field) => school[field])
    .filter((url): url is string => !!url)
    .map((url) => hostOf(url).toLowerCase())
    .filter(Boolean);
}

/**
 * True when the page looks public, so its address may go to Google Translate or the reader
 * service. False for anything that may be private, so a page that is in fact public may be
 * refused, never the other way round.
 */
export function looksPublic(url: string, school?: Institution | null): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (!/^https?:$/.test(parsed.protocol) || parsed.username || parsed.password) return false;
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
  if (host.endsWith('.translate.goog')) return false;
  if (hostOf(SITE_URL) === host) return false;
  if (PRIVATE_HOST.test(host) || portalHosts(school).includes(host)) return false;
  if (PRIVATE_PATH.test(decodeURIComponent(parsed.pathname))) return false;
  // Session codes, tokens and student numbers travel in query parameters: only a few harmless ones pass.
  for (const key of parsed.searchParams.keys()) if (!SAFE_PARAMS.has(key.toLowerCase())) return false;
  return true;
}

/** Languages Google Translate offers that students here read. */
export const TRANSLATE_LANGUAGES = [
  { code: 'en', label: 'English' },
  { code: 'ha', label: 'Hausa' },
  { code: 'yo', label: 'Yoruba' },
  { code: 'ig', label: 'Igbo' },
  { code: 'fr', label: 'French' },
  { code: 'ar', label: 'Arabic' },
] as const;

export type TranslateLanguage = (typeof TRANSLATE_LANGUAGES)[number]['code'];

/** Google Translate's free web page translation, which shows the page through Google's own copy. */
export function translateUrl(url: string, language: TranslateLanguage) {
  return `https://translate.google.com/translate?sl=auto&tl=${language}&hl=en&u=${encodeURIComponent(url)}`;
}

/**
 * The original address of a page Google Translate is showing (its copy is on
 * `<host with dashes>.translate.goog`), or null when this isn't one.
 */
export function translatedFrom(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const host = parsed.hostname.toLowerCase();
  if (!host.endsWith('.translate.goog')) return null;
  const coded = host.slice(0, -'.translate.goog'.length);
  // Google writes "-" in the original as "--" and "." as "-".
  const original = coded.replace(/--/g, '\u0000').replace(/-/g, '.').replace(/\u0000/g, '-');
  if (!original || !original.includes('.')) return null;
  const params = new URLSearchParams(parsed.search);
  for (const key of [...params.keys()]) if (key.startsWith('_x_tr_')) params.delete(key);
  const query = params.toString();
  return `https://${original}${parsed.pathname}${query ? `?${query}` : ''}${parsed.hash}`;
}

/** Page info: the page's own address and what it says about the page. */
export type PageInfo = {
  url: string;
  host: string;
  secure: boolean;
  /** The school's own website (its domain or one of its portal addresses), when a school is open. */
  official: boolean | null;
  /** A page Google Translate is showing: its original address. */
  translatedFrom: string | null;
};

export function pageInfo(url: string, school?: Institution | null): PageInfo {
  const original = translatedFrom(url);
  const host = hostOf(url).toLowerCase();
  const secure = /^https:/i.test(url);
  let official: boolean | null = null;
  if (school && !original) {
    const base = school.baseDomain?.toLowerCase();
    const fromDomain = !!base && (host === base || host.endsWith(`.${base}`));
    const fromLinks = [school.websiteUrl, ...PORTAL_FIELDS.map((field) => school[field]), school.newsUrl]
      .filter((link): link is string => !!link)
      .some((link) => hostOf(link).toLowerCase() === host);
    official = fromDomain || fromLinks;
  }
  return { url, host, secure, official, translatedFrom: original };
}
