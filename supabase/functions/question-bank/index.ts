// question-bank: past questions for the Applicant workspace, read from SchoolVault's shared bank.
//
//   POST { action: "set", exam, subject, year?, topic?, count? }   a paid set (a pack or an old pass)
//   POST { action: "free", exam, subject, allow_short? }           today's free 10-question drill
//   POST { action: "mock", subjects: [three besides English] }     the Complete package's UTME mock
//   POST { action: "prepare", pack_id }                            fetch a pack's papers now; how ready each is
//   POST { action: "catalogue", exam }                             admins: record ALOC's papers for an exam
//
// Every read is decided by the database as the student (their own token): applicant_pack,
// applicant_free_drill and applicant_utme_mock check the sign-in, an active unexpired pack or
// pass, and the exact exam, subject and years it covers; without a year only the covered years are
// used. Nothing here widens that. What this function adds is the copy from ALOC: when a student's
// own paper (or, for a free drill, any one paper) isn't in the bank yet, it is fetched once with
// SchoolVault's key and kept for every later student (see ../_shared/bank.ts).
//
// The x-sv-client header is never used to decide anything.
//
// Secrets (Edge Functions → Secrets): ALOC_ACCESS_TOKEN (SchoolVault's ALOC key; without it the
// bank is read as it is and nothing is fetched), ALOC_BASE_URL (optional).
// Deploy with "Verify JWT" off: the student's sign-in is checked below with Supabase Auth.

import { alocFromEnv, ALOC_EXAM } from '../_shared/aloc.ts';
import { fillCandidates, fillPapers, preparePack, syncCatalogue, type FillResult } from '../_shared/bank.ts';
import { caller, corsHeaders, DbError, json, SECRET_KEY, SUPABASE_URL, userRpc, type Caller } from '../_shared/supabase.ts';

const CORS = corsHeaders('POST, OPTIONS');
const reply = (body: unknown, status = 200) => json(body, status, CORS);

const EXAMS = ['JAMB', 'WAEC', 'NECO', 'POST_UTME', 'IJMB', 'JUPEB', 'NCE', 'PRE_DEGREE'];
const SLUG = /^[a-z0-9][a-z0-9-]{1,39}$/;
/** How long a student waits at most for papers to be copied before the bank is read. */
const WAIT_MS = 25_000;

type Input = Record<string, unknown>;

const examOf = (input: Input) => (typeof input.exam === 'string' ? input.exam.trim().toUpperCase() : '');
const subjectOf = (value: unknown) => (typeof value === 'string' ? value.trim().toLowerCase() : '');
function yearOf(value: unknown): number | null | undefined {
  if (value === undefined || value === null || value === '') return null;
  const year = Number(value);
  return Number.isInteger(year) && year >= 1978 && year <= 2100 ? year : undefined;
}

/** What's still being copied, for the app to say "being prepared" without guessing. */
const preparing = (results: FillResult[]) =>
  results
    .filter((r) => r.state !== 'done' && r.state !== 'unverified')
    .map(({ exam_type, subject, year, state, retry_after }) => ({ exam_type, subject, year, state, retry_after: retry_after ?? null }));

async function set(user: Caller, input: Input) {
  const exam = examOf(input);
  const subject = subjectOf(input.subject);
  const year = yearOf(input.year);
  const count = Math.min(Math.max(Math.floor(Number(input.count) || 10), 1), 100);
  const topic = typeof input.topic === 'string' ? input.topic.trim().slice(0, 80) : '';
  if (!EXAMS.includes(exam) || !SLUG.test(subject) || year === undefined) return reply({ error: 'Choose an exam, a subject and a year.' }, 400);
  let filled: FillResult[] = [];
  if (ALOC_EXAM[exam]) {
    const papers = await fillCandidates(user.id, exam, subject, year, 'owned', 2);
    filled = await fillPapers(alocFromEnv(), papers, 'student', Date.now() + WAIT_MS);
  }
  const questions = await userRpc<unknown[]>(user.token, 'applicant_pack', {
    p_exam: exam,
    p_subject: subject,
    p_year: year,
    p_topic: topic || null,
    p_count: count,
  });
  return reply({ ok: true, questions, preparing: preparing(filled) });
}

type FreeDrill = { ok: boolean; reason?: string; questions?: unknown[]; need_ai?: number };

async function free(user: Caller, input: Input) {
  const exam = examOf(input);
  const subject = subjectOf(input.subject);
  if (!EXAMS.includes(exam) || !SLUG.test(subject)) return reply({ error: 'Choose an exam and a subject.' }, 400);
  const ask = () => userRpc<FreeDrill>(user.token, 'applicant_free_drill', { p_exam: exam, p_subject: subject, p_allow_short: input.allow_short === true });
  let drill = await ask();
  let filled: FillResult[] = [];
  if (!drill.ok && drill.reason === 'too_few' && ALOC_EXAM[exam]) {
    // Too few questions in the bank yet: copy one verified paper of this subject, then try again.
    // The drill isn't counted until it has questions.
    const papers = await fillCandidates(user.id, exam, subject, null, 'free', 1);
    filled = await fillPapers(alocFromEnv(), papers, 'free', Date.now() + WAIT_MS);
    if (filled.some((r) => r.state === 'done')) drill = await ask();
  }
  return reply({ ...drill, preparing: preparing(filled) });
}

async function mock(user: Caller, input: Input) {
  const subjects = Array.isArray(input.subjects) ? input.subjects.map(subjectOf).filter((s) => SLUG.test(s) && s !== 'english') : [];
  if (new Set(subjects).size !== 3) return reply({ error: 'Choose three subjects besides Use of English.', reason: 'mock_subjects' }, 400);
  const deadline = Date.now() + WAIT_MS;
  const filled: FillResult[] = [];
  for (const subject of ['english', ...subjects]) {
    if (filled.filter((r) => r.state === 'done').length >= 3) break;
    const papers = await fillCandidates(user.id, 'JAMB', subject, null, 'owned', 1);
    filled.push(...(await fillPapers(alocFromEnv(), papers, 'student', deadline)));
  }
  const questions = await userRpc<unknown[]>(user.token, 'applicant_utme_mock', { p_subjects: subjects });
  return reply({ ok: true, questions, preparing: preparing(filled) });
}

async function prepare(user: Caller, input: Input) {
  const pack = typeof input.pack_id === 'string' ? input.pack_id.trim() : '';
  if (!/^[0-9a-f-]{36}$/i.test(pack)) return reply({ error: 'Choose a pack.' }, 400);
  const result = await preparePack(alocFromEnv(), user.id, pack, 'student', Date.now() + WAIT_MS);
  if (!result.ok) return reply({ error: "That pack isn't on your account.", reason: result.reason }, 404);
  return reply(result);
}

async function catalogue(user: Caller, input: Input) {
  const admin = await userRpc<boolean>(user.token, 'is_app_admin', {});
  if (admin !== true) return reply({ error: 'Only SchoolVault admins can do this.' }, 403);
  const exam = examOf(input);
  if (!ALOC_EXAM[exam]) return reply({ error: 'Choose JAMB, WAEC, NECO or Post-UTME.' }, 400);
  const aloc = alocFromEnv();
  if (!aloc) return reply({ error: "SchoolVault's ALOC key (ALOC_ACCESS_TOKEN) isn't set in the function secrets." }, 503);
  return reply(await syncCatalogue(aloc, exam, Date.now() + 100_000));
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return reply({ error: 'POST only' }, 405);
  if (!SUPABASE_URL || !SECRET_KEY) return reply({ error: 'The function is missing its Supabase settings.' }, 500);
  const user = await caller(req);
  if (!user) return reply({ error: 'Sign in again to continue.' }, 401);
  let input: Input = {};
  try {
    input = (await req.json()) as Input;
  } catch {
    return reply({ error: 'Send JSON.' }, 400);
  }
  try {
    switch (input.action) {
      case 'set':
        return await set(user, input);
      case 'free':
        return await free(user, input);
      case 'mock':
        return await mock(user, input);
      case 'prepare':
        return await prepare(user, input);
      case 'catalogue':
        return await catalogue(user, input);
      default:
        return reply({ error: 'Unknown action.' }, 400);
    }
  } catch (error) {
    if (error instanceof DbError && (error.code === '42501' || error.code === 'P0001')) {
      // The database refused: a pack doesn't cover this, or the choice isn't allowed. Its own words.
      return reply({ error: error.detail || 'Your packages don’t cover this.', reason: error.hint || 'not_allowed' }, error.code === '42501' ? 403 : 400);
    }
    console.error('question-bank', String(input.action), error instanceof Error ? error.message : String(error));
    return reply({ error: 'Something went wrong on our side. Try again.' }, 500);
  }
});
