#!/usr/bin/env node
// For each school whose only photos are on its own website, writes a short email asking the
// school's press, ICT or registry office for permission to use one campus photo in School Vault,
// with credit. Nothing is sent: an admin reads, edits and sends each one.
//
//   node scripts/school-images/permission-emails.mjs [--in out/candidates-2026-12-14.json] [--from "Your name"]
//
// When a school says yes, approve its photo in the app with "Approve with permission" and note
// who gave permission and when (it is stored with the photo and shown in its credit).
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { OUT_DIR, parseArgs } from './lib/common.mjs';

const opts = parseArgs();

async function latestCandidates() {
  if (typeof opts.in === 'string') return path.resolve(opts.in);
  const files = (await readdir(OUT_DIR).catch(() => [])).filter((f) => /^candidates-.*\.json$/.test(f)).sort();
  if (!files.length) throw new Error('No candidates file yet: run collect.mjs first.');
  return path.join(OUT_DIR, files.at(-1));
}

const csv = (values) => values.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',');

const file = await latestCandidates();
const { results } = JSON.parse(await readFile(file, 'utf8'));
const sender = typeof opts.from === 'string' ? opts.from : '[Your name]';
const dir = path.join(OUT_DIR, 'permission-requests');
await mkdir(dir, { recursive: true });

const index = [csv(['school_id', 'school', 'to', 'photo', 'page'])];
let written = 0;
for (const { school, contacts, candidates } of results) {
  const photos = candidates.filter((c) => c.kind === 'photo');
  // Only schools with nothing free to use, and at least one photo on their own site.
  if (!photos.length || photos.some((c) => c.source !== 'official')) continue;
  const best = photos[0];
  const to = contacts.length ? contacts.join(', ') : `(find the press, ICT or registry email on ${school.website || 'the school website'})`;
  const body = `To: ${to}
Subject: Permission to show a photo of ${school.name} in the School Vault app

Dear Sir/Madam,

I work on School Vault, a study app for Nigerian students. Each school in the app has a small card
with its name and links to its official portal, news and website. We would like to show one photo
of your campus on ${school.acronym || school.name}'s card, so students recognise their school.

The photo we would like to use is on your website:
  ${best.url}
  (from ${best.source_link})

We would credit it as "Photo: ${school.name}".
It would not be sold, edited beyond cropping, or used for anything else, and we will remove it at
once if you ask. If you would prefer a different photo, please feel free to send one.

May we have your permission to use it? A short reply to this email is enough.

Thank you,
${sender}
School Vault
`;
  await writeFile(path.join(dir, `${school.id}.txt`), body);
  index.push(csv([school.id, school.name, contacts.join(' '), best.url, best.source_link]));
  written++;
}

await writeFile(path.join(dir, 'index.csv'), `${index.join('\n')}\n`);
console.log(`Wrote ${written} permission request${written === 1 ? '' : 's'} to ${path.relative(process.cwd(), dir)} (from ${path.basename(file)}).`);
console.log('Read and edit each one before you send it. Once a school says yes, approve its photo in the app with "Approve with permission".');
