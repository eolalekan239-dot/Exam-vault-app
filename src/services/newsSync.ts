/**
 * School news, fetched straight from the school's own website and kept on the phone, so the
 * Feed can show it natively and the reader works offline.
 *
 * For each school it tries, in order, and remembers which one worked:
 *   1. WordPress's built-in posts API (most Nigerian school sites run WordPress),
 *   2. an RSS or Atom feed (/feed/, /rss.xml, /rss),
 *   3. the news page itself, reading article links from its HTML.
 * Only links on the school's own domain are kept. The full text of a story is turned into
 * plain blocks (headings, paragraphs, list items, pictures) the app draws itself.
 *
 * Web browsers block reading other sites (CORS), so this only runs in the phone app.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';

import { websiteOf, type Institution } from '@/data/institutions';

export const NEWS_AVAILABLE = Platform.OS !== 'web';

export type ArticleBlock = { t: 'h' | 'p' | 'li' | 'quote'; text: string } | { t: 'img'; src: string };

export type NewsSource = 'wordpress' | 'rss' | 'page';

export type NewsItem = {
  /** Stable id made from the link. */
  id: string;
  title: string;
  link: string;
  date?: number;
  excerpt: string;
  image?: string;
  source: NewsSource;
  /** WordPress post id and site, for fetching the full story. */
  wp?: { id: number; origin: string };
  /** The full story, once fetched. */
  blocks?: ArticleBlock[];
  /** The story has no text to show (a video or a file), so it opens on the website. */
  empty?: boolean;
};

export type NewsCache = {
  schoolId: string;
  items: NewsItem[];
  fetchedAt: number;
  /** What worked last time, tried first next time. */
  via?: { source: NewsSource; url: string };
  /** Ids already seen by a check, so alerts only announce new stories. */
  known: string[];
  /** Stories the student opened. */
  read: string[];
};

const MAX_ITEMS = 30;
const MAX_BLOCKS = 160;
const MAX_TEXT = 24_000;
const FETCH_TIMEOUT_MS = 12_000;
const FRESH_MS = 30 * 60 * 1000;
/** A whole check gives up after this long, so a slow site can't keep the Feed waiting. */
const CHECK_BUDGET_MS = 30_000;

const keyFor = (schoolId: string) => `examvault:news:${schoolId}`;

// ---------- text helpers ----------

const NAMED: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’',
  ldquo: '“', rdquo: '”', hellip: '…', copy: '©', reg: '®', trade: '™', bull: '•', middot: '·', laquo: '«', raquo: '»',
  naira: '₦', pound: '£', euro: '€', deg: '°', times: '×', frac12: '½',
};

export function decodeEntities(text: string) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (whole, code: string) => {
    if (code[0] === '#') {
      const n = code[1] === 'x' || code[1] === 'X' ? Number.parseInt(code.slice(2), 16) : Number.parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '';
    }
    return NAMED[code.toLowerCase()] ?? whole;
  });
}

/** HTML to one line of plain text. */
export function plainText(html: string, max = 400) {
  const text = decodeEntities(
    html
      .replace(/<(script|style|noscript)\b[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/** djb2, as a short stable id. */
export function hashId(text: string) {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

function unCdata(text: string) {
  return text.replace(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/, '$1');
}

/** An absolute http(s) link, or '' for anything else. */
export function absoluteUrl(href: string, base: string) {
  const raw = decodeEntities(href.trim());
  if (!raw || /^(javascript|mailto|tel|data):/i.test(raw) || raw.startsWith('#')) return '';
  try {
    const url = new URL(raw, base);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return '';
    url.hash = '';
    return url.toString();
  } catch {
    return '';
  }
}

function hostOfUrl(url: string) {
  return /^https?:\/\/([^/?#:]+)/i.exec(url)?.[1].toLowerCase() ?? '';
}

/** True for a link on the school's domain (or a subdomain). */
export function onSchoolDomain(url: string, domain: string) {
  const host = hostOfUrl(url);
  return !!domain && (host === domain || host.endsWith(`.${domain}`));
}

/** Dates as sites print them: ISO, RFC 822 (RSS), "March 5, 2025", "5th March 2025", "05/03/2025" (day first). */
export function parseDate(text: string | undefined): number | undefined {
  if (!text) return undefined;
  const value = text.trim();
  // Day first, as Nigerian sites write it (a browser would read 05/03/2025 as May 3).
  let m = /^\D{0,20}\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b/.exec(value);
  if (m && Number(m[2]) <= 12 && Number(m[1]) <= 31) return Date.UTC(Number(m[3]), Number(m[2]) - 1, Number(m[1]), 12);
  const direct = Date.parse(value);
  if (Number.isFinite(direct) && /\d{4}/.test(value)) return direct;
  const months = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
  m = /(\d{1,2})(?:st|nd|rd|th)?\s+(?:of\s+)?([a-z]{3})[a-z]*\.?,?\s+(\d{4})/i.exec(value);
  if (m) {
    const month = months.indexOf(m[2].toLowerCase());
    if (month >= 0) return Date.UTC(Number(m[3]), month, Number(m[1]), 12);
  }
  m = /([a-z]{3})[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})/i.exec(value);
  if (m) {
    const month = months.indexOf(m[1].toLowerCase());
    if (month >= 0) return Date.UTC(Number(m[3]), month, Number(m[2]), 12);
  }
  return undefined;
}

// ---------- article text ----------

const DROP = /<(script|style|noscript|iframe|form|nav|footer|header|aside|svg|button|select|template)\b[\s\S]*?<\/\1>/gi;

/** HTML of a story to the blocks the reader draws. */
export function htmlToBlocks(html: string, baseUrl: string): ArticleBlock[] {
  const marked = html
    .replace(DROP, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<img\b[^>]*?\ssrc\s*=\s*["']([^"']+)["'][^>]*>/gi, (_, src: string) => `\n\u0001img:${src}\n`)
    .replace(/<h[1-6]\b[^>]*>/gi, '\n\u0001h:')
    .replace(/<\/h[1-6]>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '\n\u0001li:')
    .replace(/<blockquote\b[^>]*>/gi, '\n\u0001quote:')
    .replace(/<(br|hr)\b[^>]*>/gi, '\n')
    .replace(/<\/?(p|div|section|article|tr|table|ul|ol|li|blockquote|figure|figcaption|dd|dt|main)\b[^>]*>/gi, '\n')
    .replace(/<[^>]+>/g, '');
  const blocks: ArticleBlock[] = [];
  let total = 0;
  for (const rawLine of marked.split('\n')) {
    if (blocks.length >= MAX_BLOCKS || total >= MAX_TEXT) break;
    const line = rawLine.trim();
    if (!line) continue;
    if (line.startsWith('\u0001img:')) {
      const src = absoluteUrl(line.slice(5), baseUrl);
      // Skip tracking pixels, icons and emoji images.
      if (src && !/\.svg(\?|$)|emoji|gravatar|pixel|spacer|logo|icon|avatar|feeds\.|share|facebook|twitter|whatsapp/i.test(src)) {
        if (!blocks.some((b) => b.t === 'img' && b.src === src)) blocks.push({ t: 'img', src });
      }
      continue;
    }
    let kind: 'h' | 'p' | 'li' | 'quote' = 'p';
    let body = line;
    const tag = /^\u0001(h|li|quote):/.exec(line);
    if (tag) {
      kind = tag[1] as 'h' | 'li' | 'quote';
      body = line.slice(tag[0].length);
    }
    const text = decodeEntities(body.replace(/\u0001(h|li|quote):/g, ' ')).replace(/\s+/g, ' ').trim();
    if (!text || /^(share|tweet|print|email|read more|continue reading|related posts?|tags?:|categories?:)\W*$/i.test(text)) continue;
    const last = blocks[blocks.length - 1];
    // Text split by inline tags on one line of the page joins its paragraph.
    if (kind === 'p' && last && last.t === 'p' && last.text.length < 40 && !/[.!?:]$/.test(last.text) && text.length < 40) {
      last.text = `${last.text} ${text}`;
    } else {
      blocks.push({ t: kind, text });
    }
    total += text.length;
  }
  return blocks;
}

/** The inside of the first element whose opening tag matches, counting nested tags of the same name. */
export function extractElement(html: string, opening: RegExp): string | null {
  const start = opening.exec(html);
  if (!start) return null;
  const tag = /^<([a-z0-9]+)/i.exec(start[0])?.[1].toLowerCase();
  if (!tag) return null;
  const body = start.index + start[0].length;
  const re = new RegExp(`<(/?)${tag}\\b[^>]*>`, 'gi');
  re.lastIndex = body;
  let depth = 1;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html))) {
    depth += m[1] ? -1 : 1;
    if (depth === 0) return html.slice(body, m.index);
  }
  return html.slice(body);
}

/** Containers that hold a story's own text, most specific first. */
const CONTENT_CLASSES = [
  'entry-content',
  'post-content',
  'article-content',
  'news-content',
  'single-content',
  'td-post-content',
  'elementor-widget-theme-post-content',
  'post-body',
  'article-body',
  'story-body',
  'field--name-body',
  'field-name-body',
  'node__content',
  'node-content',
  'item-page',
  'blog-content',
  'news-details?',
  'post-entry',
].map((name) => new RegExp(`<(div|section|article)\\b[^>]*class\\s*=\\s*["'][^"']*\\b(${name})\\b[^"']*["'][^>]*>`, 'i'));

/** The story's own text from a full page: its content area, its <article>, or its longest run of paragraphs. */
export function articleFromPage(html: string, pageUrl: string): { blocks: ArticleBlock[]; image?: string; title?: string } {
  const image = /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i.exec(html)?.[1] ?? /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i.exec(html)?.[1];
  const title = /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i.exec(html)?.[1] ?? /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1];
  // The content area or <article>; never the whole <main>, which carries sidebars of other stories.
  let area: string | null = null;
  for (const pattern of CONTENT_CLASSES) {
    area = extractElement(html, pattern);
    if (area && plainText(area, 400).length > 40) break;
    area = null;
  }
  area = area ?? extractElement(html, /<article\b[^>]*>/i);
  let blocks = area ? htmlToBlocks(area, pageUrl) : [];
  if (textLength(blocks) < 200) {
    const paragraphs = [...html.replace(DROP, ' ').matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)].map((m) => m[1]).filter((p) => plainText(p, 2000).length > 80);
    if (paragraphs.length) {
      const fallback = htmlToBlocks(paragraphs.map((p) => `<p>${p}</p>`).join(''), pageUrl);
      if (textLength(fallback) > textLength(blocks)) blocks = fallback;
    }
  }
  const cleanTitle = title ? plainText(title, 200) : undefined;
  const heading = cleanTitle?.split(/\s+[|–—-]\s+/)[0].toLowerCase();
  // The story's own title repeated as a heading adds nothing.
  blocks = blocks.filter((b) => !(b.t === 'h' && heading && b.text.toLowerCase() === heading));
  return {
    blocks,
    image: image ? absoluteUrl(image, pageUrl) || undefined : undefined,
    title: cleanTitle,
  };
}

function textLength(blocks: ArticleBlock[]) {
  return blocks.reduce((n, b) => n + ('text' in b ? b.text.length : 0), 0);
}

// ---------- list sources ----------

type Raw = { title: string; link: string; date?: number; excerpt: string; image?: string; wp?: NewsItem['wp']; content?: string };

function tagText(block: string, name: string) {
  const m = new RegExp(`<${name.replace(':', '\\:')}\\b[^>]*>([\\s\\S]*?)<\\/${name.replace(':', '\\:')}>`, 'i').exec(block);
  return m ? unCdata(m[1]) : '';
}

/** Items of an RSS 2.0 or Atom feed. */
export function parseFeed(xml: string, feedUrl: string): Raw[] {
  if (!/<(rss|feed|rdf:RDF)\b/i.test(xml)) return [];
  const out: Raw[] = [];
  const blocks = xml.match(/<item\b[\s\S]*?<\/item>/gi) ?? xml.match(/<entry\b[\s\S]*?<\/entry>/gi) ?? [];
  for (const block of blocks.slice(0, MAX_ITEMS)) {
    const title = plainText(tagText(block, 'title'), 200);
    const linkText = tagText(block, 'link').trim();
    const href = /<link\b[^>]*rel=["']alternate["'][^>]*href=["']([^"']+)["']/i.exec(block)?.[1] ?? /<link\b[^>]*href=["']([^"']+)["']/i.exec(block)?.[1];
    const link = absoluteUrl(linkText || href || tagText(block, 'guid'), feedUrl);
    const content = tagText(block, 'content:encoded') || tagText(block, 'content');
    const summary = tagText(block, 'description') || tagText(block, 'summary');
    const image =
      /<enclosure\b[^>]*url=["']([^"']+)["'][^>]*type=["']image/i.exec(block)?.[1] ??
      /<media:(content|thumbnail)\b[^>]*url=["']([^"']+)["']/i.exec(block)?.[2] ??
      /<img\b[^>]*src=["']([^"']+)["']/i.exec(decodeEntities(content || summary))?.[1];
    if (!title || !link) continue;
    let excerpt = plainText(decodeEntities(summary || content), 400);
    // Some sites (Drupal) put the whole page in the summary, starting with the title again.
    if (excerpt.startsWith(title)) excerpt = excerpt.slice(title.length).trim();
    out.push({
      title,
      link,
      date: parseDate(tagText(block, 'pubDate') || tagText(block, 'dc:date') || tagText(block, 'published') || tagText(block, 'updated')),
      excerpt: excerpt.length > 300 ? `${excerpt.slice(0, 299).trimEnd()}…` : excerpt,
      image: image ? absoluteUrl(image, link) || undefined : undefined,
      content: content ? decodeEntities(content) : undefined,
    });
  }
  return out;
}

type WpPost = {
  id?: number;
  date_gmt?: string;
  link?: string;
  title?: { rendered?: string };
  excerpt?: { rendered?: string };
  content?: { rendered?: string };
  jetpack_featured_media_url?: string;
};

/** Posts from WordPress's posts API. */
export function parseWordPress(json: unknown, origin: string): Raw[] {
  if (!Array.isArray(json)) return [];
  const out: Raw[] = [];
  for (const post of json.slice(0, MAX_ITEMS) as WpPost[]) {
    if (!post || typeof post !== 'object' || typeof post.link !== 'string') continue;
    const title = plainText(post.title?.rendered ?? '', 200);
    const link = absoluteUrl(post.link, origin);
    if (!title || !link) continue;
    const content = post.content?.rendered;
    out.push({
      title,
      link,
      date: post.date_gmt ? parseDate(`${post.date_gmt}Z`) : undefined,
      excerpt: plainText(post.excerpt?.rendered ?? '', 300),
      image: typeof post.jetpack_featured_media_url === 'string' && post.jetpack_featured_media_url ? absoluteUrl(post.jetpack_featured_media_url, origin) || undefined : undefined,
      wp: typeof post.id === 'number' ? { id: post.id, origin } : undefined,
      content: typeof content === 'string' ? content : undefined,
    });
  }
  return out;
}

const NAV_TEXT = /^(home|about|contact|login|log in|sign in|portal|admissions?|apply|news|events|gallery|read more|more|next|previous|older|newer|view all|see all|click here|download|staff|students|alumni|library|faqs?|search)\b/i;
const ARTICLE_PATH = /\/(news|post|posts|article|articles|story|stories|announcement|announcements|blog|press|press-release|bulletin|notice|notices|events?)\b|\/20\d\d\/|[?&](p|id|news_id|nid)=\d+|\/\d{3,}(\/|$)|-\d{2,}(\/|\.html?)?$/i;

/** Story links from a news page's HTML. */
export function parseNewsPage(html: string, pageUrl: string, domain: string): Raw[] {
  const out: Raw[] = [];
  const seen = new Set<string>();
  const page = absoluteUrl(pageUrl, pageUrl);
  const cleaned = html.replace(DROP, (block) => (/^<(nav|footer|header|aside)/i.test(block) ? ' ' : block));
  const anchor = /<a\b[^>]*href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m: RegExpExecArray | null;
  while ((m = anchor.exec(cleaned)) && out.length < 20) {
    const link = absoluteUrl(m[1], pageUrl);
    if (!link || link === page || seen.has(link) || !onSchoolDomain(link, domain)) continue;
    const title = plainText(m[2], 200);
    const words = title.split(' ').length;
    if (title.length < 20 || words < 4 || NAV_TEXT.test(title) || !ARTICLE_PATH.test(new URL(link).pathname + new URL(link).search)) continue;
    if (/\.(pdf|docx?|xlsx?|jpe?g|png|zip)(\?|$)/i.test(link)) continue;
    seen.add(link);
    // Look around the link only within its own story card, not the one before it.
    let after = cleaned.slice(m.index + m[0].length, m.index + m[0].length + 700);
    const nextCard = after.search(/<(article|li)\b|<\/(article|li)>/i);
    if (nextCard >= 0) after = after.slice(0, nextCard);
    let before = cleaned.slice(Math.max(0, m.index - 700), m.index);
    const cardStart = Math.max(before.lastIndexOf('<article'), before.lastIndexOf('<li'), before.lastIndexOf('</article>'), before.lastIndexOf('</li>'));
    before = cardStart >= 0 ? before.slice(cardStart) : before.slice(-200);
    const time = /<time\b[^>]*datetime=["']([^"']+)["']/i.exec(after)?.[1];
    const near = plainText(after, 300);
    const printed = /((?:\d{1,2}(?:st|nd|rd|th)?\s+[A-Za-z]{3,9},?\s+\d{4})|(?:[A-Za-z]{3,9}\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4})|(?:\d{1,2}[/.-]\d{1,2}[/.-]\d{4}))/.exec(near)?.[1];
    const timeBefore = /<time\b[^>]*datetime=["']([^"']+)["']/i.exec(before)?.[1];
    const image = /<img\b[^>]*src=["']([^"']+)["'][^>]*>(?![\s\S]*<img)/i.exec(before)?.[1];
    out.push({
      title,
      link,
      date: parseDate(time) ?? parseDate(printed) ?? parseDate(timeBefore),
      excerpt: /<p\b[^>]*>([\s\S]*?)<\/p>/i.test(after.slice(0, 500)) ? plainText(/<p\b[^>]*>([\s\S]*?)<\/p>/i.exec(after)?.[1] ?? '', 240) : '',
      image: image ? absoluteUrl(image, pageUrl) || undefined : undefined,
    });
  }
  return out;
}

// ---------- fetching ----------

/** The page's text (null for an error page), and whether the site answered at all. */
async function fetchPage(url: string, accept: string): Promise<{ text: string | null; reachable: boolean }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, { headers: { Accept: accept }, signal: controller.signal });
    if (!res.ok) return { text: null, reachable: true };
    const text = await res.text();
    return { text: text.length > 3_000_000 ? text.slice(0, 3_000_000) : text, reachable: true };
  } catch {
    return { text: null, reachable: false };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchText(url: string, accept: string) {
  return (await fetchPage(url, accept)).text;
}

function originOf(url: string) {
  try {
    return new URL(url).origin;
  } catch {
    return '';
  }
}

/** Where a school's news may come from, in the order tried. */
export function newsSourcesFor(school: Institution): { source: NewsSource; url: string }[] {
  const site = websiteOf(school);
  const origins = [school.newsUrl ? originOf(school.newsUrl) : '', site ? originOf(site) : ''].filter((o, i, all) => o && all.indexOf(o) === i);
  const list: { source: NewsSource; url: string }[] = [];
  for (const origin of origins) {
    list.push({ source: 'wordpress', url: `${origin}/wp-json/wp/v2/posts?per_page=15&_fields=id,date_gmt,link,title,excerpt,content,jetpack_featured_media_url` });
  }
  if (school.newsUrl) list.push({ source: 'rss', url: `${school.newsUrl.replace(/\/+$/, '')}/feed/` });
  for (const origin of origins) {
    list.push({ source: 'rss', url: `${origin}/feed/` });
    list.push({ source: 'rss', url: `${origin}/rss.xml` });
  }
  if (school.newsUrl) list.push({ source: 'page', url: school.newsUrl });
  for (const origin of origins) list.push({ source: 'page', url: `${origin}/news` });
  if (site) list.push({ source: 'page', url: site });
  return list;
}

async function tryFetch(school: Institution, how: { source: NewsSource; url: string }): Promise<{ raws: Raw[]; reachable: boolean }> {
  const domain = school.baseDomain.toLowerCase();
  const accept =
    how.source === 'wordpress' ? 'application/json' : how.source === 'rss' ? 'application/rss+xml, application/atom+xml, application/xml, text/xml' : 'text/html';
  const { text, reachable } = await fetchPage(how.url, accept);
  if (!text) return { raws: [], reachable };
  if (how.source === 'wordpress') {
    if (!/^\s*\[/.test(text)) return { raws: [], reachable };
    try {
      return { raws: parseWordPress(JSON.parse(text), originOf(how.url)), reachable };
    } catch {
      return { raws: [], reachable };
    }
  }
  return { raws: how.source === 'rss' ? parseFeed(text, how.url) : parseNewsPage(text, how.url, domain), reachable };
}

function toItem(raw: Raw, source: NewsSource, domain: string): NewsItem | null {
  if (!onSchoolDomain(raw.link, domain)) return null;
  const blocks = raw.content ? htmlToBlocks(raw.content, raw.link) : undefined;
  // WordPress gave the story itself and it has nothing to read (an embedded video or file).
  const empty = source === 'wordpress' && raw.content !== undefined && !blocks?.length;
  return {
    id: hashId(raw.link),
    title: raw.title,
    link: raw.link,
    date: raw.date,
    excerpt: raw.excerpt || (blocks?.find((b) => b.t === 'p') as { text: string } | undefined)?.text.slice(0, 240) || '',
    image: raw.image ?? (blocks?.find((b) => b.t === 'img') as { src: string } | undefined)?.src,
    source,
    wp: raw.wp,
    blocks: blocks && blocks.length ? blocks : undefined,
    empty: empty || undefined,
  };
}

/** Newest first; stories without a date keep the site's order after dated ones. */
function sortItems(items: NewsItem[]) {
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => (b.item.date ?? 0) - (a.item.date ?? 0) || a.index - b.index)
    .map((x) => x.item);
}

export async function readNewsCache(schoolId: string): Promise<NewsCache | null> {
  try {
    const raw = await AsyncStorage.getItem(keyFor(schoolId));
    if (!raw) return null;
    const cache = JSON.parse(raw) as NewsCache;
    return Array.isArray(cache.items) ? { ...cache, known: cache.known ?? [], read: cache.read ?? [] } : null;
  } catch {
    return null;
  }
}

async function writeNewsCache(cache: NewsCache) {
  await AsyncStorage.setItem(keyFor(cache.schoolId), JSON.stringify(cache)).catch(() => {});
}

export type NewsResult = { cache: NewsCache | null; fresh: NewsItem[]; error?: 'offline' | 'none' | 'web' };

/**
 * Fetches the school's latest stories (unless the cache is under 30 minutes old and not forced),
 * merges them with what's saved, and saves. `fresh` holds stories no earlier check had seen.
 */
export async function syncNews(school: Institution, options: { force?: boolean } = {}): Promise<NewsResult> {
  const old = await readNewsCache(school.id);
  if (!NEWS_AVAILABLE) return { cache: old, fresh: [], error: 'web' };
  if (!options.force && old && Date.now() - old.fetchedAt < FRESH_MS) return { cache: old, fresh: [] };
  const domain = school.baseDomain.toLowerCase();
  if (!domain) return { cache: old, fresh: [], error: 'none' };

  const sources = newsSourcesFor(school);
  const ordered = old?.via ? [old.via, ...sources.filter((s) => s.url !== old.via?.url)] : sources;
  let found: NewsItem[] = [];
  let via: NewsCache['via'];
  const started = Date.now();
  // A site that doesn't answer at all is skipped for the rest of this check.
  const unreachable = new Set<string>();
  for (const how of ordered) {
    const host = hostOfUrl(how.url);
    if (unreachable.has(host) || Date.now() - started > CHECK_BUDGET_MS) continue;
    const { raws, reachable } = await tryFetch(school, how);
    if (!reachable) unreachable.add(host);
    const items = raws.map((r) => toItem(r, how.source, domain)).filter((i): i is NewsItem => !!i);
    if (items.length >= 2 || (items.length && how.source !== 'page')) {
      found = items;
      via = how;
      break;
    }
  }
  if (!found.length) return { cache: old, fresh: [], error: old?.items.length ? 'offline' : 'none' };

  const before = new Map((old?.items ?? []).map((i) => [i.id, i]));
  // Keep a story's full text if it was fetched before and this source didn't include it.
  const merged: NewsItem[] = found.map((item) => ({ ...item, blocks: item.blocks ?? before.get(item.id)?.blocks }));
  for (const item of old?.items ?? []) if (!merged.some((m) => m.id === item.id)) merged.push(item);
  const items = sortItems(merged).slice(0, MAX_ITEMS);
  const known = new Set(old?.known ?? []);
  // On the very first check everything is new; nothing is announced then.
  const fresh = old ? items.filter((i) => !known.has(i.id)) : [];
  const cache: NewsCache = {
    schoolId: school.id,
    items,
    fetchedAt: Date.now(),
    via,
    known: [...new Set([...items.map((i) => i.id), ...known])].slice(0, 200),
    read: (old?.read ?? []).filter((id) => items.some((i) => i.id === id)),
  };
  await writeNewsCache(cache);
  return { cache, fresh };
}

/** The full story: from the cache, from WordPress, or read from the page. Saved for offline reading. */
export async function loadArticle(schoolId: string, item: NewsItem): Promise<NewsItem> {
  if (item.blocks?.length || item.empty) return item;
  let blocks: ArticleBlock[] = [];
  let image = item.image;
  let fromWordPress = false;
  if (item.wp) {
    const text = await fetchText(`${item.wp.origin}/wp-json/wp/v2/posts/${item.wp.id}?_fields=content`, 'application/json');
    try {
      const json = text ? (JSON.parse(text) as WpPost) : null;
      if (typeof json?.content?.rendered === 'string') {
        blocks = htmlToBlocks(json.content.rendered, item.link);
        fromWordPress = true;
      }
    } catch {
      blocks = [];
    }
  }
  if (fromWordPress && !blocks.length) {
    const empty = { ...item, empty: true };
    const cache = await readNewsCache(schoolId);
    if (cache) await writeNewsCache({ ...cache, items: cache.items.map((i) => (i.id === item.id ? empty : i)) });
    return empty;
  }
  if (!blocks.length) {
    const html = await fetchText(item.link, 'text/html');
    if (html) {
      const page = articleFromPage(html, item.link);
      // Only dates and titles of other stories: the story itself is a video or a file.
      const substantial = page.blocks.some((b) => b.t === 'img' || (b.t !== 'h' && b.text.length >= 80));
      if (!substantial) {
        const empty = { ...item, image: image ?? page.image, empty: true };
        const cache = await readNewsCache(schoolId);
        if (cache) await writeNewsCache({ ...cache, items: cache.items.map((i) => (i.id === item.id ? empty : i)) });
        return empty;
      }
      blocks = page.blocks;
      image = image ?? page.image;
    }
  }
  const full = { ...item, image, blocks: blocks.length ? blocks : undefined };
  if (full.blocks) {
    const cache = await readNewsCache(schoolId);
    if (cache) await writeNewsCache({ ...cache, items: cache.items.map((i) => (i.id === item.id ? full : i)) });
  }
  return full;
}

export async function markRead(schoolId: string, id: string) {
  const cache = await readNewsCache(schoolId);
  if (!cache || cache.read.includes(id)) return;
  await writeNewsCache({ ...cache, read: [id, ...cache.read].slice(0, 200) });
}
