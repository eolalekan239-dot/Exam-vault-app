// a) Wikidata's main image (P18) and the school's Wikimedia Commons category: free licences only.
import { cleanUrl, freeToUse, http, plainText, sleep } from './common.mjs';

const WIKIDATA = 'https://www.wikidata.org/w/api.php';
const COMMONS = 'https://commons.wikimedia.org/w/api.php';
const NIGERIA = 'Q1033';
const WIDTH = 1280;

const api = (base, params) => http(`${base}?${new URLSearchParams({ format: 'json', formatversion: '2', ...params })}`, { as: 'json' });

const claimValues = (entity, property) =>
  (entity?.claims?.[property] || []).map((claim) => claim.mainsnak?.datavalue?.value).filter((value) => value !== undefined);

/** The school's Wikidata item: the first search hit that is in Nigeria. */
export async function findWikidataItem(school) {
  for (const search of [school.name, school.name.split(',')[0], school.acronym].filter(Boolean)) {
    const found = await api(WIKIDATA, { action: 'wbsearchentities', search, language: 'en', type: 'item', limit: '7' });
    const ids = (found.search || []).map((hit) => hit.id);
    if (!ids.length) continue;
    const { entities } = await api(WIKIDATA, { action: 'wbgetentities', ids: ids.join('|'), props: 'claims|labels' });
    for (const id of ids) {
      const entity = entities?.[id];
      if (claimValues(entity, 'P17').some((v) => v.id === NIGERIA)) {
        const coord = claimValues(entity, 'P625')[0];
        return {
          id,
          label: entity.labels?.en?.value,
          image: claimValues(entity, 'P18')[0] || null,
          category: claimValues(entity, 'P373')[0] || null,
          logo: claimValues(entity, 'P154')[0] || null,
          website: claimValues(entity, 'P856')[0] || null,
          coords: coord ? { lat: coord.latitude, lon: coord.longitude } : null,
        };
      }
    }
  }
  return null;
}

/** Files in a Commons category, and in its subcategories about gates, entrances and landmark buildings. */
async function categoryFiles(category, limit = 60) {
  const files = new Set();
  const visit = async (title, depth) => {
    const res = await api(COMMONS, { action: 'query', list: 'categorymembers', cmtitle: `Category:${title}`, cmtype: 'file|subcat', cmlimit: '100' });
    for (const member of res.query?.categorymembers || []) {
      if (files.size >= limit) return;
      if (member.ns === 6) files.add(member.title.replace(/^File:/, ''));
      else if (member.ns === 14 && depth < 1 && /gate|entrance|arch|senate|library|clock|tower|building|campus/i.test(member.title)) {
        await visit(member.title.replace(/^Category:/, ''), depth + 1);
      }
    }
  };
  await visit(category, 0);
  return [...files];
}

/** Size, credit and licence for up to 25 files at once, with a 1280 px copy. */
async function fileInfo(names) {
  const out = [];
  for (let i = 0; i < names.length; i += 25) {
    const chunk = names.slice(i, i + 25);
    const res = await api(COMMONS, {
      action: 'query',
      titles: chunk.map((n) => `File:${n}`).join('|'),
      prop: 'imageinfo',
      iiprop: 'url|size|mime|extmetadata',
      iiurlwidth: String(WIDTH),
    });
    for (const page of res.query?.pages || []) {
      const info = page.imageinfo?.[0];
      if (!info) continue;
      const meta = info.extmetadata || {};
      out.push({
        name: page.title.replace(/^File:/, ''),
        width: info.width,
        height: info.height,
        mime: info.mime,
        thumb: cleanUrl(info.thumburl),
        page: cleanUrl(info.descriptionurl),
        author: plainText(meta.Artist?.value) || plainText(meta.Credit?.value),
        licence: plainText(meta.LicenseShortName?.value),
        licenceUrl: meta.LicenseUrl?.value || null,
        description: plainText(meta.ImageDescription?.value),
        categories: plainText(meta.Categories?.value),
        restrictions: plainText(meta.Restrictions?.value),
      });
    }
    await sleep(500);
  }
  return out;
}

export async function wikimedia(school, ctx) {
  const item = await findWikidataItem(school);
  ctx.wikidata = item;
  if (!item) return [];
  const names = new Set(item.image ? [item.image] : []);
  if (item.category) (await categoryFiles(item.category)).forEach((n) => names.add(n));
  const photos = [...names].filter((n) => /\.(jpe?g|png|webp)$/i.test(n));
  const logos = item.logo ? [item.logo] : [];
  if (!photos.length && !logos.length) return [];

  const infos = await fileInfo([...photos, ...logos]);
  const candidates = [];
  for (const f of infos) {
    const isLogo = logos.includes(f.name);
    if (!isLogo && !freeToUse(f.licence)) continue; // free licences only
    const people = /personality/i.test(f.restrictions) ? ['people'] : [];
    candidates.push({
      school_id: school.id,
      source: 'wikimedia',
      kind: isLogo ? 'logo' : 'photo',
      // The 1280 px copy (Commons gives the original when it is smaller).
      url: f.thumb || null,
      thumb_url: f.thumb ? f.thumb.replace(`/${WIDTH}px-`, '/500px-') : null,
      width: f.width > WIDTH ? WIDTH : f.width,
      height: f.width > WIDTH ? Math.round((f.height * WIDTH) / f.width) : f.height,
      title: f.name.replace(/\.[a-z]+$/i, '').replace(/_/g, ' '),
      description: [f.description, f.categories].filter(Boolean).join(' · '),
      tags: people,
      author: f.author || 'Wikimedia Commons contributor',
      licence: f.licence || 'See the file page',
      licence_url: f.licenceUrl,
      source_link: f.page,
      status: isLogo && !freeToUse(f.licence) ? 'needs_permission' : 'candidate',
    });
  }
  return candidates.filter((c) => c.url);
}
