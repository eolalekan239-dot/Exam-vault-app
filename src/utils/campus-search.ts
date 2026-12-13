/**
 * Campus map search for students who don't know a place's exact name.
 *
 * - Questions work: "where can I eat" looks for "eat".
 * - Related words: "eat" also finds the cafeteria and the buka, "print" the business centre.
 * - Short forms: "csc" finds Computer Science, "vc" the Vice-Chancellor's office.
 * - Spelling slips: "libary" finds the library.
 * - Before anything is typed, the map suggests places for the student's workspace and
 *   department, and lists the ones they look for most.
 *
 * All of it runs on the phone, without the network. SchoolVault AI (services/campusAi) is on
 * top, for longer descriptions.
 */
import type { CampusCategory, CampusSearchCount, Workspace } from '@/store/types';
import { fold, folded, matchScore, type Destination, type SearchResult } from '@/utils/campus-places';
import { distanceMeters, type GeoPoint } from '@/utils/geo';

/** Words that say nothing about the place: "where is the", "I want to find". */
const STOP_WORDS = new Set(
  (
    'where wheres whr which what whats how is are am was the a an to into from in on at of for and or i im me my mine we our ' +
    'can could do does did should would will want wanna need needs get go going goes find show take bring tell see near nearest ' +
    'closest nearby around close here there this that these those place places spot somewhere anywhere some any please pls ' +
    'abeg biko jor dey wan wey fit na abi sef o oo make dem una which one ones with by best good main way inside within campus school'
  ).split(' '),
);

/**
 * What students ask for, and the words in the names and kinds of the places that answer it:
 * "eat" finds the cafeteria and the buka. One way only, so "mosque" doesn't find a chapel,
 * while "pray" finds both. `asks` are single words; `finds` may be phrases.
 */
const ANSWERS: { asks: string; finds: string }[] = [
  { asks: 'eat eating food foods hungry chop chops lunch breakfast dinner meal meals snack snacks buka canteen cafeteria cafe restaurant eatery', finds: 'cafeteria, canteen, restaurant, eatery, food, buka, kitchen, refectory, cafe, dining, bakery, grill' },
  { asks: 'drink drinks juice', finds: 'cafeteria, canteen, restaurant, cafe, eatery, bar, drinks' },
  { asks: 'sick sickness ill illness injury injured hurt doctor nurse clinic hospital health medical sickbay', finds: 'clinic, hospital, health, medical, sick bay, sickbay, infirmary' },
  { asks: 'drug drugs medicine medicines pharmacy chemist', finds: 'pharmacy, chemist, drug' },
  { asks: 'print printing printer photocopy photocopying copy copies scan scanning typing laminate laminating binding cyber', finds: 'business centre, business center, printing, photocopy, cyber' },
  { asks: 'bank banks banking money cash withdraw withdrawal deposit atm atms pos transfer', finds: 'bank, atm, microfinance' },
  { asks: 'fees fee tuition pay paying payment payments bursary bursar remita receipt accounts', finds: 'bursary, bursar, accounts, finance' },
  { asks: 'admission admissions', finds: 'admission, admissions, academic affairs' },
  { asks: 'transcript transcripts records registry registrar certificate certificates', finds: 'registry, registrar, records, academic affairs' },
  { asks: 'admin administration management', finds: 'senate, administration, admin, registry' },
  { asks: 'pray prayer prayers worship religious religion', finds: 'mosque, masjid, church, chapel, cathedral, worship, fellowship, islamic' },
  { asks: 'mosque masjid jumat jummah muslim muslims islamic', finds: 'mosque, masjid, islamic, muslim' },
  { asks: 'church chapel mass fellowship christian christians', finds: 'church, chapel, cathedral, fellowship, parish' },
  { asks: 'sport sports gym fitness exercise workout football soccer basketball tennis volleyball swim swimming pool jog jogging athletics', finds: 'sports, sport, stadium, field, pitch, gym, gymnasium, court, pool, swimming' },
  { asks: 'read reading study studying books quiet', finds: 'library, reading room, e library' },
  { asks: 'library libraries lib', finds: 'library' },
  { asks: 'exam exams examination examinations test tests venue', finds: 'exam, examination, cbt, auditorium, lecture theatre, multipurpose hall' },
  { asks: 'lecture lectures class classes classroom classrooms', finds: 'lecture theatre, lecture theater, lecture hall, lecture room, classroom, auditorium' },
  { asks: 'cbt utme jamb screening', finds: 'cbt, ict, computer centre, computer center, e learning' },
  { asks: 'computer computers internet wifi ict network elearning digital', finds: 'ict, computer, internet, e learning, information technology' },
  { asks: 'hostel hostels residence accommodation lodge lodging dorm dormitory sleep stay bedspace', finds: 'hostel, residence, lodge, dormitory, accommodation, quarters' },
  { asks: 'bus buses shuttle keke taxi cab okada transport ride', finds: 'bus, shuttle, motor park, terminal' },
  { asks: 'parking park car cars', finds: 'parking, car park' },
  { asks: 'gate gates entrance exit', finds: 'gate, entrance' },
  { asks: 'security police guard guards safety emergency', finds: 'security, police' },
  { asks: 'fire', finds: 'fire station, fire service' },
  { asks: 'shop shops shopping market mall store stores buy supermarket provisions', finds: 'shop, shopping, market, mall, store, supermarket' },
  { asks: 'book books bookshop bookstore stationery textbook textbooks', finds: 'bookshop, bookstore, stationery' },
  { asks: 'convocation ceremony event events arena conference matriculation', finds: 'auditorium, arena, square, amphitheatre, amphi, conference, multipurpose hall' },
  { asks: 'guest guests visitor visitors hotel', finds: 'guest house, hotel, lodge' },
  { asks: 'sug union', finds: 'student union, students union, sug, student centre' },
  { asks: 'lab labs laboratory laboratories practical practicals experiment', finds: 'laboratory, lab, workshop' },
  { asks: 'fuel petrol filling', finds: 'filling station, fuel station, fueling, filling' },
  { asks: 'relax hangout chill garden', finds: 'garden, park' },
];

const ANSWER_LIST = ANSWERS.map(({ asks, finds }) => ({ asks: asks.split(' '), finds: finds.split(', ') }));

/** Every word students ask with: a misspelt one ("hospitl") is read as the nearest of these. */
const ASK_WORDS = [...new Set(ANSWER_LIST.flatMap((a) => a.asks))].filter((w) => w.length >= 4);

/** Short forms students type for courses and offices that aren't the start of the full name. */
const SHORT_FORMS: Record<string, string[]> = {
  csc: ['computer science'],
  cs: ['computer science'],
  cos: ['computer science'],
  compsci: ['computer science'],
  bch: ['biochemistry'],
  mcb: ['microbiology'],
  mth: ['mathematics'],
  maths: ['mathematics'],
  stats: ['statistics'],
  chm: ['chemistry'],
  phy: ['physics'],
  eng: ['engineering', 'english'],
  engr: ['engineering'],
  engg: ['engineering'],
  eee: ['electrical'],
  vet: ['veterinary'],
  nurs: ['nursing'],
  acct: ['accounting'],
  acc: ['accounting'],
  mgt: ['management'],
  mgmt: ['management'],
  bba: ['business administration'],
  econs: ['economics'],
  eco: ['economics'],
  masscom: ['mass communication'],
  mac: ['mass communication'],
  polsci: ['political science'],
  pls: ['political science'],
  psy: ['psychology'],
  envt: ['environmental'],
  vc: ['vice chancellor'],
  dvc: ['deputy vice chancellor'],
  sub: ['student union', 'students union'],
  lt: ['lecture theatre', 'lecture theater'],
  pg: ['postgraduate'],
  spgs: ['postgraduate'],
  dsa: ['student affairs'],
  hq: ['headquarters'],
};

/** The words of a search that say something about the place. */
export function searchWords(query: string) {
  const words = fold(query).split(' ').filter(Boolean);
  const meaningful = words.filter((w) => !STOP_WORDS.has(w));
  return meaningful.length ? meaningful : words;
}

/** Edits (a letter added, dropped, changed or two swapped) between two words, stopping above `max`. */
export function spellingDistance(a: string, b: string, max: number) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let previous2: number[] = [];
  let previous = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let value = Math.min(previous[j] + 1, row[j - 1] + 1, previous[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) value = Math.min(value, previous2[j - 2] + 1);
      row.push(value);
      best = Math.min(best, value);
    }
    if (best > max) return max + 1;
    previous2 = previous;
    previous = row;
  }
  return previous[b.length];
}

/** How many slips a word may have: none in short words, one in most, two in long ones. */
const slipsAllowed = (word: string) => (word.length >= 8 ? 2 : word.length >= 4 ? 1 : 0);

/** The words of a list that a misspelt word is close to: "libary" → library. */
function closeTo(word: string, words: Iterable<string>) {
  const slips = slipsAllowed(word);
  const out: string[] = [];
  if (!slips) return out;
  for (const t of words) {
    if (t.length < 4 || t === word) continue;
    // The whole word, or the start of a longer one still being typed ("enginee" for engineering).
    if (spellingDistance(word, t, slips) <= slips) out.push(t);
    else if (word.length >= 5 && t.length > word.length + 1 && spellingDistance(word, t.slice(0, word.length), 1) <= 1) out.push(t);
  }
  return out;
}

/** Whether a search word asks for what an answer's word does: the same word, its start, or a longer form. */
function asksFor(word: string, ask: string) {
  return ask === word || (word.length >= 4 && ask.startsWith(word)) || (ask.length >= 3 && word.startsWith(ask) && word.length - ask.length <= 3);
}

/** Whether a phrase ("business centre") or a word ("canteen", or its start) is in folded text. */
function holds(text: string, tokens: string[], phrase: string) {
  return phrase.includes(' ') ? ` ${text} `.includes(` ${phrase} `) : tokens.some((t) => t.startsWith(phrase));
}

/** Every word of the search starts a word of the text: "main lib" matches "Main Library". */
function allStart(words: string[], tokens: string[]) {
  return words.every((w) => tokens.some((t) => t.startsWith(w)));
}

/**
 * One place's searchable text, as text and as words: its names, what it is with the words for
 * that ("food cafeteria canteen"), just what it is ("food"), and its kind, category and note.
 */
type Entry = {
  destination: Destination;
  name: string;
  nameTokens: string[];
  kind: string;
  kindTokens: string[];
  label: string;
  labelTokens: string[];
  about: string;
  aboutTokens: string[];
};

/** A map's places, ready to search, and every word in their names and kinds. */
type Index = { entries: Entry[]; vocabulary: Set<string>; everyWord: string[] };

/** The index of each list of places, made once: the map's list changes only when its data does. */
const indexCache = new WeakMap<Destination[], Index>();

function indexOf(destinations: Destination[]): Index {
  let index = indexCache.get(destinations);
  if (!index) {
    const vocabulary = new Set<string>();
    const all = new Set<string>();
    const entries = destinations.map((destination) => {
      const f = folded(destination);
      const name = [f.name, ...f.others.map((o) => o.text)].join(' ');
      const label = fold(destination.kind);
      const entry: Entry = {
        destination,
        name,
        nameTokens: name.split(' '),
        kind: f.kind,
        kindTokens: f.kind.split(' '),
        label,
        labelTokens: label.split(' '),
        about: f.about,
        aboutTokens: f.about.split(' '),
      };
      for (const t of [...entry.nameTokens, ...entry.kindTokens]) vocabulary.add(t);
      for (const t of entry.aboutTokens) all.add(t);
      return entry;
    });
    for (const t of vocabulary) all.add(t);
    index = { entries, vocabulary, everyWord: [...all] };
    indexCache.set(destinations, index);
  }
  return index;
}

type How = 'name' | 'short' | 'spelling' | 'kind' | 'kindSpelling' | 'related' | 'category';

/** How much a word matched this way counts: names most, then kinds, then related words. */
const SCORE: Record<How, number> = { name: 52, short: 52, spelling: 48, kind: 34, kindSpelling: 30, related: 26, category: 24 };

/** How one search word can match, worked out once per search, not once per place. */
type WordPlan = {
  word: string;
  short: string[];
  /** Words on the map it may be a misspelling of (none when the word is on the map as typed). */
  spellings: Set<string>;
  /** The words of places that answer it ("cafeteria" for "eat"), its misspellings' answers included. */
  answers: string[];
};

function planWord(word: string, index: Index): WordPlan {
  const onMap = index.everyWord.some((t) => t.startsWith(word));
  const spellings = new Set(onMap ? [] : closeTo(word, index.vocabulary));
  // A misspelt question word ("hospitl") asks what the word it's close to does.
  const askedAs = [word, ...(onMap || ANSWER_LIST.some((a) => a.asks.some((ask) => asksFor(word, ask))) ? [] : closeTo(word, ASK_WORDS))];
  const answers = [...new Set(ANSWER_LIST.filter((a) => a.asks.some((ask) => askedAs.some((w) => asksFor(w, ask)))).flatMap((a) => a.finds))].filter((f) => f !== word);
  return { word, short: SHORT_FORMS[word] ?? [], spellings, answers };
}

type Found = { word: string; how: How; note?: string };

function matchWord(plan: WordPlan, e: Entry): Found | null {
  const { word } = plan;
  if (holds(e.name, e.nameTokens, word)) return { word, how: 'name' };
  const short = plan.short.find((full) => holds(e.name, e.nameTokens, full));
  if (short) return { word, how: 'short', note: short };
  if (holds(e.kind, e.kindTokens, word)) return { word, how: 'kind' };
  if (plan.spellings.size) {
    const spelt = e.nameTokens.find((t) => plan.spellings.has(t));
    if (spelt) return { word, how: 'spelling', note: spelt };
    const kind = e.kindTokens.find((t) => plan.spellings.has(t));
    if (kind) return { word, how: 'kindSpelling', note: kind };
  }
  // Related words count in its names and in what it is, not in the words for its kind: "hostel"
  // finds a lodge, but not a guest house that guests may "lodge" in.
  if (plan.answers.some((a) => holds(e.name, e.nameTokens, a) || holds(e.label, e.labelTokens, a))) return { word, how: 'related' };
  if (holds(e.about, e.aboutTokens, word)) return { word, how: 'category' };
  return null;
}

function whyFound(found: Found[]) {
  const spelling = found.find((m) => m.how === 'spelling' || m.how === 'kindSpelling');
  if (spelling) return `Close spelling of “${spelling.word}”`;
  const short = found.find((m) => m.how === 'short');
  if (short?.note) return `“${short.word.toUpperCase()}” means ${short.note}`;
  const related = found.filter((m) => m.how === 'related').map((m) => `“${m.word}”`);
  return related.length ? `Related to ${related.join(' and ')}` : undefined;
}

/** `partial`: it matched only some of the words. */
export type Scored = { destination: Destination; score: number; why?: string; partial?: boolean };

/**
 * Every place that matches the search, with a score (names count most, then kinds, then
 * related words) and, for a place found by a related word, short form or near spelling, why.
 */
export function scoreDestinations(query: string, destinations: Destination[], category: CampusCategory | 'all' = 'all'): Scored[] {
  const words = searchWords(query);
  if (!words.length) return [];
  const asked = words.join(' ');
  const plain = fold(query) !== asked;
  const index = indexOf(destinations);
  let plans: WordPlan[] | null = null;
  const out: Scored[] = [];
  for (const e of index.entries) {
    const { destination } = e;
    if (category !== 'all' && destination.category !== category) continue;
    const bonus = destination.saved ? 8 : 0;
    // Its name or other names, as matched before (a question's own words left out: "where is the senate").
    const named = Math.max(matchScore(destination, query), plain ? matchScore(destination, asked) : 0);
    if (named >= 45) {
      out.push({ destination, score: named });
      continue;
    }
    // What it is: "eatery" for "eat". A "Hall" may be a hostel or a lecture hall: it comes after known hostels.
    if (allStart(words, e.kindTokens)) {
      out.push({ destination, score: (destination.kind === 'Hall' && /\b(hostel|residence)/.test(asked) ? 15 : SCORE.kind) + bonus });
      continue;
    }
    if (allStart(words, e.aboutTokens)) {
      out.push({ destination, score: SCORE.category + bonus });
      continue;
    }
    // Word by word: related words, short forms, spelling slips.
    plans ??= words.map((w) => planWord(w, index));
    const found: Found[] = [];
    for (const plan of plans) {
      const match = matchWord(plan, e);
      if (match) found.push(match);
    }
    if (!found.length) continue;
    // Every word, or most of a longer description. Of two words, one is enough if it's in the
    // place's name or kind ("engineering lab" shows the Faculty of Engineering), ranked lower.
    const whole = found.length === words.length;
    if (!whole) {
      if (words.length >= 3 ? found.length < Math.ceil(words.length * 0.6) : found.every((m) => SCORE[m.how] < SCORE.kindSpelling)) continue;
    }
    const weakest = Math.min(...found.map((m) => SCORE[m.how]));
    const score = Math.round(weakest * (whole ? 1 : words.length >= 3 ? 0.75 : 0.6)) + bonus;
    out.push({ destination, score, why: whyFound(found), ...(whole ? null : { partial: true }) });
  }
  // A place named as asked ("senate building") leaves out places that match only part of it.
  return out.some((s) => s.score >= NAMED_MATCH) ? out.filter((s) => !s.partial) : out;
}

/**
 * The matches in order, with how far each is: best first; among equally good matches (within
 * 10 points) the nearest first, then by name.
 */
export function rankResults(scored: Scored[], near: GeoPoint | null, limit = 40): SearchResult[] {
  const band = (score: number) => Math.floor(score / 10);
  return scored
    .map((s) => ({ ...s, meters: near ? distanceMeters(near, s.destination) : null }))
    .sort(
      (a, b) =>
        band(b.score) - band(a.score) ||
        (a.meters !== null && b.meters !== null ? a.meters - b.meters : 0) ||
        b.score - a.score ||
        a.destination.name.localeCompare(b.destination.name),
    )
    .slice(0, limit);
}

/** The whole search: matches by name, kind, related words, short forms and spelling, best first. */
export function smartSearch(
  query: string,
  destinations: Destination[],
  options: { near?: GeoPoint | null; category?: CampusCategory | 'all'; limit?: number } = {},
): SearchResult[] {
  return rankResults(scoreDestinations(query, destinations, options.category), options.near ?? null, options.limit);
}

/** A search this good finds the place by its name; below it, the place was found another way. */
export const NAMED_MATCH = 55;

/**
 * Whether SchoolVault AI should also look, without being asked: when nothing on the map is
 * named like the search ("where can I print"), or for a longer description that no name
 * matches closely ("quiet place to read near engineering").
 */
export function wantsAi(query: string, results: SearchResult[]) {
  if (fold(query).replace(/ /g, '').length < 3) return false;
  const top = results[0]?.score ?? 0;
  const best = Math.max(top, ...results.slice(0, 5).map((r) => r.score));
  if (best < NAMED_MATCH) return true;
  return searchWords(query).length >= 3 && best < 85;
}

/* ------------------------------------------------------------ before anything is typed */

/** Something students look for, the searches that find it (best first), and the kind of place. */
type Need = { why: string; queries: string[]; category?: CampusCategory };

const LIBRARY: Need = { why: 'Library', queries: ['library'], category: 'library' };
const LECTURES: Need = { why: 'Lectures and exams', queries: ['lecture theatre', 'auditorium', 'exam hall'], category: 'exam' };
const CBT: Need = { why: 'CBT and ICT', queries: ['cbt', 'ict', 'computer centre'], category: 'exam' };
const FOOD: Need = { why: 'Food', queries: ['cafeteria', 'food', 'restaurant', 'canteen'] };
const HEALTH: Need = { why: 'Health', queries: ['health centre', 'medical centre', 'clinic', 'hospital'] };
const BANKS: Need = { why: 'Banks and ATMs', queries: ['bank', 'atm'] };
const FEES: Need = { why: 'School fees', queries: ['bursary'] };
const ADMIN: Need = { why: 'Senate and admin', queries: ['senate', 'registry', 'administration'] };
const HOSTELS: Need = { why: 'Hostels', queries: ['hostel'], category: 'hostel' };

/** What students look for first, by workspace, in order. */
const NEEDS: Record<Workspace, Need[]> = {
  applicant: [{ why: 'Admissions', queries: ['admissions', 'admission'] }, { ...CBT, why: 'Post-UTME and CBT' }, ADMIN, BANKS, LIBRARY, FOOD, HEALTH, { why: 'Gate', queries: ['main gate', 'gate'] }],
  undergraduate: [LIBRARY, LECTURES, CBT, FOOD, HEALTH, BANKS, FEES, HOSTELS, ADMIN],
  postgraduate: [{ why: 'Postgraduate school', queries: ['postgraduate'] }, LIBRARY, CBT, ADMIN, FEES, FOOD, HEALTH, BANKS],
  lecturer: [ADMIN, LIBRARY, { ...LECTURES, why: 'Lecture theatres' }, CBT, { why: 'Staff', queries: ['staff club', 'staff'] }, BANKS, HEALTH, FOOD],
};

/** The best place on the map for one need, if there is one: the nearest of the best matches. */
function bestFor(need: Need, destinations: Destination[], near: GeoPoint | null): SearchResult | undefined {
  for (const query of need.queries) {
    const scored = scoreDestinations(query, destinations, need.category ?? 'all').filter((s) => s.score >= SCORE.kind && !s.why);
    const top = rankResults(scored, near, 1)[0];
    if (top) return top;
  }
  return undefined;
}

/**
 * Places to suggest before the student types: their department, then what students in their
 * workspace look for first, each with why. Places they saved themselves aren't repeated here.
 */
export function suggestPlaces(
  destinations: Destination[],
  options: { near?: GeoPoint | null; workspace?: Workspace | null; department?: string; limit?: number } = {},
): SearchResult[] {
  const { near = null, workspace, department, limit = 6 } = options;
  const out: SearchResult[] = [];
  const taken = new Set<string>();
  const add = (result: SearchResult | undefined, why: string) => {
    if (!result || taken.has(result.destination.id) || result.destination.saved) return;
    taken.add(result.destination.id);
    out.push({ ...result, why });
  };
  if (department?.trim()) {
    const named = rankResults(
      scoreDestinations(department, destinations).filter((s) => s.score >= NAMED_MATCH),
      near,
      1,
    )[0];
    add(named, 'Your department');
  }
  for (const need of NEEDS[workspace ?? 'undergraduate']) {
    if (out.length >= limit) break;
    add(bestFor(need, destinations, near), need.why);
  }
  return out.slice(0, limit);
}

/** The places the student looks for most at this school, most often first, then most recent. */
export function topSearched(
  history: Record<string, CampusSearchCount> | undefined,
  destinations: Destination[],
  near: GeoPoint | null,
  limit = 4,
): SearchResult[] {
  if (!history) return [];
  const byId = new Map(destinations.map((d) => [d.id, d]));
  return Object.entries(history)
    .map(([id, count]) => ({ destination: byId.get(id), count }))
    .filter((e): e is { destination: Destination; count: CampusSearchCount } => !!e.destination)
    .sort((a, b) => b.count.count - a.count.count || b.count.at - a.count.at)
    .slice(0, limit)
    .map(({ destination, count }) => ({
      destination,
      score: 0,
      meters: near ? distanceMeters(near, destination) : null,
      why: count.count === 1 ? 'Searched once' : `Searched ${count.count} times`,
    }));
}
