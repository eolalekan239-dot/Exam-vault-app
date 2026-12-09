/**
 * Safety tools: reporting a post, comment, message, link or profile, and blocking a student.
 * Three reports from different students hide an item until it's reviewed in the dashboard.
 * Blocking works both ways: neither student sees the other's posts, comments or messages.
 */
import { requireSupabase, run } from '@/services/social/client';
import { AUTHOR_COLUMNS } from '@/services/social/profiles';
import type { AuthorSummary, ReportReason, ReportTarget } from '@/services/social/types';

/** Reports something; reporting the same thing twice counts once. */
export async function report(target: ReportTarget, targetId: string, reason: ReportReason, details?: string): Promise<'reported' | 'already'> {
  const sb = requireSupabase();
  const { error } = await sb.from('reports').insert({ target_type: target, target_id: targetId, reason, details: details?.trim().slice(0, 500) || null });
  if (error && (error as { code?: string }).code === '23505') return 'already';
  if (error) await run(Promise.resolve({ data: null, error }));
  return 'reported';
}

export async function block(userId: string): Promise<void> {
  const sb = requireSupabase();
  const { error } = await sb.from('blocks').insert({ blocked_id: userId });
  if (error && (error as { code?: string }).code !== '23505') await run(Promise.resolve({ data: null, error }));
}

export async function unblock(userId: string): Promise<void> {
  const sb = requireSupabase();
  await run(sb.from('blocks').delete().eq('blocked_id', userId));
}

/** The students the signed-in student has blocked, newest first. */
export async function fetchBlocked(): Promise<AuthorSummary[]> {
  const sb = requireSupabase();
  const rows = await run<{ blocked: AuthorSummary | null }[]>(
    sb.from('blocks').select(`created_at, blocked:profiles!blocks_blocked_id_fkey(${AUTHOR_COLUMNS})`).order('created_at', { ascending: false }),
  );
  return rows.map((r) => r.blocked).filter((p): p is AuthorSummary => !!p);
}
