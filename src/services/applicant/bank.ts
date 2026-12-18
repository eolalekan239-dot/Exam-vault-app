/**
 * The shared Applicant question bank on Supabase (applicant_questions), and the services around it:
 *   - packs come from the bank first, so a set anyone fetched before costs no ALOC credit or AI call;
 *   - what's missing comes from ALOC (JAMB, WAEC, NECO, Post-UTME) or SchoolVault AI (the rest),
 *     and is added to the bank for the next student;
 *   - the daily free drill (claim_free_drill) and its two worked solutions;
 *   - answers go to the Mistake Vault (applicant_missed_questions).
 * Everything here needs the student to be signed in: the server keeps the free drill's count per
 * account and day, so clearing the app doesn't reset it.
 */
import { requireSupabase, run, SocialError, toSocialError } from '@/services/social/client';
import { alocKeyToUse, type BankQuestion } from '@/services/questionBank';

import { alocTextKey, alocYearTotal, fetchAlocQuestions, type AlocProblem } from './aloc';
import { ALOC_EXAM_OF, type ApplicantExam } from './exams';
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

/** A question as a row for bank_applicant_questions, or null when the bank can't hold it (it needs four or five options). */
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

// ---------- reading the bank ----------

export type BankSubject = { subject: string; questions: number; aiQuestions: number; years: number[] };

/** How many questions the bank holds for each subject of an exam. */
export async function bankSubjects(exam: ApplicantExam): Promise<BankSubject[]> {
  const sb = requireSupabase();
  const rows = await run<{ subject: string; questions: number; ai_questions: number; years: number[] | null }[]>(sb.rpc('applicant_bank_subjects', { p_exam: exam }));
  return rows.map((r) => ({ subject: r.subject, questions: r.questions, aiQuestions: r.ai_questions, years: r.years ?? [] }));
}

/** A random set from the bank. Free sets have up to 10 questions and no worked solutions. */
export async function bankPack(options: { exam: ApplicantExam; subject: string; year?: number; topic?: string; count: number; free: boolean }): Promise<DrillQuestion[]> {
  const sb = requireSupabase();
  const rows = await run<PackRow[]>(
    sb.rpc('applicant_pack', {
      p_exam: options.exam,
      p_subject: options.subject,
      p_year: options.year ?? null,
      p_topic: options.topic?.trim() || null,
      p_count: options.count,
      p_free: options.free,
    }),
  );
  return rows.map(rowToDrill).filter((q): q is DrillQuestion => !!q);
}

/** How many questions the bank has for one year's paper. */
async function bankYearCount(exam: ApplicantExam, subject: string, year: number) {
  const sb = requireSupabase();
  const { count, error } = await sb
    .from('applicant_questions')
    .select('question_hash', { count: 'exact', head: true })
    .eq('exam_type', exam)
    .eq('subject', subject)
    .eq('year', year)
    .eq('hidden', false);
  if (error) throw toSocialError(error);
  return count ?? 0;
}

// ---------- adding to the bank ----------

/**
 * Adds questions to the bank, 60 at a time. Returns how many were new. Questions the bank can't
 * hold are skipped; nothing here stops a drill if the bank is unreachable.
 */
export async function addToBank(exam: ApplicantExam, questions: BankQuestion[], source: 'aloc' | 'ai'): Promise<number> {
  const rows = questions.map((q) => toBankRow(exam, q, source)).filter((r): r is NonNullable<ReturnType<typeof toBankRow>> => !!r);
  if (!rows.length) return 0;
  const sb = requireSupabase();
  let added = 0;
  for (let i = 0; i < rows.length; i += 60) {
    const result = await run<{ row_index: number; hash: string; is_new: boolean }[]>(sb.rpc('bank_applicant_questions', { p_rows: rows.slice(i, i + 60) }));
    added += result.filter((r) => r.is_new).length;
  }
  return added;
}

/** Saves a worked solution SchoolVault AI wrote, so other students get it too. */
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
 * Worked solutions for questions already on screen (a drill started before the pass was bought,
 * or a Mistake Vault retake). The server only answers a pass holder.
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

// ---------- loading a set: the bank first ----------

export type LoadResult = {
  questions: DrillQuestion[];
  fromBank: number;
  fromAloc: number;
  creditsRemaining?: number;
  /** Fewer than asked for came back: why. */
  problem?: AlocProblem | 'no_key' | 'bank' | 'need_ai';
  message?: string;
  /** The bank holds the whole of that year's paper, so ALOC wasn't asked. */
  wholePaper?: boolean;
};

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

function uniqueByHash(list: DrillQuestion[]) {
  const seen = new Set<string>();
  return list.filter((q) => (seen.has(q.hash) ? false : (seen.add(q.hash), true)));
}

/** Questions with a worked solution first, so a free drill's two shown solutions are real ones. */
export function explainedFirst(list: DrillQuestion[]) {
  return [...list.filter((q) => q.hasExplanation), ...list.filter((q) => !q.hasExplanation)];
}

/**
 * A set for one subject: from the bank first; then, for past-question exams, the rest from ALOC
 * (added to the bank for the next student). Pre-degree exams that come up short return
 * `problem: 'need_ai'`, and the screen writes the rest with SchoolVault AI.
 */
export async function loadSet(options: { exam: ApplicantExam; subject: string; year?: number; topic?: string; count: number; free: boolean }): Promise<LoadResult> {
  const count = Math.max(1, Math.min(options.free ? 10 : 100, options.count));
  let fromBank: DrillQuestion[] = [];
  let bankProblem: SocialError | null = null;
  try {
    fromBank = await bankPack({ ...options, count });
  } catch (error) {
    bankProblem = toSocialError(error);
    // Signed out or no pass: nothing more can be loaded. Anything else (the bank not set up yet,
    // offline): carry on with ALOC alone.
    if (bankProblem.kind === 'signed_out' || bankProblem.kind === 'not_allowed') throw bankProblem;
  }
  if (fromBank.length >= count) return { questions: explainedFirst(fromBank).slice(0, count), fromBank: count, fromAloc: 0 };

  const alocExam = ALOC_EXAM_OF[options.exam];
  if (!alocExam || options.topic?.trim()) {
    // ALOC's topic filter needs a paid ALOC plan, and pre-degree exams aren't on ALOC.
    return {
      questions: explainedFirst(fromBank),
      fromBank: fromBank.length,
      fromAloc: 0,
      problem: 'need_ai',
      ...(bankProblem && bankProblem.kind !== 'not_ready' ? { message: bankProblem.message } : null),
    };
  }

  if (options.year && !bankProblem) {
    // The bank may already hold that year's whole paper: then ALOC isn't asked again.
    try {
      const have = await bankYearCount(options.exam, options.subject, options.year);
      const access = await alocKeyToUse();
      const total = access ? await alocYearTotal(options.subject, alocExam, options.year, access.key) : null;
      if (total !== null && have >= total && have > 0) {
        return { questions: explainedFirst(fromBank), fromBank: fromBank.length, fromAloc: 0, wholePaper: true };
      }
    } catch {
      // Ask ALOC.
    }
  }

  const access = await alocKeyToUse();
  if (!access) {
    return {
      questions: explainedFirst(fromBank),
      fromBank: fromBank.length,
      fromAloc: 0,
      problem: 'no_key',
      message: fromBank.length ? undefined : "SchoolVault can't fetch new past questions right now.",
    };
  }
  const skip = new Set(fromBank.map((q) => alocTextKey(q.question)));
  const fetched = await fetchAlocQuestions({ key: access.key, slug: options.subject, exam: alocExam, year: options.year, count: count - fromBank.length, skip });
  const fresh = await withHashes(options.exam, fetched.questions, false);
  if (fresh.length && !bankProblem) {
    try {
      await addToBank(options.exam, fetched.questions, 'aloc');
    } catch {
      // The drill goes ahead; the next student fetches them again.
    }
  }
  const questions = uniqueByHash([...explainedFirst(fromBank), ...fresh]).slice(0, count);
  return {
    questions,
    fromBank: fromBank.length,
    fromAloc: fresh.length,
    creditsRemaining: fetched.creditsRemaining,
    ...(questions.length < count && fetched.problem ? { problem: fetched.problem, message: fetched.message } : null),
  };
}

/** AI-written questions as drill questions, added to the bank (with their worked solutions). */
export async function keepAiQuestions(exam: ApplicantExam, questions: BankQuestion[]): Promise<DrillQuestion[]> {
  const drill = await withHashes(exam, questions, true);
  try {
    await addToBank(exam, questions, 'ai');
  } catch {
    // Still practise them now.
  }
  return drill;
}

// ---------- the daily free drill ----------

export type FreeDrillStatus = { signedIn: boolean; entitled: boolean; used: number; limit: number; resetsAt: number | null };

export async function freeDrillStatus(): Promise<FreeDrillStatus> {
  const sb = requireSupabase();
  const value = await run<{ signed_in?: boolean; entitled?: boolean; used?: number; limit?: number; resets_at?: string }>(sb.rpc('free_drill_status'));
  return {
    signedIn: !!value?.signed_in,
    entitled: !!value?.entitled,
    used: Number(value?.used ?? 0),
    limit: Number(value?.limit ?? 1),
    resetsAt: value?.resets_at ? Date.parse(value.resets_at) : null,
  };
}

export type ClaimResult =
  | { ok: true; entitled: true }
  | { ok: true; entitled: false; explanations: Record<string, string>; resetsAt: number | null }
  | { ok: false; reason: 'used' | 'signed_out' | 'no_questions' | 'unknown'; resetsAt: number | null };

/** Starts today's free drill with these questions, in order. Fails if today's was already taken. */
export async function claimFreeDrill(hashes: string[]): Promise<ClaimResult> {
  const sb = requireSupabase();
  const value = await run<{ ok?: boolean; entitled?: boolean; reason?: string; explanations?: Record<string, string>; resets_at?: string }>(
    sb.rpc('claim_free_drill', { p_hashes: hashes.filter(isHash).slice(0, 10) }),
  );
  const resetsAt = value?.resets_at ? Date.parse(value.resets_at) : null;
  if (value?.ok && value.entitled) return { ok: true, entitled: true };
  if (value?.ok) return { ok: true, entitled: false, explanations: value.explanations ?? {}, resetsAt };
  const reason = value?.reason === 'used' || value?.reason === 'signed_out' || value?.reason === 'no_questions' ? value.reason : 'unknown';
  return { ok: false, reason, resetsAt };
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
