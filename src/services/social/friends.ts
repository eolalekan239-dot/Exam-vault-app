/**
 * Friends and private chat. A friend request goes to the other student, who can accept or
 * decline; either of them can end the friendship later, and blocking ends it too. Only
 * friends can send each other private messages, and only the two of them can read them.
 * New messages and requests arrive live through Supabase Realtime, and the last lists are
 * kept on the phone so they still show offline.
 *
 * The server side is supabase/migrations/20261210120000_friends_and_private_chat.sql.
 */
import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';

import { readCache, writeCache } from '@/services/social/cache';
import { refuseLink, requireSupabase, run, SocialError } from '@/services/social/client';
import { AUTHOR_COLUMNS, fetchAuthors } from '@/services/social/profiles';
import type { AuthorSummary, Conversation, DirectMessage, FriendEntry, Friendship, FriendStatus } from '@/services/social/types';
import { contentLinkRule, linkRuleMessage, normalizeLink, searchTerm } from '@/services/social/validate';

type DirectListener = (message: DirectMessage) => void;
const directListeners = new Set<DirectListener>();

/**
 * Listens for private messages as they arrive (the social store keeps one live connection and
 * passes each message on). Returns a function that stops listening.
 */
export function onDirectMessage(listener: DirectListener): () => void {
  directListeners.add(listener);
  return () => {
    directListeners.delete(listener);
  };
}

/** Passes a new private message to every open chat (see onDirectMessage). */
export function announceDirectMessage(message: DirectMessage) {
  for (const listener of directListeners) listener(message);
}

/** Messages loaded at a time in a private chat. */
export const DIRECT_PAGE = 40;
/** The longest private message the server takes. */
export const DIRECT_MAX = 2000;

let subscriptions = 0;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Account ids come from links and screen addresses: anything else never reaches a query. */
function checkId(id: string) {
  if (!UUID.test(id)) throw new SocialError('invalid', 'That student could not be found.');
  return id;
}

const FRIENDSHIP_COLUMNS = `id, requester_id, addressee_id, status, created_at, accepted_at, requester:profiles!friendships_requester_id_fkey(${AUTHOR_COLUMNS}), addressee:profiles!friendships_addressee_id_fkey(${AUTHOR_COLUMNS})`;

// Every column, so a shared item's id and snapshot come with the message once the sharing update is on the server.
const DIRECT_COLUMNS = '*';

/** Turns friendship rows into the student's own view: the other student and where they stand. */
export function toFriendEntries(rows: Friendship[], me: string): FriendEntry[] {
  const entries: FriendEntry[] = [];
  for (const row of rows) {
    const sentByMe = row.requester_id === me;
    const friend = sentByMe ? row.addressee : row.requester;
    if (!friend) continue;
    entries.push({
      id: row.id,
      friend,
      status: row.status === 'accepted' ? 'friends' : sentByMe ? 'requested' : 'incoming',
      since: row.accepted_at ?? row.created_at,
    });
  }
  return entries;
}

/** The student's friends, the requests they received and the ones they sent, newest first. */
export async function loadFriends(me: string): Promise<{ friends: FriendEntry[]; offline: boolean }> {
  try {
    const sb = requireSupabase();
    const rows = await run<Friendship[]>(
      sb
        .from('friendships')
        .select(FRIENDSHIP_COLUMNS)
        .or(`requester_id.eq.${checkId(me)},addressee_id.eq.${me}`)
        .order('created_at', { ascending: false })
        .limit(1000),
    );
    const friends = toFriendEntries(rows, me);
    await writeCache(`friends.${me}`, friends);
    return { friends, offline: false };
  } catch (error) {
    const cached = await readCache<FriendEntry[]>(`friends.${me}`);
    if (cached) return { friends: cached.value, offline: true };
    throw error;
  }
}

/** Where the student stands with one other student. */
export async function fetchFriendStatus(me: string, other: string): Promise<FriendStatus> {
  const sb = requireSupabase();
  checkId(me);
  checkId(other);
  const rows = await run<Pick<Friendship, 'requester_id' | 'status'>[]>(
    sb
      .from('friendships')
      .select('requester_id, status')
      .or(`and(requester_id.eq.${me},addressee_id.eq.${other}),and(requester_id.eq.${other},addressee_id.eq.${me})`)
      .limit(1),
  );
  const row = rows[0];
  if (!row) return 'none';
  if (row.status === 'accepted') return 'friends';
  return row.requester_id === me ? 'requested' : 'incoming';
}

/**
 * Sends a friend request. If the other student had already asked, this accepts theirs, so
 * the answer is 'friends' instead of 'requested'.
 */
export async function requestFriend(other: string): Promise<FriendStatus> {
  const sb = requireSupabase();
  const result = await run<string>(sb.rpc('request_friend', { other: checkId(other) }), "Your friend request couldn't be sent. Try again.");
  return result === 'accepted' ? 'friends' : 'requested';
}

/** Accepts or declines a request the other student sent. */
export async function respondToFriend(other: string, accept: boolean): Promise<FriendStatus> {
  const sb = requireSupabase();
  const result = await run<string>(sb.rpc('respond_friend', { other: checkId(other), accept }), "That didn't go through. Try again.");
  return result === 'accepted' ? 'friends' : 'none';
}

/** Unfriends, or cancels a request the student sent. Messages already sent stay with both. */
export async function removeFriend(other: string): Promise<void> {
  const sb = requireSupabase();
  await run(sb.rpc('remove_friend', { other: checkId(other) }), "That didn't go through. Try again.");
}

/**
 * Students whose name or @username contains the words typed, to add as friends. The student
 * themself and anyone in `skip` (blocked accounts) are left out.
 */
export async function searchStudents(input: string, me: string, skip: ReadonlySet<string> = new Set()): Promise<AuthorSummary[]> {
  const term = searchTerm(input.replace(/^@+/, ''));
  if (term.length < 2) return [];
  const sb = requireSupabase();
  const found = await run<AuthorSummary[]>(
    sb
      .from('profiles')
      .select(AUTHOR_COLUMNS)
      .or(`username.ilike.*${term}*,display_name.ilike.*${term}*`)
      .neq('id', checkId(me))
      .order('username')
      .limit(25),
  );
  return found.filter((p) => !skip.has(p.id));
}

type ConversationRow = { friend_id: string; last_body: string; last_at: string; last_from_me: boolean; unread: number };

/** The student's private chats, newest first, each with its latest message and unread count. */
export async function loadConversations(me: string): Promise<{ conversations: Conversation[]; offline: boolean }> {
  try {
    const sb = requireSupabase();
    const rows = await run<ConversationRow[]>(sb.rpc('my_conversations'));
    const people = new Map((await fetchAuthors(rows.map((r) => r.friend_id))).map((p) => [p.id, p]));
    const conversations: Conversation[] = [];
    for (const row of rows) {
      const friend = people.get(row.friend_id);
      if (!friend) continue;
      conversations.push({ friend, last_body: row.last_body, last_at: row.last_at, last_from_me: row.last_from_me, unread: row.unread });
    }
    await writeCache(`conversations.${me}`, conversations);
    return { conversations, offline: false };
  } catch (error) {
    const cached = await readCache<Conversation[]>(`conversations.${me}`);
    if (cached) return { conversations: cached.value, offline: true };
    throw error;
  }
}

/** How many private messages from friends are unread (for the chats badge). */
export async function countUnreadMessages(me: string): Promise<number> {
  const sb = requireSupabase();
  const { count, error } = await sb
    .from('direct_messages')
    .select('id', { count: 'exact', head: true })
    .eq('recipient_id', checkId(me))
    .is('read_at', null);
  if (error) throw error;
  return count ?? 0;
}

/** A private chat's latest messages (or older ones before a time), oldest first. */
export async function loadDirectMessages(me: string, friend: string, before?: string): Promise<{ messages: DirectMessage[]; offline: boolean }> {
  const key = `dm.${me}.${friend}`;
  try {
    const sb = requireSupabase();
    checkId(me);
    checkId(friend);
    let query = sb
      .from('direct_messages')
      .select(DIRECT_COLUMNS)
      .or(`and(sender_id.eq.${me},recipient_id.eq.${friend}),and(sender_id.eq.${friend},recipient_id.eq.${me})`)
      .order('created_at', { ascending: false })
      .limit(DIRECT_PAGE);
    if (before) query = query.lt('created_at', before);
    const newestFirst = await run<DirectMessage[]>(query);
    const messages = newestFirst.reverse();
    if (!before) await writeCache(key, messages);
    return { messages, offline: false };
  } catch (error) {
    const cached = before ? null : await readCache<DirectMessage[]>(key);
    if (cached) return { messages: cached.value, offline: true };
    throw error;
  }
}

/** Checks a private message before it's sent: the trimmed text and the link, or an error. */
export function checkDirectMessage(body: string, link?: string): { text: string; linkUrl: string | null } {
  const text = body.trim();
  if (!text) throw new SocialError('invalid', 'Write a message first.');
  if (text.length > DIRECT_MAX) throw new SocialError('invalid', 'Keep messages under 2,000 characters.');
  let linkUrl: string | null = null;
  if (link?.trim()) {
    linkUrl = normalizeLink(link);
    if (!linkUrl) throw new SocialError('invalid', 'Links must be web addresses starting with http:// or https://.');
  }
  // Only payment, checkout and shortened links are refused: account numbers, prices, phone
  // numbers, pickup spots and map links are what buying and selling between students needs.
  refuseLink(contentLinkRule(linkUrl, text), 'chat');
  return { text, linkUrl };
}

export async function sendDirectMessage(friend: string, body: string, link?: string): Promise<DirectMessage> {
  const { text, linkUrl } = checkDirectMessage(body, link);
  const sb = requireSupabase();
  try {
    return await run<DirectMessage>(
      sb.from('direct_messages').insert({ recipient_id: checkId(friend), body: text, link_url: linkUrl }).select(DIRECT_COLUMNS).single(),
      "Your message couldn't be sent. Try again.",
    );
  } catch (error) {
    // The server only takes messages between friends who haven't blocked each other.
    if (error instanceof SocialError && error.kind === 'not_allowed') {
      throw new SocialError('not_allowed', 'You can only message friends. Send a friend request first.');
    }
    // A site the database refuses that this app version doesn't know yet: say it for a chat.
    if (error instanceof SocialError && error.linkRule) throw new SocialError('invalid', linkRuleMessage(error.linkRule, 'chat'), undefined, error.linkRule);
    throw error;
  }
}

/** Deletes a message the student sent, for both of them. */
export async function deleteDirectMessage(id: string): Promise<void> {
  const sb = requireSupabase();
  await run(sb.from('direct_messages').delete().eq('id', id));
}

/** Marks the friend's messages, and the alert about them, as read. */
export async function markConversationRead(friend: string): Promise<void> {
  const sb = requireSupabase();
  await run(sb.rpc('mark_conversation_read', { friend: checkId(friend) }));
}

/**
 * Calls `onMessage` for each private message the student receives or sends (from any phone),
 * as it's written. Returns a function that stops listening.
 */
export function subscribeToDirectMessages(me: string, onMessage: (message: DirectMessage) => void): () => void {
  let channel: RealtimeChannel | null = null;
  let sb: SupabaseClient | null = null;
  try {
    sb = requireSupabase();
    checkId(me);
    // A fresh topic each time (see subscribeToRoom). Realtime checks the same rules as a
    // query, so only the two students in a chat hear about its messages.
    channel = sb
      .channel(`direct:${me}:${++subscriptions}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'direct_messages', filter: `recipient_id=eq.${me}` }, (payload) =>
        onMessage(payload.new as DirectMessage),
      )
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'direct_messages', filter: `sender_id=eq.${me}` }, (payload) =>
        onMessage(payload.new as DirectMessage),
      )
      .subscribe();
  } catch {
    // Not configured or offline: chats still update when they open or are pulled to refresh.
  }
  return () => {
    if (sb && channel) sb.removeChannel(channel).catch(() => {});
  };
}

/**
 * Calls `onChange` when a friend request arrives or is accepted. An unfriend or a cancelled
 * request isn't sent this way (Realtime can't filter removals), so lists also reload when
 * they come back into view.
 */
export function subscribeToFriendships(me: string, onChange: () => void): () => void {
  let channel: RealtimeChannel | null = null;
  let sb: SupabaseClient | null = null;
  try {
    sb = requireSupabase();
    checkId(me);
    channel = sb
      .channel(`friends:${me}:${++subscriptions}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'friendships', filter: `addressee_id=eq.${me}` }, () => onChange())
      .on('postgres_changes', { event: '*', schema: 'public', table: 'friendships', filter: `requester_id=eq.${me}` }, () => onChange())
      .subscribe();
  } catch {
    // Without Realtime the lists update when they open.
  }
  return () => {
    if (sb && channel) sb.removeChannel(channel).catch(() => {});
  };
}

/** A friend's name for lists and alerts: their display name, or @username. */
export function friendName(person: { display_name?: string | null; username?: string | null } | null | undefined) {
  return person?.display_name || (person?.username ? `@${person.username}` : 'Student');
}
