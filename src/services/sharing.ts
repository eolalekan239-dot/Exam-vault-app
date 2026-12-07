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

/** A safe file name: "ExamVault – PHY 101 notes" → "ExamVault-PHY-101-notes.json". */
export function jsonFileName(name: string) {
  const base = name
    .normalize('NFKD')
    .replace(/[^\w.-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 60);
  return `${base || 'examvault'}.json`;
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

/**
 * A file the student picks (a shared pack, page or campus map): its name and text, or null if
 * they cancel. `text` is missing when the file couldn't be read.
 */
export async function pickTextFile(): Promise<{ name: string; text?: string } | null> {
  const result = await DocumentPicker.getDocumentAsync({ type: ['application/json', 'text/plain', '*/*'], copyToCacheDirectory: true, multiple: false });
  if (result.canceled || !result.assets?.length) return null;
  const asset = result.assets[0];
  try {
    if (Platform.OS === 'web') {
      return { name: asset.name, text: asset.file ? await asset.file.text() : await (await fetch(asset.uri)).text() };
    }
    return { name: asset.name, text: await new File(asset.uri).text() };
  } catch {
    return { name: asset.name };
  }
}
