/**
 * Settings → Review questions, for School Vault admins: questions and explanations that students'
 * apps sent in (applicant_question_submissions), and questions lecturers sent to the bank
 * (question_bank). Every call is checked on the server (is_app_admin): a student who opens the
 * screen gets nothing.
 */
import { BANK_EXAM_LABEL, type BankRow } from '@/services/questionBankRemote';
import { requireSupabase, run } from '@/services/social/client';

type Letter = 'a' | 'b' | 'c' | 'd' | 'e';

/** A question or explanation from a student's app, waiting for review. */
export type StudentSubmission = {
  id: string;
  kind: 'question' | 'explanation';
  submitted_by: string | null;
  exam_type: string;
  subject: string;
  year: number | null;
  topic: string | null;
  question_hash: string;
  question_text: string | null;
  option_a: string | null;
  option_b: string | null;
  option_c: string | null;
  option_d: string | null;
  option_e: string | null;
  correct_option: Letter | null;
  explanation: string | null;
  passage: string | null;
  image_url: string | null;
  /** ai: written by SchoolVault AI. aloc: a past question the student's app got from ALOC. */
  source: 'aloc' | 'ai';
  created_at: string;
};

/** The bank question an explanation is for. */
export type BankQuestionForReview = {
  question_hash: string;
  question_text: string;
  option_a: string;
  option_b: string;
  option_c: string;
  option_d: string;
  option_e: string | null;
  correct_option: Letter;
  explanation: string | null;
  passage: string | null;
  image_url: string | null;
};

/** A lecturer's question waiting for review, as question_bank stores it. */
export type LecturerQuestion = BankRow & { author_id: string | null; review_note: string | null };

const QUEUE_SIZE = 50;

/** The exam names students see, for the bank's exam codes. */
const STUDENT_EXAM_LABEL: Record<string, string> = {
  JAMB: 'JAMB UTME',
  WAEC: 'WAEC',
  NECO: 'NECO',
  POST_UTME: 'Post-UTME',
  IJMB: 'IJMB',
  JUPEB: 'JUPEB',
  NCE: 'NCE',
  PRE_DEGREE: 'Pre-Degree',
};

export function studentExamLabel(code: string) {
  return STUDENT_EXAM_LABEL[code] ?? code;
}

export function lecturerExamLabel(code: string) {
  return BANK_EXAM_LABEL[code as keyof typeof BANK_EXAM_LABEL] ?? code;
}

/** The options of a question as [letter, text] pairs, skipping empty ones. */
export function optionsOf(row: { option_a: string | null; option_b: string | null; option_c: string | null; option_d: string | null; option_e: string | null }) {
  return (['a', 'b', 'c', 'd', 'e'] as const).map((letter) => [letter, row[`option_${letter}`]] as const).filter((pair): pair is readonly [Letter, string] => !!pair[1]);
}

/** Student submissions waiting, oldest first, with the bank questions their explanations are for. */
export async function loadStudentSubmissions(): Promise<{ items: StudentSubmission[]; questions: Map<string, BankQuestionForReview> }> {
  const sb = requireSupabase();
  const items = (await run<StudentSubmission[] | null>(sb.rpc('applicant_submissions_for_review', { p_limit: QUEUE_SIZE }))) ?? [];
  const hashes = [...new Set(items.filter((item) => item.kind === 'explanation').map((item) => item.question_hash))];
  const questions = new Map<string, BankQuestionForReview>();
  if (hashes.length) {
    const rows = (await run<BankQuestionForReview[] | null>(sb.rpc('applicant_review_questions', { p_hashes: hashes }))) ?? [];
    for (const row of rows) questions.set(row.question_hash, row);
  }
  return { items, questions };
}

/** Approve (it goes into the bank) or reject a student submission. */
export async function reviewStudentSubmission(id: string, approve: boolean, note?: string): Promise<{ status: string; inBank: boolean; already: boolean }> {
  const sb = requireSupabase();
  const result = await run<{ ok: boolean; status?: string; in_bank?: boolean; already?: boolean; reason?: string } | null>(
    sb.rpc('review_applicant_submission', { p_id: id, p_approve: approve, p_note: note?.trim() || null }),
  );
  if (!result?.ok) throw new Error(result?.reason === 'not_found' ? 'That submission is gone. Pull to refresh the list.' : 'That couldn’t be saved. Try again.');
  return { status: result.status ?? (approve ? 'approved' : 'rejected'), inBank: !!result.in_bank, already: !!result.already };
}

/** Lecturers' questions waiting, oldest first. */
export async function loadLecturerQuestions(): Promise<LecturerQuestion[]> {
  const sb = requireSupabase();
  return (await run<LecturerQuestion[] | null>(sb.rpc('lecturer_questions_for_review', { p_limit: QUEUE_SIZE }))) ?? [];
}

/** Approve a lecturer's question (it shows to students) or reject it with a note for the lecturer. */
export async function reviewLecturerQuestion(id: string, approve: boolean, note?: string): Promise<{ status: string; already: boolean }> {
  const sb = requireSupabase();
  const result = await run<{ ok: boolean; status?: string; already?: boolean; reason?: string } | null>(
    sb.rpc('review_lecturer_question', { p_id: id, p_approve: approve, p_note: note?.trim() || null }),
  );
  if (!result?.ok) throw new Error(result?.reason === 'not_found' ? 'That question is gone. Pull to refresh the list.' : 'That couldn’t be saved. Try again.');
  return { status: result.status ?? (approve ? 'approved' : 'rejected'), already: !!result.already };
}
