/**
 * The passes the phone last confirmed with the server, kept in secure storage under the student's
 * account: which passes, until when, and when they were checked. Offline question packs are
 * opened only when this says the student still holds the right pass, the check is recent, and it
 * belongs to the account that's signed in.
 */
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

export type PassToken = {
  uid: string;
  /** Pass key → when it ends (ms), or null for no end date. */
  keys: Record<string, number | null>;
  checkedAt: number;
};

/** How long a pass check is trusted without going online again. */
export const PASS_CHECK_MAX_AGE_MS = 30 * 24 * 3600 * 1000;

const tokenKey = (uid: string) => `sv-pass-${uid.replace(/[^\w.-]/g, '_')}`;

/** The Complete Applicant Pass includes the Exam & CBT Pack and the Mistake Vault & Direct Entry Points Pack. */
export const INCLUDED_IN: Record<string, string[]> = {
  aloc_full_access: ['applicant_all_access'],
  mistake_de_bundle: ['applicant_all_access'],
};

/** Whether a set of passes covers `key` at `now`. */
export function covers(keys: Record<string, number | null>, key: string, now = Date.now()): boolean {
  const valid = (k: string) => k in keys && (keys[k] === null || (keys[k] as number) > now);
  return valid(key) || (INCLUDED_IN[key] ?? []).some(valid);
}

export async function writePassToken(token: PassToken) {
  if (Platform.OS === 'web') return;
  await SecureStore.setItemAsync(tokenKey(token.uid), JSON.stringify(token), { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY }).catch(() => {});
}

export async function readPassToken(uid: string): Promise<PassToken | null> {
  if (Platform.OS === 'web') return null;
  try {
    const raw = await SecureStore.getItemAsync(tokenKey(uid));
    if (!raw) return null;
    const token = JSON.parse(raw) as PassToken;
    if (token?.uid !== uid || typeof token.checkedAt !== 'number' || !token.keys || typeof token.keys !== 'object') return null;
    return token;
  } catch {
    return null;
  }
}

export async function clearPassToken(uid: string) {
  if (Platform.OS === 'web') return;
  await SecureStore.deleteItemAsync(tokenKey(uid)).catch(() => {});
}

export type PassVerdict = 'ok' | 'no_pass' | 'expired' | 'stale' | 'other_account';

/** Whether an offline pack may be opened now by `uid`, from the pass the phone last confirmed. */
export function judgePass(token: PassToken | null, uid: string, key: string, now = Date.now()): PassVerdict {
  if (!token) return 'no_pass';
  if (token.uid !== uid) return 'other_account';
  if (now - token.checkedAt > PASS_CHECK_MAX_AGE_MS || token.checkedAt > now + 24 * 3600 * 1000) return 'stale';
  if (covers(token.keys, key, now)) return 'ok';
  const held = [key, ...(INCLUDED_IN[key] ?? [])].some((k) => k in token.keys);
  return held ? 'expired' : 'no_pass';
}
