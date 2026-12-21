/**
 * Checks the app makes before it sends anything, matching the database's own rules in
 * supabase/migrations, so students see a clear message instead of a refusal.
 */

/** The same list the database refuses, so nobody can pose as the app or its staff. */
const RESERVED = new Set([
  'admin', 'administrator', 'schoolvault', 'school_vault', 'examvault', 'exam_vault', 'support', 'help', 'moderator', 'mod',
  'official', 'staff', 'team', 'root', 'system', 'security', 'jamb', 'waec', 'neco', 'nysc',
  'null', 'undefined', 'anonymous', 'everyone', 'here',
]);

const USERNAME = /^[a-z][a-z0-9_]{2,19}$/;

/** "@Ada Lovelace" → "ada_lovelace": what a typed username becomes. */
export function normalizeUsername(input: string) {
  return input
    .trim()
    .replace(/^@+/, '')
    .toLowerCase()
    .replace(/\s+/g, '_')
    .replace(/[^a-z0-9_]/g, '')
    .slice(0, 20);
}

/** Why a username can't be used, or null when it can (whether it's taken is asked online). */
export function usernameProblem(name: string): string | null {
  if (!name) return 'Choose a username.';
  if (name.length < 3) return 'Use at least 3 characters.';
  if (!/^[a-z]/.test(name)) return 'Start with a letter.';
  if (!USERNAME.test(name)) return 'Use letters, numbers and _ only.';
  if (RESERVED.has(name)) return 'That username is reserved.';
  return null;
}

/** A username suggestion from a name: "Ada Lovelace" → "ada_lovelace". */
export function suggestUsername(name: string) {
  const base = normalizeUsername(name).replace(/^[^a-z]+/, '');
  return base.length >= 3 ? base : base ? `${base}_student`.slice(0, 20) : '';
}

const BLOCKED_SCHEMES = /^(javascript|data|file|vbscript|about|blob|content|intent):/i;

/**
 * A web link the student typed, made into a full http(s) address: "youtube.com/watch?v=x"
 * becomes "https://youtube.com/watch?v=x". Null for anything that isn't a web page.
 */
export function normalizeLink(input: string): string | null {
  const text = input.trim();
  if (!text || /\s/.test(text) || BLOCKED_SCHEMES.test(text)) return null;
  const withScheme = /^https?:\/\//i.test(text) ? text : /^[a-z][a-z0-9+.-]*:/i.test(text) ? null : `https://${text}`;
  if (!withScheme || withScheme.length > 2000) return null;
  try {
    const url = new URL(withScheme);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    // A host with a dot ("youtube.com"), or localhost-like names are not shareable.
    if (!/^[^.]+\.[^.]+/.test(url.hostname) || url.hostname.endsWith('.')) return null;
    return withScheme;
  } catch {
    return null;
  }
}

export type LinkRule = 'checkout' | 'shortener' | 'invalid';

/**
 * Sites the Links directory doesn't take, the same list the database keeps in public.link_rules
 * (see the link safety SQL), so students hear why before they save. A site covers its
 * subdomains: "paystack.com" covers "checkout.paystack.com".
 * - checkout: payment, checkout and storefront pages. App stores don't allow an app to send
 *   students to an outside checkout, and SchoolVault's passes and codes are sold only on its own
 *   payment screen. School fee and exam registration portals (Remita and the like) aren't on it.
 * - shortener: shortened links, which hide where they really go (a checkout, for one).
 */
export const LINK_RULE_HOSTS: Record<Exclude<LinkRule, 'invalid'>, readonly string[]> = {
  checkout: [
    'paystack.com', 'paystack.co', 'paystack.shop',
    'flutterwave.com', 'ravepay.co',
    'checkout.stripe.com', 'buy.stripe.com', 'donate.stripe.com', 'invoice.stripe.com', 'billing.stripe.com',
    'paypal.com', 'paypal.me',
    'korapay.com', 'monnify.com', 'squadco.com', 'opayweb.com',
    'selar.co', 'selar.com', 'gumroad.com', 'gum.co', 'payhip.com', 'lemonsqueezy.com',
    'buymeacoffee.com', 'ko-fi.com', 'patreon.com',
  ],
  shortener: [
    'bit.ly', 'bitly.com', 'tinyurl.com', 't.co', 'goo.gl', 'cutt.ly', 'rb.gy', 'is.gd', 'v.gd', 'ow.ly', 'buff.ly',
    'shorturl.at', 'tiny.cc', 's.id', 't.ly', 'rebrand.ly', 'bl.ink', 'lnkd.in', 'shorte.st', 'adf.ly', 'ouo.io',
  ],
};

/** Why a link can't go in the Links directory, in the words students see. */
export const LINK_RULE_MESSAGE: Record<LinkRule, string> = {
  checkout: "Payment and checkout links can't go in Links. Share the free notes, video or page itself.",
  shortener: 'Shortened links hide where they go. Paste the full web address instead.',
  invalid: "That web address can't be checked. Copy it from your browser's address bar.",
};

/** The site a link opens, as the database reads it: lowercased, with no trailing dot. */
function ruleHost(url: string) {
  try {
    return new URL(url).hostname.toLowerCase().replace(/\.+$/, '');
  } catch {
    return '';
  }
}

/** The rule a link breaks in the Links directory, or null when it can go in. */
export function linkRuleOf(url: string): LinkRule | null {
  const host = ruleHost(url);
  if (!host || host.includes('%')) return 'invalid';
  for (const rule of ['checkout', 'shortener'] as const) {
    if (LINK_RULE_HOSTS[rule].some((site) => host === site || host.endsWith(`.${site}`))) return rule;
  }
  return null;
}

/** The rule in a refusal from the database ("link_checkout" in its hint), or null. */
export function linkRuleOfHint(hint: string | null | undefined): LinkRule | null {
  if (hint === 'link_checkout') return 'checkout';
  if (hint === 'link_shortener') return 'shortener';
  if (hint === 'link_invalid') return 'invalid';
  return null;
}

/** "https://www.youtube.com/watch?v=x" → "youtube.com". */
export function linkHost(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

const VIDEO_HOSTS = /(^|\.)(youtube\.com|youtu\.be|vimeo\.com|tiktok\.com|dailymotion\.com|fb\.watch|loom\.com)$/i;

/** Whether a link goes to a video site, so its card shows a video badge. */
export function isVideoLink(url: string) {
  const host = linkHost(url);
  if (VIDEO_HOSTS.test(host)) return true;
  let path = '';
  try {
    path = new URL(url).pathname;
  } catch {
    // Not a full address: only the checks below on the text itself apply.
  }
  return (
    (/(^|\.)facebook\.com$/i.test(host) && /^\/(watch|reel)/i.test(path)) ||
    /drive\.google\.com\/.*\/view/i.test(url) ||
    /\.(mp4|mov|webm|m3u8)(\?|#|$)/i.test(url)
  );
}

const TAG = /^[a-z0-9][a-z0-9_-]{0,29}$/;

/** The #hashtags in a post, lowercased, at most 6: "#MTH101 and #jamb" → ["mth101", "jamb"]. */
export function extractTags(body: string, extra: string[] = []) {
  const found = [...body.matchAll(/(^|\s)#([A-Za-z0-9][A-Za-z0-9_-]{0,29})/g)].map((m) => m[2]!.toLowerCase());
  const all = [...extra.map((t) => t.toLowerCase().replace(/^#/, '')), ...found].filter((t) => TAG.test(t));
  return [...new Set(all)].slice(0, 6);
}

/** A tag typed into search or the tag field: "#MTH 101" → "mth101". */
export function normalizeTag(input: string) {
  return input.trim().replace(/^#+/, '').toLowerCase().replace(/\s+/g, '').replace(/[^a-z0-9_-]/g, '').slice(0, 30);
}

/** Search text that is safe inside a PostgREST filter: no commas, brackets or wildcards. */
export function searchTerm(input: string) {
  return input
    .replace(/[,()*%\\"'.:]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
}

/** "2.4 MB", "820 KB". */
export function formatBytes(bytes: number | null | undefined) {
  if (!bytes || bytes < 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`;
}
