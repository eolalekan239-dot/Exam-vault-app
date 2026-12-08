import AsyncStorage from '@react-native-async-storage/async-storage';
import { Directory, File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';

/**
 * Where the Study Notebook keeps its texts: in files on Android and iOS, where a textbook's
 * worth of text is fine, and in the browser's storage on the web. The app's data keeps only a
 * short description of each one, so it stays quick to save.
 *
 * Originals (a picture, a scanned PDF) are kept too, so AI can read them later. On the web they
 * are kept only until the page closes: the browser's storage is too small for them.
 */
const useFiles = Platform.OS !== 'web';
const webOriginals = new Map<string, string>();

export type TextKind = 'source' | 'output';

function folder() {
  const dir = new Directory(Paths.document, 'notebook');
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  return dir;
}

const safe = (id: string) => id.replace(/[^\w.-]/g, '_');
const textFile = (kind: TextKind, id: string) => new File(folder(), `${kind}-${safe(id)}.txt`);
const originalFile = (id: string) => new File(folder(), `original-${safe(id)}`);
const webKey = (kind: TextKind, id: string) => `examvault:notebook:${kind}:${id}`;

export async function saveText(kind: TextKind, id: string, text: string) {
  if (useFiles) {
    const file = textFile(kind, id);
    if (!file.exists) file.create();
    await file.write(text);
  } else {
    await AsyncStorage.setItem(webKey(kind, id), text);
  }
}

/** The saved text, or null when there is none. */
export async function loadText(kind: TextKind, id: string): Promise<string | null> {
  try {
    if (useFiles) {
      const file = textFile(kind, id);
      return file.exists ? await file.text() : null;
    }
    return await AsyncStorage.getItem(webKey(kind, id));
  } catch {
    return null;
  }
}

export async function deleteText(kind: TextKind, id: string) {
  try {
    if (useFiles) {
      const file = textFile(kind, id);
      if (file.exists) file.delete();
    } else {
      await AsyncStorage.removeItem(webKey(kind, id));
    }
  } catch {
    // Already gone.
  }
}

/** Keeps a copy of a file for AI to read: from its uri or bytes on the phone, or as base64 on the web. */
export async function keepOriginal(id: string, from: { uri?: string; base64?: string; bytes?: Uint8Array }): Promise<boolean> {
  try {
    if (!useFiles) {
      if (!from.base64) return false;
      webOriginals.set(id, from.base64);
      return true;
    }
    const target = originalFile(id);
    if (target.exists) target.delete();
    if (from.uri) {
      await new File(from.uri).copy(target);
      return true;
    }
    if (from.bytes) {
      target.create();
      await target.write(from.bytes);
      return true;
    }
    if (from.base64) {
      target.create();
      await target.write(from.base64, { encoding: 'base64' });
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/** The kept original as base64, for AI to read; null when it isn't on this device. */
export async function loadOriginalBase64(id: string): Promise<string | null> {
  try {
    if (!useFiles) return webOriginals.get(id) ?? null;
    const file = originalFile(id);
    return file.exists ? await file.base64() : null;
  } catch {
    return null;
  }
}

export async function deleteOriginal(id: string) {
  webOriginals.delete(id);
  if (!useFiles) return;
  try {
    const file = originalFile(id);
    if (file.exists) file.delete();
  } catch {
    // Already gone.
  }
}

/** Removes everything saved for a source. */
export async function deleteSourceFiles(id: string) {
  await deleteText('source', id);
  await deleteOriginal(id);
}
