/**
 * The portal login vault: a student's matric or registration number and portal password,
 * kept in the phone's secure storage (the iOS Keychain, or Android's Keystore-encrypted
 * storage). It never leaves the phone: the app has no server, nothing is synced or backed
 * up, and the in-app browser only types it into pages on the school's own website.
 *
 * The web build has no secure storage, so the vault is off there.
 */
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import { formerSchoolIds } from '@/data/institutions';

export type PortalLogin = {
  /** Matric number, registration number, email or username: whatever the portal asks for. */
  username: string;
  password: string;
  /**
   * A sign-in page the school uses outside its own domain, which the student confirmed.
   * The login is only ever typed into the school's domain and this host.
   */
  extraHost?: string;
  savedAt: number;
};

export const VAULT_AVAILABLE = Platform.OS === 'ios' || Platform.OS === 'android';

// Readable only while the phone is unlocked, and never restored onto another phone from a backup.
const OPTIONS: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

/** Secure storage keys may only hold letters, digits, ".", "-" and "_"; school ids already do. */
const keyFor = (schoolId: string) => `portal-login.${schoolId.replace(/[^\w.-]/g, '_')}`;

export async function saveLogin(schoolId: string, login: PortalLogin) {
  if (!VAULT_AVAILABLE) throw new Error('Saved logins need the phone app.');
  await SecureStore.setItemAsync(keyFor(schoolId), JSON.stringify(login), OPTIONS);
}

export async function getLogin(schoolId: string): Promise<PortalLogin | null> {
  if (!VAULT_AVAILABLE) return null;
  for (const id of [schoolId, ...formerSchoolIds(schoolId)]) {
    try {
      const raw = await SecureStore.getItemAsync(keyFor(id), OPTIONS);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as Partial<PortalLogin>;
      if (typeof parsed.username === 'string' && typeof parsed.password === 'string') {
        return {
          username: parsed.username,
          password: parsed.password,
          extraHost: typeof parsed.extraHost === 'string' && parsed.extraHost ? parsed.extraHost : undefined,
          savedAt: typeof parsed.savedAt === 'number' ? parsed.savedAt : 0,
        };
      }
    } catch {
      // A value that can't be read (for example after the phone's lock settings changed) counts as none.
    }
  }
  return null;
}

export async function deleteLogin(schoolId: string) {
  if (!VAULT_AVAILABLE) return;
  for (const id of [schoolId, ...formerSchoolIds(schoolId)]) {
    await SecureStore.deleteItemAsync(keyFor(id), OPTIONS).catch(() => {});
  }
}

/** The host part of a typed address or host name: "https://Portal.School.edu/login" → "portal.school.edu". */
export function cleanHost(input: string) {
  const text = input.trim().toLowerCase();
  const host = /^(?:https?:\/\/)?([^/?#:\s]+)/.exec(text)?.[1] ?? '';
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host) ? host : '';
}
