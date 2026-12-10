/**
 * SchoolVault catalog, generated from the website's own course catalogue
 * (scripts/generate-catalog.py). Tracks, faculties, departments and courses match
 * examvault.com.ng; key points are the free key points shown on the website; the
 * quiz items are fresh practice questions from the website's question templates.
 */
import catalogJson from './generated/catalog.json';
import keyPointsJson from './generated/key-points.json';
import quizJson from './generated/quiz.json';

export type Track = {
  slug: string;
  name: string;
  short: string;
  kind: 'tertiary' | 'exam';
  curriculum: string;
  description: string;
  note: string;
};

export type PaperInfo = { label: string; scheme: boolean };

export type Course = {
  id: string;
  track: string;
  faculty: string;
  facultyId: string;
  department: string;
  departmentId: string;
  code: string;
  title: string;
  level: number;
  semester: string;
  free: boolean;
  /** Slug of the course page on examvault.com.ng. */
  slug: string;
  topics: number;
  quiz: number;
  papers: PaperInfo[];
};

export type KeyPoint = { t: string; n?: string; f?: string[]; x?: string[] };
export type KeyTopic = { topic: string; points: KeyPoint[] };

/** One objective question: text, four options, index of the answer, worked solution steps. */
export type QuizItem = { q: string; o: string[]; k: number; s: string[] };

const catalog = catalogJson as { tracks: Track[]; courses: Course[] };
const keyPoints = keyPointsJson as Record<string, KeyTopic[]>;
const quizzes = quizJson as Record<string, QuizItem[]>;

export const TRACKS = catalog.tracks;
export const COURSES = catalog.courses;

const courseById = new Map(COURSES.map((c) => [c.id, c]));

export function getTrack(slug: string | undefined) {
  return TRACKS.find((t) => t.slug === slug);
}

export function getCourse(id: string | undefined) {
  return id ? courseById.get(id) : undefined;
}

export function getKeyPoints(id: string): KeyTopic[] {
  return keyPoints[id] ?? [];
}

export function getQuiz(id: string): QuizItem[] {
  return quizzes[id] ?? [];
}

export function levelLabel(level: number) {
  if (level === 1) return 'Junior secondary';
  if (level === 2) return 'Senior secondary';
  if (level === 3) return 'Advanced level';
  return `${level} Level`;
}

export function semesterLabel(semester: string) {
  if (semester === 'first') return 'First semester';
  if (semester === 'second') return 'Second semester';
  return '';
}

function unique<T>(items: T[], key: (item: T) => string) {
  const seen = new Set<string>();
  return items.filter((item) => {
    const k = key(item);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

export type Option = { id: string; label: string };

export function facultiesFor(track: string): Option[] {
  return unique(
    COURSES.filter((c) => c.track === track),
    (c) => c.facultyId,
  ).map((c) => ({ id: c.facultyId, label: c.faculty }));
}

export function departmentsFor(facultyId: string): Option[] {
  return unique(
    COURSES.filter((c) => c.facultyId === facultyId),
    (c) => c.departmentId,
  ).map((c) => ({ id: c.departmentId, label: c.department }));
}

export function levelsFor(filter: { track?: string; facultyId?: string; departmentId?: string }): number[] {
  const levels = new Set(
    COURSES.filter(
      (c) =>
        (!filter.track || c.track === filter.track) &&
        (!filter.facultyId || c.facultyId === filter.facultyId) &&
        (!filter.departmentId || c.departmentId === filter.departmentId),
    ).map((c) => c.level),
  );
  return [...levels].sort((a, b) => a - b);
}

export type CourseFilter = {
  track?: string;
  facultyId?: string;
  departmentId?: string;
  level?: number;
  query?: string;
};

export function filterCourses(filter: CourseFilter): Course[] {
  const q = filter.query?.trim().toLowerCase().replace(/\s+/g, ' ');
  const compact = q?.replace(/\s/g, '');
  return COURSES.filter((c) => {
    if (filter.track && c.track !== filter.track) return false;
    if (filter.facultyId && c.facultyId !== filter.facultyId) return false;
    if (filter.departmentId && c.departmentId !== filter.departmentId) return false;
    if (filter.level && c.level !== filter.level) return false;
    if (q) {
      const code = c.code.toLowerCase();
      return (
        code.includes(q) ||
        code.replace(/\s/g, '').includes(compact ?? '') ||
        c.title.toLowerCase().includes(q) ||
        c.department.toLowerCase().includes(q)
      );
    }
    return true;
  });
}

export const STATS = {
  courses: COURSES.length,
  free: COURSES.filter((c) => c.free).length,
  papers: COURSES.reduce((sum, c) => sum + c.papers.length, 0),
  withKeyPoints: Object.keys(keyPoints).length,
  quizCourses: Object.keys(quizzes).length,
};

export const QUIZ_COURSES = COURSES.filter((c) => c.quiz > 0);
export const FREE_COURSES = COURSES.filter((c) => c.free);

function dayNumber(date: Date) {
  return Math.floor(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86_400_000);
}

/** Question of the day: the same question all day, a different course each day. */
export function questionOfTheDay(date = new Date(), track?: string) {
  const pool = QUIZ_COURSES.filter((c) => !track || c.track === track);
  const courses = pool.length ? pool : QUIZ_COURSES;
  const day = dayNumber(date);
  const course = courses[day % courses.length];
  const items = getQuiz(course.id);
  const item = items[Math.floor(day / courses.length) % items.length];
  return { course, item };
}

/** Courses to suggest: the student's track first, free courses first. */
export function suggestedCourses(track?: string, limit = 8) {
  const list = track ? COURSES.filter((c) => c.track === track) : COURSES;
  return [...list].sort((a, b) => Number(b.free) - Number(a.free) || b.topics - a.topics).slice(0, limit);
}

/** The catalogue course with this code ("phy101", "PHY 101"), preferring the given track. */
export function findCourseByCode(code: string, track?: string): Course | undefined {
  const key = code.replace(/\s+/g, '').toUpperCase();
  if (key.length < 3) return undefined;
  const matches = COURSES.filter((c) => c.code.replace(/\s+/g, '').toUpperCase() === key);
  return matches.find((c) => c.track === track) ?? matches[0];
}
