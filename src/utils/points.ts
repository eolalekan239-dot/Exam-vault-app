/**
 * Direct Entry & Foundation points: IJMB, JUPEB and A-Level subject grades as points, ND, HND
 * and NCE results as a class, and comparisons a student saves on the phone. Each university sets
 * the points or class it accepts for each course, so the target is the student's own (from the
 * school's brochure or screening notice); this only does the arithmetic and says how far off it is.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

export type PointsRoute = 'ijmb' | 'jupeb' | 'alevel' | 'nce' | 'nd' | 'hnd';
export type DiplomaRoute = 'nce' | 'nd' | 'hnd';

export const POINTS_ROUTES: { value: PointsRoute; label: string; detail: string }[] = [
  { value: 'ijmb', label: 'IJMB', detail: 'A to E, 5 points down to 1, in each subject.' },
  { value: 'jupeb', label: 'JUPEB', detail: 'A to E, 5 points down to 1, in each subject.' },
  { value: 'alevel', label: 'A-Level', detail: 'Cambridge or GCE A-Level. A* counts as an A (5 points).' },
  { value: 'nce', label: 'NCE', detail: 'Your final CGPA, out of 5.0.' },
  { value: 'nd', label: 'ND', detail: 'Your final CGPA, out of 4.0.' },
  { value: 'hnd', label: 'HND', detail: 'Your final CGPA, out of 4.0.' },
];

export function isDiplomaRoute(route: PointsRoute): route is DiplomaRoute {
  return route === 'nce' || route === 'nd' || route === 'hnd';
}

export const LETTER_GRADES = ['A*', 'A', 'B', 'C', 'D', 'E', 'F'] as const;
export type LetterGrade = (typeof LETTER_GRADES)[number];
export const LETTER_POINTS: Record<LetterGrade, number> = { 'A*': 5, A: 5, B: 4, C: 3, D: 2, E: 1, F: 0 };

/** The grades a route uses: A* only at A-Level. */
export function gradesFor(route: PointsRoute): LetterGrade[] {
  return route === 'alevel' ? [...LETTER_GRADES] : LETTER_GRADES.filter((g) => g !== 'A*');
}

/**
 * Points from subject grades (empty ones skipped): the best three count, out of 15, as most
 * schools reckon them. Passes are E or better, across every subject sat.
 */
export function subjectPoints(grades: (LetterGrade | null)[]) {
  const sat = grades.filter((g): g is LetterGrade => !!g);
  const best = sat.map((g) => LETTER_POINTS[g]).sort((a, b) => b - a).slice(0, 3);
  return {
    points: best.reduce((sum, p) => sum + p, 0),
    passes: sat.filter((g) => g !== 'F').length,
    max: 15,
    sat: sat.length,
  };
}

/** CGPA bands as NBTE (ND, HND, out of 4.0) and NCCE (NCE, out of 5.0) publish them, highest first. */
export const DIPLOMA_BANDS: Record<DiplomaRoute, { max: number; bands: { label: string; from: number; rank: number }[] }> = {
  nd: {
    max: 4,
    bands: [
      { label: 'Distinction', from: 3.5, rank: 4 },
      { label: 'Upper credit', from: 3.0, rank: 3 },
      { label: 'Lower credit', from: 2.5, rank: 2 },
      { label: 'Pass', from: 2.0, rank: 1 },
    ],
  },
  hnd: {
    max: 4,
    bands: [
      { label: 'Distinction', from: 3.5, rank: 4 },
      { label: 'Upper credit', from: 3.0, rank: 3 },
      { label: 'Lower credit', from: 2.5, rank: 2 },
      { label: 'Pass', from: 2.0, rank: 1 },
    ],
  },
  nce: {
    max: 5,
    bands: [
      { label: 'Distinction', from: 4.5, rank: 4 },
      { label: 'Credit', from: 3.5, rank: 3 },
      { label: 'Merit', from: 2.4, rank: 2 },
      { label: 'Pass', from: 1.5, rank: 1 },
    ],
  },
};

/** JAMB's general Direct Entry minimum (the same as the free checker uses): ND lower credit, HND upper credit, NCE merit. */
export const DIPLOMA_MINIMUM_RANK: Record<DiplomaRoute, number> = { nd: 2, hnd: 3, nce: 2 };

/** The class a CGPA falls in, or null below a pass (or a CGPA that isn't on the scale). */
export function diplomaClass(route: DiplomaRoute, cgpa: number) {
  const scale = DIPLOMA_BANDS[route];
  if (!Number.isFinite(cgpa) || cgpa < 0 || cgpa > scale.max) return null;
  return scale.bands.find((b) => cgpa >= b.from - 1e-9) ?? null;
}

export type DeResult = {
  route: PointsRoute;
  /** Subject routes: points and passes. Diplomas: the CGPA. */
  score: number;
  max: number;
  passes?: number;
  /** Diplomas: the class, if the CGPA reaches a pass. */
  className?: string | null;
  /** JAMB's general minimum: two passes, or the route's minimum class. */
  generalMinimum: boolean;
  /** The student's target is met: null when there's no target. */
  targetMet: boolean | null;
  /** How far above (+) or below (−) the target. */
  margin: number | null;
};

export function checkSubjects(route: PointsRoute, grades: (LetterGrade | null)[], target: number | null): DeResult {
  const { points, passes, max } = subjectPoints(grades);
  const generalMinimum = passes >= 2;
  return {
    route,
    score: points,
    max,
    passes,
    generalMinimum,
    targetMet: target === null ? null : generalMinimum && points >= target,
    margin: target === null ? null : points - target,
  };
}

/**
 * A diploma, from its CGPA or, when the student only knows it, the class itself. The target is a
 * class rank (4 Distinction … 1 Pass); the margin (in CGPA) is only known from a CGPA.
 */
export function checkDiploma(route: DiplomaRoute, input: { cgpa: number | null; rank: number | null }, targetRank: number | null): DeResult {
  const scale = DIPLOMA_BANDS[route];
  const hasCgpa = input.cgpa !== null && Number.isFinite(input.cgpa) && input.cgpa >= 0 && input.cgpa <= scale.max;
  const band = hasCgpa ? diplomaClass(route, input.cgpa as number) : (scale.bands.find((b) => b.rank === input.rank) ?? null);
  const rank = band?.rank ?? 0;
  const generalMinimum = rank >= DIPLOMA_MINIMUM_RANK[route];
  const targetBand = targetRank === null ? null : (scale.bands.find((b) => b.rank === targetRank) ?? null);
  return {
    route,
    score: hasCgpa ? (input.cgpa as number) : 0,
    max: scale.max,
    className: band?.label ?? null,
    generalMinimum,
    targetMet: targetBand ? rank >= targetBand.rank : null,
    margin: targetBand && hasCgpa ? Math.round(((input.cgpa as number) - targetBand.from) * 100) / 100 : null,
  };
}

// ---------- saved comparisons ----------

export type Comparison = {
  id: string;
  kind: 'de' | 'utme';
  /** The course and school, as the student typed them. */
  label: string;
  /** "JUPEB · 13 of 15 points", "Aggregate 68.5 of 100". */
  summary: string;
  score: number;
  max: number;
  target: number | null;
  met: boolean | null;
  margin: number | null;
  savedAt: number;
};

const KEY = 'examvault:points-comparisons:v1';
const MAX_SAVED = 30;

export async function loadComparisons(): Promise<Comparison[]> {
  try {
    const raw = await AsyncStorage.getItem(KEY);
    const list = raw ? (JSON.parse(raw) as Comparison[]) : [];
    return Array.isArray(list) ? list.filter((c) => c && typeof c.id === 'string') : [];
  } catch {
    return [];
  }
}

export async function saveComparison(entry: Omit<Comparison, 'id' | 'savedAt'>): Promise<Comparison[]> {
  const list = await loadComparisons();
  const next = [{ ...entry, id: `cmp-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`, savedAt: Date.now() }, ...list].slice(0, MAX_SAVED);
  await AsyncStorage.setItem(KEY, JSON.stringify(next));
  return next;
}

export async function removeComparison(id: string): Promise<Comparison[]> {
  const next = (await loadComparisons()).filter((c) => c.id !== id);
  await AsyncStorage.setItem(KEY, JSON.stringify(next));
  return next;
}

/** Best first: targets met (most room first), then the closest misses, then ones without a target. */
export function rankComparisons(list: Comparison[]) {
  const value = (c: Comparison) => {
    const ratio = c.margin === null ? 0 : c.margin / Math.max(1, c.max);
    if (c.met === true) return 2 + ratio;
    if (c.met === false) return ratio;
    return -2;
  };
  return [...list].sort((a, b) => value(b) - value(a) || b.savedAt - a.savedAt);
}
