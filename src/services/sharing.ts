/**
 * Sharing study material as files: question packs and storefront pages go out as small JSON
 * files through the phone's share sheet (WhatsApp, Telegram, Bluetooth, email, Drive), and
 * come back in through "Import a file". Nothing is uploaded to a server.
 */
import * as DocumentPicker from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';

export type ShareOutcome = 'shared' | 'downloaded' | 'unavailable' | 'failed';

/** A safe file name: "SchoolVault – PHY 101 notes" → "SchoolVault-PHY-101-notes.json". */
export function jsonFileName(name: string) {
  const base = name
    .normalize('NFKD')
    .replace(/[^\w.-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 60);
  return `${base || 'schoolvault'}.json`;
}

/** Saves `data` as a JSON file and opens the share sheet (on the web, downloads it). */
export async function shareJsonFile(name: string, data: unknown, dialogTitle: string): Promise<ShareOutcome> {
  const text = JSON.stringify(data);
  const fileName = jsonFileName(name);
  try {
    if (Platform.OS === 'web') {
      if (typeof document === 'undefined') return 'unavailable';
      const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      return 'downloaded';
    }
    if (!(await Sharing.isAvailableAsync())) return 'unavailable';
    const file = new File(Paths.cache, fileName);
    file.create({ overwrite: true });
    await file.write(text);
    await Sharing.shareAsync(file.uri, { mimeType: 'application/json', UTI: 'public.json', dialogTitle });
    return 'shared';
  } catch {
    return 'failed';
  }
}

/** A file the student picked: where it is on the phone (or, on the web, the file itself). */
export type PickedFile = { name: string; uri: string; mimeType?: string; size?: number; webFile?: Blob };

/** Files over this size are never an SchoolVault file, so they aren't read as text. */
const MAX_TEXT_FILE = 20 * 1024 * 1024;

/**
 * A file the student picks (a shared pack, page or campus map, or any other file): its name,
 * its text, and the file itself, so a file that isn't an SchoolVault file can go to the Study
 * Notebook. Null if they cancel. `text` is missing when the file couldn't be read as text.
 */
export async function pickTextFile(): Promise<{ name: string; text?: string; file: PickedFile } | null> {
  const result = await DocumentPicker.getDocumentAsync({ type: '*/*', copyToCacheDirectory: true, multiple: false });
  if (result.canceled || !result.assets?.length) return null;
  const asset = result.assets[0];
  const file: PickedFile = { name: asset.name, uri: asset.uri, mimeType: asset.mimeType ?? undefined, size: asset.size ?? undefined, webFile: asset.file };
  if ((asset.size ?? 0) > MAX_TEXT_FILE) return { name: asset.name, file };
  try {
    if (Platform.OS === 'web') {
      return { name: asset.name, text: asset.file ? await asset.file.text() : await (await fetch(asset.uri)).text(), file };
    }
    return { name: asset.name, text: await new File(asset.uri).text(), file };
  } catch {
    return { name: asset.name, file };
  }
}

/** True when a picked file is plainly not an SchoolVault file (a PDF, a picture, a Word file…). */
export function isOtherDocument(file: Pick<PickedFile, 'name' | 'mimeType'>) {
  if (/\.json$/i.test(file.name) || file.mimeType === 'application/json') return false;
  return /\.(pdf|docx?|pptx?|xlsx?|odt|odp|ods|epub|rtf|txt|md|markdown|csv|html?|jpe?g|png|webp|heic|heif)$/i.test(file.name) || /^(image\/|application\/pdf|text\/)/.test(file.mimeType ?? '');
}
