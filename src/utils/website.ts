/**
 * Links into the ExamVault website, the foundation the app is built on.
 * Paid papers, unlocks, payments and sign-in all stay on the website, so the
 * app opens these pages in its in-app browser and the website keeps controlling access.
 */
export const SITE_URL = 'https://examvault.com.ng';
export const SUPPORT_EMAIL = 'support@examvault.com.ng';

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
