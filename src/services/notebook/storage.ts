import AsyncStorage from '@react-native-async-storage/async-storage';
import { Directory, File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';

/**
 * Where the Study Notebook keeps its texts: in files on Android and iOS, where a textbook's
 * worth of text is fine, and in the browser's storage on the web. The app's data keeps only a
 * short description of each one, so it stays quick to save.
 *
 * Originals (a photo, a video, a scanned PDF) are kept too, so the student can see them and AI
 * can read them later. On the web they are kept only until the page closes: the browser's
 * storage is too small for them.
 */
const useFiles = Platform.OS !== 'web';
/** On the web: a picture's base64, or a video's Blob with a URL to play it from. */
type WebOriginal = { base64?: string; blob?: Blob; url?: string };
const webOriginals = new Map<string, WebOriginal>();

export type TextKind = 'source' | 'output';

function folder() {
  const dir = new Directory(Paths.document, 'notebook');
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  return dir;
}

const safe = (id: string) => id.replace(/[^\w.-]/g, '_');
const textFile = (kind: TextKind, id: string) => new File(folder(), `${kind}-${safe(id)}.txt`);
/** A video keeps its extension (`ext`): players need it to know the file's type. */
const originalFile = (id: string, ext?: string) => new File(folder(), `original-${safe(id)}${ext ? `.${safe(ext)}` : ''}`);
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

/**
 * Keeps a copy of a file for AI to read and the student to see: from its uri or bytes on the
 * phone, or as base64 or a Blob on the web. `move` moves a picked file (a big video) instead of
 * copying it: the picker already made it a copy in the app's cache.
 */
export async function keepOriginal(
  id: string,
  from: { uri?: string; base64?: string; bytes?: Uint8Array; blob?: Blob; move?: boolean },
  ext?: string,
): Promise<boolean> {
  try {
    if (!useFiles) {
      if (from.blob) {
        webOriginals.set(id, { blob: from.blob, url: URL.createObjectURL(from.blob) });
        return true;
      }
      if (!from.base64) return false;
      webOriginals.set(id, { base64: from.base64 });
      return true;
    }
    const target = originalFile(id, ext);
    if (target.exists) target.delete();
    if (from.uri) {
      const picked = new File(from.uri);
      if (from.move) {
        try {
          await picked.move(target);
          return true;
        } catch {
          // On another volume: copy it instead.
        }
      }
      await picked.copy(target);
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

/** Where a kept original shows or plays from: its file on the phone, or a URL that lasts as long as the page on the web. */
export function originalUri(id: string, ext?: string, mimeType?: string): string | null {
  if (!useFiles) {
    const kept = webOriginals.get(id);
    if (kept?.url) return kept.url;
    return kept?.base64 && mimeType ? `data:${mimeType};base64,${kept.base64}` : null;
  }
  try {
    const file = originalFile(id, ext);
    return file.exists ? file.uri : null;
  } catch {
    return null;
  }
}

/** The kept original as a file on the phone, to upload it; null on the web or when it's gone. */
export function originalOnPhone(id: string, ext?: string): File | null {
  if (!useFiles) return null;
  try {
    const file = originalFile(id, ext);
    return file.exists ? file : null;
  } catch {
    return null;
  }
}

/** The kept original as base64, for AI to read; null when it isn't on this device. */
export async function loadOriginalBase64(id: string, ext?: string): Promise<string | null> {
  try {
    if (!useFiles) {
      const kept = webOriginals.get(id);
      if (kept?.base64) return kept.base64;
      return kept?.blob ? await blobBase64(kept.blob) : null;
    }
    const file = originalFile(id, ext);
    return file.exists ? await file.base64() : null;
  } catch {
    return null;
  }
}

async function blobBase64(blob: Blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return globalThis.btoa(binary);
}

export async function deleteOriginal(id: string, ext?: string) {
  const kept = webOriginals.get(id);
  if (kept?.url) URL.revokeObjectURL(kept.url);
  webOriginals.delete(id);
  if (!useFiles) return;
  try {
    const file = originalFile(id, ext);
    if (file.exists) file.delete();
  } catch {
    // Already gone.
  }
}

/** Removes everything saved for a source. */
export async function deleteSourceFiles(id: string, ext?: string) {
  await deleteText('source', id);
  await deleteOriginal(id, ext);
}
