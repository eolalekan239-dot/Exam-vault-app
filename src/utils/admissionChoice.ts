/**
 * The student's course and subjects, chosen once and used across the Admission tab:
 *   - the course they're applying for and its three UTME subjects (besides Use of English), for
 *     JAMB and Post-UTME practice, the UTME mock and simulator, packages, the Direct Entry checker
 *     and the calculators;
 *   - their WAEC / NECO class (Science, Arts or Commercial) and the subjects they sit.
 *
 * It is kept on the phone for now (services/admissionChoice.ts). The School Vault website (Step 4)
 * saves the same shape to the student's account, so a choice made on either shows up on both.
 *
 * The course rules are the JAMB brochure's usual ones (utils/utme.ts, applicant_jamb_courses on the
 * server). Where a course leaves a place open, or offers a swap, the auto-fill suggests a common
 * subject and says so; the student can always change it.
 */
import { checkCombination, COURSES, matchSlots, UTME_SUBJECTS, utmeSubjectName, type CourseRule } from '@/utils/utme';

// ---------- courses ----------

/** "Another course": any three subjects besides Use of English. */
export const OTHER_COURSE: CourseRule = { id: 'other', name: 'Another course', field: 'Any', required: [] };
export const JAMB_COURSES: CourseRule[] = [...COURSES, OTHER_COURSE];

export function courseById(id: string | null | undefined) {
  return id ? JAMB_COURSES.find((c) => c.id === id) : undefined;
}

/** The places a course leaves open (besides its required subjects and its swaps). */
export function openPlaces(rule: CourseRule) {
  return Math.max(0, 3 - rule.required.length - (rule.slots?.length ?? 0));
}

/** The subjects that can take one of the course's open places. */
export function openChoices(rule: CourseRule): string[] {
  const groups = rule.rest;
  return UTME_SUBJECTS.filter((s) => !groups || s.groups.some((g) => groups.includes(g))).map((s) => s.slug);
}

/** Every subject that can be part of a combination for the course, in the usual list order. */
export function acceptedSubjects(rule: CourseRule): string[] {
  const accepted = new Set([...rule.required, ...(rule.slots ?? []).flat(), ...(openPlaces(rule) ? openChoices(rule) : [])]);
  return UTME_SUBJECTS.map((s) => s.slug).filter((slug) => accepted.has(slug));
}

/**
 * Common picks for a course's swap and its open places, used only to start the auto-fill. Courses
 * that list every subject (Medicine, Engineering…) need none. No religion or language is ever
 * picked for the student.
 */
const SUGGESTED: Record<string, string[]> = {
  'computer-science': ['chemistry'],
  accounting: ['accounting'],
  'business-admin': ['commerce'],
  'banking-finance': ['accounting'],
  economics: ['government'],
  'political-science': ['government', 'economics', 'literature'],
  law: ['government', 'economics'],
  'mass-communication': ['government', 'economics'],
  english: ['government', 'history'],
};

/** After the course's own suggestions, the order open places are filled in. */
const OPEN_ORDER = ['government', 'economics', 'geography', 'commerce', 'accounting', 'history', 'literature', 'mathematics', 'physics', 'chemistry', 'biology', 'agriculture'];

export type CourseFill = {
  /** The three subjects besides Use of English (fewer when a place couldn't be filled). */
  subjects: string[];
  /** The ones the app picked to start with (a swap or an open place), which the student can change. */
  suggested: string[];
};

/**
 * Fills a course's three UTME subjects: its required subjects, then for each swap and open place
 * a subject the student already has, then (with `guess`, the default) a common one.
 * `canUse` leaves out subjects that can't be used here, like ones with no verified papers yet.
 */
export function fillCourse(rule: CourseRule, options: { keep?: string[]; canUse?: (slug: string) => boolean; guess?: boolean } = {}): CourseFill {
  const canUse = options.canUse ?? (() => true);
  // "Another course" has no usual subjects to suggest.
  const guess = (options.guess ?? true) && rule.id !== OTHER_COURSE.id;
  const keep = [...new Set((options.keep ?? []).filter((s) => s && s !== 'english'))];
  const subjects: string[] = [];
  const suggested: string[] = [];
  const usable = (slug: string) => !subjects.includes(slug) && canUse(slug);
  const take = (slug: string | undefined, guessed: boolean) => {
    if (!slug) return false;
    subjects.push(slug);
    if (guessed) suggested.push(slug);
    return true;
  };

  for (const need of rule.required) if (usable(need)) take(need, false);
  for (const slot of rule.slots ?? []) {
    if (take(keep.find((s) => slot.includes(s) && usable(s)), false)) continue;
    if (guess) take([...(SUGGESTED[rule.id] ?? []), ...slot].find((s) => slot.includes(s) && usable(s)), true);
  }
  const choices = new Set(openChoices(rule));
  for (let place = 0; place < openPlaces(rule); place += 1) {
    if (take(keep.find((s) => choices.has(s) && usable(s)), false)) continue;
    if (guess) take([...(SUGGESTED[rule.id] ?? []), ...OPEN_ORDER].find((s) => choices.has(s) && usable(s)), true);
  }
  return { subjects, suggested };
}

/**
 * Puts `slug` into a full set of three by swapping out the subject it can replace: the one in the
 * same swap (Mathematics for Physics in Pharmacy), else the last subject in an open place. With
 * fewer than three it is just added. Returns the set unchanged when nothing can be swapped out.
 */
export function swapIn(rule: CourseRule, current: string[], slug: string): string[] {
  const picked = current.filter((s) => s !== 'english');
  if (picked.includes(slug) || slug === 'english') return picked;
  if (picked.length < 3) return [...picked, slug];
  const others = picked.filter((s) => !rule.required.includes(s));
  const slots = rule.slots ?? [];
  const { filled } = matchSlots(slots, others);
  const slot = slots.findIndex((options) => options.includes(slug));
  const inSlots = new Set(filled.filter((s): s is string => !!s));
  const out = (slot >= 0 ? filled[slot] : null) ?? [...others].reverse().find((s) => !inSlots.has(s)) ?? [...others].reverse()[0];
  return out ? picked.map((s) => (s === out ? slug : s)) : picked;
}

// ---------- WAEC and NECO classes ----------

export type Stream = 'science' | 'arts' | 'commercial';

export const STREAMS: { value: Stream; label: string; detail: string }[] = [
  { value: 'science', label: 'Science', detail: 'Physics, Chemistry and Biology' },
  { value: 'arts', label: 'Arts', detail: 'Literature, Government and the humanities' },
  { value: 'commercial', label: 'Commercial', detail: 'Business: Economics, Commerce and Accounting' },
];

export function streamLabel(stream: Stream) {
  return STREAMS.find((s) => s.value === stream)?.label ?? stream;
}

const EVERY_STREAM = ['english', 'mathematics', 'civic-education', 'economics', 'biology', 'agriculture', 'geography', 'computer-studies'];
/** WAEC and NECO subjects by class, as applicant_track_subjects lists them (an admin can edit those). */
export const STREAM_SUBJECTS: Record<Stream, string[]> = {
  science: [...EVERY_STREAM, 'physics', 'chemistry', 'further-mathematics'],
  arts: [...EVERY_STREAM, 'literature', 'crs', 'irs', 'history', 'government', 'french', 'music', 'art', 'yoruba', 'igbo', 'hausa', 'arabic'],
  commercial: [...EVERY_STREAM, 'commerce', 'accounting', 'government'],
};

/**
 * Each class's usual subjects, the preset a student starts from: English Language, Mathematics and
 * Civic Education, which most schools make compulsory, and the class's main subjects. A religion
 * or a language is the student's own choice, so no preset adds one.
 */
export const STREAM_PRESETS: Record<Stream, string[]> = {
  science: ['english', 'mathematics', 'civic-education', 'physics', 'chemistry', 'biology'],
  arts: ['english', 'mathematics', 'civic-education', 'literature', 'government', 'economics'],
  commercial: ['english', 'mathematics', 'civic-education', 'economics', 'commerce', 'accounting'],
};

/** WAEC and NECO candidates sit up to nine subjects. */
export const MAX_SSCE = 9;

const SSCE_SLUGS = new Set(Object.values(STREAM_SUBJECTS).flat());

// ---------- names ----------

const EXTRA_NAMES: Record<string, string> = {
  english: 'Use of English',
  'civic-education': 'Civic Education',
  'further-mathematics': 'Further Mathematics',
  'computer-studies': 'Computer Studies',
};

/** A subject's name: "English Language" for WAEC and NECO, "Use of English" for the UTME. */
export function subjectLabel(slug: string, exam: 'utme' | 'ssce' = 'utme') {
  if (slug === 'english' && exam === 'ssce') return 'English Language';
  if (EXTRA_NAMES[slug]) return EXTRA_NAMES[slug];
  return UTME_SUBJECTS.some((s) => s.slug === slug) ? utmeSubjectName(slug) : slug.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

/** "Biology, Chemistry and Physics" */
export function namesList(slugs: string[], exam: 'utme' | 'ssce' = 'utme') {
  const names = slugs.map((s) => subjectLabel(s, exam));
  return names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

// ---------- the saved choice ----------

export type AdmissionChoice = {
  /** A JAMB_COURSES id, or null before the student picks one. */
  courseId: string | null;
  /** The three UTME subjects besides Use of English. */
  utme: string[];
  /** The WAEC / NECO class. */
  stream: Stream | null;
  /** The WAEC / NECO subjects, up to nine. */
  ssce: string[];
  /** When the student last changed it (ms), so the website and the app can keep the newest. */
  updatedAt: number;
};

export const EMPTY_CHOICE: AdmissionChoice = { courseId: null, utme: [], stream: null, ssce: [], updatedAt: 0 };

const UTME_SLUGS = new Set(UTME_SUBJECTS.map((s) => s.slug));
const uniqueStrings = (value: unknown) => (Array.isArray(value) ? [...new Set(value.filter((v): v is string => typeof v === 'string'))] : []);

/** A saved choice, checked: unknown courses, subjects or classes are dropped. Null if it isn't one. */
export function readAdmissionChoice(raw: unknown): AdmissionChoice | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const courseId = typeof r.courseId === 'string' && courseById(r.courseId) ? r.courseId : null;
  const stream = STREAMS.some((s) => s.value === r.stream) ? (r.stream as Stream) : null;
  const allowed = stream ? new Set(STREAM_SUBJECTS[stream]) : SSCE_SLUGS;
  return {
    courseId,
    utme: uniqueStrings(r.utme).filter((s) => UTME_SLUGS.has(s)).slice(0, 3),
    stream,
    ssce: uniqueStrings(r.ssce).filter((s) => allowed.has(s)).slice(0, MAX_SSCE),
    updatedAt: typeof r.updatedAt === 'number' && Number.isFinite(r.updatedAt) && r.updatedAt > 0 ? r.updatedAt : 0,
  };
}

/** The choice with a new course: its subjects are filled in, keeping the student's own that fit. */
export function withCourse(choice: AdmissionChoice, courseId: string): { choice: AdmissionChoice; suggested: string[] } {
  const rule = courseById(courseId);
  if (!rule) return { choice, suggested: [] };
  const fill = fillCourse(rule, { keep: choice.utme });
  return { choice: { ...choice, courseId: rule.id, utme: fill.subjects }, suggested: fill.suggested };
}

/** The three UTME subjects to use: the saved three, or the course's auto-fill when they aren't complete. */
export function utmeSubjectsOf(choice: AdmissionChoice): string[] {
  if (choice.utme.length === 3) return choice.utme;
  const rule = courseById(choice.courseId);
  return rule ? fillCourse(rule, { keep: choice.utme }).subjects : choice.utme;
}

/** Whether the saved three fit the course (null when there's no course or not three yet). */
export function choiceFits(choice: AdmissionChoice) {
  const rule = courseById(choice.courseId);
  if (!rule || choice.utme.length !== 3) return null;
  return checkCombination(rule, choice.utme);
}

/** The choice with a new WAEC / NECO class: the class's usual subjects, keeping the student's own it allows. */
export function withStream(choice: AdmissionChoice, stream: Stream): AdmissionChoice {
  if (choice.stream === stream && choice.ssce.length) return choice;
  const allowed = STREAM_SUBJECTS[stream];
  const ssce = [...new Set([...STREAM_PRESETS[stream], ...choice.ssce.filter((s) => allowed.includes(s))])].slice(0, MAX_SSCE);
  return { ...choice, stream, ssce };
}

/** The WAEC / NECO subjects to use: the saved list, or the class's preset. */
export function ssceSubjectsOf(choice: AdmissionChoice): string[] {
  if (choice.ssce.length) return choice.ssce;
  return choice.stream ? STREAM_PRESETS[choice.stream] : [];
}

/** Adds or removes a WAEC / NECO subject. `note` says why nothing changed. */
export function toggleSsce(choice: AdmissionChoice, slug: string): { choice: AdmissionChoice; note?: string } {
  const current = ssceSubjectsOf(choice);
  if (current.includes(slug)) return { choice: { ...choice, ssce: current.filter((s) => s !== slug) } };
  if (choice.stream && !STREAM_SUBJECTS[choice.stream].includes(slug)) {
    return { choice, note: `${subjectLabel(slug, 'ssce')} isn't a ${streamLabel(choice.stream)} subject.` };
  }
  if (current.length >= MAX_SSCE) return { choice, note: `WAEC and NECO candidates sit up to ${MAX_SSCE} subjects: remove one to add another.` };
  return { choice: { ...choice, ssce: [...current, slug] } };
}

/**
 * The subjects to drill for an exam, kept to the ones `inBank` has questions for: Use of English
 * and the course's three for JAMB and Post-UTME, the class's subjects for WAEC and NECO.
 */
export function practiceSubjects(choice: AdmissionChoice, exam: string, inBank: (slug: string) => boolean): string[] {
  const list = exam === 'WAEC' || exam === 'NECO' ? ssceSubjectsOf(choice) : ['english', ...utmeSubjectsOf(choice)];
  return [...new Set(list)].filter(inBank);
}

/**
 * The A-Level, IJMB or JUPEB subjects a course usually takes for Direct Entry: its three UTME
 * subjects. Empty without a course.
 */
export function aLevelSubjects(choice: AdmissionChoice): string[] {
  return courseById(choice.courseId) ? utmeSubjectsOf(choice) : [];
}

/**
 * The five O'Level credits a course usually asks for: English Language, Mathematics and the
 * course's subjects (fewer when the course's subjects include Mathematics). Empty without a course.
 */
export function olevelSubjects(choice: AdmissionChoice): string[] {
  if (!courseById(choice.courseId)) return [];
  return ['english', 'mathematics', ...utmeSubjectsOf(choice).filter((s) => s !== 'mathematics')].slice(0, 5);
}

/** The choice in a line, for SchoolVault AI. Null when nothing is chosen. */
export function admissionChoiceLine(choice: AdmissionChoice): string | null {
  const parts: string[] = [];
  const rule = courseById(choice.courseId);
  const utme = utmeSubjectsOf(choice);
  if (rule) parts.push(`applying for ${rule.id === OTHER_COURSE.id ? 'a course not on the app’s list' : rule.name}`);
  if (utme.length) parts.push(`UTME subjects: Use of English, ${namesList(utme)}`);
  if (choice.stream) parts.push(`${streamLabel(choice.stream)} class for WAEC and NECO (${namesList(ssceSubjectsOf(choice), 'ssce')})`);
  return parts.length ? parts.join('; ') : null;
}
