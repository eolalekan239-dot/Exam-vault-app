#!/usr/bin/env node
// Collects candidate photos of each school's gate, main building or landmark, with the source,
// author, licence and link of every one, for an admin to review in the app (Settings → Review
// school photos). Nothing here is shown to students until an admin approves it.
//
//   node scripts/school-images/collect.mjs --schools ui,unilag
//   node scripts/school-images/collect.mjs --category university --limit 25 --upload
//
// Sources, in order of preference: wikimedia, openverse, flickr, mapillary, official, user.
// See README.md for the keys each one needs and what it never does.
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { loadSchools, OUT_DIR, parseArgs, pickSchools, rank, sleep, supabaseAdmin, toRow } from './lib/common.mjs';
import { flickr, mapillary, openverse } from './lib/creative-commons.mjs';
import { official, user } from './lib/official.mjs';
import { wikimedia } from './lib/wikimedia.mjs';

const SOURCES = { wikimedia, openverse, flickr, mapillary, official, user };
const ORDER = Object.keys(SOURCES);
/** At most this many candidates of each source per school, best first. */
const PER_SOURCE = 8;

const opts = parseArgs();
if (opts.help || (!opts.schools && !opts.category && !opts.limit && !opts.all)) {
  console.log(`Usage: node scripts/school-images/collect.mjs [--schools ui,unilag | --category university | --all] [--limit N] [--offset N]
       [--sources ${ORDER.join(',')}] [--upload] [--out file.json]
Keys (environment): COLLECTOR_CONTACT, FLICKR_API_KEY, MAPILLARY_TOKEN, OPENVERSE_TOKEN,
SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (for --upload and student suggestions).`);
  process.exit(opts.help ? 0 : 1);
}

const sources = typeof opts.sources === 'string' ? opts.sources.split(',').map((s) => s.trim()).filter((s) => SOURCES[s]) : ORDER;
const supabase = supabaseAdmin();
if (opts.upload && !supabase) {
  console.error('--upload needs SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the environment (never in the app).');
  process.exit(1);
}
if (!process.env.COLLECTOR_CONTACT) {
  console.warn('Tip: set COLLECTOR_CONTACT to your email or website. Wikimedia slows down tools that give no contact.\n');
}

const schools = pickSchools(await loadSchools(), opts);
const results = [];
const skipped = new Map();

for (const [i, school] of schools.entries()) {
  const ctx = { supabase };
  const found = [];
  const notes = [];
  for (const source of sources) {
    try {
      const got = await SOURCES[source](school, ctx);
      if (Array.isArray(got)) {
        if (source === 'wikimedia') {
          ctx.commonsFiles = new Set(got.map((c) => decodeURIComponent((c.source_link || '').split('File:')[1] || '').replace(/_/g, ' ')));
        }
        found.push(
          ...got
            .map(rank)
            .sort((a, b) => b.score - a.score)
            .slice(0, PER_SOURCE),
        );
      } else if (got?.skipped) {
        skipped.set(`${source}: ${got.skipped}`, (skipped.get(`${source}: ${got.skipped}`) || 0) + 1);
      }
    } catch (error) {
      notes.push(`${source}: ${error.message}`);
    }
    await sleep(400);
  }
  // One entry per image, best first.
  const unique = [...new Map(found.map((c) => [c.url, c])).values()].sort((a, b) => b.score - a.score);
  results.push({
    school: { id: school.id, name: school.name, acronym: school.acronym, website: ctx.website || (school.baseDomain ? `https://${school.baseDomain}` : null) },
    contacts: ctx.contacts || [],
    candidates: unique,
    notes,
  });
  const best = unique.find((c) => c.kind === 'photo');
  console.log(
    `${String(i + 1).padStart(3)}/${schools.length} ${(school.acronym || school.id).padEnd(12)} ${String(unique.filter((c) => c.kind === 'photo').length).padStart(2)} photos` +
      (best ? `, best: ${best.source} "${(best.title || '').slice(0, 50)}" (${best.score})` : '') +
      (notes.length ? `  [${notes.join('; ')}]` : ''),
  );
}

await mkdir(OUT_DIR, { recursive: true });
const file = typeof opts.out === 'string' ? path.resolve(opts.out) : path.join(OUT_DIR, `candidates-${new Date().toISOString().slice(0, 10)}.json`);
await writeFile(file, JSON.stringify({ collectedAt: new Date().toISOString(), sources, results }, null, 2));
console.log(`\nSaved ${results.reduce((n, r) => n + r.candidates.length, 0)} candidates for ${results.length} schools to ${path.relative(process.cwd(), file)}`);
for (const [why, count] of skipped) console.log(`Skipped ${why} (${count} school${count === 1 ? '' : 's'})`);

if (opts.upload) {
  // Students' own suggestions are in Supabase already; everything else goes in as a candidate.
  const rows = results.flatMap((r) => r.candidates.filter((c) => !c.stored).map(toRow));
  let sent = 0;
  for (let i = 0; i < rows.length; i += 200) {
    const chunk = rows.slice(i, i + 200);
    await supabase.rest('school_photo_candidates?on_conflict=school_id,url', {
      method: 'POST',
      body: JSON.stringify(chunk),
      headers: { Prefer: 'resolution=ignore-duplicates,return=minimal' },
    });
    sent += chunk.length;
  }
  console.log(`Sent ${sent} candidates to Supabase (ones already there were left as they are). Review them in the app: Settings → Review school photos.`);
}
