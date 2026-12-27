/**
 * The share outbox: shares sent while offline (or whose sending failed) wait here, on the phone,
 * and go out when the phone is back online and signed in. Chats and the feed show them as
 * "Sending…" until they arrive. Saving a share and delivering it are both safe to repeat (the
 * share and each message keep the id they were given here), so a retry after a lost reply never
 * sends anything twice.
 *
 * Campus social had no queue that survives closing the app (messages are retried by hand), so
 * this is a new one, kept under its own storage key.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useSyncExternalStore } from 'react';

import { toSocialError } from '@/services/social/client';
import { deliverShare, newMessageId, saveShare, targetKey, type ShareTarget } from '@/services/share/api';
import { CHAT_MEDIA_PENDING, markChatMediaMissing } from '@/services/share/chat-media';
import { readShare, type Share } from '@/services/share/model';

const KEY = 'examvault.share.outbox.v1';
/** Tries before a problem that isn't the connection stops a share (the student can try again). */
const MAX_TRIES = 5;
/** How long a delivered share stays in the outbox's memory, until the chat has loaded it. */
const KEEP_DELIVERED_MS = 60_000;

export type OutboxDelivery = {
  target: ShareTarget;
  /** The message's (or post's) id, made once, so a retry finds it already sent. */
  messageId: string;
  sent?: boolean;
};

export type OutboxJob = {
  /** The share's id. */
  id: string;
  /** Who made it: another account signed in on the same phone never sends it. */
  userId: string;
  share: Share;
  caption: string;
  deliveries: OutboxDelivery[];
  /** The share itself is saved on the server. */
  saved?: boolean;
  tries: number;
  /** A problem trying again won't fix: the share waits until the student retries or removes it. */
  error?: string;
  createdAt: string;
};

/** A delivery the outbox finished, kept in memory for a minute. */
export type DeliveredShare = { job: OutboxJob; delivery: OutboxDelivery; at: number };

let jobs: OutboxJob[] = [];
let delivered: DeliveredShare[] = [];
let loading: Promise<void> | null = null;
let flushing: Promise<void> | null = null;
let again = false;
const listeners = new Set<() => void>();
const deliveredListeners = new Set<(item: DeliveredShare) => void>();

function emit() {
  for (const listener of listeners) listener();
}

function isTarget(value: unknown): value is ShareTarget {
  const t = (value ?? {}) as Record<string, unknown>;
  if (t.kind === 'feed') return typeof t.topic === 'string';
  return (t.kind === 'room' || t.kind === 'friend') && typeof t.id === 'string' && typeof t.name === 'string';
}

/** A job read back from the phone, checked: a damaged one is dropped. */
function readJob(raw: unknown): OutboxJob | null {
  const j = (raw ?? {}) as Record<string, unknown>;
  const share = readShare(j.share);
  if (!share || share === 'unsupported' || typeof j.userId !== 'string' || !Array.isArray(j.deliveries)) return null;
  const deliveries = j.deliveries
    .map((d) => (d ?? {}) as Record<string, unknown>)
    .filter((d) => isTarget(d.target) && typeof d.messageId === 'string')
    .map((d) => ({ target: d.target as ShareTarget, messageId: d.messageId as string, sent: d.sent === true || undefined }));
  if (!deliveries.length) return null;
  return {
    id: share.id,
    userId: j.userId,
    share,
    caption: typeof j.caption === 'string' ? j.caption.slice(0, 2000) : '',
    deliveries,
    saved: j.saved === true || undefined,
    tries: typeof j.tries === 'number' ? j.tries : 0,
    error: typeof j.error === 'string' ? j.error : undefined,
    createdAt: typeof j.createdAt === 'string' ? j.createdAt : new Date().toISOString(),
  };
}

function load(): Promise<void> {
  loading ??= AsyncStorage.getItem(KEY)
    .then((raw) => {
      const parsed = raw ? (JSON.parse(raw) as unknown) : [];
      const read = (Array.isArray(parsed) ? parsed : []).map(readJob).filter((j): j is OutboxJob => !!j);
      // Anything added before the phone's copy was read stays.
      const added = new Set(jobs.map((j) => j.id));
      jobs = [...read.filter((j) => !added.has(j.id)), ...jobs];
      emit();
    })
    .catch(() => {});
  return loading;
}

function persist() {
  AsyncStorage.setItem(KEY, JSON.stringify(jobs)).catch(() => {
    // Storage full: the share still sends while the app stays open.
  });
}

function update(id: string, change: Partial<OutboxJob> | ((job: OutboxJob) => OutboxJob | null)) {
  jobs = jobs.flatMap((job) => {
    if (job.id !== id) return [job];
    const next = typeof change === 'function' ? change(job) : { ...job, ...change };
    return next ? [next] : [];
  });
  persist();
  emit();
}

/** Queues a share for the given chats and the feed, then tries to send it straight away. */
export async function enqueueShare(input: { userId: string; share: Share; targets: ShareTarget[]; caption: string; saved?: boolean }): Promise<OutboxJob> {
  await load();
  const seen = new Set<string>();
  const deliveries = input.targets
    .filter((t) => {
      const key = targetKey(t);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map((target) => ({ target, messageId: newMessageId() }));
  const job: OutboxJob = {
    id: input.share.id,
    userId: input.userId,
    share: input.share,
    caption: input.caption.trim().slice(0, 2000),
    deliveries,
    saved: input.saved || undefined,
    tries: 0,
    createdAt: new Date().toISOString(),
  };
  jobs = [...jobs.filter((j) => j.id !== job.id), job];
  persist();
  emit();
  void flushOutbox(input.userId);
  return job;
}

/** Sends everything waiting for this student. Safe to call often: one run at a time. */
export function flushOutbox(userId: string): Promise<void> {
  if (flushing) {
    // A share added while a run is going goes out in one more run straight after it.
    again = true;
    return flushing;
  }
  flushing = (async () => {
    await load();
    do {
      again = false;
      for (const job of jobs.filter((j) => j.userId === userId && !j.error)) {
        const outcome = await send(job);
        // Offline or signed out: the rest would fail the same way. One held by Study Mode
        // waits, and the next still goes (a live location is allowed).
        if (outcome === 'stop') break;
      }
    } while (again);
  })().finally(() => {
    flushing = null;
  });
  return flushing;
}

/** Whether this student has shares still waiting to be tried. */
export function hasWaiting(userId: string) {
  return jobs.some((j) => j.userId === userId && !j.error);
}

async function send(job: OutboxJob): Promise<'sent' | 'stop' | 'held' | 'failed'> {
  let current = job;
  try {
    if (!current.saved) {
      await saveShare(current.share);
      update(current.id, { saved: true });
      current = { ...current, saved: true };
    }
    for (const delivery of current.deliveries) {
      if (delivery.sent) continue;
      await deliverShare(current.share, delivery.target, current.caption, delivery.messageId);
      update(current.id, (j) => ({ ...j, deliveries: j.deliveries.map((d) => (d.messageId === delivery.messageId ? { ...d, sent: true } : d)) }));
      const item = { job: current, delivery: { ...delivery, sent: true }, at: Date.now() };
      delivered = [...delivered.filter((d) => Date.now() - d.at < KEEP_DELIVERED_MS), item];
      for (const listener of deliveredListeners) listener(item);
    }
    update(current.id, () => null);
    return 'sent';
  } catch (error) {
    const problem = toSocialError(error);
    // Offline or signed out: it waits, and goes when that changes.
    if (problem.kind === 'offline' || problem.kind === 'signed_out' || problem.kind === 'not_configured') return 'stop';
    // Study Mode: it waits (not a failure) and goes on a break or when Study Mode ends.
    if (problem.kind === 'study_mode') return 'held';
    if (problem.kind === 'rate_limited') {
      update(current.id, (j) => ({ ...j, tries: j.tries + 1 }));
      return 'stop';
    }
    const tries = current.tries + 1;
    const lasting = problem.kind !== 'unknown' || tries >= MAX_TRIES;
    // A photo, video or link card the server can't take until its chat media update: said
    // plainly, and the Share sheet stops offering chats for them.
    const pending = problem.kind === 'not_ready' ? CHAT_MEDIA_PENDING[current.share.type] : undefined;
    if (pending) markChatMediaMissing();
    update(current.id, (j) => ({ ...j, tries, error: lasting ? (pending ?? problem.message) : undefined }));
    return 'failed';
  }
}

/** Tries a stopped share again. */
export function retryShare(id: string) {
  const job = jobs.find((j) => j.id === id);
  if (!job) return;
  update(id, { error: undefined, tries: 0 });
  void flushOutbox(job.userId);
}

/** Drops a waiting share (what was already delivered stays delivered). */
export function removeShare(id: string) {
  update(id, () => null);
}

/**
 * Tells open chats about a share delivered without the outbox (a live location, which is sent
 * at once or not at all), so it shows straight away like any other.
 */
export function announceDelivered(job: OutboxJob, delivery: OutboxDelivery) {
  const item = { job, delivery: { ...delivery, sent: true }, at: Date.now() };
  delivered = [...delivered.filter((d) => Date.now() - d.at < KEEP_DELIVERED_MS), item];
  for (const listener of deliveredListeners) listener(item);
}

/** Calls back whenever a share reaches a chat or the feed, so an open list can load it. */
export function onShareDelivered(listener: (item: DeliveredShare) => void): () => void {
  deliveredListeners.add(listener);
  return () => {
    deliveredListeners.delete(listener);
  };
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  void load();
  return () => {
    listeners.delete(listener);
  };
}

const snapshot = () => jobs;

/** Everything waiting to be sent, for every account on this phone (filter by userId). */
export function useOutbox(): OutboxJob[] {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

/** One chat's (or the feed's) waiting shares, oldest first. */
export function pendingFor(all: OutboxJob[], userId: string | null, target: ShareTarget | 'feed') {
  if (!userId) return [];
  const key = target === 'feed' ? 'feed' : targetKey(target);
  return all
    .filter((job) => job.userId === userId)
    .flatMap((job) => job.deliveries.filter((d) => !d.sent && targetKey(d.target) === key).map((delivery) => ({ job, delivery })));
}

/** Shares this student delivered in the last minute (shown until the chat reloads them). */
export function recentlyDelivered(userId: string | null, key: string) {
  const now = Date.now();
  return delivered.filter((d) => d.job.userId === userId && targetKey(d.delivery.target) === key && now - d.at < KEEP_DELIVERED_MS);
}
