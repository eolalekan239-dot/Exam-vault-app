/**
 * The Supabase client for campus social, made the first time it's needed and only when the
 * app has its public settings (see config.ts). The session is kept on the phone, so students
 * stay signed in between launches.
 * https://docs.expo.dev/guides/using-supabase/
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { AppState, Platform } from 'react-native';

import { SOCIAL_CONFIGURED, SUPABASE_KEY, SUPABASE_URL } from '@/services/social/config';
import { linkRuleMessage, linkRuleOfHint, type LinkPlace, type LinkRule } from '@/services/social/validate';

let client: SupabaseClient | null = null;

/** The shared client, or null when campus social isn't set up in this build. */
export function getSupabase(): SupabaseClient | null {
  if (!SOCIAL_CONFIGURED) return null;
  if (client) return client;
  client = createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: {
      storage: AsyncStorage,
      autoRefreshToken: true,
      persistSession: true,
      // Phones have no address bar to read a sign-in link from.
      detectSessionInUrl: false,
    },
    realtime: { params: { eventsPerSecond: 5 } },
  });
  if (Platform.OS !== 'web') {
    // Refresh the session only while the app is open, as Supabase recommends for mobile.
    AppState.addEventListener('change', (state) => {
      if (state === 'active') client?.auth.startAutoRefresh();
      else client?.auth.stopAutoRefresh();
    });
  }
  return client;
}

/** The client, or an error the screens can show when campus social isn't set up. */
export function requireSupabase(): SupabaseClient {
  const sb = getSupabase();
  if (!sb) throw new SocialError('not_configured', "Campus social isn't switched on in this version of the app yet.");
  return sb;
}

export type SocialErrorKind =
  | 'not_configured'
  /** The server doesn't have campus social's tables, functions or Storage bucket yet. */
  | 'not_ready'
  /** Cloudinary refused the photo: the cloud name or the unsigned upload preset isn't set up. */
  | 'photos_off'
  | 'offline'
  | 'signed_out'
  /** The account exists but its email address hasn't been confirmed with the emailed code yet. */
  | 'unconfirmed'
  | 'taken'
  | 'not_allowed'
  | 'invalid'
  | 'rate_limited'
  /** Study Mode is on: the server holds posts, comments, likes, chats and friend requests until a break or its end. */
  | 'study_mode'
  | 'too_big'
  | 'upload'
  | 'unknown';

/** An error with a message a student can act on. */
export class SocialError extends Error {
  constructor(
    readonly kind: SocialErrorKind,
    message: string,
    /** For rate limits that say how long to wait: the seconds before trying again. */
    readonly retryAfter?: number,
    /** For a payment, checkout or shortened link the database refused: which rule it broke. */
    readonly linkRule?: LinkRule,
  ) {
    super(message);
    this.name = 'SocialError';
  }
}

/** Refuses a payment, checkout or shortened link (`rule`, when set) in the words used `place`. */
export function refuseLink(rule: LinkRule | null, place: LinkPlace): void {
  if (rule) throw new SocialError('invalid', linkRuleMessage(rule, place), undefined, rule);
}

type PgError = { code?: string; message?: string; details?: string; hint?: string; status?: number };

export const STUDY_MODE_MESSAGE =
  'Study Mode is on, so posts, comments, likes, chats and friend requests are paused. Take a 5- or 10-minute break, or end Study Mode, and try again.';

export const NOT_READY_MESSAGE = 'Campus social is still being set up. Everything else in SchoolVault works as usual. Try again a little later.';

/**
 * The same for any feature. toSocialError serves every part of the app (past questions, maps,
 * passes), and can't tell whose tables are missing, so it doesn't name campus social.
 */
export const SETUP_PENDING_MESSAGE = 'This part of SchoolVault is still being set up. Everything else works as usual. Try again a little later.';

/**
 * Errors that mean the server's tables don't match the app yet: a table, view, column,
 * relationship or function that isn't there (PostgREST PGRST2xx, Postgres 42P01, 42703, 42883).
 */
const NOT_READY_CODES = new Set(['PGRST200', 'PGRST202', 'PGRST204', 'PGRST205', '42P01', '42703', '42883']);

/** Turns a Supabase, Postgres or network error into a SocialError with a plain message. */
export function toSocialError(error: unknown, fallback = 'Something went wrong. Try again.'): SocialError {
  if (error instanceof SocialError) return error;
  const e = (error ?? {}) as PgError & { name?: string };
  const message = String(e.message ?? '');
  if (/network request failed|failed to fetch|load failed|networkerror|timed? ?out|fetch failed/i.test(message)) {
    return new SocialError('offline', "You're offline or the connection is weak. Try again when you're back online.");
  }
  if ((e.code && NOT_READY_CODES.has(e.code)) || /could not find the (table|function)|bucket not found/i.test(message)) {
    return new SocialError('not_ready', SETUP_PENDING_MESSAGE);
  }
  // A share type the server doesn't know yet (photo, video or link before their database update).
  if (e.code === '23514' && /shares_type_check/.test(message)) return new SocialError('not_ready', SETUP_PENDING_MESSAGE);
  const refused = e.code === 'P0001' ? linkRuleOfHint(e.hint) : null;
  if (refused) return new SocialError('invalid', linkRuleMessage(refused.rule, refused.place), undefined, refused.rule);
  if (e.code === 'P0001' && e.hint === 'study_mode') {
    return new SocialError('study_mode', STUDY_MODE_MESSAGE);
  }
  if (e.code === 'P0001' && (e.hint === 'rate_limited' || /going a little fast/i.test(message))) {
    return new SocialError('rate_limited', 'You are going a little fast. Wait a moment and try again.');
  }
  if (e.code === '23505') {
    if (/username/i.test(message + (e.details ?? ''))) return new SocialError('taken', 'That username is taken. Try another.');
    return new SocialError('taken', 'That is already here.');
  }
  if (e.code === '23514' || e.code === '22001' || e.code === '22P02') {
    return new SocialError('invalid', /reply belongs/i.test(message) ? 'That reply belongs to another post.' : 'Some of that isn’t allowed. Check it and try again.');
  }
  if (e.code === '42501' || e.status === 401 || e.status === 403 || /row-level security|permission denied/i.test(message)) {
    if (/can.t comment/i.test(message)) return new SocialError('not_allowed', "You can't comment on this post.");
    return new SocialError('not_allowed', "You can't do that here.");
  }
  if (e.code === 'PGRST301' || /jwt expired|invalid jwt|not authenticated/i.test(message)) {
    return new SocialError('signed_out', 'Your sign-in expired. Sign in again.');
  }
  return new SocialError('unknown', message && message.length < 160 ? message : fallback);
}

/**
 * Runs a Supabase query and returns its data as `T`, or throws a SocialError. Callers name the
 * type: without generated database types, supabase-js guesses that a to-one embed such as
 * `author:profiles!…(…)` is a list, but the API returns one object.
 */
export async function run<T>(query: PromiseLike<{ data: unknown; error: unknown }>, fallback?: string): Promise<T> {
  let result: { data: unknown; error: unknown };
  try {
    result = await query;
  } catch (error) {
    throw toSocialError(error, fallback);
  }
  if (result.error) throw toSocialError(result.error, fallback);
  return result.data as T;
}

export type ServerState = 'ready' | 'not_ready';

/**
 * Whether the server has campus social set up: 'ready', 'not_ready', or null when it can't
 * tell (offline). It asks for username_available, a function the setup SQL makes. Signed out,
 * the server refuses to run it, which still shows that it's there.
 */
export async function checkServer(): Promise<ServerState | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const { error } = await sb.rpc('username_available', { name: 'examvault' });
    if (!error) return 'ready';
    const kind = toSocialError(error).kind;
    if (kind === 'not_ready') return 'not_ready';
    return kind === 'offline' || kind === 'unknown' ? null : 'ready';
  } catch (error) {
    return toSocialError(error).kind === 'not_ready' ? 'not_ready' : null;
  }
}
