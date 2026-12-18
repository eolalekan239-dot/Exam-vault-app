/**
 * Paid question packs saved for offline practice, locked to the student who saved them.
 *
 *   - Kept only in the app's own private folder (Paths.document/protected-packs/<account>/), never
 *     in Downloads or any folder other apps or a file manager can read. There is no export or share
 *     for them.
 *   - Encrypted with AES-256-GCM. The key lives in the phone's secure storage (Keychain / Keystore),
 *     one per account, and the account id is sealed into every file, so a copied file can't be
 *     opened by another account or on another phone.
 *   - Opened only after checking the pass the phone last confirmed with the server: the right
 *     account, the Exam & CBT Pack (or the Complete Applicant Pass) still running, and a check in
 *     the last 30 days.
 *   - Deleted, with their key, when the student signs out.
 * Not on the web: a browser has no private, encrypted place to keep them.
 */
import { AESEncryptionKey, AESSealedData, aesDecryptAsync, aesEncryptAsync } from 'expo-crypto';
import { Directory, File, Paths } from 'expo-file-system';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

import { judgePass, readPassToken, type PassVerdict } from '@/services/passToken';
import type { BankQuestion } from '@/services/questionBank';

import type { DrillQuestion } from './bank';
import type { ApplicantExam } from './exams';

export type OfflinePack = {
  id: string;
  title: string;
  exam: ApplicantExam;
  subjects: string[];
  count: number;
  savedAt: number;
};

export class OfflineLocked extends Error {
  constructor(
    readonly reason: PassVerdict | 'damaged' | 'unsupported' | 'missing',
    message: string,
  ) {
    super(message);
    this.name = 'OfflineLocked';
  }
}

const PASS_KEY = 'aloc_full_access';
const MAX_PACKS = 40;

export function offlineSupported() {
  return Platform.OS !== 'web';
}

const safe = (value: string) => value.replace(/[^\w.-]/g, '_');
const keyName = (uid: string) => `sv-packkey-${safe(uid)}`;

function root() {
  return new Directory(Paths.document, 'protected-packs');
}

function folder(uid: string, create: boolean) {
  const dir = new Directory(root(), safe(uid));
  if (create && !dir.exists) dir.create({ intermediates: true, idempotent: true });
  return dir;
}

// ---------- UTF-8 without relying on TextDecoder (not every Hermes build has it) ----------

export function utf8Encode(text: string): Uint8Array {
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(text);
  const out: number[] = [];
  for (const char of text) {
    const c = char.codePointAt(0) ?? 0;
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return new Uint8Array(out);
}

export function utf8Decode(bytes: Uint8Array): string {
  if (typeof TextDecoder !== 'undefined') return new TextDecoder().decode(bytes);
  let out = '';
  let chunk: number[] = [];
  for (let i = 0; i < bytes.length; ) {
    const b = bytes[i];
    let c: number;
    if (b < 0x80) c = bytes[i++];
    else if (b < 0xe0) c = ((b & 31) << 6) | (bytes[i + 1] & 63);
    else if (b < 0xf0) c = ((b & 15) << 12) | ((bytes[i + 1] & 63) << 6) | (bytes[i + 2] & 63);
    else c = ((b & 7) << 18) | ((bytes[i + 1] & 63) << 12) | ((bytes[i + 2] & 63) << 6) | (bytes[i + 3] & 63);
    if (b >= 0x80) i += b < 0xe0 ? 2 : b < 0xf0 ? 3 : 4;
    chunk.push(c);
    if (chunk.length >= 4096) {
      out += String.fromCodePoint(...chunk);
      chunk = [];
    }
  }
  return out + String.fromCodePoint(...chunk);
}

// ---------- the account's key ----------

async function accountKey(uid: string, create: boolean): Promise<AESEncryptionKey | null> {
  const saved = await SecureStore.getItemAsync(keyName(uid)).catch(() => null);
  if (saved) return AESEncryptionKey.import(saved, 'hex');
  if (!create) return null;
  const key = await AESEncryptionKey.generate();
  await SecureStore.setItemAsync(keyName(uid), await key.encoded('hex'), { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
  return key;
}

/** What's sealed into each file besides the questions: whose it is and which pack. */
const sealedFor = (uid: string, id: string) => utf8Encode(`schoolvault-pack|${uid}|${id}`);

// ---------- the list of saved packs (titles only: no questions in it) ----------

function indexFile(uid: string, create: boolean) {
  return new File(folder(uid, create), 'index.json');
}

export async function listOfflinePacks(uid: string | null): Promise<OfflinePack[]> {
  if (!uid || !offlineSupported()) return [];
  try {
    const file = indexFile(uid, false);
    if (!file.exists) return [];
    const list = JSON.parse(await file.text()) as OfflinePack[];
    return Array.isArray(list) ? list.filter((p) => p && typeof p.id === 'string') : [];
  } catch {
    return [];
  }
}

async function writeIndex(uid: string, list: OfflinePack[]) {
  const file = indexFile(uid, true);
  if (!file.exists) file.create();
  await file.write(JSON.stringify(list));
}

function packFile(uid: string, id: string, create: boolean) {
  return new File(folder(uid, create), `${safe(id)}.pack`);
}

async function checkPass(uid: string) {
  const verdict = judgePass(await readPassToken(uid), uid, PASS_KEY);
  if (verdict === 'ok') return;
  const message: Record<PassVerdict, string> = {
    ok: '',
    no_pass: 'Offline packs need the Exam & CBT Pack or the Complete Applicant Pass.',
    expired: 'Your pass has ended. Renew it to open your offline packs again.',
    stale: 'Go online once so SchoolVault can check your pass, then your offline packs open again.',
    other_account: 'These packs belong to another account.',
  };
  throw new OfflineLocked(verdict, message[verdict]);
}

/**
 * Encrypts and saves a set for offline practice. Only for a pass holder; the caller checks the
 * pass first, and this checks the phone's confirmed copy of it again.
 */
export async function saveOfflinePack(
  uid: string,
  pack: { title: string; exam: ApplicantExam; questions: DrillQuestion[] },
): Promise<OfflinePack> {
  if (!offlineSupported()) throw new OfflineLocked('unsupported', 'Offline packs work in the app on a phone, not in a browser.');
  await checkPass(uid);
  const list = await listOfflinePacks(uid);
  if (list.length >= MAX_PACKS) throw new OfflineLocked('unsupported', `You can keep up to ${MAX_PACKS} offline packs. Remove one first.`);
  const id = `op-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const key = await accountKey(uid, true);
  if (!key) throw new OfflineLocked('damaged', "The phone's secure storage isn't available.");
  const body = utf8Encode(JSON.stringify({ v: 1, uid, id, questions: pack.questions }));
  const sealed = await aesEncryptAsync(body, key, { additionalData: sealedFor(uid, id) });
  const file = packFile(uid, id, true);
  if (!file.exists) file.create();
  await file.write(await sealed.combined());
  const meta: OfflinePack = {
    id,
    title: pack.title.slice(0, 80),
    exam: pack.exam,
    subjects: [...new Set(pack.questions.map((q) => q.question.subject))],
    count: pack.questions.length,
    savedAt: Date.now(),
  };
  await writeIndex(uid, [meta, ...list]);
  return meta;
}

/** Checks the pass, then decrypts an offline pack's questions. */
export async function openOfflinePack(uid: string, id: string): Promise<DrillQuestion[]> {
  if (!offlineSupported()) throw new OfflineLocked('unsupported', 'Offline packs work in the app on a phone.');
  await checkPass(uid);
  const file = packFile(uid, id, false);
  if (!file.exists) throw new OfflineLocked('missing', 'That pack is no longer on this phone.');
  const key = await accountKey(uid, false);
  if (!key) throw new OfflineLocked('damaged', "This pack can't be opened on this phone any more. Download it again.");
  try {
    const sealed = AESSealedData.fromCombined(await file.bytes());
    const plain = await aesDecryptAsync(sealed, key, { output: 'bytes', additionalData: sealedFor(uid, id) });
    const body = JSON.parse(utf8Decode(plain)) as { uid?: string; id?: string; questions?: DrillQuestion[] };
    if (body.uid !== uid || body.id !== id || !Array.isArray(body.questions)) throw new Error('mismatch');
    return body.questions.filter((q) => q && typeof q.hash === 'string' && isQuestion(q.question));
  } catch {
    throw new OfflineLocked('damaged', "This pack can't be opened. Remove it and save it again.");
  }
}

function isQuestion(q: BankQuestion | undefined): q is BankQuestion {
  return !!q && typeof q.q === 'string' && Array.isArray(q.o) && typeof q.k === 'number';
}

export async function deleteOfflinePack(uid: string, id: string) {
  const file = packFile(uid, id, false);
  if (file.exists) file.delete();
  const list = await listOfflinePacks(uid);
  await writeIndex(
    uid,
    list.filter((p) => p.id !== id),
  );
}

/**
 * Locks an account's offline packs for good on this phone: the files and their key are deleted.
 * Called when the student signs out, and for any other account's packs when someone signs in.
 */
export async function lockOfflinePacks(uid: string) {
  if (!offlineSupported()) return;
  try {
    const dir = folder(uid, false);
    if (dir.exists) dir.delete();
  } catch {
    // Already gone.
  }
  await SecureStore.deleteItemAsync(keyName(uid)).catch(() => {});
}

/**
 * Removes every other account's packs and their keys (normally already gone at sign-out; this
 * catches a sign-out the app didn't see, such as one while it was closed).
 */
export async function clearOtherAccounts(uid: string) {
  if (!offlineSupported()) return;
  try {
    const base = root();
    if (!base.exists) return;
    for (const entry of base.list()) {
      if (!(entry instanceof Directory) || entry.name === safe(uid)) continue;
      const name = entry.name;
      entry.delete();
      await SecureStore.deleteItemAsync(`sv-packkey-${name}`).catch(() => {});
    }
  } catch {
    // Nothing to clear.
  }
}
