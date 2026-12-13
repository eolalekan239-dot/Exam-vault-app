// Shared helpers for the school photo collector. Node 22 or newer, no packages to install.
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
export const OUT_DIR = path.join(ROOT, 'scripts/school-images/out');

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Who is asking. Wikimedia (and others) ask automated tools to say how to reach whoever runs
 * them, and slow down tools that don't: set COLLECTOR_CONTACT to an email address or a web page.
 * COLLECTOR_USER_AGENT, if set, replaces the whole header.
 */
export function userAgent() {
  const own = process.env.COLLECTOR_USER_AGENT?.trim();
  if (own) return own;
  const contact = process.env.COLLECTOR_CONTACT?.trim();
  return `SchoolVaultImageCollector/1.0${contact ? ` (${contact})` : ''} node/${process.versions.node}`;
}

/** `--schools ui,unilag --limit 20 --upload` → { schools: 'ui,unilag', limit: '20', upload: true }. */
export function parseArgs(argv = process.argv.slice(2)) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (!arg.startsWith('--')) {
      out._.push(arg);
      continue;
    }
    const [key, value] = arg.slice(2).split(/=(.*)/s, 2);
    if (value !== undefined) out[key] = value;
    else if (argv[i + 1] !== undefined && !argv[i + 1].startsWith('--')) out[key] = argv[++i];
    else out[key] = true;
  }
  return out;
}

export class HttpError extends Error {
  constructor(status, url, detail = '') {
    super(`${status} from ${new URL(url).host}${detail ? `: ${detail}` : ''}`);
    this.status = status;
  }
}

/** fetch with a timeout and our User-Agent, waiting and trying again when a site says "too many requests". */
export async function http(url, { as = 'response', headers = {}, method = 'GET', body, timeout = 30_000, retries = 2 } = {}) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, {
      method,
      body,
      redirect: 'follow',
      headers: { 'User-Agent': userAgent(), ...headers },
      signal: AbortSignal.timeout(timeout),
    });
    if ((res.status === 429 || res.status === 503) && attempt < retries) {
      const wait = Math.min(Number(res.headers.get('retry-after')) || 5 * (attempt + 1), 60);
      await sleep(wait * 1000);
      continue;
    }
    if (!res.ok) {
      const detail = res.status === 429 ? 'too many requests, try again later (and set COLLECTOR_CONTACT)' : '';
      throw new HttpError(res.status, url, detail);
    }
    if (as === 'json') return res.json();
    if (as === 'text') return res.text();
    if (as === 'bytes') return new Uint8Array(await res.arrayBuffer());
    return res;
  }
}

/** The app's school directory: id, name, acronym, city, state, baseDomain… */
export async function loadSchools() {
  return JSON.parse(await readFile(path.join(ROOT, 'src/data/nigerianInstitutions.json'), 'utf8'));
}

/**
 * `--schools ui,unilag` (ids or short names), `--category university` (also `polytechnic` or
 * `college`, for colleges of education; any case), `--limit 20`, `--offset 40`.
 */
export function pickSchools(all, opts) {
  let list = all;
  if (typeof opts.schools === 'string') {
    const wanted = new Set(opts.schools.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean));
    list = list.filter((s) => wanted.has(s.id) || wanted.has((s.acronym || '').toLowerCase()));
  }
  if (typeof opts.category === 'string') {
    const want = opts.category.trim().toLowerCase();
    list = list.filter((s) => (s.category || '').toLowerCase().startsWith(want));
  }
  const offset = Number(opts.offset) || 0;
  const limit = Number(opts.limit) || list.length;
  return list.slice(offset, offset + limit);
}

/** Hosts we never take images from: their terms don't allow it, or they aren't the school's own. */
const BLOCKED_HOSTS = /(^|\.)(google\.[a-z.]+|googleusercontent\.com|gstatic\.com|googleapis\.com|instagram\.com|cdninstagram\.com|fbcdn\.net|facebook\.com|maps\.[a-z.]+|bing\.com|pinterest\.[a-z.]+|pinimg\.com)$/i;

export function blockedHost(url) {
  try {
    return BLOCKED_HOSTS.test(new URL(url).hostname);
  } catch {
    return true;
  }
}

// ---------------------------------------------------------------------------------------------
// Licences

const CC_URL = {
  by: (v) => `https://creativecommons.org/licenses/by/${v}/`,
  'by-sa': (v) => `https://creativecommons.org/licenses/by-sa/${v}/`,
};

/** A Creative Commons code and version (Openverse style) → the name and link we store. */
export function ccLicence(code, version = '4.0') {
  const c = String(code || '').toLowerCase();
  if (c === 'cc0') return { licence: 'CC0 1.0', licence_url: 'https://creativecommons.org/publicdomain/zero/1.0/' };
  if (c === 'pdm') return { licence: 'Public domain', licence_url: 'https://creativecommons.org/publicdomain/mark/1.0/' };
  if (CC_URL[c]) return { licence: `CC ${c.toUpperCase()} ${version}`, licence_url: CC_URL[c](version) };
  return null;
}

/**
 * Whether a licence lets School Vault show the photo with a credit: CC0, public domain, CC BY and
 * CC BY-SA. Not NonCommercial or NoDerivatives licences, GFDL alone, or "all rights reserved".
 */
export function freeToUse(licence) {
  const l = String(licence || '').toLowerCase();
  if (!l) return false;
  if (/\bnc\b|non-?commercial|\bnd\b|no-?deriv/.test(l)) return false;
  return /cc0|public domain|^pd\b|cc[ -]by(-sa)?\b|attribution(-sharealike)?\b/.test(l);
}

// ---------------------------------------------------------------------------------------------
// Ranking: any recognisable part of the school counts. Main gate, entrance arch or signboard first,
// then the senate or main building, convocation arena, library or clock tower, chapel or mosque,
// faculty buildings and aerial views; the crest or logo is the last fallback. Landscape, at least
// 1200 px wide; people-focused, blurry or watermarked shots marked down. Photo checks (brightness,
// sharpness) are added in quality.mjs.

const SUBJECTS = [
  ['main gate', /\b(main\s+|front\s+|entrance\s+)?gate(way)?s?\b/i, 10],
  ['entrance signboard', /\b(sign\s*board|signpost|sign\s+post|entrance\s+sign|welcome\s+sign|name\s*plate|monument\s+sign)\b/i, 9],
  ['entrance arch', /\b(entrance|arch(way)?|portal|main entrance)\b/i, 9],
  ['senate building', /\bsenate\b/i, 8],
  ['main building', /\b(main|administrative|admin|central)\s+(building|block|complex)\b|\bvice[- ]chancellor'?s? office\b|\brector'?s? office\b|\bprovost'?s? office\b/i, 7],
  ['convocation arena', /\b(convocation|ceremonial|graduation)\s+(arena|hall|square|ground|centre|center|complex)\b|\b(great|main)\s+hall\b|\bauditorium\b/i, 7],
  ['library', /\blibrary\b/i, 6],
  ['clock tower', /\bclock\s*tower\b|\btower\b/i, 6],
  ['chapel or mosque', /\b(chapel|mosque|masjid|cathedral|church)\b/i, 5],
  ['faculty building', /\b(faculty|department|school|college|institute|centre|center)\s+(of|for)\s+[a-z]|\blecture\s+(theat(re|er)|hall|block)\b|\bfaculty\s+(building|complex|block)\b/i, 4],
  ['campus aerial view', /\b(aerial|drone|bird'?s[- ]eye|skyline|panoram\w*|overview)\b/i, 4],
  ['campus view', /\b(campus|building|hall|faculty|view)\b/i, 2],
];
// "Convocation arena" and "lecture theatre" are buildings; a convocation or a lecture is people.
const PEOPLE = /\b(students?|people|crowd|portrait|selfie|matriculation|graduat\w*|ceremon\w*|protest\w*|festival|team|group photo|speaker|speech|classroom|award\w*|meeting|workshop|wikimedians?|editathon|members?|march|rally|party|face|faces)\b|\bconvocation\b(?!\s+(arena|hall|square|ground|centre|center|complex))|\blecture\b(?!\s+(theat(re|er)|hall|block|room))/i;
const NOISE = /\b(watermark\w*|blurr?y|screenshot|poster|flyer|banner ad|logo|crest|map|diagram|plan|stock photo|shutterstock|alamy|dreamstime)\b/i;

export function rank(candidate) {
  const text = [candidate.title, candidate.subject, candidate.description, ...(candidate.tags || [])].filter(Boolean).join(' ');
  const reasons = [];
  let score = 0;
  const hit = SUBJECTS.find(([, pattern]) => pattern.test(text));
  if (hit) {
    score += hit[2];
    if (!candidate.subject) candidate.subject = hit[0];
    reasons.push(hit[0]);
  }
  if (candidate.width && candidate.height) {
    if (candidate.width >= candidate.height * 1.15) {
      score += 3;
      reasons.push('landscape');
    } else {
      score -= 4;
      reasons.push('not landscape');
    }
    if (candidate.width >= 1200) score += 2;
    else {
      score -= 6;
      reasons.push('under 1200 px wide');
    }
  } else reasons.push('size unknown');
  if (PEOPLE.test(text)) {
    score -= 8;
    reasons.push('people in the title or tags');
  }
  if (candidate.kind !== 'logo' && NOISE.test(text)) {
    score -= 6;
    reasons.push('poster, logo or watermark words');
  }
  candidate.score = score;
  candidate.reasons = reasons;
  return candidate;
}

/** A link without tracking parameters (utm_…), so the same image always has the same address. */
export function cleanUrl(url) {
  if (!url) return url;
  try {
    const u = new URL(url);
    [...u.searchParams.keys()].filter((k) => k.startsWith('utm_')).forEach((k) => u.searchParams.delete(k));
    return u.href;
  } catch {
    return url;
  }
}

/** For a full-size Wikimedia file, its 1280 px copy (much lighter for phones). */
export function wikimediaThumb(url, width, size = 1280) {
  const m = cleanUrl(url)?.match(/^https:\/\/upload\.wikimedia\.org\/wikipedia\/commons\/([0-9a-f])\/([0-9a-f]{2})\/([^/?#]+)$/);
  if (!m || (width && width <= size)) return cleanUrl(url);
  return `https://upload.wikimedia.org/wikipedia/commons/thumb/${m[1]}/${m[2]}/${m[3]}/${size}px-${m[3]}`;
}

/** Strips HTML tags and entities from a credit or description. */
export function plainText(html) {
  return String(html || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

// ---------------------------------------------------------------------------------------------
// Supabase, with the service role key: only on your computer or in GitHub Actions secrets,
// never in the app.

export function supabaseAdmin() {
  const base = (process.env.SUPABASE_URL || process.env.EXPO_PUBLIC_SUPABASE_URL || '').trim().replace(/\/+$/, '').replace(/\/rest\/v1$/, '');
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SECRET_KEY || '').trim();
  if (!base || !key) return null;
  // A new-style secret key goes in apikey alone; a legacy service_role JWT goes in both headers.
  const auth = key.startsWith('sb_secret_') ? { apikey: key } : { apikey: key, Authorization: `Bearer ${key}` };
  const rest = (pathAndQuery, init = {}) =>
    http(`${base}/rest/v1/${pathAndQuery}`, { ...init, headers: { ...auth, 'Content-Type': 'application/json', ...(init.headers || {}) } });
  const storage = (pathAndQuery, init = {}) => http(`${base}/storage/v1/${pathAndQuery}`, { ...init, headers: { ...auth, ...(init.headers || {}) } });
  return { base, rest, storage };
}

/** The columns of school_photo_candidates that the collector fills in. */
export const CANDIDATE_COLUMNS = ['school_id', 'source', 'kind', 'url', 'thumb_url', 'width', 'height', 'subject', 'title', 'author', 'licence', 'licence_url', 'source_link', 'status', 'score', 'checks'];

export function toRow(candidate) {
  return Object.fromEntries(CANDIDATE_COLUMNS.map((column) => [column, candidate[column] ?? null]));
}
