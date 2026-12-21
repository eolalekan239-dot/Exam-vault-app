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
 * Sites SchoolVault doesn't take links to, the same list the database keeps in public.link_rules
 * (see the link safety SQL), so students hear why before they send. A site covers its
 * subdomains: "paystack.com" covers "checkout.paystack.com". They apply to Links & directories,
 * feed posts, comments, room chats and private chats.
 * - checkout: payment, checkout and storefront pages. App stores don't allow an app to send
 *   students to an outside checkout, and SchoolVault's passes and codes are sold only on its own
 *   payment screen. School fee and exam registration portals (Remita and the like) aren't on it.
 * - shortener: shortened links, which hide where they really go (a checkout, for one). Not
 *   goo.gl: Google Maps share links use it (maps.app.goo.gl), and it makes no new short links.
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
    'bit.ly', 'bitly.com', 'tinyurl.com', 't.co', 'cutt.ly', 'rb.gy', 'is.gd', 'v.gd', 'ow.ly', 'buff.ly',
    'shorturl.at', 'tiny.cc', 's.id', 't.ly', 'rebrand.ly', 'bl.ink', 'lnkd.in', 'shorte.st', 'adf.ly', 'ouo.io',
  ],
};

/** Why a link can't go in the Links directory, in the words students see. */
export const LINK_RULE_MESSAGE: Record<LinkRule, string> = {
  checkout: "Payment and checkout links can't go in Links. Share the free notes, video or page itself.",
  shortener: 'Shortened links hide where they go. Paste the full web address instead.',
  invalid: "That web address can't be checked. Copy it from your browser's address bar.",
};

/** Where a link was refused: Links & directories, a public post or room chat, a private chat, or a profile. */
export type LinkPlace = 'links' | 'posts' | 'chat' | 'profile';

/** Why something can't be shared, in the words students see where they're writing it. */
export function linkRuleMessage(rule: LinkRule, place: LinkPlace): string {
  if (place === 'links') return LINK_RULE_MESSAGE[rule];
  if (rule === 'checkout') {
    if (place === 'chat') return "Payment and checkout links can't be sent. Account numbers, prices and pickup spots are fine.";
    if (place === 'profile') return "Payment and checkout links can't go in your profile. To buy or sell, agree on payment in a private chat.";
    return "Payment and checkout links can't be posted. To buy or sell, agree on payment in a private chat.";
  }
  return LINK_RULE_MESSAGE[rule];
}

// Text read the way a browser reads a web address in it, as the database's link_text does:
// ｆｕｌｌ-ｗｉｄｔｈ letters and dots made plain, invisible characters (zero-width spaces, soft
// hyphens, direction marks) dropped, other spaces made plain spaces, and lowercased.
const INVISIBLE = /[\u00ad\u034f\u180b-\u180f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufe00-\ufe0f\ufeff]/g;
const WIDE_SPACE = /[\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]/g;

function linkText(text: string) {
  let plain = text;
  try {
    plain = plain.normalize('NFKC');
  } catch {
    // Without Unicode tables, the letters stay as typed; the database still reads them.
  }
  return plain.replace(INVISIBLE, '').replace(WIDE_SPACE, ' ').toLowerCase().replace(/\u3002/g, '.');
}

/**
 * The site a web address opens, as the database's link_host reads it: without a user name or
 * port, ending at a slash or any other character a site can't have, without a trailing dot.
 * "https://x@Pay.Paystack.com.:443/a" → "pay.paystack.com". Null when there's none.
 */
function siteOf(url: string): string | null {
  const authority = /^[a-z][a-z0-9+.-]*:[/\\]*([^/?#\\]*)/.exec(linkText(url))?.[1];
  if (authority === undefined) return null;
  const host = /^[^\][\t\n\v\f\r !"$&'()*+,:;<=>?@\\^`{|}~/#]*/.exec(authority.replace(/^[\s\S]*@/, ''))![0];
  return host.replace(/\.+$/, '') || null;
}

/** The rule a site breaks, or null. */
function siteRule(site: string): Exclude<LinkRule, 'invalid'> | null {
  for (const rule of ['checkout', 'shortener'] as const) {
    if (LINK_RULE_HOSTS[rule].some((listed) => site === listed || site.endsWith(`.${listed}`))) return rule;
  }
  return null;
}

const LISTED = new Set<string>([...LINK_RULE_HOSTS.checkout, ...LINK_RULE_HOSTS.shortener]);

/** The rule a link (a full web address) breaks, or null when it's fine. */
export function linkRuleOf(url: string): LinkRule | null {
  const site = siteOf(url);
  if (!site || /[%\s]/.test(site)) return 'invalid';
  return siteRule(site);
}

const WEB_ADDRESS = /https?:[^\t\n\v\f\r ]*/g;
// The site, starting and ending where a site can (so not inside an email address), then what
// follows it when that starts a page: "/", "\", ":443", "?q" or "#x".
const BARE_ADDRESS = /(?<![a-z0-9_@-])(?<![a-z0-9_@-]\.)([a-z0-9_-]+(?:\.[a-z0-9_-]+)+)(?![a-z0-9_@-]|\.[a-z0-9_-])((?::[0-9]|[/\\]|[?#][a-z0-9_=&%-])?)/g;

/**
 * The rule broken by a web address written in a piece of text, as the database's
 * text_link_rule reads it, or null:
 * 1. addresses that start with http:// or https://, by the site they open;
 * 2. addresses written without it: "site.com/page", "www.site.com", "shop.site.com". Not email
 *    addresses, and not a site's bare name on its own ("I paid on paystack.com"), which is talk
 *    about the site rather than a link to a page on it.
 * Nothing else is checked, so account numbers, prices, phone numbers and pickup spots always pass.
 */
export function textLinkRule(text: string | null | undefined): LinkRule | null {
  if (!text) return null;
  const plain = linkText(text);
  if (!/[.%]/.test(plain)) return null;
  for (const match of plain.matchAll(WEB_ADDRESS)) {
    const site = siteOf(match[0]);
    if (!site) continue;
    if (site.includes('%')) return 'invalid';
    const rule = siteRule(site);
    if (rule) return rule;
  }
  for (const match of plain.replace(WEB_ADDRESS, ' ').matchAll(BARE_ADDRESS)) {
    const site = match[1]!;
    const rule = siteRule(site);
    if (!rule || (!match[2] && LISTED.has(site))) continue;
    return rule;
  }
  return null;
}

/** The rule broken by a link box (`link`, a full web address) or by any of `texts`, the link first. */
export function contentLinkRule(link: string | null | undefined, ...texts: (string | null | undefined)[]): LinkRule | null {
  const rule = link ? linkRuleOf(link) : null;
  if (rule) return rule;
  for (const text of texts) {
    const found = textLinkRule(text);
    if (found) return found;
  }
  return null;
}

/**
 * The rule and where it was broken, from a refusal by the database: "link_checkout" in its hint
 * for Links & directories, "message_link_checkout" for posts, comments and chats,
 * "profile_link_checkout" for a profile. Null otherwise.
 */
export function linkRuleOfHint(hint: string | null | undefined): { rule: LinkRule; place: Exclude<LinkPlace, 'chat'> } | null {
  const match = /^(message_|profile_)?link_(checkout|shortener|invalid)$/.exec(hint ?? '');
  if (!match) return null;
  const place = match[1] === 'message_' ? 'posts' : match[1] === 'profile_' ? 'profile' : 'links';
  return { rule: match[2] as LinkRule, place };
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
