/**
 * ALOC (aloc.com.ng) past questions for WAEC, NECO, Post-UTME and UTME, asked for the way ALOC's
 * API expects them:
 *   - by ALOC's own subject name ("english-language", not "english"), found once from its free
 *     subject list and remembered;
 *   - any year: random sets of up to 10 (ALOC's limit for random), repeated until there are enough;
 *   - one year: that year's paper, 15 at a time, page by page.
 * Every answer is checked: a question whose options have a gap, or whose answer isn't one of its
 * options, is skipped rather than shown with the wrong letters.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

import { ALOC_BASE, classifyTopic, cleanText, SUBJECTS, type AlocExam, type BankQuestion } from '@/services/questionBank';

type Loose = Record<string, unknown>;

/** A subject in ALOC's list, with how many questions and which years each exam has. */
export type AlocSubject = {
  name: string;
  displayName: string;
  code: string;
  aliases: string[];
  exams: Partial<Record<AlocExam, { count: number; years: number[] }>>;
};

export type AlocProblem = 'key' | 'none' | 'busy' | 'tier' | 'network' | 'other';

export type AlocFetch = {
  questions: BankQuestion[];
  creditsRemaining?: number;
  /** Set when ALOC sent fewer than asked for, or nothing. */
  problem?: AlocProblem;
  message?: string;
  /** False once ALOC has no more questions for this choice (the year's paper is all here). */
  more: boolean;
};

const CATALOG_KEY = 'examvault:aloc-subjects:v1';
const NAMES_KEY = 'examvault:aloc-subject-names:v1';
const CATALOG_MS = 7 * 24 * 3600 * 1000;
const TIMEOUT_MS = 20_000;

/** The names ALOC may know each subject by, most likely first. */
const ALOC_NAMES: Record<string, string[]> = {
  english: ['english-language', 'english', 'use-of-english', 'eng'],
  mathematics: ['mathematics', 'general-mathematics', 'maths', 'math', 'mth'],
  physics: ['physics', 'phy'],
  chemistry: ['chemistry', 'chem', 'che'],
  biology: ['biology', 'bio'],
  agriculture: ['agricultural-science', 'agriculture', 'agric', 'agr'],
  geography: ['geography', 'geo'],
  economics: ['economics', 'econ', 'eco'],
  government: ['government', 'govt', 'gov'],
  commerce: ['commerce', 'com'],
  accounting: ['financial-accounting', 'accounting', 'principles-of-accounts', 'accounts', 'acc'],
  literature: ['literature-in-english', 'literature', 'lit'],
  crs: ['christian-religious-knowledge', 'christian-religious-studies', 'crk', 'crs'],
  history: ['history', 'his'],
};

const norm = (value: unknown) =>
  typeof value === 'string'
    ? value
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
    : '';

function candidatesFor(slug: string): string[] {
  const subject = SUBJECTS.find((s) => s.slug === slug);
  const names = [...(ALOC_NAMES[slug] ?? []), slug, subject?.aloc ?? '', norm(subject?.name)];
  return [...new Set(names.map(norm).filter(Boolean))];
}

async function alocGet(path: string, key: string): Promise<{ status: number; body: Loose | null }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${ALOC_BASE}${path}`, { headers: { Accept: 'application/json', 'X-API-Key': key }, signal: controller.signal });
    const body = (await res.json().catch(() => null)) as Loose | null;
    return { status: res.status, body };
  } finally {
    clearTimeout(timer);
  }
}

function readSubject(raw: unknown): AlocSubject | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Loose;
  const name = typeof item.name === 'string' ? item.name.trim().toLowerCase() : '';
  if (!name) return null;
  const exams: AlocSubject['exams'] = {};
  const breakdown = (item.breakdown && typeof item.breakdown === 'object' ? item.breakdown : {}) as Loose;
  for (const exam of ['jamb', 'waec', 'neco', 'post_utme'] as const) {
    const entry = breakdown[exam] as Loose | undefined;
    if (!entry || typeof entry !== 'object') continue;
    const years = Array.isArray(entry.years) ? entry.years.map(Number).filter((y) => Number.isInteger(y) && y >= 1978 && y <= 2100) : [];
    exams[exam] = { count: Number(entry.questionCount) || 0, years: [...new Set(years)].sort((a, b) => b - a) };
  }
  return {
    name,
    displayName: typeof item.displayName === 'string' ? item.displayName : name,
    code: typeof item.code === 'string' ? item.code : '',
    aliases: Array.isArray(item.aliases) ? item.aliases.filter((a): a is string => typeof a === 'string') : [],
    exams,
  };
}

let catalog: { at: number; subjects: AlocSubject[] } | null = null;
let names: Record<string, string> | null = null;

async function loadNames() {
  if (names) return names;
  try {
    names = JSON.parse((await AsyncStorage.getItem(NAMES_KEY)) ?? '{}') as Record<string, string>;
  } catch {
    names = {};
  }
  return names;
}

async function rememberName(slug: string, name: string) {
  const known = await loadNames();
  if (known[slug] === name) return;
  known[slug] = name;
  await AsyncStorage.setItem(NAMES_KEY, JSON.stringify(known)).catch(() => {});
}

/**
 * ALOC's subject list with each exam's question count and years (free: it costs no credits).
 * Kept for a week; an old copy is used when ALOC can't be reached.
 */
export async function alocCatalog(key: string, options: { force?: boolean } = {}): Promise<AlocSubject[] | null> {
  if (!catalog) {
    try {
      const saved = await AsyncStorage.getItem(CATALOG_KEY);
      if (saved) catalog = JSON.parse(saved) as { at: number; subjects: AlocSubject[] };
    } catch {
      catalog = null;
    }
  }
  if (catalog && !options.force && Date.now() - catalog.at < CATALOG_MS) return catalog.subjects;
  try {
    const { status, body } = await alocGet('/subjects?includeBreakdown=true', key);
    const list = status === 200 && Array.isArray(body?.data) ? (body?.data as unknown[]).map(readSubject).filter((s): s is AlocSubject => !!s) : [];
    if (list.length) {
      catalog = { at: Date.now(), subjects: list };
      await AsyncStorage.setItem(CATALOG_KEY, JSON.stringify(catalog)).catch(() => {});
      return list;
    }
  } catch {
    // Offline or ALOC is down: use what was kept, if anything.
  }
  return catalog?.subjects ?? null;
}

/** The catalog entry for one of the app's subjects, if ALOC has it. */
export function findAlocSubject(subjects: AlocSubject[], slug: string): AlocSubject | null {
  const wanted = candidatesFor(slug);
  for (const name of wanted) {
    const hit = subjects.find((s) => [s.name, s.displayName, s.code, ...s.aliases].some((n) => norm(n) === name));
    if (hit) return hit;
  }
  return null;
}

/**
 * ALOC's own name for one of the app's subjects: from its subject list, else by asking ALOC about
 * the subject's other names (also free), else the likeliest name.
 */
export async function alocSubjectName(slug: string, key: string): Promise<string> {
  const subjects = await alocCatalog(key);
  const listed = subjects ? findAlocSubject(subjects, slug) : null;
  if (listed) {
    void rememberName(slug, listed.name);
    return listed.name;
  }
  const known = (await loadNames())[slug];
  if (known) return known;
  for (const candidate of candidatesFor(slug).slice(0, 3)) {
    try {
      const { status, body } = await alocGet(`/subjects/${encodeURIComponent(candidate)}`, key);
      const data = body?.data as Loose | undefined;
      const name = status === 200 && typeof data?.name === 'string' ? data.name.trim().toLowerCase() : '';
      if (name) {
        await rememberName(slug, name);
        return name;
      }
      if (status === 401 || status === 403 || status === 429) break;
    } catch {
      break;
    }
  }
  return candidatesFor(slug)[0] ?? slug;
}

/** The years ALOC has for a subject and exam, newest first (empty when unknown). */
export async function alocYears(slug: string, exam: AlocExam, key: string): Promise<number[]> {
  const subjects = await alocCatalog(key);
  return (subjects && findAlocSubject(subjects, slug)?.exams[exam]?.years) ?? [];
}

const yearTotals = new Map<string, Map<number, number>>();

/**
 * How many questions ALOC has for one year's paper of a subject and exam (free to ask), or null
 * when it can't tell. The bank uses it to know when it already holds the whole paper.
 */
export async function alocYearTotal(slug: string, exam: AlocExam, year: number, key: string): Promise<number | null> {
  const name = await alocSubjectName(slug, key);
  const id = `${name}|${exam}`;
  let totals = yearTotals.get(id);
  if (!totals) {
    try {
      const { status, body } = await alocGet(`/subjects/${encodeURIComponent(name)}/years?examType=${exam}`, key);
      if (status !== 200 || !Array.isArray(body?.data)) return null;
      totals = new Map();
      for (const raw of body?.data as Loose[]) {
        const y = Number(raw?.year);
        const breakdown = (raw?.breakdown ?? {}) as Loose;
        const n = Number(breakdown[exam] ?? raw?.questionCount);
        if (Number.isInteger(y) && Number.isFinite(n)) totals.set(y, n);
      }
      yearTotals.set(id, totals);
    } catch {
      return null;
    }
  }
  return totals.get(year) ?? 0;
}

function httpsImage(value: unknown) {
  const url = typeof value === 'string' ? value.trim().slice(0, 500) : '';
  return /^https:\/\/[^\s"'<>]+$/i.test(url) ? url : undefined;
}

/**
 * One ALOC question in the app's shape. Options are read A to E in order: a missing last option is
 * fine, but a gap before it would move every later letter, so such a question is skipped.
 */
export function readAlocQuestion(raw: unknown, slug: string, exam: AlocExam): BankQuestion | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Loose;
  const q = cleanText(item.text ?? item.question ?? item.body, 2500);
  const options = (item.options ?? item.option) as Loose | null | undefined;
  if (!q || !options || typeof options !== 'object' || Array.isArray(options)) return null;
  const o = ['a', 'b', 'c', 'd', 'e'].map((l) => cleanText(options[l] ?? options[l.toUpperCase()], 400));
  while (o.length && !o[o.length - 1]) o.pop();
  if (o.length < 2 || o.some((text) => !text)) return null;
  const letter = String(item.correctAnswer ?? item.answer ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-e]/g, '');
  const k = letter.length === 1 ? 'abcde'.indexOf(letter) : -1;
  if (k < 0 || k >= o.length) return null;
  const meta = (item.metadata && typeof item.metadata === 'object' ? item.metadata : {}) as Loose;
  const year = Number(item.year);
  const topic = cleanText(meta.topic ?? item.topic, 80) || classifyTopic(slug, q);
  const id = typeof item.id === 'string' || typeof item.id === 'number' ? String(item.id).slice(0, 80) : '';
  return {
    id: id ? `aloc-${id}` : '',
    subject: slug,
    q,
    o,
    k,
    ...(topic ? { topic } : null),
    exam,
    ...(Number.isInteger(year) && year >= 1978 && year <= 2100 ? { year } : null),
    ...(cleanText(item.section ?? item.passage, 4000) ? { passage: cleanText(item.section ?? item.passage, 4000) } : null),
    ...(httpsImage(item.imageUrl ?? item.image) ? { image: httpsImage(item.imageUrl ?? item.image) } : null),
  };
}

/** What went wrong, in words a student can act on. */
function problemOf(status: number, body: Loose | null): { problem: AlocProblem; message: string } {
  const said = cleanText(body?.message ?? body?.error, 200);
  if (status === 401) return { problem: 'key', message: "ALOC didn't accept the key." };
  if (status === 403) return { problem: 'tier', message: said || 'That needs a paid ALOC plan.' };
  if (status === 404 || (status === 400 && /no questions/i.test(said))) return { problem: 'none', message: 'ALOC has no questions for that choice.' };
  if (status === 429) return { problem: 'busy', message: 'ALOC is busy or out of credits for now. Try again later.' };
  if (status >= 500) return { problem: 'other', message: "ALOC isn't answering right now. Try again in a few minutes." };
  return { problem: 'other', message: said || `ALOC answered ${status}.` };
}

const textKey = (q: BankQuestion) => `${q.q.toLowerCase().replace(/\s+/g, ' ').trim()}|${q.o.join('|').toLowerCase()}`;

/**
 * Up to `count` questions for one subject. `skip` holds questions already in hand (their wording,
 * as textKey makes it), so a top-up from ALOC doesn't bring them again.
 */
export async function fetchAlocQuestions(options: {
  key: string;
  slug: string;
  exam: AlocExam;
  year?: number;
  count: number;
  skip?: Set<string>;
}): Promise<AlocFetch> {
  const name = await alocSubjectName(options.slug, options.key);
  const seen = new Set(options.skip ?? []);
  const questions: BankQuestion[] = [];
  let creditsRemaining: number | undefined;
  let cursor: string | undefined;
  let more = true;
  // A year's paper comes page by page; "any year" comes in random tens, until one brings nothing new.
  const tries = options.year ? Math.ceil(options.count / 15) + 4 : Math.ceil(options.count / 10) + 3;
  for (let attempt = 0; attempt < tries && questions.length < options.count; attempt++) {
    const params = new URLSearchParams({ subject: name, examType: options.exam });
    if (options.year) {
      params.set('year', String(options.year));
      params.set('limit', '15');
      if (cursor) params.set('cursor', cursor);
    } else {
      params.set('random', 'true');
      params.set('limit', '10');
    }
    let status: number;
    let body: Loose | null;
    try {
      ({ status, body } = await alocGet(`/questions?${params.toString()}`, options.key));
    } catch {
      return { questions, creditsRemaining, more, problem: 'network', message: "Couldn't reach ALOC. Check your connection." };
    }
    const meta = (body?.meta ?? {}) as Loose;
    if (typeof meta.creditsRemaining === 'number') creditsRemaining = meta.creditsRemaining;
    if (status !== 200) {
      const why = problemOf(status, body);
      if (why.problem === 'none') more = false;
      return { questions, creditsRemaining, more, ...why };
    }
    const list = Array.isArray(body?.data) ? (body?.data as unknown[]) : [];
    let added = 0;
    list.forEach((raw, i) => {
      const question = readAlocQuestion(raw, options.slug, options.exam);
      if (!question || questions.length >= options.count) return;
      const id = textKey(question);
      if (seen.has(id)) return;
      seen.add(id);
      questions.push({ ...question, id: question.id || `aloc-${attempt}-${i}` });
      added++;
    });
    if (options.year) {
      const pagination = (body?.pagination ?? {}) as Loose;
      cursor = typeof pagination.nextCursor === 'string' && pagination.nextCursor ? pagination.nextCursor : undefined;
      if (!cursor || pagination.hasMore === false) {
        more = false;
        break;
      }
    } else if (!list.length || !added) {
      // Random sets repeating themselves: ALOC has no more for this subject.
      more = false;
      break;
    }
  }
  if (!questions.length) return { questions, creditsRemaining, more: false, problem: 'none', message: 'ALOC has no questions for that choice.' };
  return { questions, creditsRemaining, more };
}

export { textKey as alocTextKey };
