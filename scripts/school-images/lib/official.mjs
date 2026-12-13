// e) The school's own website: the homepage banner or slider, its Gallery, Campus life, About,
// Faculty and News pages, the og:image, and the crest or logo for the badge. These are usually
// copyrighted, so every one is stored as "needs_permission" and only shows in the app once the
// school says yes.
import { blockedHost, http } from './common.mjs';

const AGENT = 'schoolvaultimagecollector';

/** robots.txt rules for us (or for everyone): the paths we may not fetch. */
async function robotsFor(origin) {
  try {
    const text = await http(`${origin}/robots.txt`, { as: 'text', timeout: 15_000, retries: 0 });
    const groups = [];
    let current = null;
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.replace(/#.*/, '').trim();
      const m = line.match(/^(user-agent|disallow|allow)\s*:\s*(.*)$/i);
      if (!m) continue;
      const [, field, value] = m;
      if (field.toLowerCase() === 'user-agent') {
        if (!current || current.rules.length) groups.push((current = { agents: [], rules: [] }));
        current.agents.push(value.toLowerCase());
      } else if (current) current.rules.push({ allow: field.toLowerCase() === 'allow', path: value });
    }
    const mine = groups.find((g) => g.agents.some((a) => AGENT.includes(a) && a !== '*')) || groups.find((g) => g.agents.includes('*'));
    return mine ? mine.rules.filter((r) => r.path) : [];
  } catch {
    return []; // No robots.txt: nothing is off limits.
  }
}

function allowed(rules, url) {
  const p = new URL(url).pathname;
  let verdict = { allow: true, length: -1 };
  for (const rule of rules) {
    const prefix = rule.path.replace(/\*.*$/, '').replace(/\$$/, '');
    if (p.startsWith(prefix) && prefix.length > verdict.length) verdict = { allow: rule.allow, length: prefix.length };
  }
  return verdict.allow;
}

const attr = (tag, name) => tag.match(new RegExp(`\\b${name}\\s*=\\s*(["'])(.*?)\\1`, 'i'))?.[2] || '';

function absolute(src, base) {
  try {
    const url = new URL(src.replace(/&amp;/g, '&'), base);
    return /^https?:$/.test(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

/** The photos, logos, links and email addresses on one page. */
function readPage(html, pageUrl) {
  const photos = [];
  const logos = [];
  for (const tag of html.match(/<meta\b[^>]*>/gi) || []) {
    const key = (attr(tag, 'property') || attr(tag, 'name')).toLowerCase();
    if (key === 'og:image' || key === 'twitter:image') photos.push({ url: absolute(attr(tag, 'content'), pageUrl), why: key });
  }
  for (const tag of html.match(/<img\b[^>]*>/gi) || []) {
    const src = attr(tag, 'data-src') || attr(tag, 'data-lazy-src') || attr(tag, 'src');
    const hint = `${attr(tag, 'class')} ${attr(tag, 'id')} ${attr(tag, 'alt')} ${src}`.toLowerCase();
    const url = absolute(src, pageUrl);
    if (!url || /\.(svg|gif)(\?|$)/i.test(url) && !/logo|crest/.test(hint)) continue;
    if (/logo|crest|emblem/.test(hint)) logos.push({ url, why: 'logo on the page' });
    else if (/hero|banner|slide|slider|carousel|campus|gate|senate|library|gallery|building|entrance/.test(hint)) {
      photos.push({ url, why: 'banner or campus photo', alt: attr(tag, 'alt') });
    }
  }
  // Big background images in inline styles (common for hero banners).
  for (const m of html.matchAll(/background(?:-image)?\s*:\s*url\((["']?)([^"')]+)\1\)/gi)) {
    const url = absolute(m[2], pageUrl);
    if (url && /\.(jpe?g|png|webp)(\?|$)/i.test(url)) photos.push({ url, why: 'banner background' });
  }
  for (const tag of html.match(/<link\b[^>]*>/gi) || []) {
    if (/apple-touch-icon/i.test(attr(tag, 'rel'))) logos.push({ url: absolute(attr(tag, 'href'), pageUrl), why: 'app icon' });
  }
  const links = [];
  for (const m of html.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const href = absolute(attr(m[1], 'href'), pageUrl);
    const text = m[2].replace(/<[^>]*>/g, ' ').trim();
    if (href) links.push({ href, text });
  }
  const emails = new Set();
  for (const m of html.matchAll(/mailto:([^"'?>\s]+)/gi)) emails.add(decodeURIComponent(m[1]).toLowerCase());
  for (const m of html.replace(/<[^>]*>/g, ' ').matchAll(/\b[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}\b/gi)) emails.add(m[0].toLowerCase());
  return { photos: photos.filter((p) => p.url), logos: logos.filter((l) => l.url), links, emails: [...emails] };
}

/** Which addresses to write to first: press, information, registry, ICT. */
function rankEmails(emails, host) {
  const order = [/^(pr|press|media|publicrelations|communications?|info(rmation)?)@/, /registr/, /^(ict|webmaster|web|it|support)@/, /.*/];
  const own = emails.filter((e) => host.endsWith(e.split('@')[1]) || e.split('@')[1].endsWith(host.replace(/^www\./, '')));
  const pool = own.length ? own : emails;
  return [...pool].sort((a, b) => order.findIndex((r) => r.test(a)) - order.findIndex((r) => r.test(b))).slice(0, 4);
}

export async function official(school, ctx) {
  const domain = school.baseDomain || ctx.wikidata?.website?.replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  if (!domain) return { skipped: 'no website for this school' };
  let home = null;
  let origin = null;
  for (const candidate of [`https://${domain}`, `https://www.${domain}`, `http://${domain}`]) {
    try {
      const res = await http(candidate, { timeout: 20_000, retries: 0 });
      home = { html: await res.text(), url: res.url };
      origin = new URL(res.url).origin;
      break;
    } catch {
      // try the next form of the address
    }
  }
  if (!home) return { skipped: `couldn't open ${domain}` };
  const rules = await robotsFor(origin);
  if (!allowed(rules, home.url)) return { skipped: `${domain}/robots.txt asks tools not to read its pages` };

  const pages = [{ url: home.url, ...readPage(home.html, home.url) }];
  // The pages most likely to show the campus, best first: gallery, campus life and tour, about and
  // history, faculties, news, then contact (for the permission email).
  const WANTED = [/gallery|photos?\b|media/i, /campus|tour|student[- ]life/i, /about|history/i, /facult|department|college|school-of/i, /news|events?/i, /contact/i];
  const more = pages[0].links
    .filter((l) => new URL(l.href).origin === origin)
    .map((l) => ({ url: l.href.replace(/#.*$/, ''), order: WANTED.findIndex((re) => re.test(`${l.text} ${l.href}`)) }))
    .filter((l) => l.order >= 0)
    .sort((a, b) => a.order - b.order)
    .map((l) => l.url);
  for (const url of [...new Set(more)].slice(0, 6)) {
    if (!allowed(rules, url)) continue;
    try {
      const html = await http(url, { as: 'text', timeout: 20_000, retries: 0 });
      pages.push({ url, ...readPage(html, url) });
    } catch {
      // skip a page that won't open
    }
  }

  ctx.contacts = rankEmails([...new Set(pages.flatMap((p) => p.emails))], new URL(origin).hostname);
  ctx.website = origin;
  const seen = new Set();
  const out = [];
  for (const page of pages) {
    for (const [kind, list] of [['photo', page.photos], ['logo', page.logos]]) {
      for (const item of list) {
        if (seen.has(item.url) || blockedHost(item.url)) continue;
        seen.add(item.url);
        out.push({
          school_id: school.id,
          source: 'official',
          kind,
          url: item.url,
          thumb_url: item.url,
          width: null,
          height: null,
          title: item.alt || `${item.why} on ${new URL(page.url).pathname === '/' ? 'the homepage' : new URL(page.url).pathname}`,
          description: item.why,
          author: school.name,
          licence: "Ask the school (copyright)",
          licence_url: null,
          source_link: page.url,
          status: 'needs_permission',
        });
      }
    }
  }
  return out.slice(0, 15);
}

/** f) Photos students sent with "Suggest a photo of your campus": they wait in Supabase for review. */
export async function user(school, ctx) {
  if (!ctx.supabase) return { skipped: 'set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY to list students’ suggestions' };
  const query = new URLSearchParams({
    select: 'school_id,source,kind,url,thumb_url,width,height,subject,title,author,licence,licence_url,source_link,status,score',
    school_id: `eq.${school.id}`,
    source: 'eq.user',
    status: 'eq.pending',
  });
  const rows = await ctx.supabase.rest(`school_photo_candidates?${query}`, { as: 'json' });
  return rows.map((r) => ({ ...r, stored: true }));
}
