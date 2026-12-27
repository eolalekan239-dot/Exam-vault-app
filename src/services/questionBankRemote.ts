/**
 * SchoolVault's shared question bank on Supabase (`question_bank`), in ALOC's shape. Students
 * download approved questions as a practice pack that then works offline; lecturers send their
 * questions in, and they appear once SchoolVault's team approves them.
 *
 * Reading needs no sign-in (approved questions are public). Sending needs a lecturer's account.
 */
import { requireSupabase, run, SocialError } from '@/services/social/client';
import { makePackMeta, saveQuestions, subjectName, type BankQuestion } from '@/services/questionBank';
import type { PackMeta } from '@/store/types';

export type BankExam =
  | 'utme'
  | 'waec'
  | 'neco'
  | 'post_utme'
  | 'ijmb'
  | 'jupeb'
  | 'nce'
  | 'predegree'
  | 'direct_entry'
  | 'pg_entrance'
  | 'undergraduate';

export const BANK_EXAM_LABEL: Record<BankExam, string> = {
  utme: 'UTME',
  waec: 'WAEC',
  neco: 'NECO',
  post_utme: 'Post-UTME',
  ijmb: 'IJMB',
  jupeb: 'JUPEB',
  nce: 'NCE',
  predegree: 'Pre-Degree',
  direct_entry: 'Direct Entry',
  pg_entrance: 'PG entrance',
  undergraduate: 'Undergraduate',
};

/** A row as the bank stores it. */
export type BankRow = {
  id: string;
  subject: string;
  exam_type: BankExam;
  exam_year: number | null;
  section: string | null;
  question: string;
  option_a: string | null;
  option_b: string | null;
  option_c: string | null;
  option_d: string | null;
  option_e: string | null;
  answer: 'a' | 'b' | 'c' | 'd' | 'e' | null;
  solution: string | null;
  image: string | null;
  kind: 'mcq' | 'theory';
  marks: number | null;
  marking_scheme: string | null;
  topic: string | null;
  course_code: string | null;
  school_id: string | null;
  level: string | null;
  status: 'pending' | 'approved' | 'rejected';
  created_at: string;
  /** Why an admin rejected it, shown only to its lecturer (null before that database update). */
  review_note?: string | null;
};

const READ_COLUMNS =
  'id, subject, exam_type, exam_year, section, question, option_a, option_b, option_c, option_d, option_e, answer, solution, image, kind, marks, marking_scheme, topic, course_code, school_id, level, status, created_at';

const LETTERS = ['a', 'b', 'c', 'd', 'e'] as const;

/** A multiple-choice row as a practice question, or null for a theory question. */
export function rowToQuestion(row: BankRow, index: number): BankQuestion | null {
  if (row.kind !== 'mcq' || !row.answer) return null;
  const options = [row.option_a, row.option_b, row.option_c, row.option_d, row.option_e];
  const last = options.reduce((end, option, i) => (option ? i : end), -1);
  const o = options.slice(0, last + 1).map((option) => option ?? '');
  const k = LETTERS.indexOf(row.answer);
  if (o.length < 2 || k < 0 || k >= o.length) return null;
  return {
    id: `bank-${row.id || index}`,
    subject: row.subject,
    q: row.question,
    o,
    k,
    ...(row.solution ? { s: row.solution.split(/\n+/).filter(Boolean) } : null),
    ...(row.topic ? { topic: row.topic } : null),
    exam: BANK_EXAM_LABEL[row.exam_type],
    ...(row.exam_year ? { year: row.exam_year } : null),
    ...(row.section ? { passage: row.section } : null),
    ...(row.image ? { image: row.image } : null),
  };
}

/** How many approved questions each subject has for an exam. */
export async function bankSubjects(exam: BankExam): Promise<{ subject: string; count: number }[]> {
  const sb = requireSupabase();
  const rows = await run<{ subject: string }[]>(
    sb.from('question_bank').select('subject').eq('exam_type', exam).eq('status', 'approved').eq('hidden', false).eq('kind', 'mcq').limit(5000),
  );
  const counts = new Map<string, number>();
  for (const row of rows) counts.set(row.subject, (counts.get(row.subject) ?? 0) + 1);
  return [...counts].map(([subject, count]) => ({ subject, count })).sort((a, b) => b.count - a.count);
}

/**
 * Downloads approved questions for an exam (and subject) and saves them on the phone as a pack.
 * The caller adds the pack to the store (dispatch savePack).
 */
export async function downloadBankPack(options: { exam: BankExam; subject?: string; count: number }): Promise<{ pack: PackMeta | null; questions: number }> {
  const sb = requireSupabase();
  let query = sb
    .from('question_bank')
    .select(READ_COLUMNS)
    .eq('exam_type', options.exam)
    .eq('status', 'approved')
    .eq('hidden', false)
    .eq('kind', 'mcq');
  if (options.subject) query = query.eq('subject', options.subject);
  const rows = await run<BankRow[]>(query.order('created_at', { ascending: false }).limit(Math.min(200, Math.max(1, options.count))));
  const questions = rows.map(rowToQuestion).filter((q): q is BankQuestion => !!q);
  if (!questions.length) return { pack: null, questions: 0 };
  const label = BANK_EXAM_LABEL[options.exam];
  const title = options.subject ? `${subjectName(options.subject)} · ${label}` : `${label} practice`;
  const pack = makePackMeta(
    `bank-${options.exam}-${options.subject || 'mixed'}-${Date.now().toString(36)}`,
    title,
    questions,
    'bank',
    'SchoolVault question bank',
    options.exam,
  );
  await saveQuestions(pack.id, questions);
  return { pack, questions: questions.length };
}

/** What a lecturer sends in: a multiple-choice or theory question. */
export type BankDraft = {
  kind: 'mcq' | 'theory';
  subject: string;
  exam_type: BankExam;
  question: string;
  options?: string[];
  /** Index of the right option, for multiple choice. */
  answer?: number;
  solution?: string;
  marks?: number;
  marking_scheme?: string;
  topic?: string;
  course_code?: string;
  school_id?: string;
  level?: string;
};

/** The row to insert for a draft. The server sets the author and keeps it pending until approved. */
export function draftRow(draft: BankDraft) {
  const options = (draft.options ?? []).map((o) => o.trim()).filter(Boolean).slice(0, 5);
  return {
    kind: draft.kind,
    subject: draft.subject,
    exam_type: draft.exam_type,
    question: draft.question.trim(),
    ...(draft.kind === 'mcq'
      ? {
          option_a: options[0] ?? null,
          option_b: options[1] ?? null,
          option_c: options[2] ?? null,
          option_d: options[3] ?? null,
          option_e: options[4] ?? null,
          answer: draft.answer !== undefined && draft.answer < options.length ? LETTERS[draft.answer] : null,
        }
      : null),
    solution: draft.solution?.trim() || null,
    marks: draft.marks && draft.marks > 0 ? draft.marks : null,
    marking_scheme: draft.marking_scheme?.trim() || null,
    topic: draft.topic?.trim().slice(0, 120) || null,
    course_code: draft.course_code?.trim().toUpperCase() || null,
    school_id: draft.school_id || null,
    level: draft.level?.slice(0, 20) || null,
  };
}

/** Sends a lecturer's questions to the bank for review. Returns how many went in. */
export async function publishToBank(drafts: BankDraft[]): Promise<number> {
  if (!drafts.length) return 0;
  const sb = requireSupabase();
  const { data: session } = await sb.auth.getSession();
  if (!session.session) throw new SocialError('signed_out', 'Sign in to your School Vault account to send questions.');
  const rows = await run<{ id: string }[]>(sb.from('question_bank').insert(drafts.map(draftRow)).select('id'), "The questions couldn't be sent. Try again.");
  return rows.length;
}

/** The lecturer's own questions in the bank, newest first, with their review status and any reviewer's note. */
export async function myBankQuestions(userId: string): Promise<BankRow[]> {
  const sb = requireSupabase();
  const mine = (columns: string) => sb.from('question_bank').select(columns).eq('author_id', userId).order('created_at', { ascending: false }).limit(200);
  try {
    return await run<BankRow[]>(mine(`${READ_COLUMNS}, review_note`));
  } catch (error) {
    // The review_note column comes with the question-review database update; until then, list without it.
    if (error instanceof SocialError && error.kind === 'not_ready') return run<BankRow[]>(mine(READ_COLUMNS));
    throw error;
  }
}
