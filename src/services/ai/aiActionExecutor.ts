/**
 * SchoolVault AI's app actions: how the assistant opens and drives the app's features from the
 * chat, so "open the campus map", "start a 45-minute reading timer" or "practise JAMB Use of
 * English" are done, not only talked about.
 *
 * The tool handlers (openScreen, selectSchool, navigateCampusLocation, startReadingTimer,
 * startPractice, openNotebookMode, createNoteOrTask) check what the model asked for against
 * the student's data and answer with a chip: an AppAction and its label, shown in the reply.
 * With `run` (the student asked for it now) the app does it as soon as the answer is written;
 * otherwise it's an offer the student taps. createNoteOrTask and selectSchool change the app's
 * data at once, like the other change tools, with an Undo card.
 *
 * executeAppAction does an AppAction. It checks it again against the data as it is now, makes
 * the store changes it needs (ticking notebook sources, starting the reading clock) and opens the
 * screen. The navigator and the other side effects come in as ExecutorDeps (wired up in
 * hooks/use-app-actions.ts), so this file needs no React and runs in tests.
 */
import type { IconName } from '@/components/icon';
import { getCourse } from '@/data/catalog';
import { getHelpArticle } from '@/data/helpCenterRegistry';
import { getInstitution, type Institution } from '@/data/institutions';
import { BadInput, bool, choice, flag, integer, json, maybeChoice, obj, oneOf, str, text, textList, time, type Input } from '@/services/ai/input';
import { SCREENS } from '@/services/ai/screens';
import type { ToolSpec } from '@/services/ai/transcript';
import { APP_SCREENS, SCREENS_WITH_ID, type AiAction, type AppAction, type AppChip, type AppScreen, type NotebookAddMode, type ToolEnv, type ToolOutcome } from '@/services/ai/types';
import { loadCampusData } from '@/services/campusData';
import { ensureCommunityMap, getCommunityMap, mapOf } from '@/services/campusMapping';
import { ACTION_INFO as NOTEBOOK_INFO, NOTEBOOK_ACTIONS, type NotebookAction } from '@/services/notebook/actions';
import { loadAllQuestions, starterPack, SUBJECTS, subjectName, subjectSlug } from '@/services/questionBank';
import type { StoreAction } from '@/store/app-store';
import { contentsLine, kindOfSource, makeNotebook, notebooksByRecent } from '@/services/notebook/notebooks';
import type { ActiveReading, AppData, CalendarEvent, CalendarKind, Note, Notebook, NotebookSource, Workspace } from '@/store/types';
import { moduleAccent, type AccentName } from '@/theme/tokens';
import { parseYmd, shortDate } from '@/utils/calendar';
import { allDestinations, bestDestination, searchDestinations } from '@/utils/campus-places';
import { bankItems, countBySubject } from '@/utils/cbtSession';
import { noteTitle } from '@/utils/notes';
import { ACTION_INFO as PORTAL_INFO, type PortalAction } from '@/utils/portalResolver';
import { readingPlanFor, readingTitle, upcomingAlarms, type Alarm } from '@/utils/reading';
import { normalizeText, searchSchools } from '@/utils/schoolSearch';
import { normalizeCourseCode } from '@/utils/storefront';
import { switchWorkspacePatch, WORKSPACE_INFO, WORKSPACES, workspaceLine, workspaceOf } from '@/services/roles';
import { STORE_BUILD } from '@/utils/storeBuild';
import { PARTNER_HIDDEN_NOTE, SHOW_PARTNER_WEBSITE, Website } from '@/utils/website';

/* ------------------------------------------------------------ screens (the table is in screens.ts) */

const activeSchoolId = (data: AppData) => data.activeSchoolId ?? data.profile.schoolId;
const shortName = (school: Institution) => school.acronym || school.name;

/** The notebook a notebook action is about: the one named, else the one its sources are in, else the latest. */
export function notebookFor(action: Pick<Extract<AppAction, { type: 'notebook' }>, 'notebookId' | 'sourceIds'>, data: AppData): Notebook | undefined {
  const { notebooks, sources } = data.notebook;
  const named = action.notebookId ? notebooks.find((n) => n.id === action.notebookId) : undefined;
  if (named) return named;
  const first = sources.find((s) => action.sourceIds.includes(s.id));
  const of = first ? notebooks.find((n) => n.id === first.notebookId) : undefined;
  if (of) return of;
  if (action.notebookId) return undefined;
  return notebooksByRecent(data.notebook)[0];
}

/** Where an AppAction goes, checked against what's on the phone now. */
export type Target =
  /** `fresh`: always a new screen (one item, or a new session), never an open one reused. */
  | { kind: 'route'; pathname: string; params?: Record<string, string>; fresh?: boolean }
  | { kind: 'web'; url: string; title: string }
  /** The chat itself. */
  | { kind: 'here' }
  | { kind: 'missing'; reason: string };

const route = (pathname: string, params?: Record<string, string>, fresh = false): Target => ({ kind: 'route', pathname, ...(params ? { params } : null), ...(fresh ? { fresh } : null) });
const missing = (reason: string): Target => ({ kind: 'missing', reason });

export function packExists(data: AppData, id: string) {
  return id === starterPack().meta.id || data.packs.some((p) => p.id === id);
}

/** Where open_screen goes for a screen (and id), or why it can't. */
export function openTarget(screen: AppScreen, id: string | undefined, data: AppData): Target {
  const key = id ?? '';
  switch (screen) {
    case 'chat':
      return { kind: 'here' };
    case 'website_past_papers':
      return SHOW_PARTNER_WEBSITE ? { kind: 'web', url: Website.pastQuestions, title: 'Past questions' } : missing(PARTNER_HIDDEN_NOTE);
    case 'website_plans':
      return SHOW_PARTNER_WEBSITE ? { kind: 'web', url: Website.plans, title: 'ExamVault website plans' } : missing(PARTNER_HIDDEN_NOTE);
    case 'school':
      return getInstitution(key) ? route('/school/[id]', { id: key }, true) : missing("That school isn't in the app's list.");
    case 'note':
      return data.notes.some((n) => n.id === key) ? route('/notes/[id]', { id: key }, true) : missing("That note isn't on this phone any more.");
    case 'notebook_source':
      return data.notebook.sources.some((s) => s.id === key) ? route('/notebook/source/[id]', { id: key }, true) : missing("That source isn't in your Study Notebook any more.");
    case 'notebook_output':
      return data.notebook.outputs.some((o) => o.id === key) ? route('/notebook/output/[id]', { id: key }, true) : missing("That write-up isn't in your Study Notebook any more.");
    case 'storefront_page':
      return data.storefront.some((i) => i.id === key) ? route('/storefront/[id]', { id: key }, true) : missing("That page isn't in your storefront any more.");
    case 'news_article': {
      const school = activeSchoolId(data);
      return school && key ? route('/article', { school, id: key }, true) : missing('Pick your school first.');
    }
    case 'course':
      return key && getCourse(key) ? route('/course/[id]', { id: key }, true) : missing('That course is not in the catalogue.');
    case 'help_article':
      return getHelpArticle(key) ? route('/help/[id]', { id: key }, true) : missing("That guide isn't in this version's Help Center.");
    case 'voice_note':
      // A new note that starts recording as it opens.
      return route('/notes/[id]', { id: 'new', record: '1' }, true);
    case 'campus_map':
      if (!key) return route('/campus');
      return getInstitution(key) ? route('/campus', { school: key }) : missing("That school isn't in the app's list.");
    case 'map_your_campus':
      if (!key) return route('/map-your-campus');
      return getInstitution(key) ? route('/map-your-campus', { school: key }) : missing("That school isn't in the app's list.");
    case 'courses': {
      // The second tab is the workspace's hub outside the Undergraduate workspace, so past questions open as a screen of their own.
      const workspace = workspaceOf(data.profile);
      return workspace && workspace !== 'undergraduate' ? route('/courses') : route('/questions');
    }
    default: {
      const info = SCREENS[screen];
      return info.route ? route(info.route, info.params) : missing("That screen isn't in this version of the app.");
    }
  }
}

/* ------------------------------------------------------------ chips */

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function subjectList(subjects: string[]) {
  if (subjects.length > 2) return subjects.map((s) => SUBJECTS.find((x) => x.slug === s)?.short ?? subjectName(s)).join(', ');
  return subjects.map(subjectName).join(' and ');
}

const NOTEBOOK_ADD_LABEL: Record<NotebookAddMode, string> = {
  photos: 'Add photos',
  camera: 'Take a photo',
  video: 'Add a video',
  record: 'Record a video',
  file: 'Add a document',
  link: 'Add a web page',
  text: 'Paste text',
};

const NOTEBOOK_ADD_ICON: Record<NotebookAddMode, IconName> = {
  photos: 'photos',
  camera: 'camera',
  video: 'film',
  record: 'video',
  file: 'paper',
  link: 'link',
  text: 'pencil',
};

/** The words on a chip: what tapping it does. */
export function chipLabel(action: AppAction, data: AppData): string {
  switch (action.type) {
    case 'open': {
      const id = action.id ?? '';
      switch (action.screen) {
        case 'note': {
          const note = data.notes.find((n) => n.id === id);
          return note ? `Open note · ${noteTitle(note)}` : 'Open note';
        }
        case 'course': {
          const course = getCourse(id);
          return course ? `Open ${course.code}` : 'Open course';
        }
        case 'school': {
          const school = getInstitution(id);
          return school ? `Open ${shortName(school)} in School Hub` : 'Open School Hub';
        }
        case 'voice_note':
          return 'Record a voice note';
        case 'campus_map': {
          const school = action.id ? getInstitution(action.id) : undefined;
          return school ? `Open ${shortName(school)} campus map` : 'Open Campus map';
        }
        case 'map_your_campus': {
          const school = action.id ? getInstitution(action.id) : undefined;
          return school ? `Map ${shortName(school)} with classmates` : 'Open Map your campus';
        }
        case 'notebook_source': {
          const source = data.notebook.sources.find((s) => s.id === id);
          return source ? `Open ${source.title}` : 'Open notebook source';
        }
        case 'notebook_output': {
          const output = data.notebook.outputs.find((o) => o.id === id);
          return output ? `Open ${output.title}` : 'Open saved write-up';
        }
        case 'storefront_page': {
          const page = data.storefront.find((p) => p.id === id);
          return page ? `Open ${page.title}` : 'Open storefront page';
        }
        case 'help_article': {
          const guide = getHelpArticle(id);
          return guide ? `Help · ${guide.title}` : 'Open the Help Center';
        }
        default:
          return `Open ${SCREENS[action.screen].title}`;
      }
    }
    case 'campus':
      return action.walk ? `Directions to ${action.place}` : `Campus map · ${action.place}`;
    case 'reading': {
      const what = action.rounds > 1 ? `Start ${action.rounds} × ${action.focus}-min reading marathon` : `Start ${action.focus}-min reading timer`;
      const about = readingTitle(action);
      return about ? `${what} · ${about}` : what;
    }
    case 'practice': {
      if (action.exam) return `Start UTME mock · ${subjectList(action.subjects)}`;
      const pack = action.packId ? [starterPack().meta, ...data.packs].find((p) => p.id === action.packId) : undefined;
      const count = `${plural(action.count, 'question')}${action.subjects.length > 1 ? ' each' : ''}`;
      return `Practise ${pack ? pack.title : subjectList(action.subjects)} · ${count}${action.timed ? ', timed' : ''}`;
    }
    case 'notebook': {
      const ticked = action.sourceIds.length;
      const name = notebookFor(action, data)?.title;
      if (action.run) return `${NOTEBOOK_INFO[action.run].label} · ${ticked ? plural(ticked, 'source') : (name ?? 'your notebook')}`;
      if (action.add) return `${NOTEBOOK_ADD_LABEL[action.add]} to ${name ?? 'Study Notebook'}`;
      if (!name) return 'Open Study Notebook';
      return `Open ${name} in Notebook Mode${ticked ? ` · ${plural(ticked, 'source')} ticked` : ''}`;
    }
    case 'portal': {
      const school = getInstitution(action.schoolId);
      return `${school ? shortName(school) : 'School'} · ${PORTAL_INFO[action.page].label}`;
    }
  }
}

/** The icon on a chip. */
export function chipIcon(action: AppAction): IconName {
  switch (action.type) {
    case 'open':
      return SCREENS[action.screen].icon;
    case 'campus':
      return action.walk ? 'walk' : 'directions';
    case 'reading':
      return 'timer';
    case 'practice':
      return 'quiz';
    case 'notebook':
      return action.run ? NOTEBOOK_INFO[action.run].icon : action.add ? NOTEBOOK_ADD_ICON[action.add] : 'book';
    case 'portal':
      return PORTAL_INFO[action.page].icon;
  }
}

/** Each screen's section colour, so an action tile looks like the place it opens. */
const SCREEN_ACCENT: Record<AppScreen, AccentName> = {
  home: 'blue',
  courses: 'amber',
  my_vault: 'teal',
  school_hub: 'indigo',
  school: 'indigo',
  social_feed: 'pink',
  school_news: 'pink',
  create_page: 'pink',
  join_page: 'pink',
  chat: 'violet',
  cbt_practice: 'amber',
  question_packs: 'amber',
  notes: 'sky',
  note: 'sky',
  voice_note: 'sky',
  study_notebook: 'teal',
  notebook_source: 'teal',
  notebook_output: 'teal',
  calendar: 'coral',
  timetable: 'blue',
  cgpa: 'indigo',
  reading_timer: 'teal',
  study_mode: moduleAccent.focus,
  campus_map: 'green',
  map_your_campus: 'green',
  storefront: 'pink',
  storefront_page: 'pink',
  news_article: 'pink',
  course: 'amber',
  pg_research: moduleAccent.postgraduate,
  admission_hub: moduleAccent.admission,
  admission_subjects: moduleAccent.admission,
  entry_practice: moduleAccent.admission,
  direct_entry_checker: moduleAccent.admission,
  entry_packs: moduleAccent.admission,
  mistake_vault: moduleAccent.admission,
  points_calculator: moduleAccent.admission,
  passes: moduleAccent.admission,
  thesis_studio: moduleAccent.postgraduate,
  concept_note: moduleAccent.postgraduate,
  journal_checker: moduleAccent.postgraduate,
  defense_practice: moduleAccent.postgraduate,
  pg_readiness: moduleAccent.postgraduate,
  pg_funding: moduleAccent.postgraduate,
  citations: moduleAccent.postgraduate,
  thesis_templates: moduleAccent.postgraduate,
  research_topics: moduleAccent.postgraduate,
  faculty_hub: moduleAccent.faculty,
  grant_concept_note: moduleAccent.faculty,
  reviewer_response: moduleAccent.faculty,
  promotion_calculator: moduleAccent.faculty,
  course_outline: moduleAccent.faculty,
  exam_papers: moduleAccent.faculty,
  supervision: moduleAccent.faculty,
  lecturer_card: moduleAccent.faculty,
  suggestions_room: moduleAccent.suggestions,
  chat_rooms: moduleAccent.rooms,
  friends: moduleAccent.chat,
  links_directory: moduleAccent.directory,
  campus_account: moduleAccent.feed,
  purchased_codes: moduleAccent.admission,
  help_center: moduleAccent.help,
  help_article: moduleAccent.help,
  profile: 'blue',
  notifications: 'sky',
  ai_settings: 'violet',
  website_past_papers: 'amber',
  website_plans: 'amber',
};

/** The accent of the part of the app an action opens: the map green, the timer teal, practice amber. */
export function chipAccent(action: AppAction): AccentName {
  switch (action.type) {
    case 'open':
      return SCREEN_ACCENT[action.screen];
    case 'campus':
      return 'green';
    case 'reading':
      return 'teal';
    case 'practice':
      return 'amber';
    case 'notebook':
      return 'teal';
    case 'portal':
      return 'indigo';
  }
}

export const chipFor = (action: AppAction, data: AppData): AppChip => ({ action, label: chipLabel(action, data) });

/**
 * One-tap actions for the chat's start, done by the app at once without asking the AI:
 * the reading timer, Use of English practice, the Study Notebook and the campus map.
 */
export function quickActions(data: AppData): AppChip[] {
  const actions: AppAction[] = [
    data.reading.active ? { type: 'open', screen: 'reading_timer' } : { type: 'reading', focus: 45, rounds: 1, rest: 10 },
    { type: 'practice', subjects: ['english'], count: DEFAULT_COUNT, timed: false, exam: false },
    { type: 'open', screen: 'study_notebook' },
    { type: 'open', screen: 'campus_map' },
  ];
  return actions.map((action) => chipFor(action, data));
}

/* ------------------------------------------------------------ doing an action */

/** What executeAppAction needs from the app: the store, the navigator and a few services. */
export type ExecutorDeps = {
  data: () => AppData;
  dispatch: (action: StoreAction) => void;
  /** Goes to a screen, back to it if it's already open (router.navigate). */
  navigate: (pathname: string, params?: Record<string, string>) => void;
  /** Opens a new screen on top (router.push). */
  push: (pathname: string, params?: Record<string, string>) => void;
  /** Opens a web page in the in-app browser. */
  openWeb: (url: string, title: string) => void;
  /** Schedules the reading timer's alarms (an empty list clears them). */
  setReadingAlarms: (alarms: Alarm[]) => void;
  /** Starts a Study Notebook action on ready sources: its run id, or null without an AI key. */
  startNotebookRun: (run: { action: NotebookAction; sources: NotebookSource[]; question?: string }) => string | null;
  makeId: () => string;
  now: () => number;
};

export type ExecResult = { ok: true; notice?: string } | { ok: false; reason: string };

const OK: ExecResult = { ok: true };
const fail = (reason: string): ExecResult => ({ ok: false, reason });

function go(deps: ExecutorDeps, target: Extract<Target, { kind: 'route' }>) {
  if (target.fresh) deps.push(target.pathname, target.params);
  else deps.navigate(target.pathname, target.params);
}

/** Practising a whole question pack, as its Practise buttons do. */
export function packPractice(pack: { id: string; subjects: string[] }): AppAction {
  return { type: 'practice', packId: pack.id, subjects: pack.subjects, count: 40, timed: false, exam: false };
}

export function practiceParams(action: Extract<AppAction, { type: 'practice' }>): Record<string, string> {
  return {
    mode: action.exam ? 'exam' : 'practice',
    subjects: action.subjects.join(','),
    ...(action.exam ? null : { count: String(action.count), timed: action.timed ? '1' : '0' }),
    ...(action.packId ? { pack: action.packId } : null),
  };
}

/**
 * Does an AppAction now: from a chip the student tapped, or one the app runs when an answer
 * is done. What it points at is checked again first, since it can have changed since.
 */
export function executeAppAction(action: AppAction, deps: ExecutorDeps): ExecResult {
  const data = deps.data();
  switch (action.type) {
    case 'open': {
      const target = openTarget(action.screen, action.id, data);
      if (target.kind === 'missing') return fail(target.reason);
      if (target.kind === 'here') return OK;
      if (target.kind === 'web') deps.openWeb(target.url, target.title);
      else go(deps, target);
      return OK;
    }
    case 'campus': {
      if (!getInstitution(action.schoolId)) return fail("That school isn't in the app's list.");
      // `go` is new each time, so a campus map that's already open takes the new destination too.
      deps.navigate('/campus', {
        school: action.schoolId,
        q: action.place,
        ...(action.placeId ? { to: action.placeId } : null),
        walk: action.walk ? '1' : '0',
        go: deps.makeId(),
      });
      return OK;
    }
    case 'reading': {
      const running = data.reading.active;
      if (running) {
        deps.navigate('/reading');
        const about = readingTitle(running);
        return { ok: true, notice: `A reading session is already on the clock${about ? ` (${about})` : ''}. End it on the timer to start a new one.` };
      }
      const t = deps.now();
      const plan = readingPlanFor({ minutes: action.focus, rounds: action.rounds, rest: action.rest, courseCode: action.courseCode, topic: action.topic });
      const next: ActiveReading = { ...plan, id: deps.makeId(), startedAt: t, runningSince: t, elapsedBefore: 0 };
      deps.dispatch({ type: 'readingActive', value: next });
      const alarmsOn = data.notifications.study && data.notifications.readingAlarms;
      deps.setReadingAlarms(alarmsOn ? upcomingAlarms(next, readingTitle(next) || 'reading') : []);
      deps.navigate('/reading');
      return OK;
    }
    case 'practice': {
      if (action.packId && !packExists(data, action.packId)) return fail("That question pack isn't on this phone any more.");
      if (!action.subjects.length) return fail('Choose a subject to practise.');
      deps.push('/cbt/exam', practiceParams(action));
      return OK;
    }
    case 'notebook': {
      const { sources, selected } = data.notebook;
      const known = action.sourceIds.filter((id) => sources.some((s) => s.id === id));
      if (action.sourceIds.length && !known.length) return fail("Those sources aren't in your Study Notebook any more.");
      if (action.notebookId && !notebookFor(action, data) && !known.length) return fail("That notebook isn't in your Study Notebook any more.");
      let notebook = notebookFor(action, data);
      if (!notebook && action.add) {
        // Nothing to add to yet: a first notebook.
        notebook = makeNotebook('My notebook', deps.now());
        deps.dispatch({ type: 'saveNotebook', notebook });
      }
      const inBook = notebook ? sources.filter((s) => s.notebookId === notebook.id) : sources;
      if (known.length) {
        // The sources asked for are ticked in their notebook; ticks in other notebooks stay.
        const elsewhere = selected.filter((id) => !inBook.some((s) => s.id === id));
        deps.dispatch({ type: 'selectNotebookSources', ids: [...elsewhere, ...known] });
      }
      if (action.run) {
        const ticked = known.length ? known : selected.filter((id) => inBook.some((s) => s.id === id));
        const ready = (ticked.length ? inBook.filter((s) => ticked.includes(s.id)) : inBook).filter((s) => s.status === 'ready');
        if (!ready.length) {
          if (notebook) deps.push('/notebook/[id]', { id: notebook.id, go: deps.makeId() });
          else deps.navigate('/notebook');
          return { ok: true, notice: 'Nothing there has been read yet. Add a document or link, or let Gemini read your photos and videos, then try again.' };
        }
        const run = deps.startNotebookRun({ action: action.run, sources: ready, question: action.question });
        if (!run) return fail('Add your AI key in AI settings to use the study tools.');
        deps.push('/notebook/run', { run });
        return OK;
      }
      if (!notebook) {
        deps.navigate('/notebook');
        return OK;
      }
      // Notebook Mode opens on top, so Back comes back here. `go` is new each time: it asks for the picker or form once.
      deps.push('/notebook/[id]', { id: notebook.id, ...(action.add ? { add: action.add } : null), go: deps.makeId() });
      return OK;
    }
    case 'portal': {
      if (!getInstitution(action.schoolId)) return fail("That school isn't in the app's list.");
      deps.push('/portal', { school: action.schoolId, action: action.page });
      return OK;
    }
  }
}

/* ------------------------------------------------------------ tools */

/** What open_screen and the others answer: the chip, done after the answer (run) or offered. */
function chipOutcome(action: AppAction, data: AppData, run: boolean, extra: Record<string, unknown> = {}): ToolOutcome {
  const chip = chipFor(action, data);
  return {
    content: json({
      ...extra,
      ...(run
        ? { will_do: chip.label, when: 'as soon as your answer is written: keep the answer short' }
        : { button: chip.label, note: 'Shown in your answer. Nothing happens until the student taps it.' }),
    }),
    chip,
    auto: run,
  };
}

const runFlag = (input: Input) => flag(input, 'run', false);

const SCHOOL_NEXT = [
  'none',
  'campus_map',
  'school_page',
  'portal_login',
  'course_registration',
  'results',
  'news',
  'website',
  'admission_portal',
  'postgrad_portal',
  'staff_portal',
] as const;
type SchoolNext = (typeof SCHOOL_NEXT)[number];
const NEXT_PAGE: Partial<Record<SchoolNext, PortalAction>> = {
  portal_login: 'login',
  course_registration: 'courseReg',
  results: 'results',
  news: 'news',
  website: 'website',
  admission_portal: 'applicant',
  postgrad_portal: 'postgrad',
  staff_portal: 'staff',
};

const CALENDAR_KINDS: CalendarKind[] = ['exam', 'test', 'assignment', 'class', 'reading', 'event', 'other'];
const NOTEBOOK_ADD: NotebookAddMode[] = ['photos', 'camera', 'video', 'record', 'file', 'link', 'text'];
const SUBJECT_SLUGS = SUBJECTS.map((s) => s.slug);
const DEFAULT_COUNT = 20;

/**
 * The screens open_screen offers: all of them, except that a store build leaves out the partner
 * website's two pages (utils/website.ts) and the bought-codes screen, which there only says codes
 * can't be bought (utils/storeBuild.ts).
 */
const STORE_HIDDEN_SCREENS: readonly AppScreen[] = ['website_past_papers', 'website_plans', 'purchased_codes'];
export const OPENABLE_SCREENS: readonly AppScreen[] = STORE_BUILD ? APP_SCREENS.filter((s) => !STORE_HIDDEN_SCREENS.includes(s)) : APP_SCREENS;

const ALL_ACTION_TOOLS: ToolSpec[] = [
  {
    name: 'open_screen',
    description:
      "Opens a screen of the app. run true: the student asked to open or go to it, so the app opens it as soon as your answer is written. run false: a button for them to tap, for an offer or a next step. Screens: home; courses (course catalogue and past questions); my_vault (saved courses, study tools, quiz history); school_hub (every Nigerian school's website and portals); school (id: a school id: its page with website and portal links); social_feed (campus feed and class pages); school_news (the followed school's news); create_page (make a class or course page); join_page (join a page with its code); chat (this chat); cbt_practice (CBT practice and the UTME simulator); question_packs; notes; note (id); voice_note (a new note that starts recording the student's voice as it opens: a lecture, an idea, a reading aloud; they can then have AI write it out); study_notebook; notebook_source (id); notebook_output (id: a saved write-up); calendar; timetable; cgpa; reading_timer; study_mode (Study Mode: pauses campus social while the student studies, with 5- and 10-minute social breaks and End Study Mode); campus_map (id optional: a school id); map_your_campus (id optional: a school id: Map your campus, where students drop pins for missing places, record walking paths with GPS, rate places and paths, and claim map requests from the Suggestions room); storefront; storefront_page (id); news_article (id); course (id: catalogue course id); pg_research (the Research Hub: postgraduate tools); admission_hub (the Admission Hub: UTME, Direct Entry and the target school's admission portal); admission_subjects (Course & subjects: the course the student is applying for with its UTME subjects and allowed swaps, and their WAEC and NECO class (Science, Arts or Commercial) with its subjects; Exam practice, the UTME simulator, packages, the Direct Entry checker and the calculators fill in subjects from it); entry_practice (JAMB (UTME), WAEC, NECO and Post-UTME past-question practice, with the free daily 10-question drill); direct_entry_checker (Direct Entry eligibility and subject combinations: A-level, IJMB, JUPEB, NCE, ND, HND); entry_packs (IJMB, JUPEB, NCE and Pre-Degree packs and AI Practice Drills); mistake_vault (questions the student got wrong, by subject and topic, with timed retakes); points_calculator (Direct Entry points from IJMB, JUPEB, A-Level, NCE, ND and HND results, UTME + Post-UTME aggregate, and saved course comparisons); passes (the student's Applicant passes, redeeming an SV- access code, and bulk codes for tutorial centres); thesis_studio (thesis and dissertation chapters in APA 7, Harvard or IEEE); concept_note (the 5-page Ph.D./M.Phil. concept note and proposal builder); journal_checker (journal submission and galley proof checks); defense_practice (an AI examiner for proposal and thesis defences); pg_readiness (transcript, NYSC, referee and supervisor checklist, PG entrance practice); pg_funding (scholarships, fellowships and research internships); citations (APA 7, Harvard and IEEE references); thesis_templates (thesis, project and proposal templates: Chapters One to Five with what to write under each heading; for a final year project too); research_topics (turn variables into a clear research topic, or check one); faculty_hub (the Faculty Hub: lecturer tools); grant_concept_note (TETFund NRF concept note); reviewer_response (peer-review rebuttal letters); promotion_calculator (promotion and APER points); course_outline (NUC CCMAS 14-week outlines and lecture notes); exam_papers (exam papers and marking schemes); supervision (supervisees and meetings); lecturer_card (the lecturer's campus card: office hours, research interests, Google Scholar, ORCID); suggestions_room (Suggestions & App Reports: feature suggestions and bug reports for School Vault); chat_rooms (campus chat and study rooms); friends (friends, requests and private chats); links_directory (Links & directories: web links students share for every school or one, such as lecture videos, past questions, notes, portals and tools, and the links the student shared); campus_account (sign in, sign up, the campus profile and sign-out); purchased_codes (bulk codes a tutorial centre bought: copy, WhatsApp, Unused or Redeemed); help_center (the School Vault Help Center: every feature's guide); help_article (id: a Help Center guide's id, from the list in your instructions); profile (profile and settings); notifications; ai_settings (AI service, model and key); website_past_papers (paid past papers on the partner ExamVault website, examvault.com.ng); website_plans (that website's own access plans, not School Vault passes). To start something on a screen, use navigate_campus_location, start_reading_timer, start_practice or open_notebook_mode instead.",
    parameters: obj(
      {
        screen: oneOf(OPENABLE_SCREENS, 'The screen.'),
        id: str('The id, for screens that need one.'),
        run: bool('true to open it after your answer (the student asked for it), false to show a button.'),
      },
      ['screen', 'run'],
    ),
  },
  {
    name: 'select_school',
    description:
      "Switches the school the app follows (for school news, the campus map and portal links) to the school the student names: a name, acronym or id, like \"UNILAG\" or \"Federal University of Technology, Akure\". The student's own school in their profile stays. It changes the app at once, with an Undo card, so only when the student asks or agrees. then: what to open next (campus_map, school_page, portal_login (returning students), course_registration, results, news, website, admission_portal (applicants: admission and Post-UTME), postgrad_portal (the PG school's applications), staff_portal or none); run true opens it after your answer, false shows it as a button. If the name fits several schools, the result lists them: ask which one.",
    parameters: obj(
      {
        school: str('The school: its name, acronym or id.'),
        then: oneOf(SCHOOL_NEXT, 'What to open for the school next. Default none.'),
        run: bool('true to open `then` after your answer, false to show it as a button.'),
      },
      ['school', 'run'],
    ),
  },
  {
    name: 'switch_workspace',
    description:
      "Switches the app's workspace, which decides what the app shows: applicant (JAMB, UTME, WAEC, NECO, Post-UTME, Direct Entry and admission), undergraduate (SchoolVault courses, past questions, CBT, CGPA and the student portal), postgraduate (thesis, proposals, defence practice, PG admission and funding) or lecturer (grants, promotion, course outlines, exam papers, supervision and the staff portal). The school, campus social, Study Notebook, planner and campus map stay in every workspace. It changes the app at once, with an Undo card, so only when the student asks or clearly agrees. open_hub true (default) also offers the workspace's hub; run true opens it after your answer.",
    parameters: obj(
      {
        workspace: oneOf(WORKSPACES, 'The workspace to switch to.'),
        open_hub: bool("true to open or offer the workspace's hub. Default true."),
        run: bool('true to open the hub after your answer, false to show it as a button.'),
      },
      ['workspace', 'run'],
    ),
  },
  {
    name: 'navigate_campus_location',
    description:
      "Opens the campus map of the school the app follows at a named place (a faculty, department, lecture hall, exam hall, library, hostel, office, gate or one of the student's saved places), with the way there from where the student is, the distance and the walking time. walk true (they want to be taken or shown the way) starts walking directions in full screen; false shows the place and the route. run true does it after your answer, false shows a button. Places come from OpenStreetMap, places classmates added in Map your campus, and the student's saved places. The way there follows only mapped walking paths: where none joins the student to the place, the map says \"Walking path not mapped yet\" and draws no line, so never promise a route; offer map_your_campus to record it; if the campus isn't loaded on the phone yet, the map loads it and searches there.",
    parameters: obj(
      {
        place: str('The place, as the student calls it, like "Faculty of Science" or "Main library".'),
        walk: bool('true to start walking directions. Default true.'),
        run: bool('true to open it after your answer, false to show a button.'),
      },
      ['place', 'run'],
    ),
  },
  {
    name: 'start_reading_timer',
    description:
      "Starts the reading timer and opens it: one focus session of `minutes`, or a marathon of `rounds` sessions with `break_minutes` breaks between them, for a course or topic if given (shown on the timer and kept in their reading log). Alarms ring at the end of each round when the student has them on. run true starts it after your answer (they asked to start one now); false shows a button that starts it. One session runs at a time.",
    parameters: obj(
      {
        minutes: { type: 'integer', description: 'Minutes of focused reading (in each round for a marathon), 5 to 240.' },
        rounds: { type: 'integer', description: 'Rounds for a marathon, 2 to 12. Default 1: a single session.' },
        break_minutes: { type: 'integer', description: 'Break between rounds, 1 to 60. Default 10.' },
        course_code: str('The course being read, like "CHM 101", if any.'),
        topic: str('What is being read, like "Organic chemistry", if any.'),
        run: bool('true to start it after your answer, false to show a button.'),
      },
      ['minutes', 'run'],
    ),
  },
  {
    name: 'start_practice',
    description:
      'Starts CBT practice in the app with questions from the packs on the phone: JAMB UTME subjects (english is Use of English) or a question pack by id (from get_app_data cbt, or one you wrote). count: questions per subject, default 20. timed: against the clock at UTME pace. exam true: the full UTME simulator instead (Use of English and three other subjects, timed, marked at the end). run true starts it after your answer; false shows a button. The result says how many questions each subject has on the phone.',
    parameters: obj(
      {
        subjects: { type: 'array', items: { type: 'string', enum: SUBJECT_SLUGS }, description: 'UTME subjects to practise.' },
        pack_id: str('A question pack to practise from, instead of or as well as subjects.'),
        count: { type: 'integer', description: 'Questions per subject, 1 to 100. Default 20.' },
        timed: bool('Against the clock. Default false.'),
        exam: bool('The full UTME simulator. Default false.'),
        run: bool('true to start it after your answer, false to show a button.'),
      },
      ['run'],
    ),
  },
  {
    name: 'open_notebook_mode',
    description:
      "Opens Notebook Mode for one of the student's Study Notebook notebooks (notebook_id from get_app_data notebook; default: the notebook the source_ids are in, else the one added to last), where its photos, videos, documents, web pages and text are listed with one-tap study tools. Use it when they ask to study or open a notebook (\"study my notebook\"). It can also tick sources in it (source_ids), start a study tool on the ticked sources, or on all of the notebook's read sources when none are ticked (action: breakdown: complete breakdown; keypoints: exam key points; quiz: a practice quiz they can take in the CBT engine; ask: answers `question` only from the notebook), or open a way to add to it (add: photos or video from the gallery, camera for a photo now, record for a video now, file, link or text). Results are saved in the notebook. run true does it after your answer; false shows a button.",
    parameters: obj(
      {
        notebook_id: str('The notebook. Default: the one the source_ids are in, else the latest.'),
        source_ids: { type: 'array', items: { type: 'string' }, description: 'Sources in the notebook to tick. Default: the ones ticked now.' },
        action: oneOf(NOTEBOOK_ACTIONS, 'A study tool to start on the ticked sources (all read sources when none are ticked).'),
        question: str('For ask: the question.'),
        add: oneOf(NOTEBOOK_ADD, 'Open a way to add to the notebook instead.'),
        run: bool('true to do it after your answer, false to show a button.'),
      },
      ['run'],
    ),
  },
  {
    name: 'create_note_or_task',
    description:
      "Saves something for the student straight from the chat, when they ask or agree. type note: a note in their notes (a summary, flashcards, a study plan, anything to keep) with a title and body, for a course if given. type reminder: an item in their study calendar (an exam, test, assignment deadline, class, reading plan or other task) on a date, at a time if known; the app reminds them before it. Shows a card with Open and Undo.",
    parameters: obj(
      {
        type: oneOf(['note', 'reminder'], 'note or reminder.'),
        title: str('A short title, like "Osmosis summary" or "MTH 101 exam".'),
        body: str('For a note: the note, with the app formatting ("# " heading, "- " points).'),
        course_code: str('For a note: the course it belongs to, like "CHM 101", if any.'),
        date: str('For a reminder: the day, as YYYY-MM-DD.'),
        time: str('For a reminder: the time, 24-hour HH:MM, if known.'),
        kind: oneOf(CALENDAR_KINDS, 'For a reminder: what kind of item. Default other.'),
        note: str('For a reminder: a short note, like the venue or what to bring.'),
        remind_minutes: { type: 'integer', description: 'For a reminder with a time: minutes before it to remind them. Default 30.' },
      },
      ['type', 'title'],
    ),
  },
];

/**
 * The tools as this build offers them. In a store build, open_screen's description leaves out the
 * screens it can't open there, and doesn't promise redeeming or bulk codes on the packages screen.
 */
export const ACTION_TOOLS: ToolSpec[] = STORE_BUILD
  ? ALL_ACTION_TOOLS.map((tool) => (tool.name === 'open_screen' ? { ...tool, description: storeScreenList(tool.description) } : tool))
  : ALL_ACTION_TOOLS;

function storeScreenList(description: string) {
  return description
    .replace(new RegExp(`; (${STORE_HIDDEN_SCREENS.join('|')}) \\([^()]*\\)`, 'g'), '')
    .replace(/\bpasses \([^()]*\)/, "passes (the packages on the student's account)");
}

export const ACTION_TOOL_NAMES = new Set(ACTION_TOOLS.map((t) => t.name));

/** What the chat says while one of these runs. */
export function actionStatus(name: string): string | null {
  switch (name) {
    case 'open_screen':
      return 'Opening…';
    case 'select_school':
      return 'Finding the school…';
    case 'navigate_campus_location':
      return 'Finding the place on the campus map…';
    case 'start_reading_timer':
      return 'Setting up your timer…';
    case 'start_practice':
      return 'Checking your questions…';
    case 'open_notebook_mode':
      return 'Opening your Study Notebook…';
    case 'create_note_or_task':
      return 'Saving…';
    case 'switch_workspace':
      return 'Switching workspace…';
    default:
      return null;
  }
}

/* ---------- open_screen */

export function openScreen(input: Input, env: ToolEnv): ToolOutcome {
  const screen = choice(input, 'screen', OPENABLE_SCREENS);
  const id = text(input, 'id', 200);
  const run = runFlag(input);
  if (SCREENS_WITH_ID.includes(screen) && !id) throw new BadInput(`The ${screen} screen needs an id.`);
  const data = env.data();
  const target = openTarget(screen, id, data);
  if (target.kind === 'missing') return { content: target.reason, isError: true };
  if (target.kind === 'here') return { content: json({ note: 'The student is already in this chat.' }) };
  return chipOutcome({ type: 'open', screen, ...(id ? { id } : null) }, data, run);
}

/* ---------- select_school */

/** The school someone means by a name, acronym or id; several when it isn't clear. */
export function findSchool(query: string): { school?: Institution; candidates: Institution[] } {
  const asked = query.trim();
  const byId = getInstitution(asked) ?? getInstitution(asked.toLowerCase());
  if (byId) return { school: byId, candidates: [] };
  const wanted = normalizeText(asked);
  if (!wanted) return { candidates: [] };
  const results = searchSchools(asked);
  const exact = results.filter((s) => normalizeText(s.acronym) === wanted || normalizeText(s.name) === wanted);
  if (exact.length === 1) return { school: exact[0], candidates: [] };
  if (exact.length > 1) return { candidates: exact.slice(0, 6) };
  if (results.length === 1) return { school: results[0], candidates: [] };
  return { candidates: results.slice(0, 6) };
}

function nextForSchool(next: SchoolNext, school: Institution): AppAction | null {
  if (next === 'campus_map') return { type: 'open', screen: 'campus_map', id: school.id };
  if (next === 'school_page') return { type: 'open', screen: 'school', id: school.id };
  const page = NEXT_PAGE[next];
  return page ? { type: 'portal', schoolId: school.id, page } : null;
}

export function selectSchool(input: Input, env: ToolEnv): ToolOutcome {
  const asked = text(input, 'school', 160, true);
  const next = maybeChoice(input, 'then', SCHOOL_NEXT) ?? 'none';
  const run = runFlag(input);
  const { school, candidates } = findSchool(asked);
  if (!school) {
    if (!candidates.length) return { content: `No Nigerian school in the app's list matches "${asked}". Ask the student for its full name.`, isError: true };
    return {
      content: json({
        not_switched: `"${asked}" fits more than one school. Ask the student which one, then call select_school with its id.`,
        schools: candidates.map((s) => ({ id: s.id, name: s.name, acronym: s.acronym || undefined, state: s.state })),
      }),
    };
  }
  const data = env.data();
  const before = activeSchoolId(data);
  const then = nextForSchool(next, school);
  const info = { id: school.id, name: school.name, acronym: school.acronym || undefined };
  const chip = then ? chipFor(then, data) : undefined;
  const plan = then ? (run ? { then_opens_after_your_answer: chip?.label } : { then_button: chip?.label }) : null;
  if (before === school.id) {
    return { content: json({ already_following: info, ...plan }), ...(chip ? { chip, auto: run } : null) };
  }
  env.dispatch({ type: 'activeSchool', schoolId: school.id });
  const previous = getInstitution(before);
  const action: AiAction = {
    icon: 'school',
    title: 'Switched your school',
    detail: `${school.name}${previous ? ` · was ${shortName(previous)}` : ''}`,
    open: chip ?? chipFor({ type: 'open', screen: 'school', id: school.id }, data),
    undo: [{ type: 'activeSchool', schoolId: data.activeSchoolId }],
  };
  return { content: json({ switched_to: info, previous: previous ? previous.name : null, ...plan }), action, ...(chip ? { chip, auto: run } : null) };
}

/* ---------- navigate_campus_location */

/** How long a campus question waits for the shared map to load, when the phone has no copy yet. */
const SHARED_MAP_WAIT = 3000;

export async function navigateCampusLocation(input: Input, env: ToolEnv): Promise<ToolOutcome> {
  const place = text(input, 'place', 120, true).replace(/\s+/g, ' ');
  const walk = flag(input, 'walk', true);
  const run = runFlag(input);
  const data = env.data();
  const schoolId = activeSchoolId(data);
  const school = getInstitution(schoolId);
  if (!school) return { content: "The student hasn't chosen a school, so there's no campus map yet. Ask which school, then use select_school.", isError: true };
  const pins = data.campusPins[school.id] ?? [];
  const mapData = await loadCampusData(school.id);
  // Places classmates added to the shared map: the copy on the phone, or a load that gets a few seconds at most.
  await Promise.race([ensureCommunityMap(school.id).catch(() => undefined), new Promise((done) => setTimeout(done, SHARED_MAP_WAIT))]);
  const shared = mapOf(getCommunityMap(school.id))?.places ?? [];
  const destinations = allDestinations(pins, mapData?.places ?? [], shared);
  const found = bestDestination(place, destinations);
  if (found) {
    return chipOutcome({ type: 'campus', schoolId: school.id, place: found.name, placeId: found.id, walk }, data, run, {
      school: school.name,
      place: { name: found.name, kind: found.kind, saved_by_student: found.saved || undefined },
    });
  }
  const action: AppAction = { type: 'campus', schoolId: school.id, place, walk };
  if (!mapData && !pins.length) {
    return chipOutcome(action, data, run, {
      school: school.name,
      note: `The ${shortName(school)} campus map isn't loaded on this phone yet, so the place can't be checked now. The map loads it and searches for "${place}"; if it isn't found the student picks from the search results.`,
    });
  }
  const near = searchDestinations(place, destinations, { limit: 5 }).map((r) => r.destination.name);
  return chipOutcome(action, data, run, {
    school: school.name,
    not_found: `No place on the ${shortName(school)} campus map matches "${place}" well. The map opens with that search so the student can look.`,
    similar_places: near.length ? near : undefined,
  });
}

/* ---------- start_reading_timer */

export function startReadingTimer(input: Input, env: ToolEnv): ToolOutcome {
  const minutes = integer(input, 'minutes', 5, 240, true) as number;
  const rounds = integer(input, 'rounds', 1, 12) ?? 1;
  const rest = integer(input, 'break_minutes', 1, 60) ?? 10;
  const course = normalizeCourseCode(text(input, 'course_code', 20) ?? '');
  const topic = text(input, 'topic', 60);
  const run = runFlag(input);
  const data = env.data();
  const running = data.reading.active;
  if (running) {
    const about = readingTitle(running);
    return {
      ...chipOutcome({ type: 'open', screen: 'reading_timer' }, data, run),
      content: json({
        not_started: `A reading session is already on the clock${about ? ` (${about})` : ''}. One runs at a time and the chat can't end it: the timer opens, where the student can end it and start this one.`,
      }),
    };
  }
  const action: AppAction = { type: 'reading', focus: minutes, rounds, rest, ...(course ? { courseCode: course } : null), ...(topic ? { topic } : null) };
  return chipOutcome(action, data, run, {
    plan: rounds > 1 ? `${rounds} rounds of ${minutes} min with ${rest}-min breaks` : `${minutes} min`,
    alarms: data.notifications.study && data.notifications.readingAlarms ? 'on' : 'off (the student can turn them on on the timer)',
  });
}

/* ---------- start_practice */

export async function startPractice(input: Input, env: ToolEnv): Promise<ToolOutcome> {
  const listed = textList(input, 'subjects', 6) ?? [];
  const packId = text(input, 'pack_id', 200);
  const count = integer(input, 'count', 1, 100) ?? DEFAULT_COUNT;
  const timed = flag(input, 'timed', false);
  const exam = flag(input, 'exam', false);
  const run = runFlag(input);
  const data = env.data();
  if (packId && !packExists(data, packId)) return { content: `No question pack with id ${packId} on this phone. get_app_data cbt lists them.`, isError: true };
  if (exam && packId) throw new BadInput('The UTME simulator uses every pack on the phone: give subjects, not pack_id.');
  const pack = packId ? [starterPack().meta, ...data.packs].find((p) => p.id === packId) : undefined;
  let subjects = [...new Set(listed.map((s) => subjectSlug(s)))].filter(Boolean);
  if (!subjects.length && pack) subjects = pack.subjects;
  if (!subjects.length) throw new BadInput('Give at least one subject, or a pack_id.');
  if (exam) {
    if (subjects.some((s) => !SUBJECT_SLUGS.includes(s))) throw new BadInput(`The UTME simulator takes UTME subjects: ${SUBJECT_SLUGS.join(', ')}.`);
    subjects = ['english', ...subjects.filter((s) => s !== 'english')];
    if (subjects.length !== 4) throw new BadInput('The UTME simulator needs Use of English and exactly three other subjects.');
  }
  const pool = bankItems(await loadAllQuestions(data.packs)).filter((item) => !packId || item.pack.id === packId);
  const counts = countBySubject(pool);
  const onPhone = Object.fromEntries(subjects.map((s) => [subjectName(s), counts[s] ?? 0]));
  const empty = subjects.filter((s) => !counts[s]);
  if (empty.length) {
    const available = Object.entries(countBySubject(pool))
      .sort((a, b) => b[1] - a[1])
      .map(([s, n]) => `${subjectName(s)} (${n})`);
    return {
      content: json({
        not_started: `No ${empty.map(subjectName).join(' or ')} questions are on this phone${pack ? ` in ${pack.title}` : ''}. More packs can be added in Question packs, or write some with create_practice_pack.`,
        subjects_with_questions: available.slice(0, 20),
      }),
      isError: true,
    };
  }
  const action: AppAction = { type: 'practice', subjects, count, timed: exam || timed, exam, ...(packId ? { packId } : null) };
  return chipOutcome(action, data, run, { questions_on_phone: onPhone, ...(exam ? null : { per_subject: Math.min(count, ...subjects.map((s) => counts[s] ?? 0)) }) });
}

/* ---------- open_notebook_mode */

export function openNotebookMode(input: Input, env: ToolEnv): ToolOutcome {
  const notebookId = text(input, 'notebook_id', 80);
  const ids = textList(input, 'source_ids', 30) ?? [];
  const action = maybeChoice(input, 'action', NOTEBOOK_ACTIONS);
  const question = text(input, 'question', 1000);
  const add = maybeChoice(input, 'add', NOTEBOOK_ADD);
  const run = runFlag(input);
  if (action && add) throw new BadInput('Give action or add, not both.');
  if (action === 'ask' && !question) throw new BadInput('The ask action needs the question.');
  const data = env.data();
  const { sources, selected, notebooks } = data.notebook;
  if (notebookId && !notebooks.some((n) => n.id === notebookId)) return { content: `No notebook with id ${notebookId}. get_app_data notebook lists them.`, isError: true };
  const unknown = ids.filter((id) => !sources.some((s) => s.id === id));
  if (unknown.length) return { content: `No Study Notebook source with id ${unknown.join(', ')}. get_app_data notebook lists them.`, isError: true };
  const notebook = notebookFor({ notebookId, sourceIds: ids }, data);
  if (notebook && ids.some((id) => sources.find((s) => s.id === id)?.notebookId !== notebook.id)) {
    return { content: `Some of those sources aren't in the notebook "${notebook.title}". Give sources from one notebook.`, isError: true };
  }
  const inBook = notebook ? sources.filter((s) => s.notebookId === notebook.id) : [];
  const ticked = ids.length ? ids : selected.filter((id) => inBook.some((s) => s.id === id));
  const using = (ticked.length ? inBook.filter((s) => ticked.includes(s.id)) : inBook).filter((s) => s.status === 'ready');
  if (action) {
    if (!notebook) return { content: 'The Study Notebook has no notebooks yet. Use add to start one with photos, a video, a file, a link or text.', isError: true };
    if (!using.length) {
      return {
        content: `Nothing in "${notebook.title}" can be studied yet: its photos and videos need to be read or written out by AI first (or the student can add notes to a video), or they can add a document or link.`,
        isError: true,
      };
    }
  }
  const step: AppAction = {
    type: 'notebook',
    ...(notebook ? { notebookId: notebook.id } : null),
    sourceIds: ids,
    ...(action ? { run: action } : null),
    ...(action === 'ask' && question ? { question } : null),
    ...(add ? { add } : null),
  };
  return chipOutcome(step, data, run, {
    ...(notebook ? { notebook: notebook.title, contents: contentsLine(inBook) } : { notebook: add ? 'a new notebook called My notebook' : 'none yet: the Study Notebook list opens' }),
    ...(action ? { studying: using.map((s) => `${s.title} (${kindOfSource(s)})`).slice(0, 10), saved_to_notebook_when_done: true } : null),
  });
}

/* ---------- create_note_or_task */

export function createNoteOrTask(input: Input, env: ToolEnv): ToolOutcome {
  const type = choice(input, 'type', ['note', 'reminder'] as const);
  const title = text(input, 'title', 120, true);
  const data = env.data();
  if (type === 'note') {
    const body = text(input, 'body', 20_000);
    if (!body) throw new BadInput('A note needs its "body".');
    const code = normalizeCourseCode(text(input, 'course_code', 20) ?? '');
    const now = env.now().getTime();
    const note: Note = { id: env.makeId(), title, body, ...(code ? { courseCode: code } : null), createdAt: now, updatedAt: now };
    env.dispatch({ type: 'saveNote', note });
    return {
      content: json({ saved: 'note', note_id: note.id }),
      action: {
        icon: 'note',
        title: 'Saved a note',
        detail: title,
        open: { action: { type: 'open', screen: 'note', id: note.id }, label: 'Open note' },
        undo: [{ type: 'deleteNote', id: note.id }],
      },
    };
  }
  const date = text(input, 'date', 10);
  if (!date) throw new BadInput('A reminder needs its "date" (YYYY-MM-DD).');
  if (!parseYmd(date)) throw new BadInput('"date" must be a real day written YYYY-MM-DD.');
  const at = time(input, 'time', false);
  const kind = maybeChoice(input, 'kind', CALENDAR_KINDS) ?? 'other';
  const note = text(input, 'note', 500);
  const remind = integer(input, 'remind_minutes', 0, 10_080);
  const event: CalendarEvent = {
    id: env.makeId(),
    title,
    date,
    kind,
    ...(at ? { time: at, remind: remind ?? 30 } : null),
    ...(note ? { note } : null),
  };
  env.dispatch({ type: 'saveEvent', event });
  const when = `${shortDate(date, env.now().getFullYear())}${at ? ` at ${at}` : ''}`;
  const { study, calendarReminders } = data.notifications;
  return {
    content: json({
      saved: 'reminder',
      event_id: event.id,
      when,
      reminder: study && calendarReminders ? (at ? `${remind ?? 30} min before` : 'at 7:30 that morning') : 'off: the student has calendar reminders turned off in Notifications',
    }),
    action: {
      icon: 'calendar',
      title: 'Added to your calendar',
      detail: `${title} · ${when}`,
      open: { action: { type: 'open', screen: 'calendar' }, label: 'Open calendar' },
      undo: [{ type: 'deleteEvent', id: event.id }],
    },
  };
}

/** Runs one of these tools, or returns null for a name that isn't one of them. Bad input throws BadInput. */
export async function runActionTool(name: string, input: Input, env: ToolEnv): Promise<ToolOutcome | null> {
  switch (name) {
    case 'open_screen':
      return openScreen(input, env);
    case 'select_school':
      return selectSchool(input, env);
    case 'navigate_campus_location':
      return navigateCampusLocation(input, env);
    case 'start_reading_timer':
      return startReadingTimer(input, env);
    case 'start_practice':
      return startPractice(input, env);
    case 'open_notebook_mode':
      return openNotebookMode(input, env);
    case 'create_note_or_task':
      return createNoteOrTask(input, env);
    case 'switch_workspace':
      return switchWorkspace(input, env);
    default:
      return null;
  }
}

/* ---------- switch_workspace */

/** Each workspace's hub, as a screen to open after switching. */
const WORKSPACE_HUB: Record<Workspace, AppScreen> = {
  applicant: 'admission_hub',
  undergraduate: 'courses',
  postgraduate: 'pg_research',
  lecturer: 'faculty_hub',
};

export function switchWorkspace(input: Input, env: ToolEnv): ToolOutcome {
  const workspace = choice(input, 'workspace', WORKSPACES);
  const open = flag(input, 'open_hub', true);
  const run = runFlag(input);
  const data = env.data();
  const before = workspaceOf(data.profile);
  const info = WORKSPACE_INFO[workspace];
  const hub: AppAction = { type: 'open', screen: WORKSPACE_HUB[workspace] };
  const chip = open ? chipFor(hub, data) : undefined;
  const plan = chip ? (run ? { then_opens_after_your_answer: chip.label } : { then_button: chip.label }) : null;
  if (before === workspace) {
    return { content: json({ already_in: workspaceLine(workspace), ...plan }), ...(chip ? { chip, auto: run } : null) };
  }
  const { workspace: oldWorkspace, role, level } = data.profile;
  env.dispatch({ type: 'profile', patch: switchWorkspacePatch(data.profile, workspace) });
  const action: AiAction = {
    icon: 'layers',
    title: 'Switched your workspace',
    detail: `${info.label} · ${info.hub}${before ? ` · was ${WORKSPACE_INFO[before].label}` : ''}`,
    open: chip ?? chipFor(hub, data),
    undo: [{ type: 'profile', patch: { workspace: oldWorkspace, role, level } }],
  };
  return {
    content: json({ switched_to: workspaceLine(workspace), previous: before ? workspaceLine(before) : null, shows: info.blurb, ...plan }),
    action,
    ...(chip ? { chip, auto: run } : null),
  };
}

