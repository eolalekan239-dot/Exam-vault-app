/**
 * Study Mode: an in-app focus mode that pauses campus social (feed, posts, comments, likes, chats,
 * friends and student profiles) while every study tool stays open. Breaks of 5 or 10 minutes open
 * social for a while and close it again by themselves.
 *
 * The state is saved on the phone at once (AsyncStorage, no delay) and worked out from timestamps,
 * so it survives moving between screens, the background and closing the app; a break that ended
 * while the app was closed is over when it opens. Signed in, it's also saved with the account
 * (study_mode_set), where the server refuses social posts, comments, likes, messages and friend
 * requests while it's on, so going around the app doesn't get past it. The newest change wins
 * across phones. Without the server (offline, signed out, or before the setup SQL has run) it
 * works on the phone alone.
 *
 * It only covers SchoolVault: other apps and their notifications aren't touched.
 * Server side: supabase/migrations/20261227120000_study_mode.sql.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';

import { getSupabase, toSocialError } from '@/services/social/client';
import {
  dismissNotice,
  EMPTY_STUDY_MODE,
  endBreak,
  endSession,
  fromServer,
  readStudyMode,
  startBreak,
  startSession,
  toServerArgs,
  viewStudyMode,
  type ServerStudyMode,
  type StudyBreakMinutes,
  type StudyModeRecord,
  type StudyModeView,
} from '@/utils/studyMode';

/** A new key: nothing else is stored under it. */
const KEY = 'schoolvault.study-mode.v1';

type Snapshot = { record: StudyModeRecord; ready: boolean; at: number };

let record: StudyModeRecord = EMPTY_STUDY_MODE;
let ready = false;
/** Changed before the phone's copy was read: that change wins. */
let touched = false;
let current: Snapshot = { record, ready, at: 0 };
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

function publish() {
  current = { record, ready, at: Date.now() };
  for (const listener of listeners) listener();
}

function persist() {
  AsyncStorage.setItem(KEY, JSON.stringify(record)).catch(() => {});
}

function load(): Promise<void> {
  loading ??= AsyncStorage.getItem(KEY)
    .then((raw) => {
      if (!touched) {
        let saved: StudyModeRecord | null = null;
        try {
          saved = raw ? readStudyMode(JSON.parse(raw)) : null;
        } catch {
          saved = null;
        }
        record = saved ?? EMPTY_STUDY_MODE;
      }
    })
    .catch(() => {})
    .finally(() => {
      ready = true;
      publish();
      requestStudyModeSync();
    });
  return loading;
}

// Read straight away, so the first screen that asks already knows.
void load();

function commit(next: StudyModeRecord) {
  if (next === record) return;
  touched = true;
  record = next;
  persist();
  publish();
  if (next.dirty) requestStudyModeSync(400);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  void load();
  return () => {
    listeners.delete(listener);
  };
}

const snapshot = () => current;

/* ------------------------------------------------------------------------- controls */

/** Turns Study Mode on, until the student ends it (`minutes` null) or for `minutes`. */
export function startStudyMode(minutes: number | null = null) {
  commit(startSession(record, Date.now(), minutes));
}

/** Opens social features for 5 or 10 minutes; they close again by themselves. */
export function takeStudyBreak(minutes: StudyBreakMinutes) {
  commit(startBreak(record, Date.now(), minutes));
}

/** Ends a break early. */
export function endStudyBreak() {
  commit(endBreak(record, Date.now()));
}

export function endStudyMode() {
  commit(endSession(record, Date.now()));
}

/** Hides "Study Mode ended". */
export function dismissStudyModeEnded() {
  const next = dismissNotice(record);
  if (next === record) return;
  record = next;
  persist();
  publish();
}

/** Whether campus social is paused right now, for code outside React. */
export function studyModeLockedNow(): boolean {
  return viewStudyMode(record, Date.now()).locked;
}

/** What Study Mode looks like now, for code outside React (the AI's context). */
export function studyModeNow(): StudyModeView & { ready: boolean } {
  return { ...viewStudyMode(record, Date.now()), ready };
}

/* ------------------------------------------------------------------------- React */

export type StudyMode = StudyModeView & {
  /** The phone's copy has been read: until then, don't decide. */
  ready: boolean;
  record: StudyModeRecord;
};

/**
 * Study Mode for a screen. It re-renders by itself when a break or session ends and when the app
 * comes back to the front. Pass `tickMs` to count down while a break or a timed session runs.
 */
export function useStudyMode(tickMs?: number): StudyMode {
  const snap = useSyncExternalStore(subscribe, snapshot, snapshot);
  const [clock, setClock] = useState(() => Date.now());
  // A change made just now counts from now, even if this screen's clock is older.
  const now = Math.max(clock, snap.at);
  const view = viewStudyMode(snap.record, now);
  const next = view.nextChangeAt;
  const counting = !!tickMs && (view.status === 'break' || (view.status === 'active' && view.sessionLeft !== null));

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') setClock(Date.now());
    });
    return () => sub.remove();
  }, []);

  useEffect(() => {
    if (next === null) return;
    const timer = setTimeout(() => setClock(Date.now()), Math.max(0, next - Date.now()) + 50);
    return () => clearTimeout(timer);
  }, [next]);

  useEffect(() => {
    if (!counting || !tickMs) return;
    const timer = setInterval(() => setClock(Date.now()), tickMs);
    return () => clearInterval(timer);
  }, [counting, tickMs]);

  return { ...view, ready: snap.ready, record: snap.record };
}

/* ------------------------------------------------------------------------- the account */

/** The server's clock minus the phone's, from the last answer. */
let offset = 0;
/** An answer has said what time the server has (until then `offset` is a guess of 0). */
let offsetKnown = false;
/** The account to save with (set by StudyModeRunner); null: phone only. */
let account: string | null = null;
/** The server hasn't got the Study Mode functions yet: phone only until the app restarts. */
let serverMissing = false;
let running: Promise<void> | null = null;
let again = false;
let pending: ReturnType<typeof setTimeout> | null = null;

/** Who to save Study Mode with. Called by StudyModeRunner when the sign-in changes. */
export function setStudyModeAccount(userId: string | null) {
  if (userId === account) return;
  account = userId;
  if (userId) requestStudyModeSync();
}

/** Saves or fetches Study Mode with the account, soon. Safe to call often. */
export function requestStudyModeSync(delayMs = 0) {
  if (!account || serverMissing || !ready) return;
  if (pending) clearTimeout(pending);
  pending = setTimeout(() => {
    pending = null;
    void syncStudyMode();
  }, delayMs);
}

/** Runs one sync now, or once more after the one already running. */
export function syncStudyMode(): Promise<void> {
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    try {
      do {
        again = false;
        await syncOnce();
      } while (again);
    } catch (error) {
      const kind = toSocialError(error).kind;
      if (kind === 'not_ready') serverMissing = true;
      // Offline, signed out or a server hiccup: the phone keeps it, and the next try sends it.
    } finally {
      running = null;
    }
  })();
  return running;
}

/** Learns the server's clock from an answer's server_now, timed from the middle of the request. */
function learnOffset(row: ServerStudyMode, started: number, finished: number) {
  const serverNow = row.server_now ? Date.parse(row.server_now) : NaN;
  if (!Number.isFinite(serverNow)) return;
  offset = serverNow - (started + finished) / 2;
  offsetKnown = true;
}

async function syncOnce() {
  const userId = account;
  const sb = getSupabase();
  if (!userId || !sb || serverMissing) return;
  const sent = record;
  // Saved with another account (someone else signed in on this phone): that student's Study
  // Mode isn't sent to this account; this account's own copy comes down instead.
  const otherAccount = sent.owner !== null && sent.owner !== userId;
  const push = sent.dirty && !otherAccount;
  if (push && !offsetKnown) {
    // The server's clock first, so the times sent mean the same moment there even if the
    // phone's clock is off (a break must not end early or late by the difference).
    const started = Date.now();
    const first = await sb.rpc('study_mode_get');
    if (first.error) throw first.error;
    learnOffset((first.data ?? {}) as ServerStudyMode, started, Date.now());
  }
  const started = Date.now();
  // A change made on this phone goes up; otherwise the account's copy comes down.
  const { data, error } = push ? await sb.rpc('study_mode_set', toServerArgs(sent, offset)) : await sb.rpc('study_mode_get');
  if (error) throw error;
  const row = (data ?? {}) as ServerStudyMode;
  learnOffset(row, started, Date.now());
  if (userId !== account) return;
  if (record !== sent) {
    // Changed again while this was on its way: send that too.
    if (record.dirty) again = true;
    return;
  }
  const theirs = fromServer(row, offset, sent, userId);
  if (push) {
    // What the server kept (it may have shortened a break, or kept a newer change from another phone).
    commitFromServer(theirs);
    return;
  }
  if (otherAccount || theirs.changedAt > sent.changedAt) commitFromServer(otherAccount && !row.changed_at ? { ...EMPTY_STUDY_MODE, owner: userId } : theirs);
  else if (sent.owner !== userId) commitFromServer({ ...sent, owner: userId });
}

function commitFromServer(next: StudyModeRecord) {
  record = next;
  persist();
  publish();
}

/** For tests: forget everything in memory. */
export function resetStudyModeForTests(next: StudyModeRecord = EMPTY_STUDY_MODE) {
  record = next;
  ready = true;
  touched = false;
  account = null;
  serverMissing = false;
  offset = 0;
  offsetKnown = false;
  running = null;
  again = false;
  if (pending) clearTimeout(pending);
  pending = null;
  publish();
}
