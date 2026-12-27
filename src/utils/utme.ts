/**
 * UTME admission helpers: the aggregate score a school ranks candidates by, and whether a
 * subject combination fits a course of study.
 *
 * Schools publish their own aggregate formula, and the JAMB brochure lists each school's
 * subject requirements. These helpers follow the common patterns and let the student set
 * the weights, so the numbers are always theirs to check against their school's brief.
 */

// ---------- subjects ----------

export type SubjectGroup = 'science' | 'art' | 'social' | 'vocational';

export type UtmeSubject = { slug: string; name: string; groups: SubjectGroup[] };

/** UTME subjects (Use of English is compulsory and not listed). Slugs match the question bank. */
export const UTME_SUBJECTS: UtmeSubject[] = [
  { slug: 'mathematics', name: 'Mathematics', groups: ['science'] },
  { slug: 'physics', name: 'Physics', groups: ['science'] },
  { slug: 'chemistry', name: 'Chemistry', groups: ['science'] },
  { slug: 'biology', name: 'Biology', groups: ['science'] },
  { slug: 'agriculture', name: 'Agricultural Science', groups: ['science'] },
  { slug: 'geography', name: 'Geography', groups: ['science', 'social'] },
  { slug: 'economics', name: 'Economics', groups: ['social'] },
  { slug: 'government', name: 'Government', groups: ['social'] },
  { slug: 'commerce', name: 'Commerce', groups: ['social'] },
  { slug: 'accounting', name: 'Principles of Accounts', groups: ['social'] },
  { slug: 'literature', name: 'Literature in English', groups: ['art'] },
  { slug: 'crs', name: 'Christian Religious Studies', groups: ['art'] },
  { slug: 'irs', name: 'Islamic Studies', groups: ['art'] },
  { slug: 'history', name: 'History', groups: ['art', 'social'] },
  { slug: 'art', name: 'Fine Art', groups: ['art'] },
  { slug: 'music', name: 'Music', groups: ['art'] },
  { slug: 'french', name: 'French', groups: ['art'] },
  { slug: 'arabic', name: 'Arabic', groups: ['art'] },
  { slug: 'yoruba', name: 'Yoruba', groups: ['art'] },
  { slug: 'igbo', name: 'Igbo', groups: ['art'] },
  { slug: 'hausa', name: 'Hausa', groups: ['art'] },
  { slug: 'home-economics', name: 'Home Economics', groups: ['vocational'] },
];

export function utmeSubjectName(slug: string) {
  return UTME_SUBJECTS.find((s) => s.slug === slug)?.name ?? slug;
}

const GROUP_NAMES: Record<SubjectGroup, string> = { science: 'Science', art: 'Arts', social: 'Social Science', vocational: 'Vocational' };

/** "an Arts or Social Science" */
function groupPhrase(groups: SubjectGroup[]) {
  const words = groups.map((g) => GROUP_NAMES[g]).join(' or ');
  return `${/^[AEIOU]/.test(words) ? 'an' : 'a'} ${words}`;
}

function listNames(slugs: string[]) {
  const names = slugs.map(utmeSubjectName);
  return names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}`;
}

// ---------- subject combinations ----------

export type CourseRule = {
  id: string;
  name: string;
  field: string;
  /** Subjects every candidate takes, besides Use of English. */
  required: string[];
  /** Each slot needs one subject from its list. */
  slots?: string[][];
  /** What the other subjects may be. Unset: any UTME subject. */
  rest?: SubjectGroup[];
};

/**
 * Common UTME subject requirements, as most universities state them in the JAMB brochure.
 * Some schools differ, so the checker always points to the school's own entry requirements.
 */
export const COURSES: CourseRule[] = [
  { id: 'medicine', name: 'Medicine and Surgery', field: 'Health sciences', required: ['biology', 'chemistry', 'physics'] },
  { id: 'dentistry', name: 'Dentistry', field: 'Health sciences', required: ['biology', 'chemistry', 'physics'] },
  { id: 'nursing', name: 'Nursing Science', field: 'Health sciences', required: ['biology', 'chemistry', 'physics'] },
  { id: 'mls', name: 'Medical Laboratory Science', field: 'Health sciences', required: ['biology', 'chemistry', 'physics'] },
  { id: 'physiotherapy', name: 'Physiotherapy', field: 'Health sciences', required: ['biology', 'chemistry', 'physics'] },
  { id: 'pharmacy', name: 'Pharmacy', field: 'Health sciences', required: ['biology', 'chemistry'], slots: [['physics', 'mathematics']] },
  { id: 'engineering', name: 'Engineering (all branches)', field: 'Engineering', required: ['mathematics', 'physics', 'chemistry'] },
  {
    id: 'computer-science',
    name: 'Computer Science',
    field: 'Sciences',
    required: ['mathematics', 'physics'],
    slots: [['biology', 'chemistry', 'agriculture', 'economics', 'geography']],
  },
  { id: 'microbiology', name: 'Microbiology', field: 'Sciences', required: ['biology', 'chemistry'], slots: [['physics', 'mathematics']] },
  { id: 'biochemistry', name: 'Biochemistry', field: 'Sciences', required: ['biology', 'chemistry'], slots: [['physics', 'mathematics']] },
  {
    id: 'architecture',
    name: 'Architecture',
    field: 'Environmental sciences',
    required: ['mathematics', 'physics'],
    slots: [['chemistry', 'geography', 'art', 'biology', 'economics']],
  },
  {
    id: 'agriculture',
    name: 'Agriculture',
    field: 'Agriculture',
    required: ['chemistry'],
    slots: [
      ['biology', 'agriculture'],
      ['physics', 'mathematics'],
    ],
  },
  { id: 'accounting', name: 'Accounting', field: 'Management sciences', required: ['mathematics', 'economics'] },
  { id: 'business-admin', name: 'Business Administration', field: 'Management sciences', required: ['mathematics', 'economics'] },
  { id: 'banking-finance', name: 'Banking and Finance', field: 'Management sciences', required: ['mathematics', 'economics'] },
  { id: 'economics', name: 'Economics', field: 'Social sciences', required: ['mathematics', 'economics'], rest: ['art', 'social'] },
  { id: 'political-science', name: 'Political Science', field: 'Social sciences', required: [], slots: [['government', 'history']], rest: ['art', 'social'] },
  { id: 'law', name: 'Law', field: 'Law', required: ['literature'], rest: ['art', 'social'] },
  { id: 'mass-communication', name: 'Mass Communication', field: 'Arts and social sciences', required: ['literature'], rest: ['art', 'social'] },
  { id: 'english', name: 'English and Literary Studies', field: 'Arts', required: ['literature'], rest: ['art', 'social'] },
];

export type CombinationCheck = { ok: boolean; problems: string[] };

/** The best way to fill the slots from the subjects on hand: most slots filled. */
export function matchSlots(slots: string[][], subjects: string[]): { filled: (string | null)[]; used: Set<string> } {
  let best: (string | null)[] = slots.map(() => null);
  let bestCount = -1;
  const walk = (i: number, chosen: (string | null)[], used: Set<string>) => {
    if (i === slots.length) {
      const count = chosen.filter(Boolean).length;
      if (count > bestCount) {
        bestCount = count;
        best = [...chosen];
      }
      return;
    }
    for (const subject of subjects) {
      if (!used.has(subject) && slots[i].includes(subject)) {
        used.add(subject);
        walk(i + 1, [...chosen, subject], used);
        used.delete(subject);
      }
    }
    walk(i + 1, [...chosen, null], used);
  };
  walk(0, [], new Set());
  return { filled: best, used: new Set(best.filter((s): s is string => !!s)) };
}

/** Whether three UTME subjects (besides Use of English) fit a course, and what to change if not. */
export function checkCombination(rule: CourseRule, picked: string[]): CombinationCheck {
  const subjects = [...new Set(picked.filter((s) => s && s !== 'english'))];
  const problems: string[] = [];
  if (subjects.length !== 3) problems.push('Pick three subjects besides Use of English.');
  for (const need of rule.required) {
    if (!subjects.includes(need)) problems.push(`Add ${utmeSubjectName(need)}.`);
  }
  const others = subjects.filter((s) => !rule.required.includes(s));
  const { filled, used } = matchSlots(rule.slots ?? [], others);
  filled.forEach((subject, i) => {
    if (!subject) problems.push(`Take one of ${listNames((rule.slots ?? [])[i])}.`);
  });
  if (rule.rest) {
    const allowed = rule.rest;
    for (const subject of others.filter((s) => !used.has(s))) {
      const groups = UTME_SUBJECTS.find((s) => s.slug === subject)?.groups ?? [];
      if (!groups.some((g) => allowed.includes(g))) {
        problems.push(`${utmeSubjectName(subject)} isn't usually accepted here: pick ${groupPhrase(allowed)} subject instead.`);
      }
    }
  }
  return { ok: problems.length === 0, problems };
}

/** The courses a combination fits. */
export function coursesFor(picked: string[]) {
  return COURSES.filter((rule) => checkCombination(rule, picked).ok);
}

/** The subjects a course asks for, in words: "Biology, Chemistry, Physics". */
export function describeRule(rule: CourseRule) {
  const parts = rule.required.map(utmeSubjectName);
  for (const slot of rule.slots ?? []) parts.push(listNames(slot));
  const remaining = 3 - rule.required.length - (rule.slots?.length ?? 0);
  if (remaining > 0) {
    const kind = rule.rest ? rule.rest.map((g) => GROUP_NAMES[g]).join(' or ') : 'other';
    parts.push(`${remaining === 1 ? 'one' : 'two'} ${kind} subject${remaining === 1 ? '' : 's'}`);
  }
  return `Use of English, ${parts.join(', ')}`;
}

// ---------- aggregate score ----------

export const OLEVEL_GRADES = ['A1', 'B2', 'B3', 'C4', 'C5', 'C6', 'D7', 'E8', 'F9'] as const;
export type OlevelGrade = (typeof OLEVEL_GRADES)[number];

/** Two common ways schools turn five O'Level grades into points. */
export const OLEVEL_SCALES = {
  four: { label: 'A1 = 4 … C6 = 2', points: { A1: 4, B2: 3.6, B3: 3.2, C4: 2.8, C5: 2.4, C6: 2, D7: 0, E8: 0, F9: 0 } },
  six: { label: 'A1 = 6 … C6 = 1', points: { A1: 6, B2: 5, B3: 4, C4: 3, C5: 2, C6: 1, D7: 0, E8: 0, F9: 0 } },
} satisfies Record<string, { label: string; points: Record<OlevelGrade, number> }>;
export type OlevelScale = keyof typeof OLEVEL_SCALES;

export type Weights = { utme: number; post: number; olevel: number };

/** Common splits. Each school states its own in its screening brief. */
export const WEIGHT_PRESETS: { id: string; label: string; weights: Weights }[] = [
  { id: '50-50', label: 'UTME 50 · Post-UTME 50', weights: { utme: 50, post: 50, olevel: 0 } },
  { id: '50-30-20', label: 'UTME 50 · Post-UTME 30 · O’Level 20', weights: { utme: 50, post: 30, olevel: 20 } },
  { id: '60-40', label: 'UTME 60 · O’Level 40', weights: { utme: 60, post: 0, olevel: 40 } },
];

export type AggregateInput = {
  /** UTME score, out of 400. */
  utme: number;
  /** Post-UTME score, out of postMax. */
  post: number;
  postMax: number;
  /** Grades in the five O'Level subjects the course needs. */
  olevel: (OlevelGrade | undefined)[];
  scale: OlevelScale;
  weights: Weights;
};

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Number.isFinite(n) ? n : 0));
const round2 = (n: number) => Math.round(n * 100) / 100;

export function olevelPoints(grades: (OlevelGrade | undefined)[], scale: OlevelScale) {
  const table = OLEVEL_SCALES[scale].points;
  const points = grades.slice(0, 5).reduce((sum, g) => sum + (g ? table[g] : 0), 0);
  return { points, max: 5 * table.A1 };
}

/** The aggregate out of 100, and what each part adds. */
export function aggregateScore(input: AggregateInput) {
  const { weights } = input;
  const utme = (clamp(input.utme, 0, 400) / 400) * weights.utme;
  const post = input.postMax > 0 ? (clamp(input.post, 0, input.postMax) / input.postMax) * weights.post : 0;
  const { points, max } = olevelPoints(input.olevel, input.scale);
  const olevel = (points / max) * weights.olevel;
  return { total: round2(utme + post + olevel), utme: round2(utme), post: round2(post), olevel: round2(olevel) };
}

/**
 * The lowest Post-UTME score that reaches the cut-off, given the other parts.
 * 0 when the other parts already reach it; null when the formula has no Post-UTME part or
 * even a full Post-UTME score would fall short.
 */
export function postUtmeNeeded(input: AggregateInput, cutoff: number): number | null {
  if (input.weights.post <= 0 || input.postMax <= 0) return null;
  const { utme, olevel } = aggregateScore({ ...input, post: 0 });
  const gap = cutoff - utme - olevel;
  if (gap <= 0) return 0;
  const needed = Math.ceil(((gap / input.weights.post) * input.postMax - 1e-9) * 10) / 10;
  return needed > input.postMax ? null : needed;
}

/** The lowest UTME score that reaches the cut-off with the Post-UTME and O'Level as they are. */
export function utmeNeeded(input: AggregateInput, cutoff: number): number | null {
  if (input.weights.utme <= 0) return null;
  const { post, olevel } = aggregateScore({ ...input, utme: 0 });
  const gap = cutoff - post - olevel;
  if (gap <= 0) return 0;
  const needed = Math.ceil((gap / input.weights.utme) * 400 - 1e-9);
  return needed > 400 ? null : needed;
}
