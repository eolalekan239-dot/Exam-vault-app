import type { GradeScale, Semester } from '@/store/types';

/** Grade points on the Nigerian 5-point scale (universities, colleges of education). */
const FIVE_POINT: Record<string, number> = { A: 5, B: 4, C: 3, D: 2, E: 1, F: 0 };

/** Grade points on the 4-point scale used by polytechnics (NBTE). */
const FOUR_POINT: Record<string, number> = {
  A: 4,
  AB: 3.5,
  B: 3.25,
  BC: 3,
  C: 2.75,
  CD: 2.5,
  D: 2.25,
  E: 2,
  F: 0,
};

export function gradesFor(scale: GradeScale) {
  return Object.keys(scale === 5 ? FIVE_POINT : FOUR_POINT);
}

export function gradePoint(scale: GradeScale, grade: string) {
  return (scale === 5 ? FIVE_POINT : FOUR_POINT)[grade] ?? 0;
}

/** Score ranges printed next to each grade. */
export function gradeRange(scale: GradeScale, grade: string) {
  const five: Record<string, string> = { A: '70–100', B: '60–69', C: '50–59', D: '45–49', E: '40–44', F: '0–39' };
  const four: Record<string, string> = {
    A: '75+',
    AB: '70–74',
    B: '65–69',
    BC: '60–64',
    C: '55–59',
    CD: '50–54',
    D: '45–49',
    E: '40–44',
    F: '0–39',
  };
  return (scale === 5 ? five : four)[grade] ?? '';
}

/** True when the grade is on this scale. Courses without one (added from the portal before results) don't count yet. */
export function isGraded(scale: GradeScale, grade: string) {
  return Object.prototype.hasOwnProperty.call(scale === 5 ? FIVE_POINT : FOUR_POINT, grade);
}

export function semesterTotals(scale: GradeScale, semester: Semester) {
  const graded = semester.courses.filter((c) => isGraded(scale, c.grade));
  const units = graded.reduce((sum, c) => sum + c.units, 0);
  const points = graded.reduce((sum, c) => sum + c.units * gradePoint(scale, c.grade), 0);
  return { units, points, gpa: units ? points / units : 0 };
}

export function cumulative(scale: GradeScale, semesters: Semester[]) {
  let units = 0;
  let points = 0;
  for (const s of semesters) {
    const t = semesterTotals(scale, s);
    units += t.units;
    points += t.points;
  }
  return { units, points, cgpa: units ? points / units : 0 };
}

/** Class of degree (5-point) or diploma grade (4-point) for a CGPA. */
export function classOf(scale: GradeScale, cgpa: number) {
  if (scale === 5) {
    if (cgpa >= 4.5) return 'First Class';
    if (cgpa >= 3.5) return 'Second Class Upper';
    if (cgpa >= 2.4) return 'Second Class Lower';
    if (cgpa >= 1.5) return 'Third Class';
    if (cgpa >= 1) return 'Pass';
    return 'Below pass';
  }
  if (cgpa >= 3.5) return 'Distinction';
  if (cgpa >= 3) return 'Upper Credit';
  if (cgpa >= 2.5) return 'Lower Credit';
  if (cgpa >= 2) return 'Pass';
  return 'Below pass';
}

/** GPA needed over the remaining units to reach a target CGPA. */
export function requiredGpa(current: { units: number; points: number }, target: number, remainingUnits: number) {
  if (remainingUnits <= 0) return null;
  return (target * (current.units + remainingUnits) - current.points) / remainingUnits;
}

export function formatGpa(value: number) {
  return value.toFixed(2);
}
