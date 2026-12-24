/**
 * In-app notifications: likes, comments and replies on the student's posts, friend requests,
 * accepted requests and private messages, written by the database itself and delivered live
 * through Supabase Realtime. The last list is kept on the phone, so it still shows offline.
 */
import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';

import { readCache, writeCache } from '@/services/social/cache';
import { requireSupabase, run } from '@/services/social/client';
import { AUTHOR_COLUMNS } from '@/services/social/profiles';
import type { AppNotification } from '@/services/social/types';

let subscriptions = 0;

const COLUMNS = `id, user_id, actor_id, type, post_id, comment_id, body, read_at, created_at, actor:profiles!notifications_actor_id_fkey(${AUTHOR_COLUMNS})`;

export async function loadNotifications(): Promise<{ items: AppNotification[]; offline: boolean }> {
  try {
    const sb = requireSupabase();
    const items = await run<AppNotification[]>(sb.from('notifications').select(COLUMNS).order('created_at', { ascending: false }).limit(60));
    await writeCache('notifications', items);
    return { items, offline: false };
  } catch (error) {
    const cached = await readCache<AppNotification[]>('notifications');
    if (cached) return { items: cached.value, offline: true };
    throw error;
  }
}

/**
 * How many notifications are unread (for the bell's badge). `skip` leaves out kinds that wait,
 * as campus social ones do in Study Mode.
 */
export async function countUnread(skip: readonly string[] = []): Promise<number> {
  const sb = requireSupabase();
  let query = sb.from('notifications').select('id', { count: 'exact', head: true }).is('read_at', null);
  if (skip.length) query = query.not('type', 'in', `(${skip.join(',')})`);
  const { count, error } = await query;
  if (error) throw error;
  return count ?? 0;
}

export async function markAllRead(): Promise<void> {
  const sb = requireSupabase();
  await run(sb.from('notifications').update({ read_at: new Date().toISOString() }).is('read_at', null));
}

export async function markRead(id: string): Promise<void> {
  const sb = requireSupabase();
  await run(sb.from('notifications').update({ read_at: new Date().toISOString() }).eq('id', id).is('read_at', null));
}

export async function clearNotifications(): Promise<void> {
  const sb = requireSupabase();
  await run(sb.from('notifications').delete().not('id', 'is', null));
}

/**
 * Calls `onChange` whenever the student's notifications change (a new one, or one read on
 * another phone). Returns a function that stops listening.
 */
export function subscribeToNotifications(userId: string, onChange: () => void): () => void {
  let channel: RealtimeChannel | null = null;
  let sb: SupabaseClient | null = null;
  try {
    sb = requireSupabase();
    // A fresh topic each time (see subscribeToRoom).
    channel = sb
      .channel(`notifications:${userId}:${++subscriptions}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'notifications', filter: `user_id=eq.${userId}` }, () => onChange())
      .subscribe();
  } catch {
    // Without Realtime the badge still updates when the app opens or comes back to the front.
  }
  return () => {
    if (sb && channel) sb.removeChannel(channel).catch(() => {});
  };
}

/**
 * "Ada liked your post", "Bola replied to your comment", "Chidi sent you a friend request",
 * "Your link is hidden while an admin checks it" (the link's title is the body).
 */
export function notificationText(n: Pick<AppNotification, 'type' | 'actor'>) {
  const who = n.actor?.display_name || (n.actor?.username ? `@${n.actor.username}` : 'Someone');
  if (n.type === 'like') return `${who} liked your post`;
  if (n.type === 'comment') return `${who} commented on your post`;
  if (n.type === 'reply') return `${who} replied to your comment`;
  if (n.type === 'friend_request') return `${who} sent you a friend request`;
  if (n.type === 'friend_accept') return `${who} accepted your friend request`;
  if (n.type === 'message') return `${who} sent you a message`;
  if (n.type === 'link_hidden') return 'Your link is hidden while an admin checks it';
  if (n.type === 'link_kept') return 'Your link was checked and shows again';
  if (n.type === 'link_removed') return 'Your link was removed after review';
  if (n.type === 'link_review') return 'A link is waiting for your review';
  return 'SchoolVault';
}
