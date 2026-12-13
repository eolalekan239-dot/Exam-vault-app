#!/usr/bin/env node
// How many schools have a photo: approved (live in the app), a free-licence candidate waiting for
// review, only website photos that need the school's permission, or nothing yet. Lists every school
// with nothing found, to follow up by hand.
//
//   node scripts/school-images/coverage.mjs            # reads out/candidates-*.json
//   SUPABASE_SERVICE_ROLE_KEY=… node scripts/school-images/coverage.mjs   # also reads Supabase
//
// Writes out/coverage-<date>.md and .csv, and adds the summary to a GitHub Actions run's page.
import { appendFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { loadSchools, OUT_DIR, ROOT, supabaseAdmin } from './lib/common.mjs';

const FREE_SOURCES = new Set(['wikimedia', 'openverse', 'flickr', 'mapillary', 'user']);
const LABEL = {
  approved: 'Approved (live in the app)',
  free: 'Free-licence photo waiting for review',
  permission: 'Only website photos (need permission)',
  logo: 'Crest or logo only',
  none: 'Nothing found',
  unsearched: 'Not searched yet',
};

const schools = await loadSchools();
/** school id → { approved, free, permission, logo, searched, best } */
const seen = new Map(schools.map((s) => [s.id, { approved: null, free: 0, permission: 0, logo: 0, searched: false, best: null }]));
const note = (id) => seen.get(id);

// 1. The photos that ship with the app.
const starter = JSON.parse(await readFile(path.join(ROOT, 'src/data/school-photos.json'), 'utf8'));
for (const p of starter) if (note(p.schoolId)) note(p.schoolId).approved = { source: p.source, subject: p.subject, where: 'in the app' };

// 2. Every saved run of the collector.
let runs = 0;
try {
  for (const file of (await readdir(OUT_DIR)).filter((f) => /^candidates-.*\.json$/.test(f))) {
    const run = JSON.parse(await readFile(path.join(OUT_DIR, file), 'utf8'));
    runs++;
    for (const r of run.results || []) {
      const s = note(r.school?.id);
      if (!s) continue;
      s.searched = true;
      for (const c of r.candidates || []) count(s, c);
    }
  }
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}

// 3. Supabase: approved photos and the candidates waiting there.
const supabase = supabaseAdmin();
let fromSupabase = false;
if (supabase) {
  try {
    for (const p of await pages('school_photos?select=school_id,source,subject')) {
      if (note(p.school_id)) note(p.school_id).approved = { source: p.source, subject: p.subject, where: 'Supabase' };
    }
    for (const c of await pages('school_photo_candidates?select=school_id,source,kind,status,subject,score&status=neq.rejected')) {
      const s = note(c.school_id);
      if (!s) continue;
      s.searched = true;
      count(s, c);
    }
    fromSupabase = true;
  } catch (error) {
    console.warn(`Couldn't read Supabase (${error.message}); the report uses the saved runs only.`);
  }
}

function count(s, c) {
  if (c.status === 'rejected') return;
  if (c.kind === 'logo') s.logo++;
  else if (c.source === 'official') s.permission++;
  else if (FREE_SOURCES.has(c.source)) s.free++;
  if (c.kind === 'photo' && (!s.best || (c.score ?? 0) > (s.best.score ?? 0))) s.best = { source: c.source, subject: c.subject, score: c.score };
}

async function pages(query) {
  const all = [];
  for (let offset = 0; ; offset += 1000) {
    const rows = await supabase.rest(`${query}&limit=1000&offset=${offset}`, { as: 'json' });
    all.push(...rows);
    if (rows.length < 1000) return all;
  }
}

function categoryOf(s) {
  if (s.approved) return 'approved';
  if (s.free) return 'free';
  if (s.permission) return 'permission';
  if (s.logo) return 'logo';
  return s.searched ? 'none' : 'unsearched';
}

const rows = schools.map((school) => ({ school, s: note(school.id), category: categoryOf(note(school.id)) }));
const totals = Object.fromEntries(Object.keys(LABEL).map((k) => [k, rows.filter((r) => r.category === k).length]));
const date = new Date().toISOString().slice(0, 10);
const noImage = totals.logo + totals.none + totals.unsearched;

const md = [
  `# School photo coverage, ${date}`,
  '',
  `${schools.length} schools. Read from ${runs} saved run${runs === 1 ? '' : 's'}${fromSupabase ? ' and Supabase' : ''}.`,
  '',
  '| | Schools |',
  '|---|---:|',
  `| ${LABEL.approved} | ${totals.approved} |`,
  `| ${LABEL.free} | ${totals.free} |`,
  `| ${LABEL.permission} | ${totals.permission} |`,
  `| No photo yet | ${noImage} |`,
  `| ↳ ${LABEL.logo} | ${totals.logo} |`,
  `| ↳ ${LABEL.none} | ${totals.none} |`,
  `| ↳ ${LABEL.unsearched} | ${totals.unsearched} |`,
  '',
  `## Nothing found (${totals.none}): follow up by hand`,
  '',
  totals.none
    ? rows
        .filter((r) => r.category === 'none')
        .map((r) => `- ${r.school.name} (${r.school.acronym || r.school.id}), ${[r.school.city, r.school.state].filter(Boolean).join(', ')}${r.school.baseDomain ? ` · ${r.school.baseDomain}` : ' · no website on file'}`)
        .join('\n')
    : '_None._',
  '',
  `## Only website photos (${totals.permission}): send the permission emails`,
  '',
  totals.permission ? rows.filter((r) => r.category === 'permission').map((r) => `- ${r.school.name} (${r.school.acronym || r.school.id})`).join('\n') : '_None._',
  '',
].join('\n');

const csvCell = (v) => (/[",\n]/.test(String(v ?? '')) ? `"${String(v).replace(/"/g, '""')}"` : String(v ?? ''));
const csv = [
  ['school_id', 'acronym', 'name', 'category', 'state', 'city', 'website', 'free_candidates', 'permission_candidates', 'logos', 'best_source', 'best_subject'].join(','),
  ...rows.map(({ school, s, category }) =>
    [school.id, school.acronym, school.name, category, school.state, school.city, school.baseDomain, s.free, s.permission, s.logo, s.approved?.source ?? s.best?.source, s.approved?.subject ?? s.best?.subject]
      .map(csvCell)
      .join(','),
  ),
].join('\n');

await mkdir(OUT_DIR, { recursive: true });
await writeFile(path.join(OUT_DIR, `coverage-${date}.md`), md);
await writeFile(path.join(OUT_DIR, `coverage-${date}.csv`), `${csv}\n`);
if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, `${md.split('\n## Only website photos')[0]}\n`);

console.log(md.split('\n## Nothing found')[0]);
console.log(`Saved out/coverage-${date}.md and out/coverage-${date}.csv`);
