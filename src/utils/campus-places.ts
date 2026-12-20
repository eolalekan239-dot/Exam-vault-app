/**
 * Places on a campus from OpenStreetMap (faculties, departments, lecture theatres, libraries,
 * hostels, offices, banks, chapels…), and one search across them and the student's own places.
 *
 * How much of a campus OpenStreetMap names varies from school to school: some have every hall
 * and lecture theatre, others a few buildings. Its data is © OpenStreetMap contributors, under
 * the Open Database Licence, and the app says so wherever it shows it.
 */
import type { CampusCategory, CampusPin } from '@/store/types';
import { categoryInfo } from '@/utils/campus';
import { distanceMeters, isValidPoint, type GeoPoint } from '@/utils/geo';

export const OSM_ATTRIBUTION = '© OpenStreetMap contributors';
export const OSM_COPYRIGHT_URL = 'https://www.openstreetmap.org/copyright';

/** One element of an Overpass API answer. */
export type OsmElement = {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
  nodes?: number[];
  geometry?: ({ lat: number; lon: number } | null)[];
};

/** A named place on the campus, from OpenStreetMap. */
export type MapPlace = {
  /** "osm:w123": the OpenStreetMap node, way or relation. */
  id: string;
  name: string;
  /** Other names it goes by (its full name, a short name, a reference like LT1), for search. */
  aka?: string[];
  category: CampusCategory;
  /** What it is, in a word or two: "Lecture theatre", "Bank", "Chapel". */
  kind: string;
  lat: number;
  lon: number;
};

type Tags = Record<string, string>;

/* ------------------------------------------------------------ what a place is */

const LIBRARY = /\blibrar(y|ies)\b/;
const FACULTY = /\bfacult(y|ies)\b|\bcollege of\b|\bschool of\b|\bpostgraduate school\b/;
const EXAM =
  /\b(lecture (theat(re|er)|hall|room)s?|lt ?\d+[a-z]?|(amphi ?)?theat(re|er)|auditorium|exam(ination)?s?|cbt|ict|computer|information technology|e-?learning|e-?test|digital (centre|center|hub)|multi-?purpose hall|conference (hall|centre|center)|great hall)\b/;
const DEPARTMENT = /\b(dep(artmen)?t|dept|institute|cent(re|er) (for|of)|laborator(y|ies)|labs?|research|workshop|studio)\b/;
const HOSTEL = /\b(hostels?|halls? of residence|lodge|dormitor(y|ies)|students?'? village)\b/;
const ADMIN =
  /\b(senate|bursary|bursar|registry|registrar|admin(istration|istrative)?|vice[- ]?chancellor|council|security|admissions?|student affairs|dean of students|alumni|works and services|personnel|convocation|directorate|bureau)\b/;
const RESIDENTIAL_BUILDING = new Set(['dormitory', 'residential', 'apartments']);

/** Which of the map's kinds of place this is. */
function categoryOf(name: string, tags: Tags): CampusCategory {
  const n = name.toLowerCase();
  if (tags.amenity === 'library' || LIBRARY.test(n)) return 'library';
  // A whole university or college (the campus itself, or a neighbour) isn't one of its faculties.
  if (tags.amenity === 'university' || tags.amenity === 'college') return 'other';
  if (FACULTY.test(n)) return 'faculty';
  if (tags.building === 'dormitory' || tags.amenity === 'student_accommodation' || tags.residential === 'university' || HOSTEL.test(n)) return 'hostel';
  if (/\bhall\b/.test(n) && RESIDENTIAL_BUILDING.has(tags.building ?? '')) return 'hostel';
  if (EXAM.test(n)) return 'exam';
  if (DEPARTMENT.test(n)) return 'department';
  if (ADMIN.test(n) || tags.office === 'administrative' || tags.office === 'government') return 'admin';
  return 'other';
}

/** A word or two for what a place is, from its tags first, then its name. */
const TAG_KINDS: [key: string, value: RegExp, kind: string | ((tags: Tags) => string)][] = [
  ['amenity', /^library$/, 'Library'],
  ['amenity', /^atm$/, 'ATM'],
  ['amenity', /^bank$/, 'Bank'],
  ['amenity', /^place_of_worship$/, (t) => (t.religion === 'muslim' ? 'Mosque' : t.religion === 'christian' ? 'Chapel' : 'Place of worship')],
  ['building', /^(church|chapel|cathedral)$/, 'Chapel'],
  ['building', /^mosque$/, 'Mosque'],
  ['amenity', /^(clinic|hospital|doctors|dentist)$/, 'Health centre'],
  ['healthcare', /./, 'Health centre'],
  ['amenity', /^pharmacy$/, 'Pharmacy'],
  ['building', /^pharmacy$/, 'Pharmacy'],
  ['amenity', /^(restaurant|fast_food|cafe|food_court|canteen)$/, 'Food'],
  ['amenity', /^bus_station$/, 'Bus station'],
  ['highway', /^bus_stop$/, 'Bus stop'],
  ['amenity', /^(university|college)$/, 'Campus'],
  ['amenity', /^(school|kindergarten)$/, 'School'],
  ['shop', /^books$/, 'Bookshop'],
  ['shop', /^(copyshop|stationery)$/, 'Business centre'],
  ['amenity', /^internet_cafe$/, 'Business centre'],
  ['shop', /./, 'Shop'],
  ['amenity', /^post_office$/, 'Post office'],
  ['amenity', /^police$/, 'Police'],
  ['amenity', /^fuel$/, 'Filling station'],
  ['amenity', /^parking$/, 'Car park'],
  ['amenity', /^(theatre|arts_centre|events_venue|conference_centre|community_centre)$/, 'Auditorium'],
  ['leisure', /^(sports_centre|sports_hall|stadium|pitch|track|fitness_centre|swimming_pool)$/, 'Sports'],
  ['building', /^sport$/, 'Sports'],
  ['leisure', /^(park|garden)$/, 'Garden'],
  ['tourism', /^(hotel|guest_house|motel)$/, 'Guest house'],
  ['tourism', /^hostel$/, 'Hostel'],
  ['building', /^dormitory$/, 'Hostel'],
];

const NAME_KINDS: [RegExp, string][] = [
  [/\blecture (theat(re|er)|hall|room)s?\b|\blt ?\d/, 'Lecture theatre'],
  [/\b(cbt|e-?test|exam(ination)?s?)\b/, 'Exam/CBT centre'],
  [/\b(ict|computer|information technology|e-?learning|digital)\b/, 'ICT centre'],
  [/\b(amphi ?)?theat(re|er)|auditorium|multi-?purpose hall|great hall|conference\b/, 'Auditorium'],
  [/\bbank\b/, 'Bank'],
  [/\batm\b/, 'ATM'],
  [/\b(clinic|medical|health|hospital|sick ?bay)\b/, 'Health centre'],
  [/\b(chapel|church|cathedral)\b/, 'Chapel'],
  [/\b(mosque|masjid|islamic cent(re|er))\b/, 'Mosque'],
  [/\b(cafeteria|canteen|buka|eatery|restaurant|kitchen)\b/, 'Food'],
  [/\b(stadium|pitch|sports?|gym(nasium)?|pool|court)\b/, 'Sports'],
  [/\bbook ?(shop|store)\b/, 'Bookshop'],
  [/\bpharmacy\b/, 'Pharmacy'],
  [/\b(guest ?house|hotel)\b/, 'Guest house'],
  [/\b(bus|shuttle)\b.*\b(station|stop|terminal|park)\b/, 'Bus stop'],
  [/\b(fuel(l?ing)?|filling|petrol)\b/, 'Filling station'],
  [/\bgate\b/, 'Gate'],
  [/\b(security|police)\b/, 'Security'],
  [/\b(garden|park)\b/, 'Garden'],
  [/\b(shopping|market|shops?)\b/, 'Shops'],
  [/\bhall\b/, 'Hall'],
];

const CATEGORY_KIND: Record<CampusCategory, string> = {
  faculty: 'Faculty',
  department: 'Department',
  lecture_theatre: 'Lecture theatre',
  exam: 'Exam hall or ICT centre',
  library: 'Library',
  hostel: 'Hostel',
  admin: 'Office',
  gate: 'Gate',
  medical: 'Health centre',
  bank_atm: 'Bank',
  food: 'Food',
  security: 'Security',
  parking: 'Car park',
  other: 'Place',
};

/** Kinds of place that have a category of their own on the map (banks, the clinic, gates…). */
const KIND_CATEGORY: Record<string, CampusCategory> = {
  'Lecture theatre': 'lecture_theatre',
  Gate: 'gate',
  'Health centre': 'medical',
  Pharmacy: 'medical',
  Bank: 'bank_atm',
  ATM: 'bank_atm',
  Food: 'food',
  Police: 'security',
  Security: 'security',
  'Car park': 'parking',
};

/**
 * A place's category once its kind is known: a bank, ATM, clinic, gate, security post, car park,
 * eatery or lecture theatre gets its own category, unless it is a faculty, department, library or
 * hostel. Also brings places saved by older versions of the app (which filed them under Other,
 * Exam/ICT or Admin) into their own categories.
 */
export function refineCategory(category: CampusCategory, kind: string): CampusCategory {
  if (category !== 'other' && category !== 'exam' && category !== 'admin') return category;
  return KIND_CATEGORY[kind] ?? category;
}

function kindOf(name: string, tags: Tags, category: CampusCategory): string {
  const n = name.toLowerCase();
  if (category === 'faculty') return /\bcollege\b/.test(n) ? 'College' : /\bschool\b/.test(n) ? 'School' : 'Faculty';
  if (category === 'department') return /\binstitute\b/.test(n) ? 'Institute' : /\b(laborator|lab)/.test(n) ? 'Laboratory' : /\bcent(re|er)\b/.test(n) ? 'Centre' : 'Department';
  if (category === 'library') return 'Library';
  if (category === 'hostel') return 'Hostel';
  if (category === 'exam') {
    for (const [pattern, kind] of NAME_KINDS.slice(0, 4)) if (pattern.test(n)) return kind;
    return CATEGORY_KIND.exam;
  }
  for (const [key, value, kind] of TAG_KINDS) {
    const tag = tags[key];
    if (tag && value.test(tag)) return typeof kind === 'function' ? kind(tags) : kind;
  }
  for (const [pattern, kind] of NAME_KINDS) if (pattern.test(n)) return kind;
  if (category === 'admin') return 'Office';
  return tags.building ? 'Building' : 'Place';
}

/** Words a student might search for each kind, beyond the kind's own name. */
const KIND_WORDS: Record<string, string> = {
  'Health centre': 'clinic hospital medical health sick bay',
  Food: 'cafeteria restaurant canteen food buka eatery',
  Chapel: 'church chapel worship',
  Mosque: 'mosque masjid worship',
  'Place of worship': 'church mosque worship',
  Hostel: 'hostel hall residence accommodation',
  Hall: 'hall hostel residence',
  'Lecture theatre': 'lecture theatre theater lt hall class',
  Auditorium: 'auditorium theatre hall event exam lecture',
  'Exam/CBT centre': 'exam cbt test hall',
  'ICT centre': 'ict cbt computer internet',
  'Exam hall or ICT centre': 'exam cbt ict hall',
  Office: 'office admin',
  'Business centre': 'business centre printing photocopy cyber cafe',
  'Bus stop': 'bus shuttle park',
  'Bus station': 'bus shuttle park',
  'Guest house': 'hotel guest house lodge',
  Sports: 'sports field stadium gym',
};

/* ------------------------------------------------------------ reading Overpass answers */

/** Amenities that are things, not places anyone walks to. */
const NOT_PLACES = new Set([
  'bench',
  'waste_basket',
  'waste_disposal',
  'recycling',
  'vending_machine',
  'grit_bin',
  'clock',
  'bicycle_parking',
  'motorcycle_parking',
  'drinking_water',
  'telephone',
  'post_box',
]);

const JUNK_NAME = /^(street ?lamp|test|fixme|todo|yes|no|building|residential building|house ?\d*|block|n\/?a|none|unknown)$|\btest address\b/i;

const tidy = (name: string) => name.replace(/\s+/g, ' ').replace(/[\s.,;:]+$/, '').trim();

/** A name's letters and digits, to spot the same place mapped twice. */
const key = (name: string) => fold(name).replace(/ /g, '');

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Takes the school's own name off a place's name where it only says which school it is:
 * "Unilag Main Library" and "Senate Building, University of Lagos" become "Main Library" and
 * "Senate Building". A place called just by the school's name keeps it.
 */
function withoutSchool(name: string, school?: { name: string; acronym?: string }) {
  if (!school) return name;
  const names = [school.acronym, school.name].filter((n): n is string => !!n && n.length >= 3).map(escape);
  if (!names.length) return name;
  const either = `(?:${names.join('|')})`;
  const trimmed = name
    .replace(new RegExp(`^(?:the )?${either}(?:'s)?\\s+`, 'i'), '')
    .replace(new RegExp(`(?:,\\s*|\\s+)${either}(?: (?:branch|campus))?$`, 'i'), '');
  const words = trimmed.split(' ').filter(Boolean);
  if (trimmed === name || words.length === 0 || (words.length === 1 && trimmed.length < 6)) return name;
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

function pointOf(element: OsmElement): GeoPoint | null {
  const point = element.type === 'node' ? { lat: element.lat, lon: element.lon } : element.center;
  return isValidPoint(point) ? { lat: point.lat, lon: point.lon } : null;
}

/** How much a mapped place tells: one with an amenity or office tag beats a bare building. */
function richness(element: OsmElement) {
  const tags = element.tags ?? {};
  return (tags.amenity || tags.office || tags.leisure || tags.shop || tags.healthcare ? 2 : 0) + (element.type === 'node' ? 0 : 1);
}

/**
 * The named places in an Overpass answer, cleaned up: junk left out, the school's name taken
 * off, each place once (the same name mapped twice within 80 m counts once).
 */
export function placesFromOsm(elements: OsmElement[], school?: { name: string; acronym?: string }): MapPlace[] {
  const candidates = elements
    .filter((e) => e.tags && (e.tags.name || e.tags['name:en']))
    .sort((a, b) => richness(b) - richness(a));
  const kept: MapPlace[] = [];
  for (const element of candidates) {
    const tags = element.tags as Tags;
    const point = pointOf(element);
    if (!point || NOT_PLACES.has(tags.amenity ?? '')) continue;
    const original = tidy(tags.name || tags['name:en']);
    if (!original || original.length > 120 || JUNK_NAME.test(original)) continue;
    let name = withoutSchool(original, school);
    if (/^[a-z]/.test(name)) name = name.charAt(0).toUpperCase() + name.slice(1);
    const same = key(name);
    if (kept.some((p) => key(p.name) === same && distanceMeters(p, point) <= 80)) continue;
    const aka = [
      ...new Set(
        [original, tags.official_name, tags.alt_name, tags.short_name, tags.old_name, tags.loc_name, tags.ref]
          .flatMap((v) => (v ? v.split(';') : []))
          .map((v) => tidy(v))
          .filter((v) => v && v !== name),
      ),
    ].slice(0, 6);
    const broad = categoryOf(`${name} ${original}`, tags);
    const kind = kindOf(`${name} ${original}`, tags, broad);
    kept.push({
      id: `osm:${element.type.charAt(0)}${element.id}`,
      name,
      ...(aka.length ? { aka } : null),
      category: refineCategory(broad, kind),
      kind,
      lat: Math.round(point.lat * 1e6) / 1e6,
      lon: Math.round(point.lon * 1e6) / 1e6,
    });
  }
  return kept.sort((a, b) => a.name.localeCompare(b.name));
}

/* ------------------------------------------------------------ one search for every place */

/** Somewhere to go: one of the student's own places, or a place from the campus map data. */
export type Destination = {
  id: string;
  name: string;
  category: CampusCategory;
  kind: string;
  lat: number;
  lon: number;
  note?: string;
  aka?: string[];
  /** The student's own place (they can edit, share and delete it). */
  saved: boolean;
  /** A place on the campus map students build together (its id starts with "cp:"). */
  community?: {
    placeId: string;
    verified: boolean;
    needsReview: boolean;
    reviews: number;
    /** The signed-in student added it. */
    mine: boolean;
    /** Their own rating of it, if they gave one. */
    myReview: boolean | null;
  };
};

/** The part of a shared campus map place a destination needs. */
export type SharedPlace = {
  id: string;
  name: string;
  kind: CampusCategory;
  lat: number;
  lon: number;
  note: string;
  verified: boolean;
  needsReview: boolean;
  reviews: number;
  mine: boolean;
  myReview: boolean | null;
};

export const COMMUNITY_PREFIX = 'cp:';

export function communityDestination(place: SharedPlace): Destination {
  return {
    id: `${COMMUNITY_PREFIX}${place.id}`,
    name: place.name,
    category: place.kind,
    kind: categoryInfo(place.kind).one,
    lat: place.lat,
    lon: place.lon,
    ...(place.note ? { note: place.note } : null),
    saved: false,
    community: { placeId: place.id, verified: place.verified, needsReview: place.needsReview, reviews: place.reviews, mine: place.mine, myReview: place.myReview },
  };
}

export function pinDestination(pin: CampusPin): Destination {
  return { id: pin.id, name: pin.name, category: pin.category, kind: categoryInfo(pin.category).one, lat: pin.lat, lon: pin.lon, note: pin.note, saved: true };
}

export function placeDestination(place: MapPlace): Destination {
  return { ...place, saved: false };
}

/** Lower case, no accents, words of letters and digits only: "Lecture Theatre 1 (LT1)" → "lecture theatre 1 lt1". */
export function fold(text: string) {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const SMALL_WORDS = new Set(['of', 'and', 'the', 'for', 'in', 'at', 'on', 'a']);

/** "Faculty of Social Sciences" → "fss". */
function initials(text: string) {
  return text
    .split(' ')
    .filter((w) => w && !SMALL_WORDS.has(w))
    .map((w) => w[0])
    .join('');
}

export type Folded = {
  name: string;
  compact: string;
  initials: string;
  others: { text: string; compact: string; initials: string }[];
  /** What the place is, and the words for it: "food cafeteria restaurant canteen". */
  kind: string;
  /** Its kind, category and note. */
  about: string;
};

/** Each place's searchable text, worked out once. */
const foldedCache = new WeakMap<Destination, Folded>();

/** A place's searchable text, folded: its name, other names and the words for its kind. */
export function folded(destination: Destination): Folded {
  let entry = foldedCache.get(destination);
  if (!entry) {
    const info = categoryInfo(destination.category);
    const name = fold(destination.name);
    entry = {
      name,
      compact: name.replace(/ /g, ''),
      initials: initials(name),
      others: (destination.aka ?? []).map((other) => {
        const text = fold(other);
        return { text, compact: text.replace(/ /g, ''), initials: initials(text) };
      }),
      kind: fold(`${destination.kind} ${KIND_WORDS[destination.kind] ?? ''}`),
      about: fold(`${destination.kind} ${KIND_WORDS[destination.kind] ?? ''} ${info.label} ${info.one} ${destination.note ?? ''}`),
    };
    foldedCache.set(destination, entry);
  }
  return entry;
}

/** Every word of the search starts a word of the text: "main lib" matches "Main Library". */
function wordsStart(words: string[], text: string) {
  const tokens = text.split(' ');
  return words.every((w) => tokens.some((t) => t.startsWith(w)));
}

/** How well a place matches the search (0: not at all). Names count most, then other names, then kinds. */
export function matchScore(destination: Destination, query: string) {
  const q = fold(query);
  if (!q) return 0;
  const words = q.split(' ');
  const compact = q.replace(/ /g, '');
  const acronym = words.length === 1 && compact.length >= 2;
  const f = folded(destination);
  let score = 0;
  if (f.name === q) score = 100;
  else if (f.name.startsWith(q)) score = 85;
  else if (wordsStart(words, f.name)) score = f.name.startsWith(words[0]) ? 75 : 65;
  else if (f.others.some((o) => o.text === q || o.compact === compact)) score = 70;
  else if (acronym && f.initials === compact) score = 60;
  else if ((compact.length >= 4 || /\d/.test(compact)) && f.compact.includes(compact)) score = 55;
  else if (f.others.some((o) => wordsStart(words, o.text) || (compact.length >= 4 && o.compact.includes(compact)) || (acronym && o.initials === compact))) score = 45;
  // A "Hall" may be a hostel or a lecture hall: it comes after places known to be hostels.
  else if (wordsStart(words, f.about)) score = destination.kind === 'Hall' && /\b(hostel|residence)/.test(q) ? 15 : 30;
  else if (wordsStart(words, `${f.name} ${f.about}`)) score = 20;
  if (!score) return 0;
  // The student's own places come first among equals.
  return score + (destination.saved ? 8 : 0);
}

export type SearchResult = {
  destination: Destination;
  score: number;
  meters: number | null;
  /** Why a place that isn't named like the search was found, like "Related to “eat”". */
  why?: string;
};

/** A match this good (a name or alias that starts with, or holds, what was asked) is taken as meant. */
export const CONFIDENT_MATCH = 55;

/** The place someone means by a name, like "Faculty of Science" or "SUB", when the match is confident. */
export function bestDestination(query: string, destinations: Destination[], near: GeoPoint | null = null): Destination | undefined {
  const top = searchDestinations(query, destinations, { near, limit: 1 })[0];
  return top && top.score >= CONFIDENT_MATCH ? top.destination : undefined;
}

/**
 * Every place that matches the search, best first; among equally good matches the nearest
 * first (to the student, or the middle of the map), then by name.
 */
export function searchDestinations(
  query: string,
  destinations: Destination[],
  options: { near?: GeoPoint | null; category?: CampusCategory | 'all'; limit?: number } = {},
): SearchResult[] {
  const { near = null, category = 'all', limit = 40 } = options;
  const results: SearchResult[] = [];
  for (const destination of destinations) {
    if (category !== 'all' && destination.category !== category) continue;
    const score = matchScore(destination, query);
    if (score) results.push({ destination, score, meters: near ? distanceMeters(near, destination) : null });
  }
  // Scores within a band count as equal, so a much nearer place wins over a slightly better name.
  const band = (score: number) => Math.floor(score / 10);
  return results
    .sort(
      (a, b) =>
        band(b.score) - band(a.score) ||
        (a.meters !== null && b.meters !== null ? a.meters - b.meters : 0) ||
        b.score - a.score ||
        a.destination.name.localeCompare(b.destination.name),
    )
    .slice(0, limit);
}

/**
 * The student's places and the map's, as one list. A map place the student already saved
 * (the same name within 40 m) is shown once, as theirs.
 */
/**
 * Every place to search and walk to: the student's own first, then the shared campus map's,
 * then OpenStreetMap's. A place with the same name within 40 m of one already listed is left out.
 */
export function allDestinations(pins: CampusPin[], places: MapPlace[], shared: SharedPlace[] = []): Destination[] {
  const own = pins.map(pinDestination);
  const listed = own.map((d) => ({ key: key(d.name), point: d as GeoPoint }));
  const isListed = (p: { name: string; lat: number; lon: number }) => listed.some((m) => m.key === key(p.name) && distanceMeters(m.point, p) <= 40);
  const community: Destination[] = [];
  for (const place of shared) {
    if (isListed(place)) continue;
    community.push(communityDestination(place));
    listed.push({ key: key(place.name), point: place });
  }
  const rest = places.filter((p) => !isListed(p)).map(placeDestination);
  return [...own, ...community, ...rest];
}
