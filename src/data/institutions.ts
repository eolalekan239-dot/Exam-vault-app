/**
 * Every Nigerian university, polytechnic and college of education the School Hub knows.
 *
 * The list lives in nigerianInstitutions.json, one school per line. Universities come from
 * NUC's lists (plus the Federal University of Agriculture and Entrepreneurship, Bama, created by
 * law in 2025, which they didn't have yet), polytechnics from NBTE's register of approved
 * institutions, and colleges of education from NCCE's list of accredited colleges. A website is
 * only added once its homepage has been opened and names the school; addresses came from those
 * lists, Wikidata and the usual patterns schools use (like fce<town>.edu.ng). A few addresses from
 * the first version of the list stay although their sites wouldn't open for the check (down, or
 * blocking automated visits). Schools whose website nobody could confirm have none: a wrong domain
 * could send a student's password to someone else's site. For those, the app searches for the
 * school by name.
 *
 * Direct links (loginUrl, courseRegUrl, resultsUrl, newsUrl) are the school's own links,
 * taken from its homepage and opened to check they work. Everything else is worked out by
 * utils/portalResolver.ts. Students can report a wrong link from the School Hub ("Fix a link").
 */
import list from './nigerianInstitutions.json';

export type InstitutionCategory = 'University' | 'Polytechnic' | 'College of Education';
export type InstitutionOwnership = 'Federal' | 'State' | 'Private';

export type Institution = {
  /** Stable id, saved in the user's profile. Never change one that has shipped. */
  id: string;
  name: string;
  acronym: string;
  category: InstitutionCategory;
  ownership: InstitutionOwnership;
  /** One of the 36 states, or FCT. */
  state: string;
  city?: string;
  /** The school's registered domain, like unilag.edu.ng. Empty when no source gives one. */
  baseDomain: string;
  /** Homepage, when it isn't simply https://<baseDomain> (for example a www. or new. address). */
  websiteUrl?: string;
  loginUrl?: string;
  courseRegUrl?: string;
  resultsUrl?: string;
  newsUrl?: string;
  /** Former names, so students who still use them find their school. */
  aliases?: string[];
};

export const INSTITUTIONS = list as Institution[];

const BY_ID = new Map(INSTITUTIONS.map((school) => [school.id, school]));

/**
 * Schools whose id changed. Adeniran Ogunsanya College of Education is now LASUED. The list had
 * two lines for two schools that are now one: the Federal Government renamed AUST the National
 * University of Science and Technology (NAUST), and the campus of the state College of Education,
 * Ekiadolor (closed in 2015) became the Federal College of Education (Technical), Ekiadolor.
 */
const MOVED_IDS: Record<string, string> = {
  aocoed: 'lagos-state-university-of-education-ijanikin',
  'african-university-of-science-and-technology-abuja': 'national-university-of-science-and-technology-abuja',
  'college-of-education-ekiadolor': 'federal-college-of-education-edo',
};

/** The id a school has now, for an id saved on the phone before it changed. */
export function currentSchoolId(id: string) {
  return MOVED_IDS[id] ?? id;
}

/** Ids the school had before, so something stored under an old id can still be found. */
export function formerSchoolIds(id: string) {
  return Object.keys(MOVED_IDS).filter((old) => MOVED_IDS[old] === id);
}

export function getInstitution(id: string | undefined) {
  if (!id) return undefined;
  return BY_ID.get(id) ?? BY_ID.get(currentSchoolId(id));
}

const BY_DOMAIN = new Map(INSTITUTIONS.filter((school) => school.baseDomain).map((school) => [school.baseDomain, school]));

/** The school a web address belongs to, if any: studentportal.unilag.edu.ng → UNILAG. */
export function schoolForUrl(url: string) {
  const host = /^https?:\/\/([^/?#:]+)/i.exec(url)?.[1]?.toLowerCase();
  if (!host) return undefined;
  const labels = host.split('.');
  for (let i = 0; i < labels.length - 1; i++) {
    const school = BY_DOMAIN.get(labels.slice(i).join('.'));
    if (school) return school;
  }
  return undefined;
}

/** The school's homepage, or '' when its domain isn't known. */
export function websiteOf(school: Institution) {
  return school.websiteUrl ?? (school.baseDomain ? `https://${school.baseDomain}` : '');
}

/** "Federal university", "Private polytechnic", "State college of education". */
export function kindOf(school: Institution) {
  return `${school.ownership} ${school.category.toLowerCase()}`;
}

/** "Akoka, Lagos", or "Bauchi State" when the town and the state share a name. */
export function placeOf(school: Institution) {
  const state = school.state === 'FCT' ? 'Abuja (FCT)' : `${school.state} State`;
  if (!school.city || school.city === school.state) return state;
  return `${school.city}, ${school.state === 'FCT' ? 'FCT' : school.state}`;
}

/** Like placeOf, but leaves out a town the school's name already says: "Osun State" for OAU, Ile-Ife. */
export function placeAfterName(school: Institution) {
  if (school.city && school.name.toLowerCase().includes(school.city.toLowerCase())) {
    return school.state === 'FCT' ? 'Abuja (FCT)' : `${school.state} State`;
  }
  return placeOf(school);
}

export type CategoryFilter = 'all' | InstitutionCategory;

export const CATEGORY_FILTERS: { value: CategoryFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'University', label: 'Universities' },
  { value: 'Polytechnic', label: 'Polytechnics' },
  { value: 'College of Education', label: 'Colleges' },
];

/** The website's track slugs (profile.track) for each kind of school. */
const TRACK_CATEGORY: Record<string, InstitutionCategory> = {
  university: 'University',
  polytechnic: 'Polytechnic',
  'college-of-education': 'College of Education',
};

export function categoryForTrack(track: string | undefined): InstitutionCategory | undefined {
  return track ? TRACK_CATEGORY[track] : undefined;
}

/** The website's track slug for a kind of school: University → university. */
export function trackForCategory(category: InstitutionCategory) {
  return Object.keys(TRACK_CATEGORY).find((track) => TRACK_CATEGORY[track] === category);
}

export const CATEGORY_COUNTS = INSTITUTIONS.reduce(
  (counts, school) => {
    counts[school.category] += 1;
    return counts;
  },
  { University: 0, Polytechnic: 0, 'College of Education': 0 } as Record<InstitutionCategory, number>,
);
