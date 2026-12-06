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
  AppData,
  AppearancePreference,
  ClassEntry,
  CgpaCourse,
  GradeScale,
  MotionPreference,
  Page,
  Post,
  Profile,
} from './types';

const STORAGE_KEY = 'examvault:data:v1';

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
};

type Action =
  | { type: 'load'; data: AppData }
  | { type: 'profile'; patch: Partial<Profile> }
  | { type: 'appearance'; value: AppearancePreference }
  | { type: 'motion'; value: MotionPreference }
  | { type: 'dataSaver'; value: boolean }
  | { type: 'toggleSaved'; courseId: string }
  | { type: 'visit'; courseId: string }
  | { type: 'quiz'; courseId: string; score: number; total: number }
  | { type: 'cgpaScale'; scale: GradeScale }
  | { type: 'addSemester'; name: string }
  | { type: 'removeSemester'; semesterId: string }
  | { type: 'addCgpaCourse'; semesterId: string; course: CgpaCourse }
  | { type: 'removeCgpaCourse'; semesterId: string; courseId: string }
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
  | { type: 'reset' };

function toggle(list: string[], id: string) {
  return list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
}

function reducer(state: AppData, action: Action): AppData {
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
          semesters: [...state.cgpa.semesters, { id: makeId(), name: action.name, courses: [] }],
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
    case 'reset':
      return { ...INITIAL_DATA };
  }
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

type Store = { data: AppData; ready: boolean; dispatch: (action: Action) => void };

const StoreContext = createContext<Store | null>(null);

type State = { data: AppData; ready: boolean };

function rootReducer(state: State, action: Action | { type: 'ready' }): State {
  if (action.type === 'ready') return { ...state, ready: true };
  return { ...state, data: reducer(state.data, action) };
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
  return { ...data, profile: { ...data.profile, schoolId: schoolId && currentSchoolId(schoolId) }, portalLinks };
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
          dispatch({
            type: 'load',
            data: withCurrentSchoolIds({ ...INITIAL_DATA, ...saved, profile: { ...INITIAL_DATA.profile, ...saved.profile } }),
          });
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
