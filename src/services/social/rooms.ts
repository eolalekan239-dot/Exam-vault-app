/**
 * Room chat: topic rooms open to every school, and one room per school that only its own
 * students can read and write ("school-<school id>"). New messages arrive live through
 * Supabase Realtime; the last messages of each room are kept on the phone for offline.
 * Messages are text with an optional web link: no uploads, so videos travel as links.
 */
import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';

import { getInstitution } from '@/data/institutions';
import { readCache, writeCache } from '@/services/social/cache';
import { refuseLink, requireSupabase, run, SocialError } from '@/services/social/client';
import { AUTHOR_COLUMNS } from '@/services/social/profiles';
import { AREA_INFO, SUGGESTIONS_ROOM_ID, SUGGESTIONS_ROOM_NAME, type ReportArea, type SuggestionTag } from '@/services/social/suggestions';
import type { AuthorSummary, ChatMessage, ChatRoom } from '@/services/social/types';
import { contentLinkRule, normalizeLink } from '@/services/social/validate';

export const MESSAGE_PAGE = 40;

let subscriptions = 0;

/** The room id for a school's own room. */
export function schoolRoomId(schoolId: string) {
  return `school-${schoolId}`;
}

/**
 * A room's name from its id alone, for a room opened from a link, a shared card or a live
 * location banner, where nothing passed the name: the Suggestions room, a school's room from the
 * schools list, a topic room from the phone's saved list, and only then the database.
 */
export async function roomName(id: string): Promise<string | null> {
  if (id === SUGGESTIONS_ROOM_ID) return SUGGESTIONS_ROOM_NAME;
  if (id.startsWith('school-')) {
    const school = getInstitution(id.slice('school-'.length));
    return school ? `${school.name} room` : null;
  }
  const saved = (await readCache<ChatRoom[]>('rooms').catch(() => null))?.value.find((room) => room.id === id);
  if (saved) return saved.name;
  try {
    const sb = requireSupabase();
    const row = await run<{ name: string } | null>(sb.from('chat_rooms').select('name').eq('id', id).maybeSingle());
    return row?.name ?? null;
  } catch {
    return null;
  }
}

/** Topic rooms, with the student's own school room first when they have a school. */
export async function loadRooms(school?: { id: string; name: string } | null): Promise<{ rooms: ChatRoom[]; offline: boolean }> {
  let rooms: ChatRoom[];
  let offline = false;
  try {
    const sb = requireSupabase();
    rooms = await run<ChatRoom[]>(sb.from('chat_rooms').select('id, name, description, sort').order('sort'));
    await writeCache('rooms', rooms);
  } catch (error) {
    const cached = await readCache<ChatRoom[]>('rooms');
    if (!cached) throw error;
    rooms = cached.value;
    offline = true;
  }
  const own: ChatRoom[] = school
    ? [{ id: schoolRoomId(school.id), name: `${school.name} room`, description: 'Only students of your school can read and write here.', sort: -1, mine: true }]
    : [];
  return { rooms: [...own, ...rooms], offline };
}

/** Who has been talking in a room this week, for its card: up to three faces and a count. */
export type RoomActivity = { people: AuthorSummary[]; count: number; lastAt: string; lastBody: string };

/**
 * Recent activity in each room: one query for the last week's messages across the rooms,
 * grouped on the phone. Rooms nobody wrote in this week are left out.
 */
export async function loadRoomActivity(roomIds: string[]): Promise<Record<string, RoomActivity>> {
  if (!roomIds.length) return {};
  const sb = requireSupabase();
  const since = new Date(Date.now() - 7 * 24 * 3600_000).toISOString();
  const rows = await run<{ room_id: string; author_id: string; body: string; created_at: string; author: AuthorSummary | null }[]>(
    sb
      .from('chat_messages')
      .select(`room_id, author_id, body, created_at, author:profiles!chat_messages_author_id_fkey(${AUTHOR_COLUMNS})`)
      .in('room_id', roomIds)
      .eq('hidden', false)
      .gte('created_at', since)
      .order('created_at', { ascending: false })
      .limit(400),
  );
  const activity: Record<string, RoomActivity> = {};
  const seen: Record<string, Set<string>> = {};
  for (const row of rows) {
    const room = (activity[row.room_id] ??= { people: [], count: 0, lastAt: row.created_at, lastBody: row.body });
    const ids = (seen[row.room_id] ??= new Set());
    if (ids.has(row.author_id)) continue;
    ids.add(row.author_id);
    room.count += 1;
    if (row.author && room.people.length < 3) room.people.push(row.author);
  }
  return activity;
}

// Every column (`*`), so a shared item's id and snapshot come with the message once the sharing
// update is on the server, and nothing changes before it.
const MESSAGE_COLUMNS = `*, author:profiles!chat_messages_author_id_fkey(${AUTHOR_COLUMNS})`;

/** A room's latest messages (or older ones before a time), oldest first. */
export async function loadMessages(roomId: string, before?: string): Promise<{ messages: ChatMessage[]; offline: boolean }> {
  try {
    const sb = requireSupabase();
    let query = sb.from('chat_messages').select(MESSAGE_COLUMNS).eq('room_id', roomId).order('created_at', { ascending: false }).limit(MESSAGE_PAGE);
    if (before) query = query.lt('created_at', before);
    const newestFirst = await run<ChatMessage[]>(query);
    const messages = newestFirst.reverse();
    if (!before) await writeCache(`room.${roomId}`, messages);
    return { messages, offline: false };
  } catch (error) {
    const cached = before ? null : await readCache<ChatMessage[]>(`room.${roomId}`);
    if (cached) return { messages: cached.value, offline: true };
    throw error;
  }
}

/**
 * Sends a message. `tag` (Suggestion or Bug report) and `area` (the part of the app it's about)
 * only where the room offers them, and each only when set, so rooms keep working on a database
 * without them. On a database without areas yet, the area goes at the start of the message.
 */
export async function sendMessage(roomId: string, body: string, link?: string, tag?: SuggestionTag | null, area?: ReportArea | null): Promise<ChatMessage> {
  const text = body.trim();
  if (!text) throw new SocialError('invalid', 'Write a message first.');
  if (text.length > 1000) throw new SocialError('invalid', 'Keep messages under 1,000 characters.');
  let linkUrl: string | null = null;
  if (link?.trim()) {
    linkUrl = normalizeLink(link);
    if (!linkUrl) throw new SocialError('invalid', 'Links must be web addresses starting with http:// or https://.');
  }
  // No payment, checkout or shortened links (the database checks too).
  refuseLink(contentLinkRule(linkUrl, text), 'posts');
  const sb = requireSupabase();
  const insert = (message: string, withArea: boolean) =>
    run<ChatMessage>(
      sb
        .from('chat_messages')
        .insert({ room_id: roomId, body: message, link_url: linkUrl, ...(tag ? { tag } : null), ...(withArea && area ? { area } : null) })
        .select(MESSAGE_COLUMNS)
        .single(),
      "Your message couldn't be sent. Try again.",
    );
  try {
    return await insert(text, true);
  } catch (error) {
    if (!area || !(error instanceof SocialError) || error.kind !== 'not_ready') throw error;
    const labelled = `[${AREA_INFO[area].label}] ${text}`;
    return insert(labelled.length <= 1000 ? labelled : text, false);
  }
}

export async function deleteMessage(id: string): Promise<void> {
  const sb = requireSupabase();
  await run(sb.from('chat_messages').delete().eq('id', id));
}

/**
 * Calls `onMessage` for each new message in the room, as it's written. Returns a function
 * that stops listening; call it when the room closes.
 */
export function subscribeToRoom(roomId: string, onMessage: (message: Omit<ChatMessage, 'author'>) => void): () => void {
  let channel: RealtimeChannel | null = null;
  let sb: SupabaseClient | null = null;
  try {
    sb = requireSupabase();
    // A fresh topic each time: Supabase hands back an existing channel for a topic it knows,
    // and one that is still closing can't take new listeners.
    channel = sb
      .channel(`room:${roomId}:${++subscriptions}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'chat_messages', filter: `room_id=eq.${roomId}` }, (payload) => {
        onMessage(payload.new as Omit<ChatMessage, 'author'>);
      })
      .subscribe();
  } catch {
    // Not configured or offline: the room still works by pulling to refresh.
  }
  return () => {
    if (sb && channel) sb.removeChannel(channel).catch(() => {});
  };
}
