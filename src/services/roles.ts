/**
 * The four workspaces (applicant, undergraduate, postgraduate, lecturer) and what each shows.
 *
 * Everyone keeps the universal layer: their school, Campus Social and its rooms, the Study
 * Notebook and SchoolVault AI, the timetable and planner, and the campus map. On top of that each
 * workspace brings its own hub and hides the others' tools, so an applicant never wades through
 * CGPA calculators and a lecturer never sees exam-unlock screens.
 *
 * Nothing is deleted when someone switches: every screen stays reachable by its link, and data
 * made in one workspace is still there when they come back.
 */
import type { Href } from 'expo-router';

import type { IconName } from '@/components/icon';
import type { Profile, Role, Workspace } from '@/store/types';
import { moduleAccent, type AccentName } from '@/theme/tokens';
import type { EmblemName } from '@/ui/emblems';
import { STUDENT_PAGES, type PortalAction } from '@/utils/portalResolver';
import { SHOW_PARTNER_WEBSITE } from '@/utils/website';

export const WORKSPACES: Workspace[] = ['applicant', 'undergraduate', 'postgraduate', 'lecturer'];

export type WorkspaceInfo = {
  label: string;
  /** Who it is for, in a few words. */
  who: string;
  /** The workspace's hub, as its tab and header call it. */
  hub: string;
  /** The second tab's label and icon in this workspace. */
  tab: { label: string; icon: IconName };
  blurb: string;
  icon: IconName;
  accent: AccentName;
  /** The art on the hub's hero card. */
  emblem: EmblemName;
  /** The hub's own screen. */
  href: Href;
  /** The school portal this workspace opens first. */
  portal: PortalAction;
  /** The School Hub buttons this workspace sees, in order. */
  portals: PortalAction[];
};

export const WORKSPACE_INFO: Record<Workspace, WorkspaceInfo> = {
  applicant: {
    label: 'Applicant',
    who: 'JAMB, Direct Entry and Post-UTME',
    hub: 'Admission Hub',
    tab: { label: 'Admission', icon: 'ticket' },
    blurb: 'UTME, WAEC, NECO and Post-UTME practice, Direct Entry packs and your target school’s admission portal.',
    icon: 'ticket',
    accent: moduleAccent.admission,
    emblem: 'award',
    href: '/admission',
    portal: 'applicant',
    portals: ['applicant', 'news', 'website'],
  },
  undergraduate: {
    label: 'Undergraduate',
    who: '100 to 600 level, ND, HND and NCE',
    hub: 'Undergraduate Hub',
    tab: { label: 'Questions', icon: 'questions' },
    // Store builds leave out the website's papers and marking schemes (utils/website.ts).
    blurb: SHOW_PARTNER_WEBSITE
      ? 'Past questions with marking schemes, CBT practice, your CGPA and your student portal.'
      : 'Course key points and practice quizzes, CBT practice, your CGPA and your student portal.',
    icon: 'graduation',
    accent: moduleAccent.undergraduate,
    emblem: 'papers',
    href: '/questions',
    portal: 'login',
    portals: ['login', 'courseReg', 'results', 'news', 'website'],
  },
  postgraduate: {
    label: 'Postgraduate',
    who: 'PGD, Master’s, M.Phil. and Ph.D.',
    hub: 'Research Hub',
    tab: { label: 'Research', icon: 'thesis' },
    blurb: 'Thesis studio, concept notes, journal checks, defence practice, PG entrance prep and funding.',
    icon: 'thesis',
    accent: moduleAccent.postgraduate,
    emblem: 'cap',
    href: '/pg',
    portal: 'postgrad',
    portals: ['postgrad', 'login', 'results', 'news', 'website'],
  },
  lecturer: {
    label: 'Lecturer',
    who: 'Academic staff, researchers and HODs',
    hub: 'Faculty Hub',
    tab: { label: 'Faculty', icon: 'building' },
    blurb: 'Grant concept notes, promotion points, course outlines, exam papers, supervision and your staff portal.',
    icon: 'building',
    accent: moduleAccent.faculty,
    emblem: 'board',
    href: '/faculty',
    portal: 'staff',
    portals: ['staff', 'news', 'website'],
  },
};

/** What a workspace can show. Universal features (school, social, notebook, planner, map) aren't listed: everyone has them. */
export type Feature =
  /** The UTME simulator, WAEC, NECO and Post-UTME practice, and Direct Entry packs. */
  | 'entryExams'
  /** The Admission Hub and the applicant portal. */
  | 'admission'
  /** examvault.com.ng's undergraduate courses, their past questions and 100–400 level CBTs. */
  | 'courses'
  /** The CGPA calculator and target CGPA. */
  | 'cgpa'
  /** The returning-student portal: login, course registration and results. */
  | 'studentPortal'
  /** examvault.com.ng's unlock and payment screens. Never in a store build (utils/website.ts). */
  | 'websiteAccess'
  /** The postgraduate research suite. */
  | 'research'
  /** The lecturer tools. */
  | 'faculty';

const FEATURES: Record<Workspace, readonly Feature[]> = {
  applicant: ['entryExams', 'admission'],
  undergraduate: ['courses', 'cgpa', 'studentPortal', 'websiteAccess'],
  postgraduate: ['research', 'studentPortal'],
  lecturer: ['faculty'],
};

/**
 * The workspace in front. People who set the app up before workspaces existed get one from what
 * they told it then: lecturers the Faculty Hub, students at a university, polytechnic or college
 * the Undergraduate Hub, and students preparing for WAEC, NECO or A-level the Admission Hub.
 * Anyone else (no track yet) has no workspace, and sees everything until they pick one.
 */
export function workspaceOf(profile: Pick<Profile, 'workspace' | 'role' | 'track'>): Workspace | null {
  if (profile.workspace && WORKSPACES.includes(profile.workspace)) return profile.workspace;
  if (profile.role === 'lecturer') return 'lecturer';
  if (!profile.track) return null;
  return TERTIARY_TRACKS.has(profile.track) ? 'undergraduate' : 'applicant';
}

const TERTIARY_TRACKS = new Set(['university', 'polytechnic', 'college-of-education']);

/** True when this workspace shows the feature. With no workspace picked, everything shows. */
export function canUse(workspace: Workspace | null, feature: Feature) {
  if (feature === 'websiteAccess' && !SHOW_PARTNER_WEBSITE) return false;
  return workspace === null || FEATURES[workspace].includes(feature);
}

/** The older two-way role the rest of the app (and Campus Social) still reads. */
export function roleFor(workspace: Workspace): Role {
  return workspace === 'lecturer' ? 'lecturer' : 'student';
}

/** The profile change that switches workspace: the role follows, and levels from another workspace are dropped. */
export function switchWorkspacePatch(profile: Profile, workspace: Workspace): Partial<Profile> {
  const levels = levelOptionsFor(workspace, profile.track);
  return {
    workspace,
    role: roleFor(workspace),
    level: profile.level && levels.includes(profile.level) ? profile.level : undefined,
  };
}

/** Level choices: school levels for students, programmes for postgraduates and ranks for lecturers. */
export function levelOptionsFor(workspace: Workspace | null, track: string | undefined): string[] {
  if (workspace === 'postgraduate') return ['PGD', 'Master’s', 'M.Phil.', 'Ph.D.'];
  if (workspace === 'lecturer') return LECTURER_RANKS;
  if (workspace === 'applicant') return [];
  if (track === 'university') return ['100', '200', '300', '400', '500', '600'];
  if (track === 'polytechnic') return ['ND I', 'ND II', 'HND I', 'HND II'];
  if (track === 'college-of-education') return ['NCE I', 'NCE II', 'NCE III'];
  return [];
}

/** Nigerian university academic ranks, lowest first. Polytechnics and colleges use other titles. */
export const LECTURER_RANKS = [
  'Graduate Assistant',
  'Assistant Lecturer',
  'Lecturer II',
  'Lecturer I',
  'Senior Lecturer',
  'Associate Professor',
  'Professor',
];

/** "Applicant · Admission Hub" and similar, for headers and the assistant. */
export function workspaceLine(workspace: Workspace | null) {
  return workspace ? `${WORKSPACE_INFO[workspace].label} · ${WORKSPACE_INFO[workspace].hub}` : 'No workspace picked yet';
}

/** The School Hub buttons for this workspace; a returning student's five when none is picked. */
export function portalPagesFor(workspace: Workspace | null): PortalAction[] {
  return workspace ? WORKSPACE_INFO[workspace].portals : STUDENT_PAGES;
}

/** What the student's school is to them: an applicant's target school, a lecturer's employer. */
export function schoolWord(workspace: Workspace | null) {
  if (workspace === 'applicant') return 'Your target school';
  if (workspace === 'lecturer') return 'Where you teach';
  return 'Your school';
}

/** A workspace shortcut: a screen, or one of the school's portals. */
export type Shortcut = { label: string; detail: string; icon: IconName; href?: Href; portal?: PortalAction };

/** Each workspace's main tools, for the profile panel and Home. */
export const WORKSPACE_SHORTCUTS: Record<Workspace, Shortcut[]> = {
  applicant: [
    { label: 'Exam practice', detail: 'JAMB (UTME), WAEC, NECO and Post-UTME past questions', icon: 'quiz', href: '/admission/practice' },
    { label: 'IJMB, JUPEB, NCE and Pre-Degree packs', detail: 'Question bank and AI Practice Drills', icon: 'layers', href: '/admission/packs' },
    { label: 'Mistake Vault', detail: 'Questions you missed, with timed retakes', icon: 'target', href: '/admission/mistakes' },
    { label: 'Points calculator', detail: 'Direct Entry points, UTME + Post-UTME aggregate', icon: 'calculator', href: '/admission/points' },
    { label: 'UTME simulator', detail: 'English and 3 subjects, 180 questions in 2 hours', icon: 'timer', href: '/cbt' },
    { label: 'Direct Entry checker', detail: 'A-level, IJMB, JUPEB, NCE, ND and HND', icon: 'checklist', href: '/admission/direct-entry' },
    { label: 'Admission portal', detail: 'Post-UTME forms and admission status', icon: 'ticket', portal: 'applicant' },
  ],
  undergraduate: [
    {
      label: 'Past questions',
      detail: SHOW_PARTNER_WEBSITE ? 'With marking schemes and key points' : 'Key points and practice quizzes',
      icon: 'questions',
      href: '/questions',
    },
    { label: 'CBT practice', detail: 'By course, subject and topic', icon: 'quiz', href: '/cbt' },
    { label: 'CGPA calculator', detail: 'Your semesters and target CGPA', icon: 'calculator', href: '/cgpa' },
    { label: 'Student portal', detail: 'Course registration, fees and results', icon: 'login', portal: 'login' },
  ],
  postgraduate: [
    { label: 'Thesis studio', detail: 'Chapters in APA 7, Harvard or IEEE', icon: 'thesis', href: '/pg/thesis' },
    { label: 'Concept note and proposal', detail: 'The 5-page Ph.D. and M.Phil. builder', icon: 'doc', href: '/pg/concept' },
    { label: 'Defence practice', detail: 'An AI examiner asks, you answer', icon: 'target', href: '/pg/defense' },
    { label: 'Scholarships and fellowships', detail: 'PTDF, TETFund, Chevening, DAAD and more', icon: 'trophy', href: '/pg/funding' },
    { label: 'PG school portal', detail: 'PGD, Master’s and Ph.D. applications', icon: 'thesis', portal: 'postgrad' },
  ],
  lecturer: [
    { label: 'NRF concept note', detail: 'TETFund National Research Fund', icon: 'lightbulb', href: '/faculty/nrf' },
    { label: 'Promotion points', detail: 'Assistant Lecturer to Professor', icon: 'chart', href: '/faculty/promotion' },
    { label: 'Course outline', detail: '14 weeks, aligned to NUC CCMAS', icon: 'syllabus', href: '/faculty/outline' },
    { label: 'Exam papers', detail: 'Questions and marking schemes', icon: 'paper', href: '/faculty/papers' },
    { label: 'Staff portal', detail: 'Leave, appraisal and result upload', icon: 'building', portal: 'staff' },
  ],
};
