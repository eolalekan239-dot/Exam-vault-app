/**
 * The student's passes (user_entitlements): which they hold and until when. One store for the whole
 * app, filled when the student signs in, updated live when a payment or a redeemed code adds one,
 * and kept on the phone (passToken.ts) so offline packs can still be checked without a connection.
 *
 *   const { has } = useEntitlements();
 *   has('aloc_full_access')   // true with the Exam & CBT Pack or the Complete Applicant Pass
 */
import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js';
import { useSyncExternalStore } from 'react';

import { covers, readPassToken, writePassToken } from '@/services/passToken';
import { getSupabase, toSocialError } from '@/services/social/client';

export type EntitlementKey = 'applicant_all_access' | 'aloc_full_access' | 'mistake_de_bundle';

export const ENTITLEMENT_LABEL: Record<EntitlementKey, string> = {
  applicant_all_access: 'Complete Applicant Pass',
  aloc_full_access: 'Exam & CBT Pack',
  mistake_de_bundle: 'Mistake Vault & Direct Entry Points Pack',
};

type State = {
  uid: string | null;
  status: 'idle' | 'loading' | 'ready' | 'error';
  /** Pass key → when it ends (ms), or null for no end date. */
  keys: Record<string, number | null>;
  /** Read from the phone's last confirmed copy, because the server couldn't be reached. */
  offline: boolean;
  checkedAt: number | null;
};

const EMPTY: State = { uid: null, status: 'idle', keys: {}, offline: false, checkedAt: null };
let state: State = EMPTY;
const listeners = new Set<() => void>();

function set(next: State) {
  state = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Whether the signed-in student holds a pass now (the Complete Applicant Pass covers the other two). */
export function hasEntitlement(key: EntitlementKey, now = Date.now()) {
  return covers(state.keys, key, now);
}

let generation = 0;

/** Reads the student's passes from the server (or, offline, from the phone's last confirmed copy). */
export async function refreshEntitlements(): Promise<void> {
  const uid = state.uid;
  const sb = getSupabase();
  if (!uid || !sb) return;
  const mine = ++generation;
  if (state.status !== 'ready') set({ ...state, status: 'loading' });
  try {
    const { data, error } = await sb.from('user_entitlements').select('entitlement_key, expires_at, active').eq('user_id', uid);
    if (error) throw error;
    if (mine !== generation || state.uid !== uid) return;
    const keys: Record<string, number | null> = {};
    for (const row of (data ?? []) as { entitlement_key: string; expires_at: string | null; active: boolean | null }[]) {
      if (row.active === false || typeof row.entitlement_key !== 'string') continue;
      const ends = row.expires_at ? Date.parse(row.expires_at) : null;
      const before = keys[row.entitlement_key];
      // Two rows for one pass: keep the later end date (no end date wins).
      keys[row.entitlement_key] = before === null || ends === null ? null : Math.max(before ?? 0, ends);
    }
    const checkedAt = Date.now();
    set({ uid, status: 'ready', keys, offline: false, checkedAt });
    await writePassToken({ uid, keys, checkedAt });
  } catch (error) {
    if (mine !== generation || state.uid !== uid) return;
    const kind = toSocialError(error).kind;
    const saved = await readPassToken(uid);
    if (saved) set({ uid, status: 'ready', keys: saved.keys, offline: true, checkedAt: saved.checkedAt });
    else set({ ...state, status: kind === 'not_ready' ? 'ready' : 'error', offline: kind === 'offline' });
  }
}

let channel: RealtimeChannel | null = null;
let channelClient: SupabaseClient | null = null;
let channels = 0;

function stopLive() {
  if (channelClient && channel) channelClient.removeChannel(channel).catch(() => {});
  channel = null;
  channelClient = null;
}

/** Follows a new signed-in account (or none): loads its passes and listens for new ones. */
export function setEntitlementsUser(uid: string | null) {
  if (uid === state.uid) return;
  generation++;
  stopLive();
  set(uid ? { ...EMPTY, uid, status: 'loading' } : EMPTY);
  if (!uid) return;
  void refreshEntitlements();
  const sb = getSupabase();
  if (!sb) return;
  try {
    channelClient = sb;
    channel = sb
      .channel(`entitlements:${uid}:${++channels}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'user_entitlements', filter: `user_id=eq.${uid}` }, () => void refreshEntitlements())
      .subscribe();
  } catch {
    // Without Realtime, passes still load when the app opens and after each purchase.
  }
}

export function useEntitlements() {
  const current = useSyncExternalStore(subscribe, () => state, () => state);
  return {
    uid: current.uid,
    status: current.status,
    offline: current.offline,
    loading: current.status === 'loading',
    has: (key: EntitlementKey) => covers(current.keys, key),
    /** When a pass ends: a time in ms, null for no end date, undefined when not held. */
    endsAt: (key: EntitlementKey): number | null | undefined => (key in current.keys ? current.keys[key] : undefined),
    held: Object.keys(current.keys).filter((k) => covers(current.keys, k)) as EntitlementKey[],
    refresh: refreshEntitlements,
  };
}
