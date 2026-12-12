/**
 * Direct Entry (DE) into 200 level, as JAMB's brochure describes the general minimum. Each
 * university and course can ask for more (three A-level passes, a higher ND or HND grade, a
 * particular subject), so the checker only says whether the general minimum is met and points the
 * student to the brochure for their course.
 */

export type DeRoute = 'alevel' | 'ijmb' | 'jupeb' | 'nce' | 'nd' | 'hnd' | 'degree';

export const DE_ROUTES: { value: DeRoute; label: string; detail: string }[] = [
  { value: 'alevel', label: 'A-Level', detail: 'GCE or Cambridge A-Level' },
  { value: 'ijmb', label: 'IJMB', detail: 'Interim Joint Matriculation Board, run by ABU Zaria' },
  { value: 'jupeb', label: 'JUPEB', detail: 'Joint Universities Preliminary Examinations Board' },
  { value: 'nce', label: 'NCE', detail: 'Nigeria Certificate in Education' },
  { value: 'nd', label: 'ND', detail: 'National Diploma from a polytechnic' },
  { value: 'hnd', label: 'HND', detail: 'Higher National Diploma' },
  { value: 'degree', label: 'Degree', detail: 'A first degree, for a second degree' },
];

/** A-level, IJMB and JUPEB subject grades and their points (A = 5 down to F = 0). */
export const SUBJECT_GRADES = ['A', 'B', 'C', 'D', 'E', 'F'] as const;
export type SubjectGrade = (typeof SUBJECT_GRADES)[number];
export const GRADE_POINTS: Record<SubjectGrade, number> = { A: 5, B: 4, C: 3, D: 2, E: 1, F: 0 };

/** Diploma and NCE grades, highest first, with the general DE minimum marked. */
export const DIPLOMA_GRADES: Record<'nd' | 'hnd' | 'nce' | 'degree', { label: string; rank: number }[]> = {
  nd: [
    { label: 'Distinction', rank: 4 },
    { label: 'Upper credit', rank: 3 },
    { label: 'Lower credit', rank: 2 },
    { label: 'Pass', rank: 1 },
  ],
  hnd: [
    { label: 'Distinction', rank: 4 },
    { label: 'Upper credit', rank: 3 },
    { label: 'Lower credit', rank: 2 },
    { label: 'Pass', rank: 1 },
  ],
  nce: [
    { label: 'Distinction', rank: 4 },
    { label: 'Credit', rank: 3 },
    { label: 'Merit', rank: 2 },
    { label: 'Pass', rank: 1 },
  ],
  degree: [
    { label: 'First class', rank: 5 },
    { label: 'Second class upper', rank: 4 },
    { label: 'Second class lower', rank: 3 },
    { label: 'Third class', rank: 2 },
    { label: 'Pass', rank: 1 },
  ],
};

/** The general minimum grade for each diploma route (JAMB's brochure; courses may ask for more). */
const DIPLOMA_MINIMUM: Record<'nd' | 'hnd' | 'nce' | 'degree', number> = { nd: 2, hnd: 3, nce: 2, degree: 1 };

export type DeInput = {
  route: DeRoute;
  /** Five O'Level credits including English Language and Mathematics. */
  olevelFive: boolean;
  /** In not more than two sittings. */
  twoSittings: boolean;
  /** The O'Level credits include the subjects the course needs. */
  olevelRelevant: boolean;
  /** A-Level, IJMB or JUPEB grades, one per subject sat. */
  grades: SubjectGrade[];
  /** ND, HND, NCE or degree grade label. */
  diplomaGrade?: string;
  /** The A-Level, IJMB or JUPEB subjects (or the diploma's field) suit the course. */
  relevant: boolean;
};

export type DeCheck = {
  /** The general minimum is met. */
  ok: boolean;
  /** A-Level, IJMB or JUPEB points (A = 5 … E = 1), when that route was picked. */
  points?: number;
  passes?: number;
  /** What meets the minimum. */
  good: string[];
  /** What's missing. */
  problems: string[];
  /** Worth knowing even when it's met. */
  notes: string[];
};

const SUBJECT_ROUTES: DeRoute[] = ['alevel', 'ijmb', 'jupeb'];

export function isSubjectRoute(route: DeRoute) {
  return SUBJECT_ROUTES.includes(route);
}

/** Checks a Direct Entry candidate against the general minimum. */
export function checkDirectEntry(input: DeInput): DeCheck {
  const good: string[] = [];
  const problems: string[] = [];
  const notes: string[] = [];

  if (input.olevelFive) good.push("Five O'Level credits, English and Mathematics included");
  else problems.push("Most courses need five O'Level credits (WAEC, NECO or NABTEB), English Language and Mathematics included.");
  if (input.olevelFive) {
    if (input.twoSittings) good.push('Your credits are in at most two sittings');
    else problems.push("The five credits must come from not more than two sittings.");
  }
  if (!input.olevelRelevant) notes.push("Your O'Level credits should include the subjects your course needs. Check the brochure for your course.");

  let points: number | undefined;
  let passes: number | undefined;
  if (isSubjectRoute(input.route)) {
    const sat = input.grades;
    passes = sat.filter((g) => g !== 'F').length;
    points = sat.reduce((sum, g) => sum + GRADE_POINTS[g], 0);
    if (passes >= 2) good.push(`${passes} passes at ${labelOf(input.route)} level`);
    else problems.push(`You need at least two ${labelOf(input.route)} passes in subjects relevant to the course.`);
    if (passes === 2) notes.push('Some universities ask for three passes for competitive courses like Medicine, Law and Engineering.');
    if (input.route === 'jupeb') notes.push('JUPEB results are graded A (5 points) to E (1 point). Each university sets the points it accepts for each course.');
    if (input.route === 'ijmb') notes.push('IJMB results are usually counted the same way (A = 5 to E = 1). Ask your target university how it counts them.');
  } else {
    const scale = DIPLOMA_GRADES[input.route as 'nd' | 'hnd' | 'nce' | 'degree'];
    const picked = scale.find((g) => g.label === input.diplomaGrade);
    const minimum = DIPLOMA_MINIMUM[input.route as 'nd' | 'hnd' | 'nce' | 'degree'];
    const floor = scale.find((g) => g.rank === minimum)?.label ?? '';
    if (!picked) problems.push(`Pick your ${input.route === 'degree' ? 'degree class' : `${labelOf(input.route)} grade`}.`);
    else if (picked.rank >= minimum) good.push(`${input.route === 'degree' ? 'A degree' : labelOf(input.route)} at ${picked.label.toLowerCase()}`);
    else problems.push(`The general minimum for Direct Entry with ${input.route === 'degree' ? 'a degree' : `an ${labelOf(input.route)}`} is ${floor.toLowerCase()} or better.`);
    if (input.route === 'nd') notes.push('Many universities admit ND holders into 200 level only for courses related to the diploma.');
    if (input.route === 'hnd') notes.push('Some universities take HND holders with a lower credit into a PGD instead. Compare both routes.');
    if (input.route === 'degree') notes.push('Each university sets its own rules for a second first degree. Ask its admissions office before you register.');
  }
  if (!input.relevant) problems.push('Your subjects (or your diploma) must be relevant to the course you want.');

  return { ok: problems.length === 0, points, passes, good, problems, notes };
}

export function labelOf(route: DeRoute) {
  return DE_ROUTES.find((r) => r.value === route)?.label ?? route;
}

/** Where to read the rules for real: JAMB's brochure and e-facility, and the school's own pages. */
export const DE_LINKS = [
  { label: 'JAMB', detail: 'Direct Entry registration, the brochure and the e-facility', url: 'https://www.jamb.gov.ng/' },
  { label: 'NCCE', detail: 'Accredited colleges of education, for NCE holders', url: 'https://www.ncce.gov.ng/' },
  { label: 'WAEC Direct', detail: "Check your WAEC O'Level result", url: 'https://www.waecdirect.org/' },
];

/** What each pre-degree route is, for the packs screen. */
export const PREDEGREE_EXAMS = [
  {
    value: 'ijmb',
    label: 'IJMB',
    detail: 'A one-year A-level programme run by Ahmadu Bello University, Zaria, for Direct Entry into 200 level.',
  },
  {
    value: 'jupeb',
    label: 'JUPEB',
    detail: 'The Joint Universities Preliminary Examinations Board’s foundation programme, taken at affiliated universities, for Direct Entry into 200 level.',
  },
  {
    value: 'nce',
    label: 'NCE',
    detail: 'Practice for students at colleges of education and NCE holders preparing for Direct Entry.',
  },
  {
    value: 'predegree',
    label: 'Pre-Degree',
    detail: 'University pre-degree, remedial and foundation programmes that lead to admission into 100 level.',
  },
] as const;

export type PredegreeExam = (typeof PREDEGREE_EXAMS)[number]['value'];
