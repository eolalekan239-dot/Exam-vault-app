/**
 * The shared Applicant question bank on Supabase (applicant_questions), read through the server:
 *   - paid sets, today's free drill and the UTME mock come from the question-bank Edge Function,
 *     which checks the student's sign-in and exactly what their packages or pass cover, and copies
 *     a past paper from ALOC into the bank (with SchoolVault's own key, kept on the server) the
 *     first time anyone needs it;
 *   - questions SchoolVault AI writes on the phone go to review before they join the bank;
 *   - answers go to the Mistake Vault (applicant_missed_questions).
 * The app holds no ALOC key and never writes to the bank itself.
 */
import { callFunction, replyMessage, type FunctionReply } from '@/services/functions';
import type { BankQuestion } from '@/services/questionBank';
import { requireSupabase, run, SocialError, toSocialError } from '@/services/social/client';

import type { ApplicantExam } from './exams';
import { isHash, questionHash } from './hash';
import { stepsFromText } from './drills';

/** A question in an Applicant drill, with its key in the bank. */
export type DrillQuestion = {
  hash: string;
  exam: ApplicantExam;
  question: BankQuestion;
  /** The bank has a worked solution for it (shown to pass holders, and on the free drill's first two). */
  hasExplanation: boolean;
  /** Written by SchoolVault AI rather than taken from a past paper. */
  ai: boolean;
};

type PackRow = {
  question_hash: string;
  exam_type: ApplicantExam;
  subject: string;
  year: number | null;
  topic: string | null;
  question_text: string;
  option_a: string;
  option_b: string;
  option_c: string;
  option_d: string;
  option_e: string | null;
  correct_option: 'a' | 'b' | 'c' | 'd' | 'e';
  explanation: string | null;
  has_explanation: boolean;
  passage: string | null;
  image_url: string | null;
  is_ai_generated: boolean;
  source: string;
};

const LETTERS = ['a', 'b', 'c', 'd', 'e'] as const;

/** The key for a question as the bank works it out. */
export function hashOf(exam: ApplicantExam, question: BankQuestion) {
  return questionHash({ exam, subject: question.subject, question: question.q, options: question.o });
}

export function rowToDrill(row: PackRow): DrillQuestion | null {
  const o = [row.option_a, row.option_b, row.option_c, row.option_d, row.option_e].filter((x): x is string => typeof x === 'string' && !!x);
  const k = LETTERS.indexOf(row.correct_option);
  if (!isHash(row.question_hash) || o.length < 2 || k < 0 || k >= o.length) return null;
  const steps = row.explanation ? stepsFromText(row.explanation) : [];
  return {
    hash: row.question_hash,
    exam: row.exam_type,
    hasExplanation: !!row.has_explanation,
    ai: !!row.is_ai_generated,
    question: {
      id: `bank-${row.question_hash.slice(0, 20)}`,
      subject: row.subject,
      q: row.question_text,
      o,
      k,
      ...(steps.length ? { s: steps } : null),
      ...(row.topic ? { topic: row.topic } : null),
      exam: row.exam_type.toLowerCase(),
      ...(row.year ? { year: row.year } : null),
      ...(row.passage ? { passage: row.passage } : null),
      ...(row.image_url ? { image: row.image_url } : null),
    },
  };
}

/** A question as a row for submit_applicant_questions, or null when the bank can't hold it (it needs four or five options). */
export function toBankRow(exam: ApplicantExam, question: BankQuestion, source: 'aloc' | 'ai') {
  if (question.o.length < 4 || question.o.length > 5 || question.k < 0 || question.k >= question.o.length) return null;
  return {
    exam_type: exam,
    subject: question.subject,
    year: question.year ?? null,
    topic: question.topic?.slice(0, 120) || null,
    question_text: question.q,
    option_a: question.o[0],
    option_b: question.o[1],
    option_c: question.o[2],
    option_d: question.o[3],
    option_e: question.o[4] ?? null,
    correct_option: LETTERS[question.k],
    explanation: question.s?.length ? question.s.join('\n').slice(0, 4000) : null,
    passage: question.passage ?? null,
    image_url: question.image ?? null,
    source,
    source_ref: question.id.startsWith('aloc-') ? question.id.slice(5, 85) : null,
  };
}

// ---------- what the bank holds ----------

export type BankSubject = { subject: string; questions: number; aiQuestions: number; years: number[] };

/** How many questions a student can be shown for each subject of an exam, and from which years. */
export async function bankSubjects(exam: ApplicantExam): Promise<BankSubject[]> {
  const sb = requireSupabase();
  const rows = await run<{ subject: string; questions: number; ai_questions: number; years: number[] | null }[]>(sb.rpc('applicant_bank_subjects', { p_exam: exam }));
  return rows.map((r) => ({ subject: r.subject, questions: r.questions, aiQuestions: r.ai_questions, years: r.years ?? [] }));
}

export type VerifiedPaper = { subject: string; year: number; questions: number; ready: boolean };

/**
 * The past papers of an exam checked to be real (applicant_papers): the years a package can be
 * bought or redeemed for, and an older pass can practise. Newest first.
 */
export async function verifiedPapers(exam: string): Promise<VerifiedPaper[]> {
  const sb = requireSupabase();
  const rows = await run<{ subject: string; year: number; provider_questions: number | null; bank_questions: number | null; filled_at: string | null }[]>(
    sb.from('applicant_papers').select('subject, year, provider_questions, bank_questions, filled_at').eq('exam_type', exam).is('withdrawn_at', null).order('year', { ascending: false }).limit(2000),
  );
  return rows.map((r) => ({ subject: r.subject, year: r.year, questions: Number(r.bank_questions ?? r.provider_questions ?? 0) || 0, ready: !!r.filled_at }));
}

// ---------- sending questions for review ----------

/**
 * Sends questions SchoolVault AI wrote to SchoolVault's review queue: once approved they join the
 * bank for other students. Returns how many were queued; never stops a drill.
 */
export async function submitForReview(exam: ApplicantExam, questions: BankQuestion[]): Promise<number> {
  const rows = questions.map((q) => toBankRow(exam, q, 'ai')).filter((r): r is NonNullable<ReturnType<typeof toBankRow>> => !!r);
  if (!rows.length) return 0;
  try {
    const sb = requireSupabase();
    let queued = 0;
    for (let i = 0; i < rows.length; i += 60) {
      const result = await run<{ ok?: boolean; queued?: number }>(sb.rpc('submit_applicant_questions', { p_exam: exam, p_rows: rows.slice(i, i + 60) }));
      queued += Number(result?.queued ?? 0) || 0;
    }
    return queued;
  } catch {
    return 0;
  }
}

/** Sends a worked solution SchoolVault AI wrote for review, so other students can get it too. */
export async function saveExplanation(hash: string, steps: string[]): Promise<boolean> {
  const text = steps.join('\n').trim();
  if (!isHash(hash) || text.length < 20) return false;
  try {
    const sb = requireSupabase();
    return (await run<boolean>(sb.rpc('fill_applicant_explanation', { p_hash: hash, p_explanation: text.slice(0, 4000) }))) === true;
  } catch {
    return false;
  }
}

/**
 * Worked solutions for questions already on screen (a drill started before a package was bought,
 * or a Mistake Vault retake). The server answers only for years a package or pass covers.
 */
export async function explanationsFor(hashes: string[]): Promise<Record<string, string[]>> {
  const list = [...new Set(hashes.filter(isHash))].slice(0, 100);
  if (!list.length) return {};
  const sb = requireSupabase();
  const rows = await run<{ question_hash: string; explanation: string | null }[]>(sb.rpc('applicant_explanations', { p_hashes: list }));
  const found: Record<string, string[]> = {};
  for (const row of rows ?? []) {
    const steps = row.explanation ? stepsFromText(row.explanation) : [];
    if (steps.length) found[row.question_hash] = steps;
  }
  return found;
}

// ---------- reading sets through the server ----------

/** A past paper the server is still copying from ALOC into the bank. */
export type Preparing = { exam: string; subject: string; year: number | null; state: string; retryAt: number | null };

function preparingOf(value: unknown): Preparing[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((raw) => {
    if (!raw || typeof raw !== 'object') return [];
    const p = raw as Record<string, unknown>;
    if (typeof p.exam_type !== 'string' || typeof p.subject !== 'string') return [];
    // No year (or a catalogue job's 0) is the subject as a whole: null, never "0".
    const year = p.year === null || p.year === undefined ? NaN : Number(p.year);
    // The function says how many seconds to wait; a date is read as it is.
    const retry = typeof p.retry_after === 'number' && p.retry_after > 0 ? Date.now() + p.retry_after * 1000 : typeof p.retry_after === 'string' ? Date.parse(p.retry_after) : NaN;
    return [{ exam: p.exam_type, subject: p.subject, year: Number.isInteger(year) && year > 0 ? year : null, state: String(p.state ?? 'waiting'), retryAt: Number.isNaN(retry) ? null : retry }];
  });
}

function questionsOf(value: unknown): DrillQuestion[] {
  return (Array.isArray(value) ? value : []).map((row) => (row && typeof row === 'object' ? rowToDrill(row as PackRow) : null)).filter((q): q is DrillQuestion => !!q);
}

/** A refusal from the server, with its reason (not_covered, needs_complete, subject_not_owned…). */
export class BankRefusal extends SocialError {
  constructor(
    message: string,
    readonly reason: string,
  ) {
    super('not_allowed', message);
    this.name = 'BankRefusal';
  }
}

async function askBank(body: Record<string, unknown>): Promise<FunctionReply> {
  const reply = await callFunction('question-bank', body);
  if (reply.status === 403) throw new BankRefusal(replyMessage(reply.body, 'Your packages don’t cover this.'), String(reply.body.reason ?? 'not_allowed'));
  if (reply.status >= 400) {
    const reason = String(reply.body.reason ?? '');
    if (reply.status === 400 && reason) throw new BankRefusal(replyMessage(reply.body, 'That choice isn’t allowed.'), reason);
    throw new SocialError(reply.status >= 500 ? 'unknown' : 'invalid', replyMessage(reply.body, 'The questions couldn’t be loaded. Try again.'));
  }
  return reply.body;
}

export type LoadResult = {
  questions: DrillQuestion[];
  /** Papers the server is still copying into the bank: the set may be short until they're in. */
  preparing: Preparing[];
};

/**
 * A paid set for one subject: from the years the student's packages cover (only the year asked,
 * if it's one of them), or any year with an older pass. Explanations come where a package
 * includes them. Throws a BankRefusal when nothing the student holds covers it.
 */
export async function loadSet(options: { exam: ApplicantExam; subject: string; year?: number; topic?: string; count: number }): Promise<LoadResult> {
  const body = await askBank({
    action: 'set',
    exam: options.exam,
    subject: options.subject,
    ...(options.year ? { year: options.year } : null),
    ...(options.topic?.trim() ? { topic: options.topic.trim().slice(0, 80) } : null),
    count: Math.max(1, Math.min(100, options.count)),
  });
  return { questions: explainedFirst(questionsOf(body.questions)), preparing: preparingOf(body.preparing) };
}

/** The Complete package's UTME mock: Use of English and three subjects, from the student's JAMB years. */
export async function loadUtmeMock(subjects: string[]): Promise<LoadResult> {
  const body = await askBank({ action: 'mock', subjects });
  return { questions: questionsOf(body.questions), preparing: preparingOf(body.preparing) };
}

export type FreeDrill =
  | { ok: true; repeat: boolean; questions: DrillQuestion[]; needAi: number; resetsAt: number | null }
  | { ok: false; reason: 'used' | 'too_few' | 'signed_out' | 'unknown'; resetsAt: number | null; usedOn?: { exam: string; subject: string }; preparing: Preparing[] };

/**
 * Today's free drill: ten questions the server picks for one exam and subject, once a day across
 * every subject, with worked solutions on the first two. Asking again the same day for the same
 * subject gives the same questions. For IJMB, JUPEB, NCE and Pre-Degree, `allowShort` starts it
 * with what the bank has, and `needAi` says how many SchoolVault AI should write.
 */
export async function startFreeDrill(options: { exam: ApplicantExam; subject: string; allowShort?: boolean }): Promise<FreeDrill> {
  const body = await askBank({ action: 'free', exam: options.exam, subject: options.subject, allow_short: !!options.allowShort });
  const resetsAt = typeof body.resets_at === 'string' ? Date.parse(body.resets_at) : null;
  if (body.ok === true) {
    return { ok: true, repeat: body.repeat === true, questions: questionsOf(body.questions), needAi: Math.max(0, Number(body.need_ai) || 0), resetsAt };
  }
  const reason = body.reason === 'used' || body.reason === 'too_few' || body.reason === 'signed_out' ? body.reason : 'unknown';
  const usedOn = typeof body.exam === 'string' && typeof body.subject === 'string' ? { exam: body.exam, subject: body.subject } : undefined;
  return { ok: false, reason, resetsAt, ...(usedOn ? { usedOn } : null), preparing: preparingOf(body.preparing) };
}

export type PackProgress = { outcome: string; orderStatus: string | null; ready: number; total: number };

/** Asks the server to copy a package's papers into the bank now, and says how far it got. */
export async function preparePack(packId: string): Promise<PackProgress> {
  const body = await askBank({ action: 'prepare', pack_id: packId });
  const papers = (Array.isArray(body.papers) ? body.papers : []) as { state?: string }[];
  return {
    outcome: String(body.outcome ?? ''),
    orderStatus: typeof body.order_status === 'string' ? body.order_status : null,
    ready: papers.filter((p) => p.state === 'ready').length,
    total: papers.length,
  };
}

export type CatalogueExam = 'JAMB' | 'WAEC' | 'NECO' | 'POST_UTME';

export type CatalogueResult = {
  /** Subjects ALOC lists for this exam, and their papers (subject and year) with a question count. */
  subjects: number;
  papers: number;
  /** SchoolVault subjects ALOC has nothing for in this exam. */
  missing: string[];
  /** What was written to applicant_papers; none for Post-UTME, which an admin checks by hand. */
  recorded: { added: number; updated: number; tooSmall: number; skipped: number } | null;
  /** Why nothing was recorded, when nothing was. */
  note: string | null;
};

const count = (value: unknown) => Math.max(0, Number(value) || 0);
const waitWords = (seconds: unknown) => {
  const s = count(seconds);
  return s >= 90 ? `${Math.ceil(s / 60)} minutes` : `${Math.max(1, Math.round(s))} seconds`;
};

/**
 * Admins: reads ALOC's list of past papers for an exam and records those with enough questions
 * as verified, the years packages can then be bought and redeemed for. Needs the server's
 * ALOC_ACCESS_TOKEN. Post-UTME is listed only: an admin checks and adds those papers by hand.
 */
export async function syncAlocCatalogue(exam: CatalogueExam): Promise<CatalogueResult> {
  const reply = await callFunction('question-bank', { action: 'catalogue', exam }, { timeoutMs: 120_000 });
  const b = reply.body;
  if (reply.status === 403) throw new SocialError('not_allowed', replyMessage(b, 'Only SchoolVault admins can do this.'));
  if (reply.status >= 400) throw new SocialError('unknown', replyMessage(b, 'ALOC’s list couldn’t be read. Try again.'));
  if (b.ok !== true) {
    const reason = String(b.reason ?? '');
    const message =
      reason === 'busy'
        ? `ALOC’s list is being read already. Try again in ${waitWords(b.retry_after)}.`
        : reason === 'backoff'
          ? `ALOC’s list couldn’t be read last time. Try again in ${waitWords(b.retry_after)}.`
          : reason === 'aloc_unreachable'
            ? 'ALOC couldn’t be reached. Try again in a few minutes.'
            : 'ALOC’s list couldn’t be read. Try again.';
    throw new SocialError('unknown', message);
  }
  const recorded = b.recorded && typeof b.recorded === 'object' ? (b.recorded as Record<string, unknown>) : null;
  const stored = recorded?.ok === true;
  return {
    subjects: Array.isArray(b.listed) ? b.listed.length : 0,
    papers: count(b.papers),
    missing: Array.isArray(b.missing) ? b.missing.filter((m): m is string => typeof m === 'string') : [],
    recorded: stored ? { added: count(recorded.added), updated: count(recorded.updated), tooSmall: count(recorded.too_small), skipped: count(recorded.skipped) } : null,
    note: stored
      ? null
      : recorded?.reason === 'post_utme_needs_admin'
        ? 'Post-UTME papers aren’t recorded by themselves: check each one, then add it to applicant_papers in the Supabase Table Editor.'
        : 'Nothing was recorded. Try again.',
  };
}

async function withHashes(exam: ApplicantExam, questions: BankQuestion[], ai: boolean): Promise<DrillQuestion[]> {
  return Promise.all(
    questions.map(async (question) => ({
      hash: await hashOf(exam, question),
      exam,
      question: { ...question, exam: exam.toLowerCase() },
      hasExplanation: !!question.s?.length,
      ai,
    })),
  );
}

/** Questions with a worked solution first, so a free drill's two shown solutions are real ones. */
export function explainedFirst(list: DrillQuestion[]) {
  return [...list.filter((q) => q.hasExplanation), ...list.filter((q) => !q.hasExplanation)];
}

/** AI-written questions as drill questions; they're also sent for review to join the bank. */
export async function keepAiQuestions(exam: ApplicantExam, questions: BankQuestion[]): Promise<DrillQuestion[]> {
  const drill = await withHashes(exam, questions, true);
  void submitForReview(exam, questions);
  return drill;
}

// ---------- the daily free drill's status ----------

export type FreeDrillStatus = { signedIn: boolean; entitled: boolean; used: number; limit: number; resetsAt: number | null; exam: string | null; subject: string | null };

export async function freeDrillStatus(): Promise<FreeDrillStatus> {
  const sb = requireSupabase();
  const value = await run<{ signed_in?: boolean; entitled?: boolean; used?: number; limit?: number; resets_at?: string; exam?: string | null; subject?: string | null }>(sb.rpc('free_drill_status'));
  return {
    signedIn: !!value?.signed_in,
    entitled: !!value?.entitled,
    used: Number(value?.used ?? 0),
    limit: Number(value?.limit ?? 1),
    resetsAt: value?.resets_at ? Date.parse(value.resets_at) : null,
    exam: typeof value?.exam === 'string' ? value.exam : null,
    subject: typeof value?.subject === 'string' ? value.subject : null,
  };
}

// ---------- answers and the Mistake Vault ----------

export type Answer = { item: DrillQuestion; correct: boolean };

/** A question as kept in the Mistake Vault, small enough for the server's 16 KB limit. */
function payloadOf(question: BankQuestion) {
  return {
    q: question.q,
    o: question.o,
    k: question.k,
    ...(question.s?.length ? { s: question.s.slice(0, 8) } : null),
    ...(question.topic ? { topic: question.topic } : null),
    ...(question.exam ? { exam: question.exam } : null),
    ...(question.year ? { year: question.year } : null),
    ...(question.passage ? { passage: question.passage.slice(0, 3000) } : null),
    ...(question.image ? { image: question.image } : null),
  };
}

/**
 * Sends a drill's answers: wrong ones go into the Mistake Vault (or count another miss), right ones
 * add to a vault question's streak, and two in a row marks it mastered. Returns how many were logged.
 */
export async function logAnswers(answers: Answer[]): Promise<number> {
  const items = answers
    .filter((a) => isHash(a.item.hash))
    .map((a) => ({
      hash: a.item.hash,
      correct: a.correct,
      exam_type: a.item.exam,
      subject: a.item.question.subject,
      topic: a.item.question.topic ?? null,
      payload: payloadOf(a.item.question),
    }));
  if (!items.length) return 0;
  const sb = requireSupabase();
  let logged = 0;
  for (let i = 0; i < items.length; i += 200) {
    logged += (await run<number>(sb.rpc('applicant_log_answers', { p_answers: items.slice(i, i + 200) }))) ?? 0;
  }
  return logged;
}

export type Mistake = {
  id: string;
  item: DrillQuestion;
  timesMissed: number;
  streak: number;
  mastered: boolean;
  lastMissedAt: number;
};

type MistakeRow = {
  id: string;
  source_exam_type: ApplicantExam;
  subject: string;
  topic: string | null;
  question_hash: string;
  question_payload: Record<string, unknown>;
  times_missed: number;
  consecutive_correct: number;
  mastered: boolean;
  last_missed_at: string;
};

function mistakeOf(row: MistakeRow): Mistake | null {
  const p = row.question_payload ?? {};
  const o = Array.isArray(p.o) ? p.o.filter((x): x is string => typeof x === 'string') : [];
  const k = typeof p.k === 'number' ? p.k : -1;
  if (typeof p.q !== 'string' || o.length < 2 || k < 0 || k >= o.length) return null;
  const s = Array.isArray(p.s) ? p.s.filter((x): x is string => typeof x === 'string') : [];
  const question: BankQuestion = {
    id: `vault-${row.question_hash.slice(0, 20)}`,
    subject: row.subject,
    q: p.q,
    o,
    k,
    ...(s.length ? { s } : null),
    ...((row.topic ?? p.topic) ? { topic: String(row.topic ?? p.topic) } : null),
    exam: typeof p.exam === 'string' ? p.exam : row.source_exam_type.toLowerCase(),
    ...(typeof p.year === 'number' ? { year: p.year } : null),
    ...(typeof p.passage === 'string' ? { passage: p.passage } : null),
    ...(typeof p.image === 'string' ? { image: p.image } : null),
  };
  return {
    id: row.id,
    item: { hash: row.question_hash, exam: row.source_exam_type, question, hasExplanation: s.length > 0, ai: false },
    timesMissed: row.times_missed,
    streak: row.consecutive_correct,
    mastered: row.mastered,
    lastMissedAt: Date.parse(row.last_missed_at),
  };
}

/** The student's Mistake Vault, most recently missed first. */
export async function listMistakes(): Promise<Mistake[]> {
  const sb = requireSupabase();
  const rows = await run<MistakeRow[]>(
    sb
      .from('applicant_missed_questions')
      .select('id, source_exam_type, subject, topic, question_hash, question_payload, times_missed, consecutive_correct, mastered, last_missed_at')
      .order('last_missed_at', { ascending: false })
      .limit(500),
  );
  return rows.map(mistakeOf).filter((m): m is Mistake => !!m);
}

/** How many questions are waiting in the Mistake Vault (not yet mastered). */
export async function openMistakeCount(): Promise<number> {
  const sb = requireSupabase();
  const { count, error } = await sb.from('applicant_missed_questions').select('id', { count: 'exact', head: true }).eq('mastered', false);
  if (error) throw toSocialError(error);
  return count ?? 0;
}

export async function removeMistake(id: string) {
  const sb = requireSupabase();
  await run(sb.from('applicant_missed_questions').delete().eq('id', id));
}

export { SocialError };
