#!/usr/bin/env node
// Optional. Copies approved school photos into your own Supabase Storage bucket ("school-photos")
// so the app doesn't depend on another site (Mapillary's image links expire, and Wikimedia slows
// down busy apps), and can write the approved list into the app as its starter set, which shows
// even before the phone has reached Supabase.
//
//   node scripts/school-images/publish.mjs            copy every approved photo not in your bucket yet
//   node scripts/school-images/publish.mjs --export   also write src/data/school-photos.json
import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';

import { http, parseArgs, ROOT, supabaseAdmin } from './lib/common.mjs';

const BUCKET = 'school-photos';
const MAX_BYTES = 5 * 1024 * 1024;
const TYPES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

const opts = parseArgs();
const sb = supabaseAdmin();
if (!sb) {
  console.error('publish.mjs needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the environment (never in the app).');
  process.exit(1);
}

// The bucket: anyone can read it, only this script (the service role) writes to it.
try {
  await sb.storage(`bucket/${BUCKET}`, { as: 'json', retries: 0 });
} catch (error) {
  if (error.status !== 400 && error.status !== 404) throw error;
  await sb.storage('bucket', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: BUCKET, name: BUCKET, public: true, file_size_limit: MAX_BYTES, allowed_mime_types: Object.keys(TYPES) }),
  });
  console.log(`Created the public "${BUCKET}" bucket.`);
}

const own = `${sb.base}/storage/v1/object/public/${BUCKET}/`;
const rows = await sb.rest('school_photos?select=school_id,url&order=school_id', { as: 'json' });
let copied = 0;
for (const row of rows) {
  if (row.url.startsWith(own)) continue;
  try {
    const res = await http(row.url, { timeout: 60_000 });
    const type = (res.headers.get('content-type') || '').split(';')[0].trim();
    if (!TYPES[type]) throw new Error(`not a JPEG, PNG or WebP image (${type || 'no type'})`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length > MAX_BYTES) throw new Error('over 5 MB');
    const name = `${row.school_id}/${createHash('sha1').update(row.url).digest('hex').slice(0, 16)}.${TYPES[type]}`;
    await sb.storage(`object/${BUCKET}/${name}`, {
      method: 'POST',
      body: bytes,
      headers: { 'Content-Type': type, 'x-upsert': 'true', 'cache-control': 'max-age=31536000' },
    });
    // The credit and the link to the original page stay as they are.
    await sb.rest(`school_photos?school_id=eq.${encodeURIComponent(row.school_id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ url: own + name }),
      headers: { Prefer: 'return=minimal' },
    });
    copied++;
    console.log(`Copied ${row.school_id}`);
  } catch (error) {
    console.warn(`${row.school_id}: not copied (${error.message})`);
  }
}
console.log(`${copied} photo${copied === 1 ? '' : 's'} copied; ${rows.length - copied} already in your bucket or skipped.`);

if (opts.export) {
  const columns = 'school_id,url,width,height,blurhash,subject,title,author,licence,licence_url,source,source_link,permission_granted_by,permission_date';
  const list = (await sb.rest(`school_photos?select=${columns}&order=school_id`, { as: 'json' })).map((r) => ({
    schoolId: r.school_id,
    url: r.url,
    ...(r.width ? { width: r.width } : {}),
    ...(r.height ? { height: r.height } : {}),
    ...(r.blurhash ? { blurhash: r.blurhash } : {}),
    ...(r.subject ? { subject: r.subject } : {}),
    ...(r.title ? { title: r.title } : {}),
    author: r.author,
    licence: r.licence,
    ...(r.licence_url ? { licenceUrl: r.licence_url } : {}),
    source: r.source,
    ...(r.source_link ? { sourceLink: r.source_link } : {}),
    ...(r.permission_granted_by && r.permission_date ? { permission: { grantedBy: r.permission_granted_by, date: r.permission_date } } : {}),
  }));
  const target = path.join(ROOT, 'src/data/school-photos.json');
  await writeFile(target, `${JSON.stringify(list, null, 2)}\n`);
  console.log(`Wrote ${list.length} photos to ${path.relative(process.cwd(), target)}. Commit it so the next app update ships them.`);
}
