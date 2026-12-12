/**
 * The examvault.com.ng backend, for the Undergraduate workspace: departmental past questions,
 * worked marking schemes and key points for a course. It stays switched off until the API's
 * address and key are added to the build:
 *
 *   EXPO_PUBLIC_EXAMVAULT_API_URL   e.g. https://www.examvault.com.ng/api
 *   EXPO_PUBLIC_EXAMVAULT_API_KEY   a read-only key for these endpoints (it ships inside the app,
 *                                    so it must never be an admin or secret key)
 *
 * The contract the client expects (JSON, the key in an `X-API-Key` header):
 *
 *   GET {url}/v1/courses/{code}/questions   → { questions: ExamvaultQuestion[] }
 *   GET {url}/v1/courses/{code}/key-points  → { key_points: string[] }
 *
 * Every answer is kept on the phone, so a course opened once still shows its questions offline.
 * A fresh copy is fetched when the saved one is more than a day old.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';

export type ExamvaultQuestion = {
  id: string;
  course_code: string;
  year?: number;
  session?: string;
  kind?: 'mcq' | 'theory';
  question: string;
  options?: string[];
  /** Index of the right option, for multiple choice. */
  answer?: number;
  marks?: number;
  /** The worked marking scheme. */
  marking_scheme?: string;
  topic?: string;
};

export type ExamvaultCourse = { questions: ExamvaultQuestion[]; keyPoints: string[]; fetchedAt: number };

const CACHE_PREFIX = 'examvault:api:v1:';
const FRESH_MS = 24 * 3600_000;
const TIMEOUT_MS = 15_000;

function config() {
  const url = (process.env.EXPO_PUBLIC_EXAMVAULT_API_URL ?? '').trim().replace(/\/+$/, '');
  const key = (process.env.EXPO_PUBLIC_EXAMVAULT_API_KEY ?? '').trim();
  return /^https:\/\//i.test(url) && key.length >= 8 ? { url, key } : null;
}

/** True once the build has the API's address and key. */
export function examvaultApiReady() {
  return config() !== null;
}

/** A course code as the API expects it: "MTH 101" → "MTH101". */
export function apiCourseCode(code: string) {
  return code.replace(/\s+/g, '').toUpperCase();
}

async function getJson(path: string): Promise<unknown> {
  const api = config();
  if (!api) throw new Error('not_configured');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(`${api.url}${path}`, { headers: { Accept: 'application/json', 'X-API-Key': api.key }, signal: controller.signal });
    if (!response.ok) throw new Error(`http_${response.status}`);
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

function readQuestion(raw: unknown, code: string): ExamvaultQuestion | null {
  if (!raw || typeof raw !== 'object') return null;
  const q = raw as Record<string, unknown>;
  const text = typeof q.question === 'string' ? q.question.trim() : '';
  if (!text) return null;
  const options = Array.isArray(q.options) ? q.options.filter((o): o is string => typeof o === 'string') : undefined;
  return {
    id: String(q.id ?? `${code}-${text.slice(0, 24)}`),
    course_code: typeof q.course_code === 'string' ? q.course_code : code,
    ...(typeof q.year === 'number' ? { year: q.year } : null),
    ...(typeof q.session === 'string' ? { session: q.session } : null),
    kind: q.kind === 'theory' || !options?.length ? 'theory' : 'mcq',
    question: text,
    ...(options?.length ? { options } : null),
    ...(typeof q.answer === 'number' ? { answer: q.answer } : null),
    ...(typeof q.marks === 'number' ? { marks: q.marks } : null),
    ...(typeof q.marking_scheme === 'string' ? { marking_scheme: q.marking_scheme } : null),
    ...(typeof q.topic === 'string' ? { topic: q.topic } : null),
  };
}

async function readSaved(code: string): Promise<ExamvaultCourse | null> {
  try {
    const raw = await AsyncStorage.getItem(CACHE_PREFIX + code);
    return raw ? (JSON.parse(raw) as ExamvaultCourse) : null;
  } catch {
    return null;
  }
}

/**
 * A course's past questions and key points: the saved copy when it's fresh, otherwise from the
 * API (falling back to the saved copy when offline). Null when the API isn't set up or nothing came.
 */
export async function loadExamvaultCourse(courseCode: string, options: { refresh?: boolean } = {}): Promise<{ course: ExamvaultCourse | null; offline: boolean }> {
  if (!examvaultApiReady()) return { course: null, offline: false };
  const code = apiCourseCode(courseCode);
  const saved = await readSaved(code);
  if (saved && !options.refresh && Date.now() - saved.fetchedAt < FRESH_MS) return { course: saved, offline: false };
  try {
    const [questions, points] = await Promise.all([
      getJson(`/v1/courses/${encodeURIComponent(code)}/questions`),
      getJson(`/v1/courses/${encodeURIComponent(code)}/key-points`).catch(() => null),
    ]);
    const list = (questions as { questions?: unknown[] } | null)?.questions;
    const keyList = (points as { key_points?: unknown[] } | null)?.key_points;
    const course: ExamvaultCourse = {
      questions: Array.isArray(list) ? list.map((q) => readQuestion(q, code)).filter((q): q is ExamvaultQuestion => !!q) : [],
      keyPoints: Array.isArray(keyList) ? keyList.filter((p): p is string => typeof p === 'string') : [],
      fetchedAt: Date.now(),
    };
    await AsyncStorage.setItem(CACHE_PREFIX + code, JSON.stringify(course)).catch(() => {});
    return { course, offline: false };
  } catch {
    return { course: saved, offline: !!saved };
  }
}

/**
 * A course's questions from examvault.com.ng for a screen; stays empty until the API is set up.
 * `refresh` fetches a fresh copy, keeping the saved one if the phone is offline.
 */
export function useExamvaultCourse(courseCode: string | undefined) {
  const [state, setState] = useState<{ code?: string; course: ExamvaultCourse | null; offline: boolean; loading: boolean }>({
    course: null,
    offline: false,
    loading: false,
  });
  const [refreshing, setRefreshing] = useState(false);
  const ready = examvaultApiReady();

  useEffect(() => {
    if (!ready || !courseCode) return;
    let current = true;
    loadExamvaultCourse(courseCode).then((result) => {
      if (current) setState({ code: courseCode, ...result, loading: false });
    });
    return () => {
      current = false;
    };
  }, [ready, courseCode]);

  const refresh = async () => {
    if (!ready || !courseCode) return;
    setRefreshing(true);
    try {
      const result = await loadExamvaultCourse(courseCode, { refresh: true });
      setState({ code: courseCode, ...result, loading: false });
    } finally {
      setRefreshing(false);
    }
  };

  return { ready, refresh, refreshing, ...(state.code === courseCode ? state : { course: null, offline: false, loading: ready && !!courseCode }) };
}
