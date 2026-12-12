/**
 * The offline question bank behind CBT practice, the UTME simulator and Search Past Questions.
 *
 * Questions live in packs. One pack ships with the app (src/data/jambQuestions.json: original
 * practice questions written for SchoolVault in the style of the UTME, not real JAMB papers).
 * Students add more, kept on the phone so they work offline:
 *   - from the ALOC question API, with their own ALOC key (kept in secure storage),
 *   - from a JSON link (any https address that returns questions),
 *   - from a JSON file, for example one a classmate shared from the storefront.
 * Every importer turns what it reads into the same BankQuestion shape and checks each one.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Directory, File, Paths } from 'expo-file-system';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import starter from '@/data/jambQuestions.json';
import { pickTextFile, type PickedFile } from '@/services/sharing';
import type { PackMeta, PackSource } from '@/store/types';

export type BankQuestion = {
  /** Unique within its pack. */
  id: string;
  /** A subject slug from SUBJECTS, like "mathematics". */
  subject: string;
  q: string;
  /** Four or five options, in order A–E. */
  o: string[];
  /** Index of the right option. */
  k: number;
  /** Worked explanation, step by step. */
  s?: string[];
  topic?: string;
  /** Exam and year, only when the source states them (never guessed). */
  exam?: string;
  year?: number;
  /** A comprehension passage or instruction the question belongs to. */
  passage?: string;
  /** A diagram, as an https address. */
  image?: string;
};

export type Pack = { meta: PackMeta; questions: BankQuestion[] };

export type Subject = { slug: string; name: string; short: string; aloc: string; category: 'sciences' | 'arts' | 'social' | 'commercial' | 'general' };

/** UTME subjects. Use of English is compulsory for every candidate. */
export const SUBJECTS: Subject[] = [
  { slug: 'english', name: 'Use of English', short: 'ENG', aloc: 'english', category: 'general' },
  { slug: 'mathematics', name: 'Mathematics', short: 'MTH', aloc: 'mathematics', category: 'sciences' },
  { slug: 'physics', name: 'Physics', short: 'PHY', aloc: 'physics', category: 'sciences' },
  { slug: 'chemistry', name: 'Chemistry', short: 'CHE', aloc: 'chemistry', category: 'sciences' },
  { slug: 'biology', name: 'Biology', short: 'BIO', aloc: 'biology', category: 'sciences' },
  { slug: 'agriculture', name: 'Agricultural Science', short: 'AGR', aloc: 'agriculture', category: 'sciences' },
  { slug: 'geography', name: 'Geography', short: 'GEO', aloc: 'geography', category: 'social' },
  { slug: 'economics', name: 'Economics', short: 'ECO', aloc: 'economics', category: 'social' },
  { slug: 'government', name: 'Government', short: 'GOV', aloc: 'government', category: 'social' },
  { slug: 'commerce', name: 'Commerce', short: 'COM', aloc: 'commerce', category: 'commercial' },
  { slug: 'accounting', name: 'Principles of Accounts', short: 'ACC', aloc: 'accounting', category: 'commercial' },
  { slug: 'literature', name: 'Literature in English', short: 'LIT', aloc: 'literature', category: 'arts' },
  { slug: 'crs', name: 'Christian Religious Studies', short: 'CRS', aloc: 'crk', category: 'arts' },
  { slug: 'history', name: 'History', short: 'HIS', aloc: 'history', category: 'arts' },
];

const SUBJECT_ALIASES: Record<string, string> = {
  'english language': 'english', 'use of english': 'english', eng: 'english',
  maths: 'mathematics', math: 'mathematics', 'general mathematics': 'mathematics', mth: 'mathematics',
  phy: 'physics', chem: 'chemistry', che: 'chemistry', bio: 'biology',
  'agricultural science': 'agriculture', agric: 'agriculture', 'agricultural-science': 'agriculture',
  geog: 'geography', econ: 'economics', eco: 'economics', govt: 'government', gov: 'government',
  'principles of accounts': 'accounting', accounts: 'accounting', 'financial accounting': 'accounting', 'principles-of-accounts': 'accounting',
  'literature in english': 'literature', 'literature-in-english': 'literature', lit: 'literature',
  crk: 'crs', 'christian religious knowledge': 'crs', 'christian religious studies': 'crs', 'c.r.s': 'crs',
};

/** A subject slug from whatever an importer wrote ("Maths", "crk", "Literature in English"). */
export function subjectSlug(value: unknown): string {
  if (typeof value !== 'string') return '';
  const text = value.trim().toLowerCase().replace(/_/g, ' ');
  if (SUBJECTS.some((s) => s.slug === text)) return text;
  if (SUBJECT_ALIASES[text]) return SUBJECT_ALIASES[text];
  const byName = SUBJECTS.find((s) => s.name.toLowerCase() === text || s.aloc === text);
  return byName?.slug ?? text.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
}

export function subjectName(slug: string) {
  return SUBJECTS.find((s) => s.slug === slug)?.name ?? slug.replace(/-/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

// ---------- topics (keyword classifier, after EduHarvest's topic dictionary) ----------

const TOPICS: Record<string, [string, RegExp][]> = {
  english: [
    ['Comprehension', /passage|according to the (writer|author)|the writer|the author/i],
    ['Synonyms', /nearest in meaning|closest in meaning|same meaning/i],
    ['Antonyms', /opposite in meaning|opposite of/i],
    ['Lexis and structure', /fill (in )?the gap|best completes|most appropriate (option|word)/i],
    ['Oral English', /stress|vowel|consonant|rhyme|sound|pronounc|syllable/i],
    ['Idioms', /idiom|expression|figurative/i],
  ],
  mathematics: [
    ['Number bases', /base\s*\d|binary/i],
    ['Indices and logarithms', /log|indices|index|\^|surd|√/i],
    ['Algebra', /solve|equation|factor|expand|simplify|quadratic|x\s*=|inequalit/i],
    ['Sets and logic', /\bset\b|venn|union|intersection/i],
    ['Geometry and mensuration', /angle|triangle|circle|area|volume|perimeter|polygon|radius|cone|cylinder/i],
    ['Trigonometry', /sin|cos|tan|bearing|elevation|depression/i],
    ['Statistics and probability', /mean|median|mode|probability|variance|deviation|frequency/i],
    ['Calculus', /differentiat|integrat|dy\/dx|gradient of the curve|derivative/i],
    ['Sequences', /progression|sequence|series|nth term/i],
  ],
  physics: [
    ['Mechanics', /velocity|acceleration|force|momentum|friction|projectile|newton|work done|power|energy/i],
    ['Heat', /heat|temperature|thermal|expansion|specific heat|latent/i],
    ['Waves and sound', /wave|frequency|wavelength|sound|resonance|echo/i],
    ['Light and optics', /lens|mirror|refract|reflect|focal|light/i],
    ['Electricity', /current|voltage|resistance|ohm|circuit|capacitor|charge|electric/i],
    ['Magnetism', /magnet|flux|induction|transformer/i],
    ['Modern physics', /radioactiv|half-life|nucleus|photoelectric|electron|atom/i],
  ],
  chemistry: [
    ['Atomic structure', /proton|neutron|electron|isotope|atomic number|orbital|configuration/i],
    ['Chemical bonding', /bond|ionic|covalent|valenc/i],
    ['Stoichiometry', /mole|molar|mass of|volume of gas|empirical|molecular formula/i],
    ['Acids, bases and salts', /acid|base|alkali|ph\b|salt|neutrali/i],
    ['Redox and electrolysis', /oxidation|reduction|redox|electrolysis|electrode|anode|cathode/i],
    ['Organic chemistry', /alkane|alkene|alkyne|alcohol|ester|hydrocarbon|organic|benzene|polymer/i],
    ['Rates and equilibrium', /rate of reaction|catalyst|equilibrium|le chatelier/i],
  ],
  biology: [
    ['Cell biology', /cell|organelle|nucleus|mitochondri|osmosis|diffusion/i],
    ['Genetics', /gene|allele|dominant|recessive|chromosome|inherit|genotype|phenotype/i],
    ['Ecology', /ecosystem|food chain|habitat|population|community|ecolog/i],
    ['Human physiology', /blood|heart|kidney|digest|respirat|hormone|nerve|excret/i],
    ['Plant biology', /photosynthe|stomata|xylem|phloem|transpiration|flower|pollinat/i],
    ['Classification', /kingdom|classif|phylum|species|taxonom/i],
    ['Evolution', /evolution|darwin|natural selection|adaptation/i],
  ],
  economics: [
    ['Demand and supply', /demand|supply|equilibrium price|elasticit/i],
    ['Money and banking', /money|bank|inflation|interest|central bank/i],
    ['Production and costs', /production|cost|returns|firm|factor/i],
    ['Market structures', /monopoly|perfect competition|oligopoly|market/i],
    ['National income', /national income|gdp|gnp|per capita/i],
    ['Public finance', /tax|budget|public (debt|finance|expenditure)/i],
    ['International trade', /trade|export|import|balance of payment|exchange rate/i],
  ],
  government: [
    ['Constitution', /constitution|rigid|flexible|amend/i],
    ['Arms of government', /legislat|executive|judiciar|separation of powers/i],
    ['Democracy and elections', /democra|election|franchise|electoral|vote/i],
    ['Nigerian government', /nigeria|federal|state|local government|military/i],
    ['International relations', /united nations|ecowas|african union|foreign policy|commonwealth/i],
  ],
};

export function classifyTopic(subject: string, text: string): string | undefined {
  const rules = TOPICS[subject];
  return rules?.find(([, pattern]) => pattern.test(text))?.[0];
}

// ---------- reading questions from any JSON ----------

const LETTERS = ['a', 'b', 'c', 'd', 'e'];
const MAX_QUESTIONS = 3000;

function str(value: unknown, max = 2000) {
  if (typeof value === 'number') return String(value);
  return typeof value === 'string' ? value.replace(/\r/g, '').trim().slice(0, max) : '';
}

/** "<p>2<sup>3</sup> &amp; x</p>" → "2^3 & x": imported text is shown as plain text. */
export function cleanText(value: unknown, max = 2000) {
  const raw = str(value, max * 2);
  if (!/[<&]/.test(raw)) return raw.slice(0, max);
  return raw
    .replace(/<sup>(.*?)<\/sup>/gi, '^$1')
    .replace(/<sub>(.*?)<\/sub>/gi, '_$1')
    .replace(/<br\s*\/?>|<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, max);
}

function httpsImage(value: unknown) {
  const url = str(value, 500);
  return /^https:\/\/[^\s"'<>]+$/i.test(url) ? url : undefined;
}

type Loose = Record<string, unknown>;

/** Options as an array ["…", …] or an object { a: "…", b: "…" }. */
function readOptions(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((v) => cleanText(typeof v === 'object' && v ? ((v as Loose).text ?? (v as Loose).value) : v, 400)).filter(Boolean);
  if (value && typeof value === 'object') {
    const options = value as Loose;
    return LETTERS.map((l) => cleanText(options[l] ?? options[l.toUpperCase()], 400)).filter(Boolean);
  }
  return [];
}

/** The right answer as an index: a letter, a 0- or 1-based number, or the option's text. */
function readAnswer(value: unknown, options: string[], zeroBased: boolean): number {
  if (typeof value === 'number' && Number.isInteger(value)) {
    const index = zeroBased ? value : value - 1;
    return index >= 0 && index < options.length ? index : -1;
  }
  const text = str(value, 400).toLowerCase();
  if (!text) return -1;
  const letter = /^\(?([a-e])\)?\.?$/.exec(text)?.[1];
  if (letter) {
    const index = LETTERS.indexOf(letter);
    return index < options.length ? index : -1;
  }
  return options.findIndex((o) => o.toLowerCase() === text);
}

function readSteps(value: unknown): string[] | undefined {
  if (Array.isArray(value)) {
    const steps = value.map((v) => cleanText(v, 600)).filter(Boolean);
    return steps.length ? steps.slice(0, 12) : undefined;
  }
  const text = cleanText(value, 3000);
  if (!text) return undefined;
  return text
    .split(/\n+|(?<=\.)\s+(?=Step\s*\d)/i)
    .map((line) => line.trim())
    .filter(Boolean)
    .slice(0, 12);
}

/** One question from any of the shapes the importers accept, or null when it isn't usable. */
export function readQuestion(raw: unknown, fallbackSubject: string, index: number): BankQuestion | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Loose;
  const q = cleanText(item.q ?? item.question ?? item.text ?? item.body, 2500);
  // SchoolVault's own shape uses "o" and a 0-based "k"; ALOC uses options/option and a letter.
  const zeroBased = 'k' in item || 'answerIndex' in item;
  const o = readOptions(item.o ?? item.options ?? item.option ?? item.choices);
  const k = readAnswer(item.k ?? item.answerIndex ?? item.correctAnswer ?? item.answer ?? item.correct ?? item.key, o, zeroBased);
  if (!q || o.length < 2 || o.length > 5 || k < 0) return null;
  const meta = (item.metadata && typeof item.metadata === 'object' ? item.metadata : {}) as Loose;
  const subject = subjectSlug(item.subject) || fallbackSubject;
  const year = Number(item.year ?? item.examyear ?? item.examYear);
  const exam = str(item.exam ?? item.examType ?? item.examtype, 20).toLowerCase();
  const topic = cleanText(item.topic ?? meta.topic, 80) || classifyTopic(subject, q);
  const id = str(item.id, 80) || `q${index + 1}`;
  return {
    id,
    subject,
    q,
    o,
    k,
    s: readSteps(item.s ?? item.solution ?? item.explanation ?? item.steps),
    topic: topic || undefined,
    exam: exam || undefined,
    year: Number.isInteger(year) && year >= 1978 && year <= 2100 ? year : undefined,
    passage: cleanText(item.passage ?? item.section ?? item.instruction, 4000) || undefined,
    image: httpsImage(item.image ?? item.imageUrl),
  };
}

/** The question list inside whatever JSON a link or file holds. */
function questionList(json: unknown): unknown[] {
  if (Array.isArray(json)) return json;
  if (json && typeof json === 'object') {
    const box = json as Loose;
    for (const key of ['questions', 'data', 'items', 'results']) {
      const value = box[key];
      if (Array.isArray(value)) return value;
      if (value && typeof value === 'object' && ('question' in (value as Loose) || 'q' in (value as Loose))) return [value];
    }
    if ('question' in box || 'q' in box) return [box];
  }
  return [];
}

export type ParsedPack = { title?: string; subjects: string[]; questions: BankQuestion[]; skipped: number };

/** Reads questions from JSON text: SchoolVault packs, ALOC answers (v1 or v2), or a plain list. */
export function parsePackJson(text: string, fallbackSubject = ''): ParsedPack {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { subjects: [], questions: [], skipped: 0 };
  }
  const box = (json && typeof json === 'object' && !Array.isArray(json) ? json : {}) as Loose;
  const inner = box.pack && typeof box.pack === 'object' ? (box.pack as Loose) : box;
  const list = questionList(inner.questions ? inner : json).slice(0, MAX_QUESTIONS);
  const subject = subjectSlug(inner.subject ?? box.subject) || subjectSlug(fallbackSubject);
  const seen = new Set<string>();
  const questions: BankQuestion[] = [];
  let skipped = 0;
  list.forEach((raw, i) => {
    const question = readQuestion(raw, subject || 'general', i);
    if (!question) {
      skipped++;
      return;
    }
    // Ids must be unique in a pack; duplicates of the same text are dropped.
    const key = `${question.subject}|${question.q}`;
    if (seen.has(key)) return;
    seen.add(key);
    if (questions.some((x) => x.id === question.id)) question.id = `${question.id}-${i}`;
    questions.push(question);
  });
  const title = cleanText(inner.title ?? box.title ?? (inner.meta as Loose | undefined)?.title, 80) || undefined;
  return { title, subjects: [...new Set(questions.map((q) => q.subject))], questions, skipped };
}

// ---------- storage ----------

const STARTER_ID = 'starter-utme';

type StarterFile = { title: string; questions: unknown[] };

let starterCache: Pack | null = null;

/** The questions that ship with the app. */
export function starterPack(): Pack {
  if (starterCache) return starterCache;
  const file = starter as StarterFile;
  const questions = file.questions.map((q, i) => readQuestion(q, 'general', i)).filter((q): q is BankQuestion => !!q);
  starterCache = {
    meta: {
      id: STARTER_ID,
      title: file.title,
      subjects: [...new Set(questions.map((q) => q.subject))],
      examType: 'practice',
      count: questions.length,
      source: 'bundled',
      addedAt: 0,
    },
    questions,
  };
  return starterCache;
}

const useFiles = Platform.OS !== 'web';
const memory = new Map<string, BankQuestion[]>();

function packFile(id: string) {
  const dir = new Directory(Paths.document, 'packs');
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  return new File(dir, `${id.replace(/[^\w.-]/g, '_')}.json`);
}

/** Saves a pack's questions on the phone (files on Android and iPhone; browser storage on the web). */
export async function saveQuestions(id: string, questions: BankQuestion[]) {
  memory.set(id, questions);
  const text = JSON.stringify(questions);
  if (useFiles) {
    const file = packFile(id);
    if (!file.exists) file.create();
    await file.write(text);
  } else {
    await AsyncStorage.setItem(`examvault:pack:${id}`, text);
  }
}

export async function loadQuestions(id: string): Promise<BankQuestion[]> {
  if (id === STARTER_ID) return starterPack().questions;
  const cached = memory.get(id);
  if (cached) return cached;
  try {
    let text: string | null;
    if (useFiles) {
      const file = packFile(id);
      text = file.exists ? await file.text() : null;
    } else {
      text = await AsyncStorage.getItem(`examvault:pack:${id}`);
    }
    const questions = text ? (JSON.parse(text) as BankQuestion[]) : [];
    memory.set(id, questions);
    return questions;
  } catch {
    return [];
  }
}

export async function deleteQuestions(id: string) {
  memory.delete(id);
  try {
    if (useFiles) {
      const file = packFile(id);
      if (file.exists) file.delete();
    } else {
      await AsyncStorage.removeItem(`examvault:pack:${id}`);
    }
  } catch {
    // Already gone.
  }
}

/** Every pack's questions: the starter pack and the student's own. */
export async function loadAllQuestions(packs: PackMeta[]): Promise<{ pack: PackMeta; question: BankQuestion }[]> {
  const all = [starterPack().meta, ...packs];
  const lists = await Promise.all(all.map((p) => loadQuestions(p.id)));
  return all.flatMap((pack, i) => lists[i].map((question) => ({ pack, question })));
}

export function makePackMeta(id: string, title: string, questions: BankQuestion[], source: PackSource, origin?: string, examType?: string): PackMeta {
  return {
    id,
    title: title.slice(0, 80),
    subjects: [...new Set(questions.map((q) => q.subject))],
    examType,
    count: questions.length,
    source,
    origin,
    addedAt: Date.now(),
  };
}

// ---------- importers ----------

/** Questions from a JSON link. Only https addresses. */
export async function fetchPackFromUrl(url: string): Promise<ParsedPack & { error?: string }> {
  if (!/^https:\/\//i.test(url.trim())) return { subjects: [], questions: [], skipped: 0, error: 'Use an https:// link.' };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  try {
    const res = await fetch(url.trim(), { headers: { Accept: 'application/json' }, signal: controller.signal });
    if (!res.ok) return { subjects: [], questions: [], skipped: 0, error: `The link answered ${res.status}.` };
    const text = await res.text();
    if (text.length > 8_000_000) return { subjects: [], questions: [], skipped: 0, error: 'That file is too large (over 8 MB).' };
    const parsed = parsePackJson(text);
    return parsed.questions.length ? parsed : { ...parsed, error: "No questions SchoolVault can read were found at that link." };
  } catch {
    return { subjects: [], questions: [], skipped: 0, error: "Couldn't reach that link. Check your connection." };
  } finally {
    clearTimeout(timer);
  }
}

/** Questions from a file the student picks, and the file itself (a PDF or notes can go to the Study Notebook instead). */
export async function pickPackFile(): Promise<(ParsedPack & { name: string; error?: string; file: PickedFile }) | null> {
  const picked = await pickTextFile();
  if (!picked) return null;
  try {
    if (picked.text === undefined) throw new Error('unreadable');
    const parsed = parsePackJson(picked.text);
    return { ...parsed, name: picked.name, file: picked.file, error: parsed.questions.length ? undefined : "That file has no questions SchoolVault can read." };
  } catch {
    return { subjects: [], questions: [], skipped: 0, name: picked.name, file: picked.file, error: "That file couldn't be opened." };
  }
}

// ---------- ALOC ----------

export const ALOC_BASE = 'https://dev.aloc.com.ng/api/v1';
export const ALOC_EXAMS = ['jamb', 'waec', 'neco', 'post_utme'] as const;
export type AlocExam = (typeof ALOC_EXAMS)[number];

export type AlocResult = { questions: BankQuestion[]; error?: string; creditsRemaining?: number };

/** Up to `count` questions for one subject from ALOC, 15 at a time. */
export async function fetchAloc(options: { key: string; subject: string; exam: AlocExam; year?: number; count: number }): Promise<AlocResult> {
  const subject = SUBJECTS.find((s) => s.slug === options.subject)?.aloc ?? options.subject;
  const questions: BankQuestion[] = [];
  let cursor: string | undefined;
  let creditsRemaining: number | undefined;
  for (let page = 0; page < Math.ceil(options.count / 15) && page < 10; page++) {
    const params = new URLSearchParams({ subject, examType: options.exam, limit: String(Math.min(15, options.count - questions.length)) });
    if (options.year) params.set('year', String(options.year));
    else params.set('random', 'true');
    if (cursor) params.set('cursor', cursor);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20_000);
    try {
      const res = await fetch(`${ALOC_BASE}/questions?${params.toString()}`, {
        headers: { Accept: 'application/json', 'X-API-Key': options.key },
        signal: controller.signal,
      });
      const body = (await res.json().catch(() => null)) as Loose | null;
      if (!res.ok) {
        const message = cleanText(body?.message ?? body?.error, 200);
        return {
          questions,
          creditsRemaining,
          error: res.status === 401 || res.status === 403 ? 'ALOC did not accept the key. Check it in ALOC settings.' : message || `ALOC answered ${res.status}.`,
        };
      }
      const list = Array.isArray(body?.data) ? (body?.data as unknown[]) : [];
      list.forEach((raw, i) => {
        const q = readQuestion(raw, options.subject, questions.length + i);
        if (q && !questions.some((x) => x.id === q.id)) questions.push({ ...q, subject: options.subject, exam: q.exam ?? options.exam });
      });
      const meta = (body?.meta ?? {}) as Loose;
      if (typeof meta.creditsRemaining === 'number') creditsRemaining = meta.creditsRemaining;
      const pagination = (body?.pagination ?? {}) as Loose;
      cursor = typeof pagination.nextCursor === 'string' ? pagination.nextCursor : undefined;
      if (!list.length || questions.length >= options.count || (!cursor && options.year)) break;
    } catch {
      return { questions, creditsRemaining, error: questions.length ? undefined : "Couldn't reach ALOC. Check your connection." };
    } finally {
      clearTimeout(timer);
    }
  }
  return { questions, creditsRemaining };
}

/**
 * SchoolVault's own ALOC key, set when the app is built (EXPO_PUBLIC_ALOC_TOKEN), so applicants can
 * practise without a key of their own. ALOC keys are made for apps to call ALOC directly, so this
 * one ships inside the app like the Supabase publishable key: use a key whose credits you can
 * afford to share, never an account password. A student's own key, when they save one, is used first.
 */
export function appAlocKey(): string | null {
  const value = process.env.EXPO_PUBLIC_ALOC_TOKEN?.trim();
  return value && value.length >= 8 ? value : null;
}

/** The key to ask ALOC with: the student's own, else SchoolVault's, else none. */
export async function alocKeyToUse(): Promise<{ key: string; own: boolean } | null> {
  const own = await getAlocKey();
  if (own) return { key: own, own: true };
  const shared = appAlocKey();
  return shared ? { key: shared, own: false } : null;
}

export const ALOC_EXAM_LABEL: Record<AlocExam, string> = { jamb: 'JAMB (UTME)', waec: 'WAEC', neco: 'NECO', post_utme: 'Post-UTME' };

/**
 * Downloads a pack of ALOC questions and saves its questions on the phone. The caller adds the
 * returned pack to the store (dispatch savePack). Null `pack` means nothing came: see `error`.
 */
export async function downloadAlocPack(options: {
  subject: string;
  exam: AlocExam;
  year?: number;
  count: number;
}): Promise<{ pack: PackMeta | null; questions: number; error?: string; creditsRemaining?: number; noKey?: boolean }> {
  const access = await alocKeyToUse();
  if (!access) return { pack: null, questions: 0, noKey: true, error: 'Add an ALOC key to download past questions.' };
  const result = await fetchAloc({ key: access.key, ...options });
  if (!result.questions.length) {
    return { pack: null, questions: 0, creditsRemaining: result.creditsRemaining, error: result.error ?? 'ALOC sent no questions for that choice. Try another year or exam.' };
  }
  const title = `${subjectName(options.subject)} · ${ALOC_EXAM_LABEL[options.exam]}${options.year ? ` ${options.year}` : ''}`;
  const pack = makePackMeta(
    `aloc-${options.subject}-${options.exam}-${options.year || 'mixed'}-${Date.now().toString(36)}`,
    title,
    result.questions,
    'aloc',
    'aloc.com.ng',
    options.exam,
  );
  await saveQuestions(pack.id, result.questions);
  return { pack, questions: result.questions.length, creditsRemaining: result.creditsRemaining, error: result.error };
}

const ALOC_KEY = 'aloc-api-key';
/** The web has no secure storage: there the key is kept only until the page closes. */
let webAlocKey: string | null = null;

export async function getAlocKey(): Promise<string | null> {
  if (Platform.OS === 'web') return webAlocKey;
  return SecureStore.getItemAsync(ALOC_KEY).catch(() => null);
}

/** Keeps the student's own ALOC key in secure storage on the phone. */
export async function setAlocKey(key: string | null) {
  if (Platform.OS === 'web') {
    webAlocKey = key?.trim() || null;
    return;
  }
  if (key) await SecureStore.setItemAsync(ALOC_KEY, key.trim(), { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
  else await SecureStore.deleteItemAsync(ALOC_KEY).catch(() => {});
}

// ---------- practice helpers ----------

/** A shuffled copy (Fisher–Yates). */
export function shuffle<T>(list: T[], random = Math.random): T[] {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** The UTME's shape: Use of English has 60 questions, each other subject 40, in 2 hours. */
export const UTME = { english: 60, other: 40, minutes: 120 };

/** Questions per subject and minutes for a simulation from the questions on hand, at the UTME's pace. */
export function examPlan(available: Record<string, number>, subjects: string[]) {
  const counts = Object.fromEntries(subjects.map((s) => [s, Math.min(available[s] ?? 0, s === 'english' ? UTME.english : UTME.other)]));
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const full = subjects.reduce((sum, s) => sum + (s === 'english' ? UTME.english : UTME.other), 0);
  const minutes = Math.max(5, Math.ceil((UTME.minutes * total) / Math.max(1, full)));
  return { counts, total, minutes };
}

/** UTME-style score: each subject out of 100, total out of 400. */
export function utmeScore(correct: number, total: number) {
  return total ? Math.round((correct / total) * 100) : 0;
}

/** Search the bank: every word must appear in the question, its options, topic or subject. */
export function searchQuestions<T extends { question: BankQuestion }>(items: T[], query: string, subject?: string, limit = 60): T[] {
  const words = query.toLowerCase().split(/\s+/).filter((w) => w.length > 1);
  const out: T[] = [];
  for (const item of items) {
    const q = item.question;
    if (subject && q.subject !== subject) continue;
    if (words.length) {
      const hay = `${q.q} ${q.o.join(' ')} ${q.topic ?? ''} ${subjectName(q.subject)} ${q.year ?? ''}`.toLowerCase();
      if (!words.every((w) => hay.includes(w))) continue;
    }
    out.push(item);
    if (out.length >= limit) break;
  }
  return out;
}
