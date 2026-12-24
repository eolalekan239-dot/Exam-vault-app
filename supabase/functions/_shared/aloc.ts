// ALOC (aloc.com.ng) v1 for the server, with SchoolVault's own key. The app never holds an ALOC
// key: it asks the question-bank function, which reads SchoolVault's shared bank and copies a
// paper from ALOC into it the first time any student needs it.
//
// Only ALOC's documented endpoints are used:
//   GET /subjects?includeBreakdown=true          the subject list, with each exam's years (free)
//   GET /subjects/{name}                         one subject, to learn ALOC's name for it (free)
//   GET /subjects/{name}/years?examType={exam}   how many questions each year has (free)
//   GET /questions?subject=&examType=&year=&limit=15&cursor=   one page of a year's paper
// Every question is checked before it is kept: options are read A to E in order, a gap before the
// last option or an answer that isn't one of the options means the question is skipped, and the
// bank needs four or five options.
//
// Secrets: ALOC_ACCESS_TOKEN (required to fetch), ALOC_BASE_URL (optional, https only).

import { env } from './supabase.ts';

type Loose = Record<string, unknown>;

export const ALOC_BASE = 'https://dev.aloc.com.ng/api/v1';
/** The bank's exam names and ALOC's. IJMB, JUPEB, NCE and Pre-Degree have no ALOC papers. */
export const ALOC_EXAM: Record<string, string> = { JAMB: 'jamb', WAEC: 'waec', NECO: 'neco', POST_UTME: 'post_utme' };
const TIMEOUT_MS = 20_000;
const CATALOG_MS = 6 * 3600_000;

/** The names ALOC may know each subject by, most likely first (as the app had them). */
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
/** The subjects SchoolVault asks ALOC for. */
export const ALOC_SUBJECTS = Object.keys(ALOC_NAMES);

const SUBJECT_TITLES: Record<string, string> = {
  english: 'Use of English',
  mathematics: 'Mathematics',
  physics: 'Physics',
  chemistry: 'Chemistry',
  biology: 'Biology',
  agriculture: 'Agricultural Science',
  geography: 'Geography',
  economics: 'Economics',
  government: 'Government',
  commerce: 'Commerce',
  accounting: 'Principles of Accounts',
  literature: 'Literature in English',
  crs: 'Christian Religious Studies',
  history: 'History',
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
  const names = [...(ALOC_NAMES[slug] ?? []), slug, slug === 'crs' ? 'crk' : '', norm(SUBJECT_TITLES[slug])];
  return [...new Set(names.map(norm).filter(Boolean))];
}

// ---------- reading ALOC's text (the same rules as the app's importer) ----------

function str(value: unknown, max = 2000) {
  if (typeof value === 'number') return String(value);
  return typeof value === 'string' ? value.replace(/\r/g, '').trim().slice(0, max) : '';
}

function codePoint(n: string) {
  const value = Number(n);
  return Number.isInteger(value) && value > 0 && value <= 0x10ffff ? String.fromCodePoint(value) : '';
}

/** "<p>2<sup>3</sup> &amp; x</p>" → "2^3 & x": questions are kept as plain text. */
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
    .replace(/&#(\d+);/g, (_, n: string) => codePoint(n))
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, max);
}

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

function classifyTopic(subject: string, text: string): string | undefined {
  return TOPICS[subject]?.find(([, pattern]) => pattern.test(text))?.[0];
}

function httpsImage(value: unknown) {
  const url = typeof value === 'string' ? value.trim().slice(0, 500) : '';
  return /^https:\/\/[^\s"'<>]+$/i.test(url) ? url : null;
}

/** A question as sv_bank_provider_rows takes it. */
export type ProviderRow = {
  question_text: string;
  option_a: string;
  option_b: string;
  option_c: string;
  option_d: string;
  option_e: string | null;
  correct_option: string;
  topic: string | null;
  passage: string | null;
  image_url: string | null;
  source_ref: string | null;
  year: number | null;
};

/** One ALOC question for the bank, or null when it can't be shown with the right letters. */
export function readAlocQuestion(raw: unknown, slug: string): ProviderRow | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Loose;
  const q = cleanText(item.text ?? item.question ?? item.body, 2500);
  const options = (item.options ?? item.option) as Loose | null | undefined;
  if (!q || q.length < 2 || !options || typeof options !== 'object' || Array.isArray(options)) return null;
  const o = ['a', 'b', 'c', 'd', 'e'].map((l) => cleanText(options[l] ?? options[l.toUpperCase()], 400));
  while (o.length && !o[o.length - 1]) o.pop();
  if (o.length < 4 || o.some((text) => !text)) return null;
  const letter = String(item.correctAnswer ?? item.answer ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-e]/g, '');
  const k = letter.length === 1 ? 'abcde'.indexOf(letter) : -1;
  if (k < 0 || k >= o.length) return null;
  const meta = (item.metadata && typeof item.metadata === 'object' ? item.metadata : {}) as Loose;
  const year = Number(item.year);
  const topic = cleanText(meta.topic ?? item.topic, 80) || classifyTopic(slug, q) || null;
  const id = typeof item.id === 'string' || typeof item.id === 'number' ? String(item.id).slice(0, 80) : '';
  const passage = cleanText(item.section ?? item.passage, 4000);
  return {
    question_text: q,
    option_a: o[0],
    option_b: o[1],
    option_c: o[2],
    option_d: o[3],
    option_e: o[4] ?? null,
    correct_option: 'abcde'[k],
    topic,
    passage: passage || null,
    image_url: httpsImage(item.imageUrl ?? item.image),
    source_ref: id || null,
    year: Number.isInteger(year) && year >= 1978 && year <= 2100 ? year : null,
  };
}

export type AlocProblem = 'key' | 'tier' | 'none' | 'busy' | 'down' | 'network' | 'other';

/** What went wrong, in words an admin or a student can act on. Never includes the key. */
export function problemOf(status: number, body: Loose | null): { problem: AlocProblem; message: string } {
  const said = cleanText(body?.message ?? body?.error, 200);
  if (status === 401) return { problem: 'key', message: "ALOC didn't accept SchoolVault's key." };
  if (status === 403) return { problem: 'tier', message: said || "SchoolVault's ALOC plan doesn't include that." };
  if (status === 404 || (status === 400 && /no questions/i.test(said))) return { problem: 'none', message: 'ALOC has no questions for that choice.' };
  if (status === 429) return { problem: 'busy', message: 'ALOC is busy or out of credits for now.' };
  if (status >= 500) return { problem: 'down', message: "ALOC isn't answering right now." };
  return { problem: 'other', message: said || `ALOC answered ${status}.` };
}

export type AlocSubject = {
  name: string;
  displayName: string;
  code: string;
  aliases: string[];
  exams: Record<string, { count: number; years: number[] }>;
};

function readSubject(raw: unknown): AlocSubject | null {
  if (!raw || typeof raw !== 'object') return null;
  const item = raw as Loose;
  const name = typeof item.name === 'string' ? item.name.trim().toLowerCase() : '';
  if (!name) return null;
  const exams: AlocSubject['exams'] = {};
  const breakdown = (item.breakdown && typeof item.breakdown === 'object' ? item.breakdown : {}) as Loose;
  for (const exam of Object.values(ALOC_EXAM)) {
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

export type AlocPage = {
  status: number;
  rows: ProviderRow[];
  /** Questions on the page, kept or not. */
  seen: number;
  skipped: number;
  nextCursor: string | null;
  more: boolean;
  credits: number | null;
  problem?: AlocProblem;
  message?: string;
};

// Kept between requests while the function stays warm.
let catalog: { at: number; subjects: AlocSubject[] } | null = null;
const names = new Map<string, string>();

export class Aloc {
  constructor(
    private key: string,
    private base = ALOC_BASE,
  ) {}

  private async get(path: string): Promise<{ status: number; body: Loose | null }> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const res = await fetch(`${this.base}${path}`, {
        headers: { Accept: 'application/json', 'X-API-Key': this.key },
        signal: controller.signal,
      });
      const body = (await res.json().catch(() => null)) as Loose | null;
      return { status: res.status, body };
    } finally {
      clearTimeout(timer);
    }
  }

  /** ALOC's subject list with each exam's question count and years (free). */
  async catalog(force = false): Promise<AlocSubject[] | null> {
    if (catalog && !force && Date.now() - catalog.at < CATALOG_MS) return catalog.subjects;
    try {
      const { status, body } = await this.get('/subjects?includeBreakdown=true');
      const list = status === 200 && Array.isArray(body?.data) ? (body?.data as unknown[]).map(readSubject).filter((s): s is AlocSubject => !!s) : [];
      if (list.length) {
        catalog = { at: Date.now(), subjects: list };
        return list;
      }
    } catch {
      // ALOC can't be reached: use what was kept, if anything.
    }
    return catalog?.subjects ?? null;
  }

  /** The catalogue entry for one of SchoolVault's subjects, if ALOC has it. */
  static find(subjects: AlocSubject[], slug: string): AlocSubject | null {
    for (const name of candidatesFor(slug)) {
      const hit = subjects.find((s) => [s.name, s.displayName, s.code, ...s.aliases].some((n) => norm(n) === name));
      if (hit) return hit;
    }
    return null;
  }

  /** ALOC's own name for a subject: from its list, else by asking about the subject (free). */
  async subjectName(slug: string): Promise<string> {
    const known = names.get(slug);
    if (known) return known;
    const subjects = await this.catalog();
    const listed = subjects ? Aloc.find(subjects, slug) : null;
    if (listed) {
      names.set(slug, listed.name);
      return listed.name;
    }
    for (const candidate of candidatesFor(slug).slice(0, 3)) {
      try {
        const { status, body } = await this.get(`/subjects/${encodeURIComponent(candidate)}`);
        const data = body?.data as Loose | undefined;
        const name = status === 200 && typeof data?.name === 'string' ? data.name.trim().toLowerCase() : '';
        if (name) {
          names.set(slug, name);
          return name;
        }
        if (status === 401 || status === 403 || status === 429) break;
      } catch {
        break;
      }
    }
    return candidatesFor(slug)[0] ?? slug;
  }

  /** How many questions each year of a subject's exam has (free), or null when ALOC can't say. */
  async yearTotals(name: string, exam: string): Promise<Map<number, number> | null> {
    try {
      const { status, body } = await this.get(`/subjects/${encodeURIComponent(name)}/years?examType=${encodeURIComponent(exam)}`);
      if (status !== 200 || !Array.isArray(body?.data)) return null;
      const totals = new Map<number, number>();
      for (const raw of body?.data as Loose[]) {
        const y = Number(raw?.year);
        const breakdown = (raw?.breakdown ?? {}) as Loose;
        const n = Number(breakdown[exam] ?? raw?.questionCount);
        if (Number.isInteger(y) && y >= 1978 && y <= 2100 && Number.isFinite(n) && n >= 0) totals.set(y, Math.floor(n));
      }
      return totals;
    } catch {
      return null;
    }
  }

  /**
   * One page (up to 15 questions) of a year's paper. A question ALOC dates to another year is
   * skipped, so a paper only ever holds its own year's questions.
   */
  async page(slug: string, exam: string, year: number, cursor: string | null): Promise<AlocPage> {
    const name = await this.subjectName(slug);
    const params = new URLSearchParams({ subject: name, examType: exam, year: String(year), limit: '15' });
    if (cursor) params.set('cursor', cursor);
    let status: number;
    let body: Loose | null;
    try {
      ({ status, body } = await this.get(`/questions?${params.toString()}`));
    } catch {
      return { status: 0, rows: [], seen: 0, skipped: 0, nextCursor: cursor, more: true, credits: null, problem: 'network', message: "Couldn't reach ALOC." };
    }
    const meta = (body?.meta ?? {}) as Loose;
    const credits = typeof meta.creditsRemaining === 'number' ? meta.creditsRemaining : null;
    if (status !== 200) {
      return { status, rows: [], seen: 0, skipped: 0, nextCursor: cursor, more: false, credits, ...problemOf(status, body) };
    }
    const list = Array.isArray(body?.data) ? (body?.data as unknown[]) : [];
    const rows: ProviderRow[] = [];
    let skipped = 0;
    for (const raw of list) {
      const row = readAlocQuestion(raw, slug);
      if (!row || (row.year !== null && row.year !== year)) skipped++;
      else rows.push(row);
    }
    const pagination = (body?.pagination ?? {}) as Loose;
    const next = typeof pagination.nextCursor === 'string' && pagination.nextCursor ? pagination.nextCursor.slice(0, 300) : null;
    return { status, rows, seen: list.length, skipped, nextCursor: next, more: !!next && pagination.hasMore !== false && list.length > 0, credits };
  }
}

/** SchoolVault's ALOC client, or null when the key isn't set. */
export function alocFromEnv(): Aloc | null {
  const key = env('ALOC_ACCESS_TOKEN');
  if (!key) return null;
  const base = env('ALOC_BASE_URL');
  return new Aloc(key, /^https:\/\/[^\s]+$/.test(base) ? base.replace(/\/+$/, '') : ALOC_BASE);
}
