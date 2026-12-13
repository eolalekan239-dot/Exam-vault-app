/**
 * On-device app data, saved with AsyncStorage so the app works offline.
 *
 * Pages and posts live on this phone for now: sharing them with classmates needs a
 * server (see README, "Campus network backend").
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, useContext, useEffect, useReducer, type ReactNode } from 'react';

import { currentSchoolId } from '@/data/institutions';

import type {
  ActiveReading,
  AppData,
  AppearancePreference,
  AutofillPrefs,
  CalendarEvent,
  CampusPin,
  CbtAttempt,
  ClassEntry,
  CgpaCourse,
  GradeScale,
  MotionPreference,
  Note,
  NotificationPrefs,
  PackMeta,
  Page,
  PortalSnapshot,
  Post,
  Notebook,
  NotebookOutput,
  NotebookSource,
  Profile,
  ReadingSession,
  StoreItem,
  StudyNotebook,
} from './types';

/** Also read by the background news check (services/newsAlerts), which runs without the app's screens. */
export const STORAGE_KEY = 'examvault:data:v1';

export const INITIAL_DATA: AppData = {
  profile: { name: '', role: 'student', onboarded: false },
  appearance: 'system',
  motion: 'auto',
  dataSaver: false,
  savedCourses: [],
  recentCourses: [],
  quiz: {},
  cgpa: { scale: 5, semesters: [] },
  timetable: [],
  pages: [],
  joinedPages: [],
  posts: [],
  likedPosts: [],
  portalLinks: {},
  portal: {},
  savedLogins: [],
  autofill: { enabled: true, autoSubmit: false },
  notes: [],
  calendar: [],
  reading: { sessions: [], dailyGoal: 60 },
  cbt: { attempts: [], bookmarks: [] },
  packs: [],
  storefront: [],
  campusPins: {},
  campusCenters: {},
  campusSearches: {},
  notifications: { study: true, classLead: 15, readingAlarms: true, calendarReminders: true, news: true },
  notebook: { notebooks: [], sources: [], outputs: [], selected: [] },
};

/** Every change the app makes to its data. SchoolVault AI's changes are these too, so each can be undone. */
export type StoreAction =
  | { type: 'load'; data: AppData }
  | { type: 'profile'; patch: Partial<Profile> }
  | { type: 'appearance'; value: AppearancePreference }
  | { type: 'motion'; value: MotionPreference }
  | { type: 'dataSaver'; value: boolean }
  | { type: 'toggleSaved'; courseId: string }
  | { type: 'visit'; courseId: string }
  | { type: 'quiz'; courseId: string; score: number; total: number }
  | { type: 'cgpaScale'; scale: GradeScale }
  | { type: 'addSemester'; name: string; id?: string }
  | { type: 'removeSemester'; semesterId: string }
  | { type: 'addCgpaCourse'; semesterId: string; course: CgpaCourse }
  | { type: 'removeCgpaCourse'; semesterId: string; courseId: string }
  | { type: 'cgpaGrade'; semesterId: string; courseId: string; grade: string }
  | { type: 'addClass'; entry: ClassEntry }
  | { type: 'removeClass'; id: string }
  | { type: 'createPage'; page: Page }
  | { type: 'joinPage'; pageId: string }
  | { type: 'leavePage'; pageId: string }
  | { type: 'deletePage'; pageId: string }
  | { type: 'addPost'; post: Post }
  | { type: 'deletePost'; postId: string }
  | { type: 'toggleLike'; postId: string }
  | { type: 'savePortalLink'; key: string; url: string }
  | { type: 'forgetPortalLink'; key: string }
  | { type: 'activeSchool'; schoolId: string | undefined }
  | { type: 'portalSnapshot'; snapshot: PortalSnapshot }
  | { type: 'forgetPortal'; schoolId: string }
  | { type: 'savedLogin'; schoolId: string; saved: boolean }
  | { type: 'autofill'; patch: Partial<AutofillPrefs> }
  | { type: 'saveNote'; note: Note }
  | { type: 'deleteNote'; id: string }
  | { type: 'saveEvent'; event: CalendarEvent }
  | { type: 'deleteEvent'; id: string }
  | { type: 'addReading'; session: ReadingSession }
  | { type: 'readingGoal'; minutes: number }
  | { type: 'readingActive'; value: ActiveReading | undefined }
  | { type: 'addCbtAttempt'; attempt: CbtAttempt }
  | { type: 'toggleQuestionBookmark'; id: string }
  | { type: 'savePack'; pack: PackMeta }
  | { type: 'removePack'; id: string }
  | { type: 'saveStoreItem'; item: StoreItem }
  | { type: 'deleteStoreItem'; id: string }
  | { type: 'saveCampusPin'; schoolId: string; pin: CampusPin }
  | { type: 'removeCampusPin'; schoolId: string; id: string }
  | { type: 'campusCenter'; schoolId: string; point: { lat: number; lon: number } }
  | { type: 'campusSearched'; schoolId: string; placeId: string; name: string }
  | { type: 'notifications'; patch: Partial<NotificationPrefs> }
  | { type: 'targetCgpa'; value: number | undefined }
  | { type: 'importSemester'; name: string; courses: CgpaCourse[] }
  | { type: 'saveNotebook'; notebook: Notebook }
  /** Removes a notebook and its sources (delete their files first); write-ups made from it stay. */
  | { type: 'removeNotebook'; id: string }
  | { type: 'saveNotebookSource'; source: NotebookSource }
  | { type: 'removeNotebookSource'; id: string }
  | { type: 'selectNotebookSources'; ids: string[] }
  | { type: 'saveNotebookOutput'; output: NotebookOutput }
  | { type: 'removeNotebookOutput'; id: string }
  | { type: 'reset' };

function toggle(list: string[], id: string) {
  return list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
}

/** Applies one change to the data. Exported so SchoolVault AI can see its own changes before the screen re-renders. */
export function reduceAppData(state: AppData, action: StoreAction): AppData {
  switch (action.type) {
    case 'load':
      return action.data;
    case 'profile':
      return { ...state, profile: { ...state.profile, ...action.patch } };
    case 'appearance':
      return { ...state, appearance: action.value };
    case 'motion':
      return { ...state, motion: action.value };
    case 'dataSaver':
      return { ...state, dataSaver: action.value };
    case 'toggleSaved':
      return { ...state, savedCourses: toggle(state.savedCourses, action.courseId) };
    case 'visit':
      return {
        ...state,
        recentCourses: [action.courseId, ...state.recentCourses.filter((id) => id !== action.courseId)].slice(0, 12),
      };
    case 'quiz': {
      const old = state.quiz[action.courseId];
      return {
        ...state,
        quiz: {
          ...state.quiz,
          [action.courseId]: {
            best: Math.max(old?.best ?? 0, action.score),
            last: action.score,
            total: action.total,
            attempts: (old?.attempts ?? 0) + 1,
            at: Date.now(),
          },
        },
      };
    }
    case 'cgpaScale':
      return { ...state, cgpa: { ...state.cgpa, scale: action.scale } };
    case 'addSemester':
      return {
        ...state,
        cgpa: {
          ...state.cgpa,
          semesters: [...state.cgpa.semesters, { id: action.id ?? makeId(), name: action.name, courses: [] }],
        },
      };
    case 'removeSemester':
      return {
        ...state,
        cgpa: { ...state.cgpa, semesters: state.cgpa.semesters.filter((s) => s.id !== action.semesterId) },
      };
    case 'addCgpaCourse':
      return {
        ...state,
        cgpa: {
          ...state.cgpa,
          semesters: state.cgpa.semesters.map((s) =>
            s.id === action.semesterId ? { ...s, courses: [...s.courses, action.course] } : s,
          ),
        },
      };
    case 'removeCgpaCourse':
      return {
        ...state,
        cgpa: {
          ...state.cgpa,
          semesters: state.cgpa.semesters.map((s) =>
            s.id === action.semesterId ? { ...s, courses: s.courses.filter((c) => c.id !== action.courseId) } : s,
          ),
        },
      };
    case 'cgpaGrade':
      return {
        ...state,
        cgpa: {
          ...state.cgpa,
          semesters: state.cgpa.semesters.map((s) =>
            s.id === action.semesterId
              ? { ...s, courses: s.courses.map((c) => (c.id === action.courseId ? { ...c, grade: action.grade } : c)) }
              : s,
          ),
        },
      };
    case 'addClass':
      return { ...state, timetable: [...state.timetable, action.entry] };
    case 'removeClass':
      return { ...state, timetable: state.timetable.filter((c) => c.id !== action.id) };
    case 'createPage':
      return { ...state, pages: [action.page, ...state.pages], joinedPages: toggleOn(state.joinedPages, action.page.id) };
    case 'joinPage':
      return { ...state, joinedPages: toggleOn(state.joinedPages, action.pageId) };
    case 'leavePage':
      return { ...state, joinedPages: state.joinedPages.filter((id) => id !== action.pageId) };
    case 'deletePage':
      return {
        ...state,
        pages: state.pages.filter((p) => p.id !== action.pageId),
        joinedPages: state.joinedPages.filter((id) => id !== action.pageId),
        posts: state.posts.filter((p) => p.pageId !== action.pageId),
      };
    case 'addPost':
      return { ...state, posts: [action.post, ...state.posts] };
    case 'deletePost':
      return { ...state, posts: state.posts.filter((p) => p.id !== action.postId) };
    case 'toggleLike':
      return { ...state, likedPosts: toggle(state.likedPosts, action.postId) };
    case 'savePortalLink':
      return { ...state, portalLinks: { ...state.portalLinks, [action.key]: action.url } };
    case 'forgetPortalLink': {
      const { [action.key]: _removed, ...rest } = state.portalLinks;
      return { ...state, portalLinks: rest };
    }
    case 'activeSchool':
      return { ...state, activeSchoolId: action.schoolId };
    case 'portalSnapshot':
      return { ...state, portal: { ...state.portal, [action.snapshot.schoolId]: action.snapshot } };
    case 'forgetPortal': {
      const { [action.schoolId]: _removed, ...rest } = state.portal;
      return { ...state, portal: rest };
    }
    case 'savedLogin':
      return {
        ...state,
        savedLogins: action.saved ? toggleOn(state.savedLogins, action.schoolId) : state.savedLogins.filter((id) => id !== action.schoolId),
      };
    case 'autofill':
      return { ...state, autofill: { ...state.autofill, ...action.patch } };
    case 'saveNote':
      return { ...state, notes: upsert(state.notes, action.note) };
    case 'deleteNote':
      return { ...state, notes: state.notes.filter((n) => n.id !== action.id) };
    case 'saveEvent':
      return { ...state, calendar: upsert(state.calendar, action.event) };
    case 'deleteEvent':
      return { ...state, calendar: state.calendar.filter((e) => e.id !== action.id) };
    case 'addReading':
      // The timer can be on two screens at once; a session is logged once.
      if (state.reading.sessions.some((s) => s.id === action.session.id)) return state;
      // The last 500 sessions are plenty for streaks and weekly totals.
      return { ...state, reading: { ...state.reading, sessions: [action.session, ...state.reading.sessions].slice(0, 500) } };
    case 'readingGoal':
      return { ...state, reading: { ...state.reading, dailyGoal: action.minutes } };
    case 'readingActive':
      return { ...state, reading: { ...state.reading, active: action.value } };
    case 'addCbtAttempt':
      return { ...state, cbt: { ...state.cbt, attempts: [action.attempt, ...state.cbt.attempts].slice(0, 100) } };
    case 'toggleQuestionBookmark':
      return { ...state, cbt: { ...state.cbt, bookmarks: toggle(state.cbt.bookmarks, action.id) } };
    case 'savePack':
      return { ...state, packs: upsert(state.packs, action.pack) };
    case 'removePack':
      return {
        ...state,
        packs: state.packs.filter((p) => p.id !== action.id),
        storefront: state.storefront.filter((item) => item.packId !== action.id),
      };
    case 'saveStoreItem':
      return { ...state, storefront: upsert(state.storefront, action.item) };
    case 'deleteStoreItem':
      return { ...state, storefront: state.storefront.filter((item) => item.id !== action.id) };
    case 'saveCampusPin':
      return { ...state, campusPins: { ...state.campusPins, [action.schoolId]: upsert(state.campusPins[action.schoolId] ?? [], action.pin) } };
    case 'removeCampusPin':
      return {
        ...state,
        campusPins: {
          ...state.campusPins,
          [action.schoolId]: (state.campusPins[action.schoolId] ?? []).filter((pin) => pin.id !== action.id),
        },
      };
    case 'campusCenter':
      return { ...state, campusCenters: { ...state.campusCenters, [action.schoolId]: action.point } };
    case 'campusSearched': {
      const counts = state.campusSearches[action.schoolId] ?? {};
      const count = (counts[action.placeId]?.count ?? 0) + 1;
      // The 40 places looked for most recently are kept, this one first.
      const others = Object.entries(counts).filter(([id]) => id !== action.placeId);
      const kept = [[action.placeId, { name: action.name, count, at: Date.now() }] as const, ...others.sort((a, b) => b[1].at - a[1].at)].slice(0, 40);
      return { ...state, campusSearches: { ...state.campusSearches, [action.schoolId]: Object.fromEntries(kept) } };
    }
    case 'notifications':
      return { ...state, notifications: { ...state.notifications, ...action.patch } };
    case 'targetCgpa':
      return { ...state, targetCgpa: action.value };
    case 'importSemester':
      return {
        ...state,
        cgpa: {
          ...state.cgpa,
          semesters: [...state.cgpa.semesters, { id: makeId(), name: action.name, courses: action.courses }],
        },
      };
    case 'saveNotebook':
      return { ...state, notebook: { ...state.notebook, notebooks: upsert(state.notebook.notebooks, action.notebook) } };
    case 'removeNotebook': {
      const gone = new Set(state.notebook.sources.filter((s) => s.notebookId === action.id).map((s) => s.id));
      return {
        ...state,
        notebook: {
          ...state.notebook,
          notebooks: state.notebook.notebooks.filter((n) => n.id !== action.id),
          sources: state.notebook.sources.filter((s) => !gone.has(s.id)),
          selected: state.notebook.selected.filter((id) => !gone.has(id)),
          outputs: state.notebook.outputs.map((o) => (o.notebookId === action.id ? { ...o, notebookId: undefined } : o)),
        },
      };
    }
    case 'saveNotebookSource': {
      const { notebooks, sources } = state.notebook;
      const added = !sources.some((s) => s.id === action.source.id);
      const at = action.source.addedAt;
      return {
        ...state,
        notebook: {
          ...state.notebook,
          sources: upsert(sources, action.source),
          // Adding to a notebook brings it to the top of the list.
          notebooks: added ? notebooks.map((n) => (n.id === action.source.notebookId && at > n.updatedAt ? { ...n, updatedAt: at } : n)) : notebooks,
        },
      };
    }
    case 'removeNotebookSource':
      return {
        ...state,
        notebook: {
          ...state.notebook,
          sources: state.notebook.sources.filter((s) => s.id !== action.id),
          selected: state.notebook.selected.filter((id) => id !== action.id),
        },
      };
    case 'selectNotebookSources': {
      const known = new Set(state.notebook.sources.map((s) => s.id));
      return { ...state, notebook: { ...state.notebook, selected: [...new Set(action.ids)].filter((id) => known.has(id)) } };
    }
    case 'saveNotebookOutput':
      return { ...state, notebook: { ...state.notebook, outputs: upsert(state.notebook.outputs, action.output) } };
    case 'removeNotebookOutput':
      return { ...state, notebook: { ...state.notebook, outputs: state.notebook.outputs.filter((o) => o.id !== action.id) } };
    case 'reset':
      return { ...INITIAL_DATA };
  }
}

/** Replaces the item with the same id, or adds it at the top. */
function upsert<T extends { id: string }>(list: T[], item: T): T[] {
  return list.some((x) => x.id === item.id) ? list.map((x) => (x.id === item.id ? item : x)) : [item, ...list];
}

function toggleOn(list: string[], id: string) {
  return list.includes(id) ? list : [...list, id];
}

export function makeId() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function makeInviteCode() {
  let code = '';
  for (let i = 0; i < 6; i++) code += INVITE_ALPHABET[Math.floor(Math.random() * INVITE_ALPHABET.length)];
  return code;
}

type Store = { data: AppData; ready: boolean; dispatch: (action: StoreAction) => void };

const StoreContext = createContext<Store | null>(null);

type State = { data: AppData; ready: boolean };

function rootReducer(state: State, action: StoreAction | { type: 'ready' }): State {
  if (action.type === 'ready') return { ...state, ready: true };
  return { ...state, data: reduceAppData(state.data, action) };
}

/**
 * Data saved by an older version of the app lacks the newer settings: they start at their defaults,
 * including any setting added to a group the phone already has.
 */
export function withDefaults(saved: Partial<AppData>): AppData {
  return {
    ...INITIAL_DATA,
    ...saved,
    profile: { ...INITIAL_DATA.profile, ...saved.profile },
    autofill: { ...INITIAL_DATA.autofill, ...saved.autofill },
    reading: { ...INITIAL_DATA.reading, ...saved.reading },
    cbt: { ...INITIAL_DATA.cbt, ...saved.cbt },
    notifications: { ...INITIAL_DATA.notifications, ...saved.notifications },
    notebook: withNotebooks({ ...INITIAL_DATA.notebook, ...saved.notebook }),
  };
}

/** The notebook made for sources added before the Study Notebook had notebooks. */
export const FIRST_NOTEBOOK_ID = 'notebook-1';

/**
 * Sources saved before the Study Notebook had notebooks (or whose notebook is gone) go into one
 * called "My notebook", with the write-ups made from them.
 */
function withNotebooks(book: StudyNotebook): StudyNotebook {
  const notebooks = Array.isArray(book.notebooks) ? book.notebooks : [];
  const known = new Set(notebooks.map((n) => n.id));
  const loose = book.sources.filter((s) => !s.notebookId || !known.has(s.notebookId));
  if (!loose.length) return { ...book, notebooks };
  const times = loose.map((s) => s.addedAt).filter((t) => Number.isFinite(t));
  const first: Notebook = notebooks.find((n) => n.id === FIRST_NOTEBOOK_ID) ?? {
    id: FIRST_NOTEBOOK_ID,
    title: 'My notebook',
    createdAt: times.length ? Math.min(...times) : Date.now(),
    updatedAt: times.length ? Math.max(...times) : Date.now(),
  };
  const moved = new Set(loose.map((s) => s.id));
  return {
    ...book,
    notebooks: known.has(first.id) ? notebooks : [first, ...notebooks],
    sources: book.sources.map((s) => (moved.has(s.id) ? { ...s, notebookId: first.id } : s)),
    outputs: book.outputs.map((o) => (!o.notebookId && o.sourceIds.some((id) => moved.has(id)) ? { ...o, notebookId: first.id } : o)),
  };
}

/**
 * Points data saved under a school's old id at its current id (see MOVED_IDS in data/institutions),
 * so the student keeps their school and the School Hub pages they saved.
 */
function withCurrentSchoolIds(data: AppData): AppData {
  const portalLinks: Record<string, string> = {};
  for (const [key, url] of Object.entries(data.portalLinks)) {
    const at = key.lastIndexOf(':');
    const current = at > 0 ? currentSchoolId(key.slice(0, at)) + key.slice(at) : key;
    // A page saved under the current id wins over one saved under the old id.
    if (current === key || !(current in portalLinks)) portalLinks[current] = url;
  }
  const { schoolId } = data.profile;
  const byCurrentId = <T,>(record: Record<string, T>) => {
    const out: Record<string, T> = {};
    for (const [id, value] of Object.entries(record)) {
      const current = currentSchoolId(id);
      if (current === id || !(current in out)) out[current] = value;
    }
    return out;
  };
  return {
    ...data,
    profile: { ...data.profile, schoolId: schoolId && currentSchoolId(schoolId) },
    activeSchoolId: data.activeSchoolId && currentSchoolId(data.activeSchoolId),
    portalLinks,
    portal: Object.fromEntries(Object.entries(byCurrentId(data.portal)).map(([id, snap]) => [id, { ...snap, schoolId: id }])),
    savedLogins: [...new Set(data.savedLogins.map(currentSchoolId))],
    campusPins: byCurrentId(data.campusPins),
    campusCenters: byCurrentId(data.campusCenters),
    campusSearches: byCurrentId(data.campusSearches),
  };
}

export function AppStoreProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(rootReducer, { data: INITIAL_DATA, ready: false });

  useEffect(() => {
    let cancelled = false;
    AsyncStorage.getItem(STORAGE_KEY)
      .then((raw) => {
        if (cancelled) return;
        if (raw) {
          const saved = JSON.parse(raw) as Partial<AppData>;
          dispatch({ type: 'load', data: withCurrentSchoolIds(withDefaults(saved)) });
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) dispatch({ type: 'ready' });
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!state.ready) return;
    const timer = setTimeout(() => {
      AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(state.data)).catch(() => {});
    }, 250);
    return () => clearTimeout(timer);
  }, [state.data, state.ready]);

  return (
    <StoreContext.Provider value={{ data: state.data, ready: state.ready, dispatch }}>
      {children}
    </StoreContext.Provider>
  );
}

export function useStore() {
  const store = useContext(StoreContext);
  if (!store) throw new Error('useStore must be used inside AppStoreProvider');
  return store;
}
