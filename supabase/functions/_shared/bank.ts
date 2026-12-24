// Copying ALOC papers into SchoolVault's shared question bank, once each.
//
// A paper is fetched only after the database hands out its job (sv_aloc_job_claim): one request
// at a time, however many students want it. The job keeps ALOC's cursor after every page
// (sv_aloc_job_progress), so a request that runs out of time stops between pages ("paused") and
// the next one carries on from the same page; a failure waits and is tried again with backoff
// (sv_aloc_job_finish). Every student then reads the bank's copy through the database's checked
// functions, never ALOC directly.

import { Aloc, ALOC_EXAM, ALOC_SUBJECTS } from './aloc.ts';
import { db, serviceRpc } from './supabase.ts';

export type Paper = { exam_type: string; subject: string; year: number; provider_questions?: number | null };

export type FillState = 'done' | 'paused' | 'failed' | 'none' | 'busy' | 'backoff' | 'unverified' | 'no_key' | 'lease_lost';
export type FillResult = Paper & { state: FillState; added?: number; bank_questions?: number; retry_after?: number; message?: string };

type Claim = {
  ok: boolean;
  state: 'claimed' | 'done' | 'busy' | 'backoff' | 'unverified' | 'bad_request';
  job_id?: string;
  lease_id?: string;
  cursor?: string | null;
  pages?: number;
  provider_questions?: number | null;
  retry_after?: number;
  last_error?: string | null;
  bank_questions?: number;
};

/** Time a page may take: ALOC's own timeout, with room to save the page after it. */
const PAGE_MS = 22_000;
/** The most pages one paper may take (600 questions). */
const MAX_PAGES = 40;

/**
 * Copies one paper from ALOC into the bank, or carries on where the last try stopped, until the
 * paper is done or `deadline` (a time in ms) is near.
 */
export async function fillPaper(aloc: Aloc | null, paper: Paper, reason: string, deadline: number): Promise<FillResult> {
  const exam = ALOC_EXAM[paper.exam_type];
  if (!exam) return { ...paper, state: 'unverified' };
  if (!aloc) return { ...paper, state: 'no_key', message: "SchoolVault's ALOC key isn't set yet." };
  const claim = await serviceRpc<Claim>('sv_aloc_job_claim', {
    p_kind: 'paper',
    p_exam: paper.exam_type,
    p_subject: paper.subject,
    p_year: paper.year,
    p_reason: reason,
    p_lease_seconds: 120,
  });
  if (claim.state === 'done') return { ...paper, state: 'done', bank_questions: claim.bank_questions };
  if (claim.state !== 'claimed' || !claim.job_id || !claim.lease_id) {
    const state = claim.state === 'busy' || claim.state === 'backoff' ? claim.state : 'unverified';
    return { ...paper, state, retry_after: claim.retry_after, message: claim.last_error ?? undefined };
  }
  const job = claim.job_id;
  const lease = claim.lease_id;
  let cursor = claim.cursor ?? null;
  let pages = claim.pages ?? 0;
  let seenHere = 0;
  let added = 0;
  let credits: number | null = null;
  const finish = (outcome: 'done' | 'paused' | 'failed' | 'none', status: number | null, error: string | null) =>
    serviceRpc<{ ok: boolean; reason?: string; bank_questions?: number }>('sv_aloc_job_finish', {
      p_job: job,
      p_lease_id: lease,
      p_outcome: outcome,
      p_http_status: status,
      p_error: error,
      p_provider_questions: paper.provider_questions ?? claim.provider_questions ?? null,
      p_credits: credits,
    });

  try {
    while (true) {
      if (Date.now() + PAGE_MS > deadline) {
        await finish('paused', null, null);
        return { ...paper, state: 'paused', added };
      }
      const page = await aloc.page(paper.subject, exam, paper.year, cursor);
      if (page.credits !== null) credits = page.credits;
      if (page.problem) {
        if (page.problem === 'none') {
          // No (more) questions: the paper is complete if any came, else ALOC has none.
          const done = pages > 0 || seenHere > 0;
          const result = await finish(done ? 'done' : 'none', page.status, done ? null : page.message ?? null);
          return { ...paper, state: done ? 'done' : 'none', added, bank_questions: result.bank_questions, message: done ? undefined : page.message };
        }
        await finish('failed', page.status || null, page.message ?? page.problem);
        return { ...paper, state: 'failed', added, message: page.message };
      }
      seenHere += page.seen;
      const saved = page.rows.length
        ? await serviceRpc<{ ok: boolean; added: number }>('sv_bank_provider_rows', {
            p_exam: paper.exam_type,
            p_subject: paper.subject,
            p_year: paper.year,
            p_rows: page.rows,
          })
        : { ok: true, added: 0 };
      added += saved.added || 0;
      pages++;
      const progress = await serviceRpc<{ ok: boolean }>('sv_aloc_job_progress', {
        p_job: job,
        p_lease_id: lease,
        p_cursor: page.nextCursor,
        p_pages: 1,
        p_seen: page.seen,
        p_new: saved.added || 0,
        p_credits: credits,
        p_lease_seconds: 120,
      });
      if (!progress.ok) return { ...paper, state: 'lease_lost', added };
      if (!page.more || pages >= MAX_PAGES) {
        // An empty first page means ALOC has nothing for this paper.
        const any = seenHere > 0 || (claim.pages ?? 0) > 0;
        const outcome = any ? 'done' : 'none';
        const result = await finish(outcome, 200, any ? null : 'ALOC sent no questions for this paper.');
        return { ...paper, state: outcome, added, bank_questions: result.bank_questions };
      }
      cursor = page.nextCursor;
    }
  } catch (error) {
    // The database or the network failed mid-way: try again later from the saved page.
    await finish('failed', null, error instanceof Error ? error.message.slice(0, 300) : 'failed').catch(() => {});
    return { ...paper, state: 'failed', added, message: 'Something went wrong copying the paper.' };
  }
}

/** Fills papers one after another until `deadline`. */
export async function fillPapers(aloc: Aloc | null, papers: Paper[], reason: string, deadline: number): Promise<FillResult[]> {
  const results: FillResult[] = [];
  for (const paper of papers) {
    if (Date.now() + PAGE_MS > deadline) {
      results.push({ ...paper, state: 'paused' });
      continue;
    }
    results.push(await fillPaper(aloc, paper, reason, deadline));
  }
  return results;
}

/** The verified papers this student may have fetched now (their own, or one for a free drill). */
export function fillCandidates(user: string, exam: string, subject: string, year: number | null, mode: 'owned' | 'free', limit: number) {
  return serviceRpc<Paper[]>('sv_fill_candidates', {
    p_user: user,
    p_exam: exam,
    p_subject: subject,
    p_year: year,
    p_mode: mode,
    p_limit: limit,
  });
}

type PackPaper = Paper & { ready: boolean; state: string };
export type PackPapers = { ok: boolean; reason?: string; pack_id?: string; active?: boolean; papers?: PackPaper[] };

/**
 * Fetches a paid pack's papers that aren't in the bank yet, then moves its order along (all
 * ready: active; some: partly ready, retried later). Safe to run again at any time.
 */
export async function preparePack(aloc: Aloc | null, user: string, pack: string, reason: 'order' | 'code' | 'student', deadline: number) {
  const before = await serviceRpc<PackPapers>('sv_pack_papers', { p_user: user, p_pack: pack, p_order: null });
  if (!before.ok) return { ok: false, reason: before.reason ?? 'not_found' };
  const todo = (before.papers ?? []).filter((p) => !p.ready && p.state !== 'withdrawn').map(({ exam_type, subject, year }) => ({ exam_type, subject, year }));
  const filled = before.active ? await fillPapers(aloc, todo, reason, deadline) : [];
  const settled = await serviceRpc<{ ok: boolean; outcome: string; order_status?: string }>('sv_pack_settle', { p_pack: pack });
  const after = await serviceRpc<PackPapers>('sv_pack_papers', { p_user: user, p_pack: pack, p_order: null });
  return { ok: true, outcome: settled.outcome, order_status: settled.order_status ?? null, papers: after.papers ?? [], filled };
}

/** The same, for a pack known only by its id (after a payment or a redeemed code). */
export async function preparePackById(aloc: Aloc | null, pack: string, reason: 'order' | 'code', deadline: number) {
  const { body } = await db(`applicant_pack_entitlements?select=user_id&id=eq.${encodeURIComponent(pack)}&limit=1`);
  const user = Array.isArray(body) && body[0] ? (body[0] as { user_id: string | null }).user_id : null;
  if (!user) return { ok: false, reason: 'not_found' };
  return preparePack(aloc, user, pack, reason, deadline);
}

/**
 * Reads ALOC's catalogue for an exam (free calls only) and records each listed year with enough
 * questions as a verified paper. Post-UTME is listed for an admin to check, never recorded.
 */
export async function syncCatalogue(aloc: Aloc, exam: string, deadline: number) {
  const alocExam = ALOC_EXAM[exam];
  if (!alocExam) return { ok: false, reason: 'bad_exam' };
  const claim = await serviceRpc<Claim>('sv_aloc_job_claim', {
    p_kind: 'catalogue',
    p_exam: exam,
    p_subject: '',
    p_year: 0,
    p_reason: 'admin',
    p_lease_seconds: 300,
  });
  if (claim.state !== 'claimed' || !claim.job_id || !claim.lease_id) return { ok: false, reason: claim.state, retry_after: claim.retry_after };
  const finish = (outcome: 'done' | 'failed', status: number | null, error: string | null) =>
    serviceRpc('sv_aloc_job_finish', { p_job: claim.job_id, p_lease_id: claim.lease_id, p_outcome: outcome, p_http_status: status, p_error: error });
  try {
    const subjects = await aloc.catalog(true);
    if (!subjects) {
      await finish('failed', null, "ALOC's subject list couldn't be read.");
      return { ok: false, reason: 'aloc_unreachable' };
    }
    const papers: { subject: string; year: number; questions: number }[] = [];
    const listed: { subject: string; aloc_name: string; years: number[]; counted: boolean }[] = [];
    const missing: string[] = [];
    for (const slug of ALOC_SUBJECTS) {
      const hit = Aloc.find(subjects, slug);
      const entry = hit?.exams[alocExam];
      if (!hit || !entry || !entry.years.length) {
        missing.push(slug);
        continue;
      }
      if (Date.now() + 5_000 > deadline) break;
      const totals = await aloc.yearTotals(hit.name, alocExam);
      listed.push({ subject: slug, aloc_name: hit.name, years: entry.years, counted: !!totals });
      for (const [year, questions] of totals ?? []) papers.push({ subject: slug, year, questions });
    }
    const recorded =
      exam === 'POST_UTME'
        ? { ok: false, reason: 'post_utme_needs_admin' }
        : await serviceRpc<Record<string, unknown>>('sv_record_aloc_catalogue', { p_exam: exam, p_papers: papers, p_min_questions: 20 });
    await finish('done', 200, null);
    return { ok: true, exam, recorded, listed, missing, papers: papers.length };
  } catch (error) {
    await finish('failed', null, error instanceof Error ? error.message.slice(0, 300) : 'failed').catch(() => {});
    throw error;
  }
}
