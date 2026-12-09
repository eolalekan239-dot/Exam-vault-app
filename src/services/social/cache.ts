/**
 * The last campus data loaded, kept on the phone so the feed, rooms, links, notifications
 * and profiles still show offline. Each entry remembers when it was saved; a failed save
 * or read is ignored, since the server always has the real copy.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

const PREFIX = 'examvault.social.v1.';

type Entry<T> = { at: number; value: T };

export async function readCache<T>(key: string): Promise<Entry<T> | null> {
  try {
    const raw = await AsyncStorage.getItem(PREFIX + key);
    if (!raw) return null;
    const entry = JSON.parse(raw) as Entry<T>;
    return entry && typeof entry.at === 'number' ? entry : null;
  } catch {
    return null;
  }
}

export async function writeCache<T>(key: string, value: T): Promise<void> {
  try {
    await AsyncStorage.setItem(PREFIX + key, JSON.stringify({ at: Date.now(), value } satisfies Entry<T>));
  } catch {
    // Storage full or unavailable: the next load from the server fills it again.
  }
}

/** Clears everything campus social saved (on sign-out, so the next student starts clean). */
export async function clearSocialCache(): Promise<void> {
  try {
    const keys = (await AsyncStorage.getAllKeys()).filter((k) => k.startsWith(PREFIX));
    if (keys.length) await AsyncStorage.multiRemove(keys);
  } catch {
    // Nothing to clear.
  }
}
