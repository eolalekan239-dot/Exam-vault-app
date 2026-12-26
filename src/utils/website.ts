import { STORE_BUILD } from '@/utils/storeBuild';

/**
 * Links into the ExamVault website (examvault.com.ng), a separate partner site whose past papers
 * the app opens. Its paid papers, website access codes, payments and sign-in all stay on the
 * website, so the app opens these pages in its in-app browser and the website keeps controlling
 * access. School Vault's own passes, SV- codes and support are in the app (utils/support.ts).
 */
export const SITE_URL = 'https://examvault.com.ng';

/**
 * Whether the app shows the website at all. Store builds (utils/storeBuild.ts) leave it out: the
 * website sells its papers and codes with its own payments, and the app stores' payment rules don't
 * allow prices, links or buttons that send people to buy digital content outside the store's own
 * billing. So a store build shows none of the website's prices, links, shortcuts or help, and
 * SchoolVault AI doesn't offer it. The website itself is unchanged.
 */
export const SHOW_PARTNER_WEBSITE = !STORE_BUILD;

/** What a store build says where the website's papers would be. */
export const PARTNER_HIDDEN_NOTE = "Full past papers and marking schemes can't be opened in this version of SchoolVault.";

/** Where the in-app browser starts when it's given no page: the website, or a search page in a store build. */
export const BROWSER_HOME = SHOW_PARTNER_WEBSITE ? SITE_URL : 'https://www.google.com/';

/** ₦ price of one access code and how many papers it opens (CODE_PRICE_NAIRA / CODE_USES). */
export const CODE_PRICE_NAIRA = 100;
export const CODE_USES = 2;

const url = (path: string) => `${SITE_URL}${path}`;

export const Website = {
  home: url('/'),
  browse: url('/browse/'),
  free: url('/browse/free/'),
  pastQuestions: url('/browse/past/'),
  search: (query: string) => url(`/browse/search/?q=${encodeURIComponent(query)}`),
  track: (slug: string) => url(`/browse/t/${slug}/`),
  course: (slug: string) => url(`/browse/course/${slug}/`),
  keyPoints: (slug: string) => url(`/browse/course/${slug}/key-points/`),
  plans: url('/access/plans/'),
  redeem: url('/access/redeem/'),
  buyCodes: url('/access/buy/'),
  myAccess: url('/access/mine/'),
  login: url('/accounts/login/'),
  signup: url('/accounts/signup/'),
  profile: url('/accounts/profile/'),
  help: url('/help/'),
};

/** SchoolVault pages the in-app browser can switch between with one tap. */
export const WEBSITE_SECTIONS: { key: string; label: string; url: string }[] = [
  { key: 'browse', label: 'Browse', url: Website.browse },
  { key: 'free', label: 'Free papers', url: Website.free },
  { key: 'redeem', label: 'Redeem code', url: Website.redeem },
  { key: 'buy', label: 'Buy codes', url: Website.buyCodes },
  { key: 'mine', label: 'My access', url: Website.myAccess },
  { key: 'help', label: 'Help', url: Website.help },
];

export function isWebsiteUrl(url: string) {
  return /^https?:\/\/(www\.)?examvault\.com\.ng(\/|$|\?|#)/i.test(url);
}

/** The section a website page belongs to (the longest matching path), if any. */
export function websiteSectionOf(url: string) {
  if (!isWebsiteUrl(url)) return undefined;
  const path = url.replace(/^https?:\/\/[^/]+/i, '').split(/[?#]/)[0] || '/';
  let best: (typeof WEBSITE_SECTIONS)[number] | undefined;
  for (const section of WEBSITE_SECTIONS) {
    const sectionPath = section.url.replace(SITE_URL, '');
    if (path.startsWith(sectionPath) && (!best || sectionPath.length > best.url.replace(SITE_URL, '').length)) best = section;
  }
  return best;
}
