// b) Openverse, c) Flickr and d) Mapillary: Creative Commons photos that allow commercial use.
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import { blockedHost, ccLicence, cleanUrl, freeToUse, http, ROOT, wikimediaThumb } from './common.mjs';

/** Does a title or tag list mention this school (by name or short name)? Keeps unrelated photos out. */
function aboutSchool(school, text) {
  const t = text.toLowerCase();
  const name = school.name.split(',')[0].toLowerCase();
  if (t.includes(name)) return true;
  const short = (school.acronym || '').toLowerCase();
  return short.length >= 3 && new RegExp(`\\b${short.replace(/[^a-z0-9]/g, '')}\\b`).test(t);
}

/** Openverse: Creative Commons images from Flickr, Wikimedia and other sites. CC0, CC BY and CC BY-SA only. */
export async function openverse(school, ctx) {
  const headers = process.env.OPENVERSE_TOKEN ? { Authorization: `Bearer ${process.env.OPENVERSE_TOKEN}` } : {};
  const params = new URLSearchParams({ q: school.name.split(',')[0], license: 'cc0,pdm,by,by-sa', page_size: '20', mature: 'false' });
  const res = await http(`https://api.openverse.org/v1/images/?${params}`, { as: 'json', headers });
  const seen = ctx.commonsFiles || new Set();
  const out = [];
  for (const r of res.results || []) {
    const tags = (r.tags || []).map((t) => t.name);
    if (!aboutSchool(school, [r.title, ...tags].join(' '))) continue;
    const licence = ccLicence(r.license, r.license_version);
    if (!licence || blockedHost(r.url)) continue;
    // Already found through Wikimedia: skip the copy.
    let file = '';
    try {
      file = decodeURIComponent(new URL(r.url).pathname.split('/').pop() || '').replace(/_/g, ' ');
    } catch {
      continue;
    }
    if (r.source === 'wikimedia' && seen.has(file)) continue;
    const url = wikimediaThumb(r.url, r.width);
    const scaled = url !== cleanUrl(r.url) && r.width && r.height;
    out.push({
      school_id: school.id,
      source: 'openverse',
      kind: 'photo',
      url,
      thumb_url: r.thumbnail || null,
      width: scaled ? 1280 : r.width || null,
      height: scaled ? Math.round((r.height * 1280) / r.width) : r.height || null,
      title: r.title || null,
      tags,
      author: r.creator || `${r.source} contributor`,
      ...licence,
      source_link: cleanUrl(r.foreign_landing_url || r.detail_url || null),
      status: 'candidate',
    });
  }
  return out;
}

const FLICKR = 'https://www.flickr.com/services/rest/';
let flickrLicences = null;

/** Flickr's licence list, keeping CC0, public domain, CC BY and CC BY-SA (any version). */
async function freeFlickrLicences(key) {
  if (flickrLicences) return flickrLicences;
  const res = await http(`${FLICKR}?${new URLSearchParams({ method: 'flickr.photos.licenses.getInfo', api_key: key, format: 'json', nojsoncallback: '1' })}`, { as: 'json' });
  flickrLicences = new Map();
  for (const l of res.licenses?.license || []) {
    const name = String(l.name);
    // "Attribution License", "Attribution-ShareAlike License", CC0, Public Domain Mark; not
    // NonCommercial, NoDerivs or "No known copyright restrictions".
    if (/public domain|cc0/i.test(name) || freeToUse(name)) {
      flickrLicences.set(String(l.id), { licence: name, licence_url: l.url || null });
    }
  }
  return flickrLicences;
}

/** Flickr: CC-licensed photos only, searched by the school's name and town. Needs FLICKR_API_KEY. */
export async function flickr(school) {
  const key = process.env.FLICKR_API_KEY;
  if (!key) return { skipped: 'set FLICKR_API_KEY to search Flickr' };
  const licences = await freeFlickrLicences(key);
  const params = new URLSearchParams({
    method: 'flickr.photos.search',
    api_key: key,
    text: `${school.name.split(',')[0]} ${school.city || ''}`.trim(),
    license: [...licences.keys()].join(','),
    content_types: '0',
    media: 'photos',
    safe_search: '1',
    sort: 'relevance',
    extras: 'license,owner_name,tags,description,url_k,url_h,url_o,url_l,o_dims',
    per_page: '40',
    format: 'json',
    nojsoncallback: '1',
  });
  const res = await http(`${FLICKR}?${params}`, { as: 'json' });
  const out = [];
  for (const p of res.photos?.photo || []) {
    const licence = licences.get(String(p.license));
    if (!licence) continue;
    const text = [p.title, p.tags, p.description?._content].filter(Boolean).join(' ');
    if (!aboutSchool(school, text)) continue;
    const best = ['k', 'h', 'o', 'l'].map((s) => p[`url_${s}`] && { url: p[`url_${s}`], width: Number(p[`width_${s}`]), height: Number(p[`height_${s}`]) }).find(Boolean);
    if (!best) continue;
    out.push({
      school_id: school.id,
      source: 'flickr',
      kind: 'photo',
      url: best.url,
      thumb_url: p.url_l || best.url,
      width: best.width || null,
      height: best.height || null,
      title: p.title || null,
      description: p.description?._content || '',
      tags: String(p.tags || '').split(' ').filter(Boolean),
      author: p.ownername || 'Flickr user',
      ...licence,
      source_link: `https://www.flickr.com/photos/${p.owner}/${p.id}`,
      status: 'candidate',
    });
  }
  return out;
}

let gates = null;

/** Where each school's gate is, if you know better than Wikidata's map pin: gates.json, { "ui": [7.4443, 3.8995] }. */
async function gateOf(school, ctx) {
  if (gates === null) {
    try {
      gates = JSON.parse(await readFile(path.join(ROOT, 'scripts/school-images/gates.json'), 'utf8'));
    } catch {
      gates = {};
    }
  }
  const pin = gates[school.id];
  if (Array.isArray(pin) && pin.length === 2) return { lat: Number(pin[0]), lon: Number(pin[1]), exact: true };
  return ctx.wikidata?.coords ? { ...ctx.wikidata.coords, exact: false } : null;
}

/**
 * Mapillary: street-level photos near the school's gate (CC BY-SA 4.0), good for gate shots.
 * Needs MAPILLARY_TOKEN, and the gate's position from gates.json or the school's Wikidata pin.
 * Mapillary's image links expire, so run publish.mjs after approving one.
 */
export async function mapillary(school, ctx) {
  const token = process.env.MAPILLARY_TOKEN;
  if (!token) return { skipped: 'set MAPILLARY_TOKEN to search Mapillary' };
  const at = await gateOf(school, ctx);
  if (!at) return { skipped: 'no position for the school (add it to gates.json)' };
  const d = at.exact ? 0.0015 : 0.004; // about 170 m round a known gate, 450 m round a map pin
  const params = new URLSearchParams({
    access_token: token,
    fields: 'id,captured_at,creator,thumb_2048_url,thumb_1024_url,width,height,is_pano',
    bbox: [at.lon - d, at.lat - d, at.lon + d, at.lat + d].map((n) => n.toFixed(6)).join(','),
    limit: '40',
  });
  const res = await http(`https://graph.mapillary.com/images?${params}`, { as: 'json' });
  return (res.data || [])
    .filter((img) => !img.is_pano && img.thumb_2048_url)
    .slice(0, 12)
    .map((img) => ({
      school_id: school.id,
      source: 'mapillary',
      kind: 'photo',
      url: img.thumb_2048_url,
      thumb_url: img.thumb_1024_url || img.thumb_2048_url,
      width: img.width ? Math.min(2048, img.width) : null,
      height: img.width && img.height ? Math.round((img.height * Math.min(2048, img.width)) / img.width) : null,
      title: `Street view near ${at.exact ? 'the gate of ' : ''}${school.acronym || school.name}`,
      subject: at.exact ? 'main gate' : null,
      author: img.creator?.username || 'Mapillary contributor',
      licence: 'CC BY-SA 4.0',
      licence_url: 'https://creativecommons.org/licenses/by-sa/4.0/',
      source_link: `https://www.mapillary.com/app/?pKey=${img.id}`,
      status: 'candidate',
    }));
}
