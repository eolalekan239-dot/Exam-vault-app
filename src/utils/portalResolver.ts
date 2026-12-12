/**
 * Works out where each School Hub action should open for a school, so a student lands on
 * the page they asked for rather than a dead link or the school's homepage.
 *
 * For one school and one action it gives an ordered list of links to try:
 *   1. a link the student saved on this phone for that action,
 *   2. the school's known direct link (course registration and results live inside the
 *      student portal, so its portal counts for them too),
 *   3. common Nigerian address patterns on the school's own domain: portal.<domain>,
 *      eportal.<domain>, studentportal.<domain>, <website>/news,
 *   4. a Google search limited to the school's domain (site:<domain> …), or for a school
 *      with no known domain, a search for its name.
 * The in-app browser opens the first and moves down the list when a guessed address
 * doesn't exist, so the student always ends up somewhere useful.
 *
 * Guesses only ever use the school's own domain, never a made-up one. The three role portals
 * (applicant, postgraduate school, staff) are never guessed: many schools answer every made-up
 * subdomain with a placeholder page, which would look like a working portal. They open the
 * school's checked link, or a search of its site.
 */
import { router } from 'expo-router';

import type { IconName } from '@/components/icon';
import { websiteOf, type Institution } from '@/data/institutions';

export type PortalAction = 'login' | 'courseReg' | 'results' | 'news' | 'website' | 'applicant' | 'postgrad' | 'staff';

/** Every page the School Hub can open. */
export const PORTAL_ACTIONS: PortalAction[] = ['login', 'courseReg', 'results', 'news', 'website', 'applicant', 'postgrad', 'staff'];

/** A returning student's five buttons: the set shown before workspaces, and still the undergraduate one. */
export const STUDENT_PAGES: PortalAction[] = ['login', 'courseReg', 'results', 'news', 'website'];

/** Each school's four portals, one per workspace: applicants, returning students, postgraduates and staff. */
export const ROLE_PORTALS: PortalAction[] = ['applicant', 'login', 'postgrad', 'staff'];

/** The pages that aren't one of the four portals. */
export const SCHOOL_PAGES: PortalAction[] = ['courseReg', 'results', 'news', 'website'];

export const ACTION_INFO: Record<PortalAction, { label: string; short: string; hint: string; icon: IconName; search: string }> = {
  login: { label: 'Student login', short: 'Login', hint: 'Student portal sign-in', icon: 'login', search: 'student portal login' },
  courseReg: {
    label: 'Course registration',
    short: 'Course reg',
    hint: "This semester's courses",
    icon: 'registration',
    search: 'course registration portal',
  },
  results: { label: 'Check results', short: 'Results', hint: 'Results and transcripts', icon: 'results', search: 'check results' },
  news: { label: 'News & bulletins', short: 'News', hint: 'Notices and calendar', icon: 'news', search: 'news' },
  website: { label: 'Main website', short: 'Website', hint: 'Official homepage', icon: 'globe', search: '' },
  applicant: {
    label: 'Admission portal',
    short: 'Admission',
    hint: 'Post-UTME forms, uploads and admission status',
    icon: 'ticket',
    search: 'post utme admission portal',
  },
  postgrad: {
    label: 'Postgraduate school',
    short: 'PG school',
    hint: 'PGD, Master’s, M.Phil. and Ph.D. applications',
    icon: 'thesis',
    search: 'postgraduate school application portal',
  },
  staff: { label: 'Staff portal', short: 'Staff', hint: 'Leave, appraisal, result upload, staff email', icon: 'building', search: 'staff portal' },
};

/** The three portals that are only ever opened from a checked link or a search, never guessed. */
const UNGUESSED: PortalAction[] = ['applicant', 'postgrad', 'staff'];

/**
 * saved: the student saved this page on this phone. official: the school's own link.
 * guess: a common address on the school's domain that may not exist. search: Google results.
 */
export type CandidateKind = 'saved' | 'official' | 'guess' | 'search';

export type PortalCandidate = { url: string; kind: CandidateKind };

/** Links students saved, keyed by savedLinkKey(schoolId, action). */
export type SavedLinks = Record<string, string>;

export const savedLinkKey = (schoolId: string, action: PortalAction) => `${schoolId}:${action}`;

/** Student portals usually live on one of these subdomains of the school's domain. */
const PORTAL_SUBDOMAINS = ['portal', 'eportal', 'studentportal'];

export function isPortalAction(value: unknown): value is PortalAction {
  return typeof value === 'string' && (PORTAL_ACTIONS as string[]).includes(value);
}

/** A Google search for this action on the school's site, or for the school by name. */
export function searchUrl(school: Institution, action: PortalAction) {
  const words = ACTION_INFO[action].search;
  const query = school.baseDomain
    ? `site:${school.baseDomain} ${words}`.trim()
    : `${school.name} ${words || 'official website'}`;
  return `https://www.google.com/search?q=${encodeURIComponent(query)}`;
}

/** Ordered links to try for this school and action. The last one is always a search. */
export function resolvePortal(school: Institution, action: PortalAction, saved: SavedLinks = {}): PortalCandidate[] {
  const list: PortalCandidate[] = [];
  const add = (url: string | undefined, kind: CandidateKind) => {
    if (!url) return;
    const key = comparable(url);
    if (!list.some((c) => comparable(c.url) === key)) list.push({ url, kind });
  };
  const domain = school.baseDomain;
  const home = websiteOf(school);
  const portal = action === 'login' || action === 'courseReg' || action === 'results';

  add(saved[savedLinkKey(school.id, action)], 'saved');
  if (action === 'login') add(school.loginUrl, 'official');
  if (action === 'courseReg') add(school.courseRegUrl, 'official');
  if (action === 'results') add(school.resultsUrl, 'official');
  if (action === 'news') add(school.newsUrl, 'official');
  if (action === 'website') add(home, 'official');
  if (action === 'applicant') add(school.applicantPortalUrl, 'official');
  if (action === 'postgrad') add(school.postgradPortalUrl, 'official');
  if (action === 'staff') add(school.staffPortalUrl, 'official');
  if (action === 'courseReg' || action === 'results') {
    // Course registration and results sit behind the student portal's sign-in.
    add(saved[savedLinkKey(school.id, 'login')], 'saved');
    add(school.loginUrl, 'official');
  }
  if (domain && !UNGUESSED.includes(action)) {
    if (portal) {
      for (const sub of PORTAL_SUBDOMAINS) add(`https://${sub}.${domain}`, 'guess');
    } else if (action === 'news') {
      add(`${home}/news`, 'guess');
      add(`${home}/category/news`, 'guess');
    } else {
      add(`https://${domain}`, 'guess');
      add(`https://www.${domain}`, 'guess');
    }
  }
  add(searchUrl(school, action), 'search');
  return list;
}

/** A web address without https://, www. or its query, for showing where a button goes. */
export function shortUrl(url: string) {
  return url
    .replace(/^https?:\/\/(www\.)?/i, '')
    .replace(/[?#].*$/, '')
    .replace(/\/+$/, '');
}

/** Where an action opens first, in a few words: "studentportal.unilag.edu.ng", "Tries portal.uniben.edu". */
export function describeDestination(school: Institution, action: PortalAction, saved: SavedLinks = {}) {
  const first = resolvePortal(school, action, saved)[0];
  if (first.kind === 'saved') return `Your saved page · ${shortUrl(first.url)}`;
  if (first.kind === 'official') return shortUrl(first.url);
  if (first.kind === 'guess') return `Tries ${shortUrl(first.url)}`;
  return school.baseDomain ? `Searches ${school.baseDomain}` : 'Searches the web';
}

/** True when two addresses are the same page, ignoring https://, letter case and a trailing slash. */
export function sameUrl(a: string, b: string) {
  return comparable(a) === comparable(b);
}

function comparable(url: string) {
  return url
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/+$/, '');
}

/** True when a page is on the school's own domain (or one of its subdomains). */
export function isOnSchoolDomain(url: string, school: Institution) {
  if (!school.baseDomain) return false;
  const host = /^https?:\/\/([^/?#:]+)/i.exec(url)?.[1]?.toLowerCase() ?? '';
  return host === school.baseDomain || host.endsWith(`.${school.baseDomain}`);
}

export function isSearchPage(url: string) {
  return /^https?:\/\/(www\.)?google\.[a-z.]+\/search/i.test(url);
}

/** Open one of a school's actions in the in-app browser, which works through the links above. */
export function openSchoolAction(school: Institution, action: PortalAction) {
  router.push({ pathname: '/portal', params: { school: school.id, action } });
}
