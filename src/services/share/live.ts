/**
 * Live location: a student shares where they are in one chat (a friend's or a room) for 15
 * minutes, an hour or 8 hours. It's never on by default, and while it runs a banner on every
 * screen says so (Pause, Stop).
 *
 * The phone sends its position about every 15 seconds, or sooner after 25 metres, while the app
 * is open. Expo Go can't read the location in the background, so sharing pauses there and the
 * chat sees that it's paused; it picks up again when the student comes back. Stop deletes the
 * point on the server at once, and sharing also ends on its own when the time is up.
 *
 * The server side is supabase/migrations/20261212120000_live_location.sql: only the chat's
 * members can read the point (RLS, Realtime included), and only the sender can move it.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { AppState, Platform, type NativeEventSubscription } from 'react-native';

import { getSupabase, requireSupabase, run, toSocialError } from '@/services/social/client';
import { deliverShare, newMessageId, saveShare, type ShareTarget } from '@/services/share/api';
import { newShareId, toShare, type ShareOf } from '@/services/share/model';
import { announceDelivered } from '@/services/share/outbox';
import { distanceMeters, formatDistance, isValidPoint, walkMinutes, type GeoPoint } from '@/utils/geo';

/** A new key: nothing else is stored under it. */
const KEY = 'examvault.share.live.v1';

/** How long a student can share for. */
export const LIVE_DURATIONS = [
  { minutes: 15, label: '15 min', long: '15 minutes' },
  { minutes: 60, label: '1 hour', long: '1 hour' },
  { minutes: 480, label: '8 hours', long: '8 hours' },
] as const;
export type LiveMinutes = (typeof LIVE_DURATIONS)[number]['minutes'];

/** Why sharing is paused: the student paused it, or the app went to the background. */
export type LivePause = 'user' | 'background';

/** The chat it's shared in. */
export type LiveChat = { kind: 'friend' | 'room'; id: string; name: string };

export type LiveSession = {
  shareId: string;
  userId: string;
  chat: LiveChat;
  startedAt: number;
  /** When it stops on its own (ms). */
  until: number;
  paused: LivePause | null;
  /** The last point the server has, and when it was sent. */
  sent?: GeoPoint & { at: number };
};

type Stored = { session: LiveSession | null; stops: { shareId: string; userId: string }[] };

/* ------------------------------------------------------------------------- throttling */

/** Send about this often while moving… */
export const SEND_EVERY_MS = 15_000;
/** …or sooner, after this many metres. */
export const SEND_AFTER_METERS = 25;
/** Never faster than this, however fast the student moves. */
export const MIN_GAP_MS = 3_000;
/** GPS wobble while standing still doesn't count as moving. */
export const WOBBLE_METERS = 8;
/** Standing still, the point is refreshed this often, so the chat can see it's still live. */
export const KEEP_ALIVE_MS = 60_000;

/** Whether a new position should go to the server now. */
export function shouldSend(sent: (GeoPoint & { at: number }) | undefined, next: GeoPoint, now: number): boolean {
  if (!sent) return true;
  const since = now - sent.at;
  if (since < MIN_GAP_MS) return false;
  const moved = distanceMeters(sent, next);
  if (moved >= SEND_AFTER_METERS) return true;
  if (moved >= WOBBLE_METERS && since >= SEND_EVERY_MS) return true;
  return since >= KEEP_ALIVE_MS;
}

/** "42 min left", "1 h 5 min left", "less than a minute left". */
export function timeLeft(until: number, now: number): string {
  const ms = until - now;
  if (ms < 60_000) return 'less than a minute left';
  // To the nearest minute: screens tick every few seconds, and rounding up would show a minute
  // more than the student chose right after they start.
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `${minutes} min left`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} h ${rest} min left` : `${hours} h left`;
}

/** "3:40 PM". */
export function clock(ms: number): string {
  return new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}

/** "just now", "40 s ago", "3 min ago", "2 h ago". */
export function ago(ms: number, now: number): string {
  const seconds = Math.max(0, Math.round((now - ms) / 1000));
  if (seconds < 10) return 'just now';
  if (seconds < 60) return `${seconds} s ago`;
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? `${minutes} min ago` : `${Math.round(minutes / 60)} h ago`;
}

/** Straight-line distance and an approximate walk: "350 m · about 5 min walk". */
export function distanceAndWalk(meters: number): { distance: string; walk: string } {
  return { distance: formatDistance(meters), walk: `about ${walkMinutes(meters)} min walk` };
}

/** Turn-by-turn walking directions to a point in Apple Maps (iPhone) or Google Maps. */
export function mapsUrl(point: GeoPoint, os: string = Platform.OS): { url: string; app: 'Apple Maps' | 'Google Maps' } {
  const at = `${point.lat.toFixed(6)},${point.lon.toFixed(6)}`;
  if (os === 'ios') return { url: `http://maps.apple.com/?daddr=${at}&dirflg=w`, app: 'Apple Maps' };
  return { url: `https://www.google.com/maps/dir/?api=1&destination=${at}&travelmode=walking`, app: 'Google Maps' };
}

/* ------------------------------------------------------------------------- the session */

let session: LiveSession | null = null;
let stops: Stored['stops'] = [];
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function persist() {
  const stored: Stored = { session, stops };
  AsyncStorage.setItem(KEY, JSON.stringify(stored)).catch(() => {});
}

function readSession(raw: unknown): LiveSession | null {
  const s = (raw ?? {}) as Record<string, unknown>;
  const chat = (s.chat ?? {}) as Record<string, unknown>;
  if (typeof s.shareId !== 'string' || typeof s.userId !== 'string' || typeof s.until !== 'number') return null;
  if ((chat.kind !== 'friend' && chat.kind !== 'room') || typeof chat.id !== 'string') return null;
  const sent = s.sent as Record<string, unknown> | undefined;
  return {
    shareId: s.shareId,
    userId: s.userId,
    chat: { kind: chat.kind, id: chat.id, name: typeof chat.name === 'string' ? chat.name : 'this chat' },
    startedAt: typeof s.startedAt === 'number' ? s.startedAt : Date.now(),
    until: s.until,
    paused: s.paused === 'user' || s.paused === 'background' ? s.paused : null,
    sent: sent && isValidPoint(sent as Partial<GeoPoint>) && typeof sent.at === 'number' ? { lat: sent.lat as number, lon: sent.lon as number, at: sent.at } : undefined,
  };
}

function load(): Promise<void> {
  loading ??= AsyncStorage.getItem(KEY)
    .then((raw) => {
      const stored = (raw ? JSON.parse(raw) : {}) as Partial<Stored>;
      // A session started before the phone's copy was read wins.
      session ??= readSession(stored.session);
      const kept = Array.isArray(stored.stops) ? stored.stops.filter((s) => typeof s?.shareId === 'string' && typeof s?.userId === 'string') : [];
      stops = [...kept.filter((s) => !stops.some((t) => t.shareId === s.shareId)), ...stops];
      emit();
    })
    .catch(() => {});
  return loading;
}

function setSession(next: LiveSession | null) {
  session = next;
  persist();
  emit();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  void load();
  return () => {
    listeners.delete(listener);
  };
}

const snapshot = () => session;

/** The live location this phone is sharing now, if any. */
export function useLiveSession(): LiveSession | null {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

/** The session, for code outside React. */
export function currentLiveSession(): LiveSession | null {
  return session;
}

/* ------------------------------------------------------------------------- the server */

/** The point the server has for a live share. */
export type LivePoint = GeoPoint & {
  shareId: string;
  ownerId: string;
  accuracy: number | null;
  paused: LivePause | null;
  updatedAt: number;
  expiresAt: number;
};

const POINT_COLUMNS = 'share_id, owner_id, lat, lon, accuracy, paused_reason, updated_at, expires_at';

export function readPoint(raw: unknown): LivePoint | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const point = { lat: Number(r.lat), lon: Number(r.lon) };
  const updatedAt = typeof r.updated_at === 'string' ? Date.parse(r.updated_at) : NaN;
  const expiresAt = typeof r.expires_at === 'string' ? Date.parse(r.expires_at) : NaN;
  if (typeof r.share_id !== 'string' || !isValidPoint(point) || Number.isNaN(updatedAt) || Number.isNaN(expiresAt)) return null;
  const accuracy = r.accuracy == null ? null : Number(r.accuracy);
  return {
    ...point,
    shareId: r.share_id,
    ownerId: typeof r.owner_id === 'string' ? r.owner_id : '',
    accuracy: accuracy !== null && Number.isFinite(accuracy) ? accuracy : null,
    paused: r.paused_reason === 'user' || r.paused_reason === 'background' ? r.paused_reason : null,
    updatedAt,
    expiresAt,
  };
}

/** The live point the student may see for a share; null when there's none (ended or not theirs). */
export async function fetchLivePoint(shareId: string): Promise<LivePoint | null> {
  const sb = requireSupabase();
  const rows = await run<unknown[]>(sb.from('live_locations').select(POINT_COLUMNS).eq('share_id', shareId).limit(1));
  const point = readPoint(rows?.[0]);
  return point && point.expiresAt > Date.now() ? point : null;
}

/** Why the server refused a point: the share ended (stopped, expired, deleted) or isn't this student's. */
const ENDED = /has ended|isn.t yours/i;

type PutOutcome = 'ok' | 'ended' | 'retry';

async function putPoint(shareId: string, point: GeoPoint & { accuracy?: number | null }, pause: LivePause | null): Promise<PutOutcome> {
  const sb = getSupabase();
  if (!sb) return 'retry';
  try {
    const { error } = await sb.rpc('put_live_location', {
      target: shareId,
      at_lat: point.lat,
      at_lon: point.lon,
      at_accuracy: point.accuracy != null && Number.isFinite(point.accuracy) ? Math.min(100_000, Math.max(0, point.accuracy)) : null,
      pause,
    });
    if (!error) return 'ok';
    return ENDED.test(String((error as { message?: string }).message ?? '')) ? 'ended' : 'retry';
  } catch {
    return 'retry';
  }
}

/** Ends a live share on the server: its point is deleted and the share stops opening. */
async function stopOnServer(shareId: string): Promise<void> {
  const sb = requireSupabase();
  await run(sb.rpc('stop_live_location', { target: shareId }), "Your live location couldn't be stopped. It stops on its own when the time is up.");
}

/** Stops waiting to reach the server (made offline): tried again when the phone is back online. */
export async function flushLiveStops(userId: string): Promise<void> {
  await load();
  for (const stop of stops.filter((s) => s.userId === userId)) {
    try {
      await stopOnServer(stop.shareId);
      stops = stops.filter((s) => s.shareId !== stop.shareId);
      persist();
    } catch (error) {
      const kind = toSocialError(error).kind;
      // Offline: try the rest later. Anything else won't get better by trying again.
      if (kind === 'offline') return;
      stops = stops.filter((s) => s.shareId !== stop.shareId);
      persist();
    }
  }
}

/* ------------------------------------------------------------------------- watching the phone's position */

let watcher: Location.LocationSubscription | null = null;
let watching = false;
let ticker: ReturnType<typeof setInterval> | null = null;
let appState: NativeEventSubscription | null = null;
let latest: (GeoPoint & { accuracy?: number | null; at: number }) | null = null;
let sending = false;

const fixOf = (location: Location.LocationObject) => ({
  lat: location.coords.latitude,
  lon: location.coords.longitude,
  accuracy: location.coords.accuracy,
  at: location.timestamp || Date.now(),
});

async function currentFix(): Promise<(GeoPoint & { accuracy?: number | null; at: number }) | null> {
  try {
    const known = await Location.getLastKnownPositionAsync({ maxAge: 60_000, requiredAccuracy: 200 });
    if (known) return fixOf(known);
  } catch {
    // Not available on this phone: ask for a fresh one.
  }
  try {
    const fresh = await Promise.race([
      Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 20_000)),
    ]);
    return fresh ? fixOf(fresh) : null;
  } catch {
    return null;
  }
}

/** Sends a position (or a pause) when the throttle allows; `force` sends it whatever the throttle says. */
async function send(fix: GeoPoint & { accuracy?: number | null }, options: { force?: boolean } = {}) {
  const current = session;
  if (!current || sending) return;
  const now = Date.now();
  if (now >= current.until) return finish('expired');
  if (!options.force && !shouldSend(current.sent, fix, now)) return;
  sending = true;
  try {
    const outcome = await putPoint(current.shareId, fix, current.paused);
    if (session?.shareId !== current.shareId) return;
    if (outcome === 'ended') return finish('ended');
    if (outcome === 'ok') setSession({ ...session, sent: { lat: fix.lat, lon: fix.lon, at: Date.now() } });
  } finally {
    sending = false;
  }
}

function startWatching() {
  if (watching || !session || session.paused) return;
  watching = true;
  Location.watchPositionAsync(
    { accuracy: Location.Accuracy.High, timeInterval: 5_000, distanceInterval: 10, mayShowUserSettingsDialog: false },
    (location) => {
      latest = fixOf(location);
      void send(latest);
    },
  )
    .then((subscription) => {
      if (watching) watcher = subscription;
      else subscription.remove();
    })
    .catch(() => {
      watching = false;
    });
}

function stopWatching() {
  watching = false;
  watcher?.remove();
  watcher = null;
}

/** Every 15 seconds while sharing: ends it when the time is up, and keeps a still point fresh. */
function startTicker() {
  if (ticker) return;
  ticker = setInterval(() => {
    const current = session;
    if (!current) return;
    if (Date.now() >= current.until) {
      void finish('expired');
      return;
    }
    if (!current.paused && latest) void send(latest);
  }, SEND_EVERY_MS);
  appState = AppState.addEventListener('change', (state) => {
    // Expo Go can't read the location in the background: pause there, and pick up on return.
    if (state === 'background') void pauseFor('background');
    else if (state === 'active') void resumeFrom('background');
  });
}

function stopTicker() {
  if (ticker) clearInterval(ticker);
  ticker = null;
  appState?.remove();
  appState = null;
}

/** Ends sharing on this phone; `stopped` also asks the server to delete the point now. */
async function finish(why: 'stopped' | 'expired' | 'ended') {
  const current = session;
  stopWatching();
  stopTicker();
  latest = null;
  if (!current) return;
  setSession(null);
  if (why === 'ended') return;
  try {
    await stopOnServer(current.shareId);
  } catch (error) {
    if (toSocialError(error).kind === 'offline') {
      stops = [...stops.filter((s) => s.shareId !== current.shareId), { shareId: current.shareId, userId: current.userId }];
      persist();
    }
    if (why === 'stopped') throw error;
  }
}

async function pauseFor(reason: LivePause) {
  const current = session;
  if (!current || current.paused === 'user') return;
  stopWatching();
  setSession({ ...current, paused: reason });
  // Tells the chat it's paused, at the last place it was seen.
  const at = latest ?? current.sent;
  if (at) await send(at, { force: true });
}

async function resumeFrom(reason: LivePause) {
  const current = session;
  if (!current || current.paused !== reason) return;
  if (Date.now() >= current.until) return finish('expired');
  setSession({ ...current, paused: null });
  startWatching();
  const fix = await currentFix();
  if (fix) {
    latest = fix;
    await send(fix, { force: true });
  }
}

/* ------------------------------------------------------------------------- what the app calls */

export type StartResult = { ok: true } | { ok: false; problem: string; openSettings?: boolean };

/**
 * Starts sharing the student's live location in one chat. Asks for location now (the student
 * just chose to share), finds where they are, saves the share and its first point, then sends
 * the card to the chat. Any earlier live location stops first: one at a time.
 */
export async function startLive(input: { userId: string; chat: LiveChat; minutes: LiveMinutes }): Promise<StartResult> {
  await load();
  let permission: Location.LocationPermissionResponse;
  try {
    permission = await Location.requestForegroundPermissionsAsync();
  } catch {
    return { ok: false, problem: "This phone can't share its location from here." };
  }
  if (!permission.granted) {
    return permission.canAskAgain
      ? { ok: false, problem: 'SchoolVault needs your location to share it. Allow location and try again.' }
      : { ok: false, problem: 'Location is off for SchoolVault. Turn it on in your phone’s settings, then try again.', openSettings: true };
  }
  const fix = await currentFix();
  if (!fix) return { ok: false, problem: "Your location couldn't be found. Check that location is on, then try again." };

  if (session) {
    try {
      await finish('stopped');
    } catch {
      // It stops on its own when its time is up; the new one starts anyway.
    }
  }

  const now = Date.now();
  const until = now + input.minutes * 60_000;
  const iso = new Date(until).toISOString();
  const share = toShare(
    { type: 'live_location', title: 'Live location', summary: '', payload: { until: iso, chat: { kind: input.chat.kind, id: input.chat.id } }, expires_at: iso },
    newShareId(),
    input.userId,
    'chat',
  ) as ShareOf<'live_location'>;
  const target: ShareTarget = { kind: input.chat.kind, id: input.chat.id, name: input.chat.name };
  const messageId = newMessageId();
  try {
    await saveShare(share);
    // The point goes up before the card, so whoever opens the card finds it there.
    const put = await putPoint(share.id, fix, null);
    if (put !== 'ok') throw new Error('network request failed');
    await deliverShare(share, target, '', messageId);
  } catch (error) {
    // Nothing half-made stays live.
    stopOnServer(share.id).catch(() => {});
    return { ok: false, problem: toSocialError(error, "Your live location couldn't be shared. Try again.").message };
  }

  latest = fix;
  setSession({ shareId: share.id, userId: input.userId, chat: input.chat, startedAt: now, until, paused: null, sent: { lat: fix.lat, lon: fix.lon, at: Date.now() } });
  announceDelivered({ id: share.id, userId: input.userId, share, caption: '', deliveries: [], tries: 0, createdAt: new Date(now).toISOString() }, { target, messageId, sent: true });
  startWatching();
  startTicker();
  return { ok: true };
}

/** Pauses sharing: the chat sees the last place and that it's paused. */
export function pauseLive() {
  if (!session) return Promise.resolve();
  if (session.paused === 'background') {
    setSession({ ...session, paused: 'user' });
    return Promise.resolve();
  }
  return pauseFor('user');
}

/** Picks sharing up again after a pause. */
export function resumeLive() {
  if (session?.paused === 'background') return resumeFrom('background');
  return resumeFrom('user');
}

/**
 * Stops sharing now: the point is deleted on the server and the card shows that it ended. With
 * `shareId`, stops that share even when another phone started it.
 */
export async function stopLive(shareId?: string): Promise<void> {
  await load();
  if (!shareId || session?.shareId === shareId) return finish('stopped');
  await stopOnServer(shareId);
}

/**
 * Before `userId` signs out on this phone: stops the live share this phone runs for that account,
 * while the server still accepts the account's requests. Another account's share is left alone.
 * Offline, the stop waits until the account signs in here again (the share ends when its time is up).
 */
export async function stopLiveFor(userId: string): Promise<void> {
  await load();
  if (session?.userId === userId) await finish('stopped');
}

/**
 * Picks a session back up when the app opens (it was sharing when the app closed): it carries on
 * until its time is up, for the same student only. A finished one is cleared, and stops that
 * couldn't reach the server are sent.
 */
export async function restoreLive(userId: string | null): Promise<void> {
  await load();
  if (userId) void flushLiveStops(userId);
  const current = session;
  if (!current) return;
  if (!userId || current.userId !== userId) {
    // Signed out, or another account: this phone stops sharing the other account's location.
    stopWatching();
    stopTicker();
    return;
  }
  if (Date.now() >= current.until) return finish('expired').catch(() => {});
  startTicker();
  if (current.paused === 'background' && AppState.currentState === 'active') {
    await resumeFrom('background');
    return;
  }
  if (!current.paused) {
    startWatching();
    const fix = await currentFix();
    if (fix) {
      latest = fix;
      await send(fix, { force: true });
    }
  }
}

/* ------------------------------------------------------------------------- reading someone's live point */

export type LivePointState = { status: 'loading' } | { status: 'live'; point: LivePoint } | { status: 'ended' } | { status: 'offline'; point?: LivePoint };

let channels = 0;

/**
 * Someone's live point, kept up to date: Realtime sends each move, and it's read again every 20
 * seconds in case a message was missed. `until` (the share's end) lets an ended share skip all of it.
 */
export function useLivePoint(shareId: string | null, until?: string | null): LivePointState {
  const [state, setState] = useState<LivePointState>({ status: 'loading' });
  const endsAt = until ? Date.parse(until) : NaN;

  useEffect(() => {
    if (!shareId) return;
    let alive = true;
    let ends: ReturnType<typeof setTimeout> | null = null;
    const end = () => {
      if (alive) setState({ status: 'ended' });
    };
    /** A point counts until it expires, then the share has ended. */
    const show = (point: LivePoint) => {
      if (!alive) return;
      if (ends) clearTimeout(ends);
      ends = setTimeout(end, Math.max(0, Math.min(point.expiresAt - Date.now(), 2 ** 31 - 1)));
      setState({ status: 'live', point });
    };
    if (!Number.isNaN(endsAt) && endsAt <= Date.now()) {
      const timer = setTimeout(end, 0);
      return () => clearTimeout(timer);
    }
    const sb = getSupabase();
    if (!sb) {
      const timer = setTimeout(() => alive && setState({ status: 'offline' }), 0);
      return () => clearTimeout(timer);
    }
    const read = () =>
      fetchLivePoint(shareId)
        .then((point) => (point ? show(point) : end()))
        .catch(() => {
          if (!alive) return;
          setState((current) => (current.status === 'live' ? { status: 'offline', point: current.point } : current.status === 'loading' ? { status: 'offline' } : current));
        });
    void read();
    const channel = sb
      .channel(`live:${shareId}:${++channels}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'live_locations', filter: `share_id=eq.${shareId}` }, (payload) => {
        if (payload.eventType === 'DELETE') return end();
        const point = readPoint(payload.new);
        if (point) show(point);
      })
      // Realtime can't filter removals: each one carries only its key, checked here.
      .on('postgres_changes', { event: 'DELETE', schema: 'public', table: 'live_locations' }, (payload) => {
        if ((payload.old as { share_id?: string } | undefined)?.share_id === shareId) end();
      })
      .subscribe();
    const poll = setInterval(() => void read(), 20_000);
    const listener = AppState.addEventListener('change', (next) => {
      if (next === 'active') void read();
    });
    return () => {
      alive = false;
      if (ends) clearTimeout(ends);
      clearInterval(poll);
      listener.remove();
      sb.removeChannel(channel).catch(() => {});
    };
  }, [shareId, endsAt]);

  return shareId ? state : { status: 'loading' };
}

/**
 * Where this phone was last seen, without asking for location: null until the student has
 * allowed it (the map asks, on a tap). Refreshed every minute while shown.
 */
export function useLastKnownPosition(enabled: boolean): GeoPoint | null {
  const [point, setPoint] = useState<GeoPoint | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const read = async () => {
      try {
        const permission = await Location.getForegroundPermissionsAsync();
        if (!permission.granted) return;
        const known = (await Location.getLastKnownPositionAsync({ maxAge: 10 * 60_000 })) ?? (await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }));
        if (alive && known) setPoint({ lat: known.coords.latitude, lon: known.coords.longitude });
      } catch {
        // No position: the card leaves the distance out.
      }
    };
    void read();
    const timer = setInterval(() => void read(), 60_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [enabled]);
  return enabled ? point : null;
}
