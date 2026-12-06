/**
 * Instant, typo-tolerant school search for the School Hub and school pickers.
 *
 * Every query word must match the school somewhere: its acronym (UNILAG, FUTA), a word of
 * its name or a former name, its town or state, or what kind of school it is ("poly",
 * "federal"). A one-letter slip in a longer word still matches ("covenent", "polytecnic").
 * The best matches come first: an exact acronym, then name words, then places.
 */
import { INSTITUTIONS, type CategoryFilter, type Institution } from '@/data/institutions';

type Entry = {
  school: Institution;
  /** Acronym without spaces or dashes: "polyibadan", "aefunai". */
  acronym: string;
  /** First part of the school's domain: "fulokoja" for fulokoja.edu.ng. */
  domain: string;
  name: string;
  words: string[];
  aliasWords: string[];
  aliasAcronyms: string[];
  /** Town, state, ownership and kind of school. */
  meta: string[];
};

const STOP_WORDS = new Set(['of', 'the', 'and', 'in', 'at', 'for']);

const CATEGORY_WORDS: Record<Institution['category'], string[]> = {
  University: ['university', 'uni', 'varsity'],
  Polytechnic: ['polytechnic', 'poly', 'monotechnic', 'technology', 'tech'],
  'College of Education': ['college', 'education', 'coe', 'coed', 'fce'],
};

export function normalizeText(text: string) {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’`.]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const split = (text: string) => normalizeText(text).split(' ').filter(Boolean);

const INDEX: Entry[] = INSTITUTIONS.map((school) => {
  const aliases = school.aliases ?? [];
  return {
    school,
    acronym: normalizeText(school.acronym).replace(/ /g, ''),
    domain: school.baseDomain.split('.')[0].replace(/[^a-z0-9]/g, ''),
    name: normalizeText(school.name),
    words: split(school.name),
    aliasWords: aliases.flatMap(split),
    // Former acronyms like AOCOED, TASUED or LASPOTECH.
    aliasAcronyms: aliases.filter((a) => /^[A-Z][A-Z0-9-]{1,11}$/.test(a)).map((a) => normalizeText(a).replace(/ /g, '')),
    meta: [
      ...split(school.city ?? ''),
      ...split(school.state),
      ...(school.state === 'FCT' ? ['abuja'] : []),
      school.ownership.toLowerCase(),
      ...CATEGORY_WORDS[school.category],
    ],
  };
});

/** Levenshtein distance, giving up once it passes `max`. */
function within(a: string, b: string, max: number) {
  if (Math.abs(a.length - b.length) > max) return false;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const value = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + cost);
      row.push(value);
      if (value < best) best = value;
    }
    if (best > max) return false;
    prev = row;
  }
  return prev[b.length] <= max;
}

/** Scores at or below this come from a typo or a match in the middle of a word. */
const LOOSE = 12;

function scoreWord(entry: Entry, token: string): number {
  if (entry.acronym === token) return 100;
  if (entry.aliasAcronyms.includes(token)) return 90;
  if (entry.domain && entry.domain === token) return 80;
  let best = 0;
  if (token.length >= 2 && entry.acronym.startsWith(token)) best = 70;
  if (token.length >= 4 && entry.domain.startsWith(token)) best = Math.max(best, 50);
  for (const word of entry.words) {
    if (word === token) return Math.max(best, 60);
    if (word.startsWith(token)) best = Math.max(best, 45);
  }
  for (const word of entry.aliasWords) {
    if (word === token) best = Math.max(best, 40);
    else if (word.startsWith(token)) best = Math.max(best, 32);
  }
  for (const word of entry.meta) {
    if (word === token) best = Math.max(best, 25);
    else if (token.length >= 3 && word.startsWith(token)) best = Math.max(best, 15);
  }
  if (best) return best;
  if (token.length >= 3 && entry.name.includes(token)) return LOOSE;
  if (token.length >= 4) {
    const max = token.length >= 8 ? 2 : 1;
    if (entry.acronym.length >= 4 && within(token, entry.acronym, 1)) return LOOSE;
    for (const word of entry.words) {
      if (word.length >= 4 && within(token, word, max)) return LOOSE - 2;
    }
    for (const word of entry.meta) {
      if (word.length >= 4 && within(token, word, 1)) return LOOSE - 4;
    }
  }
  return 0;
}

/**
 * Schools matching `query` within `category`, best first. An empty query gives the
 * whole list in its usual order (universities, polytechnics, colleges; federal first).
 */
export function searchSchools(query: string, category: CategoryFilter = 'all'): Institution[] {
  const pool = category === 'all' ? INDEX : INDEX.filter((e) => e.school.category === category);
  const phrase = normalizeText(query);
  if (!phrase) return pool.map((e) => e.school);
  const tokens = phrase.split(' ').filter((t) => !STOP_WORDS.has(t));
  if (!tokens.length) return pool.map((e) => e.school);
  const joined = phrase.replace(/ /g, '');

  const rows: { entry: Entry; scores: number[]; order: number }[] = [];
  // Typo matches only count for a word that matches no school properly, so "auchi"
  // finds Auchi Polytechnic and not every school in Bauchi.
  const exact = tokens.map(() => false);
  pool.forEach((entry, order) => {
    const scores: number[] = [];
    for (let i = 0; i < tokens.length; i++) {
      const s = scoreWord(entry, tokens[i]);
      if (!s) return;
      if (s > LOOSE) exact[i] = true;
      scores.push(s);
    }
    rows.push({ entry, scores, order });
  });

  const hits: { school: Institution; score: number; order: number }[] = [];
  for (const { entry, scores, order } of rows) {
    if (scores.some((s, i) => s <= LOOSE && exact[i])) continue;
    let score = scores.reduce((sum, s) => sum + s, 0);
    if (tokens.length > 1 && entry.acronym === joined) score += 60; // "poly ibadan", "fce t akoka"
    if (entry.name.startsWith(phrase)) score += 40;
    else if (phrase.length >= 4 && entry.name.includes(phrase)) score += 20;
    hits.push({ school: entry.school, score, order });
  }
  hits.sort((a, b) => b.score - a.score || a.order - b.order);
  return hits.map((h) => h.school);
}
