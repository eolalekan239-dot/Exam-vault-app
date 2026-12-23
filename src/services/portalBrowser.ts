/**
 * The portal browser's own things, kept on this phone only: bookmarks, recent pages, the sites
 * shown as desktop sites, and files saved from school portals (course forms, receipts, result
 * slips) with their list. None of it is sent anywhere.
 *
 * Clearing browsing data here touches only what the in-app browser keeps for websites. The
 * SchoolVault account (its own storage), saved portal logins (the phone's secure storage),
 * bookmarks and saved files stay.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Directory, File, Paths } from 'expo-file-system';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { useEffect, useSyncExternalStore } from 'react';
import { Networking, Platform } from 'react-native';

import { hostOf } from '@/utils/portal';
import {
  cleanBrowsingUrl,
  cleanMime,
  diskFileName,
  fileNameFromDisposition,
  fileNameFromUrl,
  isFileUrl,
  DEFAULT_SITE_RULES,
  MAX_FILE_BYTES,
  mimeForName,
  nameWithExtension,
  siteOf,
  type SiteRule,
  type SiteRules,
} from '@/utils/portalBridge';

const KEYS = {
  bookmarks: 'schoolvault:portal-browser:bookmarks:v1',
  history: 'schoolvault:portal-browser:history:v1',
  files: 'schoolvault:portal-browser:downloads:v1',
  desktop: 'schoolvault:portal-browser:desktop-sites:v1',
  sites: 'schoolvault:portal-browser:sites:v1',
} as const;

const MAX_BOOKMARKS = 100;
const MAX_HISTORY = 200;
const MAX_FILES = 300;
const MAX_DESKTOP_SITES = 200;
const MAX_SITE_SETTINGS = 200;
/** Saved files live here, inside the app, until the student deletes them. */
const FOLDER = 'portal-downloads';

/** Names a bookmark can take with one tap. */
export const QUICK_BOOKMARK_NAMES = ['Course reg', 'Results', 'Hostel', 'School fees', 'Timetable'] as const;

export type Bookmark = {
  id: string;
  title: string;
  url: string;
  addedAt: number;
  /** Shown as a shortcut on School Hub (⋮ → Add to School Hub). */
  hub?: boolean;
};
export type Visit = { id: string; title: string; url: string; at: number };
export type SavedFile = {
  id: string;
  /** The name shown in the list, like "Course Registration Form.pdf". */
  name: string;
  uri: string;
  mime: string;
  size: number;
  /** The page or file address it came from (without session or password parts). */
  from: string;
  savedAt: number;
};

type BrowserData = {
  loaded: boolean;
  bookmarks: Bookmark[];
  history: Visit[];
  files: SavedFile[];
  desktop: string[];
  /** Sites with their own settings (camera, location, files, pop-ups), keyed like `siteOf`. */
  sites: Record<string, SiteRules>;
};

let data: BrowserData = { loaded: false, bookmarks: [], history: [], files: [], desktop: [], sites: {} };
const listeners = new Set<() => void>();
let loading: Promise<void> | null = null;

function update(next: Partial<BrowserData>) {
  data = { ...data, ...next };
  for (const listener of listeners) listener();
}

const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
const text = (value: unknown, max: number) => (typeof value === 'string' ? value.slice(0, max) : '');
const time = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : 0);

const RULES = new Set<string>(['ask', 'allow', 'block']);
const ON_OFF = new Set<string>(['allow', 'block']);

function rulesOf(value: unknown): SiteRules | null {
  if (!value || typeof value !== 'object') return null;
  const r = value as Record<string, unknown>;
  const pick = <T extends string>(v: unknown, allowed: Set<string>, fallback: T): T => (typeof v === 'string' && allowed.has(v) ? (v as T) : fallback);
  return {
    camera: pick(r.camera, RULES, DEFAULT_SITE_RULES.camera),
    location: pick(r.location, RULES, DEFAULT_SITE_RULES.location),
    files: pick(r.files, ON_OFF, DEFAULT_SITE_RULES.files),
    popups: pick(r.popups, ON_OFF, DEFAULT_SITE_RULES.popups),
  };
}

async function readSites(): Promise<Record<string, SiteRules>> {
  try {
    const raw = await AsyncStorage.getItem(KEYS.sites);
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    const out: Record<string, SiteRules> = {};
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return out;
    for (const [site, value] of Object.entries(parsed as Record<string, unknown>).slice(0, MAX_SITE_SETTINGS)) {
      const rules = rulesOf(value);
      if (rules && site.length < 120 && /^[a-z0-9.-]+$/.test(site)) out[site] = rules;
    }
    return out;
  } catch {
    return {};
  }
}

async function readList(key: string): Promise<Record<string, unknown>[]> {
  try {
    const raw = await AsyncStorage.getItem(key);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((item): item is Record<string, unknown> => !!item && typeof item === 'object') : [];
  } catch {
    return [];
  }
}

function save(key: string, value: unknown) {
  AsyncStorage.setItem(key, JSON.stringify(value)).catch(() => {});
}

function fileExists(uri: string) {
  try {
    return new File(uri).exists;
  } catch {
    return false;
  }
}

/** Reads everything once; every change waits for this, so nothing stored is overwritten by an empty list. */
export function loadPortalBrowser() {
  loading ??= (async () => {
    const [bookmarks, history, files, desktop, sites] = await Promise.all([
      readList(KEYS.bookmarks),
      readList(KEYS.history),
      Platform.OS === 'web' ? Promise.resolve([]) : readList(KEYS.files),
      AsyncStorage.getItem(KEYS.desktop)
        .then((raw) => {
          const parsed: unknown = raw ? JSON.parse(raw) : [];
          return Array.isArray(parsed) ? parsed.filter((site): site is string => typeof site === 'string' && site.length < 120) : [];
        })
        .catch(() => [] as string[]),
      readSites(),
    ]);
    const kept = files
      .map((f) => ({
        id: text(f.id, 40),
        name: text(f.name, 140),
        uri: text(f.uri, 2000),
        mime: text(f.mime, 120),
        size: time(f.size),
        from: text(f.from, 4000),
        savedAt: time(f.savedAt),
      }))
      .filter((f) => f.id && f.uri.startsWith('file:') && fileExists(f.uri));
    update({
      loaded: true,
      bookmarks: bookmarks
        .map((b) => ({ id: text(b.id, 40), title: text(b.title, 140), url: text(b.url, 4000), addedAt: time(b.addedAt), ...(b.hub === true ? { hub: true } : {}) }))
        .filter((b) => b.id && /^https?:\/\//i.test(b.url)),
      history: history
        .map((v) => ({ id: text(v.id, 40), title: text(v.title, 140), url: text(v.url, 4000), at: time(v.at) }))
        .filter((v) => v.id && /^https?:\/\//i.test(v.url)),
      files: kept,
      desktop,
      sites,
    });
    if (kept.length !== files.length) save(KEYS.files, kept);
  })();
  return loading;
}

const ready = () => loadPortalBrowser();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Bookmarks, history, saved files and desktop sites, kept current. */
export function usePortalBrowserData() {
  useEffect(() => {
    void loadPortalBrowser();
  }, []);
  return useSyncExternalStore(subscribe, () => data, () => data);
}

/* ------------------------------------------------------------------ bookmarks */

/** The bookmark for this page, if there is one. */
export function bookmarkFor(url: string, list: Bookmark[] = data.bookmarks) {
  const clean = cleanBrowsingUrl(url);
  return clean ? list.find((b) => b.url === clean) : undefined;
}

/** Bookmarks a page, or renames its bookmark. Returns null for pages that can't be bookmarked. */
export async function saveBookmark(url: string, title: string): Promise<Bookmark | null> {
  const clean = cleanBrowsingUrl(url);
  if (!clean) return null;
  await ready();
  const name = title.trim().slice(0, 80) || hostOf(clean);
  const existing = bookmarkFor(clean);
  const bookmark: Bookmark = existing ? { ...existing, title: name } : { id: newId(), title: name, url: clean, addedAt: Date.now() };
  const bookmarks = [bookmark, ...data.bookmarks.filter((b) => b.id !== bookmark.id)].slice(0, MAX_BOOKMARKS);
  update({ bookmarks });
  save(KEYS.bookmarks, bookmarks);
  return bookmark;
}

export async function removeBookmark(id: string) {
  await ready();
  const bookmarks = data.bookmarks.filter((b) => b.id !== id);
  update({ bookmarks });
  save(KEYS.bookmarks, bookmarks);
}

/** Renames a bookmark and sets whether it shows on School Hub. */
export async function editBookmark(id: string, change: { title?: string; hub?: boolean }) {
  await ready();
  const bookmarks = data.bookmarks.map((b) => {
    if (b.id !== id) return b;
    const title = change.title === undefined ? b.title : change.title.trim().slice(0, 80) || b.title;
    const hub = change.hub === undefined ? b.hub : change.hub;
    const { hub: _old, ...rest } = b;
    return hub ? { ...rest, title, hub: true } : { ...rest, title };
  });
  update({ bookmarks });
  save(KEYS.bookmarks, bookmarks);
}

/**
 * ⋮ → Add to School Hub: bookmarks the page (if it isn't yet) and shows it as a shortcut on
 * School Hub. Returns null for pages that can't be bookmarked.
 */
export async function addToSchoolHub(url: string, title: string): Promise<Bookmark | null> {
  const clean = cleanBrowsingUrl(url);
  if (!clean) return null;
  await ready();
  const existing = bookmarkFor(clean);
  const saved = existing ?? (await saveBookmark(clean, title));
  if (!saved) return null;
  await editBookmark(saved.id, { hub: true });
  return data.bookmarks.find((b) => b.id === saved.id) ?? null;
}

/** The School Hub shortcuts, newest first. */
export function hubShortcuts(list: Bookmark[] = data.bookmarks) {
  return list.filter((b) => b.hub);
}

/* ------------------------------------------------------------------ history */

/** Adds a page to recent pages (the newest first, each address once). */
export async function recordVisit(url: string, title: string) {
  const clean = cleanBrowsingUrl(url);
  if (!clean) return;
  await ready();
  const name = title.trim().slice(0, 140);
  const top = data.history[0];
  if (top?.url === clean) {
    if (!name || name === top.title) return;
    const history = [{ ...top, title: name }, ...data.history.slice(1)];
    update({ history });
    save(KEYS.history, history);
    return;
  }
  const visit: Visit = { id: newId(), title: name || hostOf(clean), url: clean, at: Date.now() };
  const history = [visit, ...data.history.filter((v) => v.url !== clean)].slice(0, MAX_HISTORY);
  update({ history });
  save(KEYS.history, history);
}

export async function clearHistory() {
  await ready();
  update({ history: [] });
  save(KEYS.history, []);
}

/* ------------------------------------------------------------------ desktop site */

/** Whether pages of this site open as the desktop site. */
export function isDesktopSite(url: string, list: string[] = data.desktop) {
  const site = siteOf(url);
  return !!site && list.includes(site);
}

export async function setDesktopSite(url: string, on: boolean) {
  const site = siteOf(url);
  if (!site) return;
  await ready();
  const desktop = on ? [site, ...data.desktop.filter((s) => s !== site)].slice(0, MAX_DESKTOP_SITES) : data.desktop.filter((s) => s !== site);
  update({ desktop });
  save(KEYS.desktop, desktop);
}

/* ------------------------------------------------------------------ site settings */

/** What this site may do. A school's other addresses share its settings. */
export function siteRulesFor(url: string, map: Record<string, SiteRules> = data.sites): SiteRules {
  const site = siteOf(url);
  return (site && map[site]) || DEFAULT_SITE_RULES;
}

/** Whether this site has settings of its own (not the defaults). */
export function hasOwnSiteRules(url: string, map: Record<string, SiteRules> = data.sites) {
  const site = siteOf(url);
  return !!site && !!map[site];
}

export type SiteRuleKind = keyof SiteRules;

/** Changes one setting for this site. Returns the site's new settings. */
export async function setSiteRule<K extends SiteRuleKind>(url: string, kind: K, value: SiteRules[K]): Promise<SiteRules> {
  const site = siteOf(url);
  if (!site) return DEFAULT_SITE_RULES;
  await ready();
  const rules: SiteRules = { ...siteRulesFor(url), [kind]: value };
  const same = (Object.keys(DEFAULT_SITE_RULES) as SiteRuleKind[]).every((k) => rules[k] === DEFAULT_SITE_RULES[k]);
  const rest = Object.fromEntries(Object.entries(data.sites).filter(([s]) => s !== site));
  const sites = same ? rest : Object.fromEntries([[site, rules] as const, ...Object.entries(rest)].slice(0, MAX_SITE_SETTINGS));
  update({ sites });
  save(KEYS.sites, sites);
  return rules;
}

/** Puts every setting for this site back to the defaults. */
export async function resetSiteRules(url: string) {
  const site = siteOf(url);
  if (!site) return;
  await ready();
  const sites = Object.fromEntries(Object.entries(data.sites).filter(([s]) => s !== site));
  update({ sites });
  save(KEYS.sites, sites);
}

export type { SiteRule, SiteRules };

/* ------------------------------------------------------------------ saved files */

/** Why a file couldn't be saved, for the message the student sees. */
export type FileProblem = 'signed-out' | 'not-a-file' | 'too-big' | 'offline' | 'failed';

export class PortalFileError extends Error {
  constructor(
    readonly problem: FileProblem,
    message: string,
  ) {
    super(message);
  }
}

function folder() {
  const dir = new Directory(Paths.document, FOLDER);
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  return dir;
}

/** A new file in the downloads folder: "form.pdf", then "form-2.pdf", "form-3.pdf"… */
function freshFile(name: string) {
  const dir = folder();
  const safe = diskFileName(name);
  const dot = safe.lastIndexOf('.');
  const base = dot > 0 ? safe.slice(0, dot) : safe;
  const ext = dot > 0 ? safe.slice(dot) : '';
  for (let n = 1; n < 200; n += 1) {
    const file = new File(dir, n === 1 ? safe : `${base}-${n}${ext}`);
    if (!file.exists) return file;
  }
  return new File(dir, `${base}-${Date.now()}${ext}`);
}

async function remember(file: File, name: string, mime: string, from: string): Promise<SavedFile> {
  await ready();
  const entry: SavedFile = {
    id: newId(),
    name,
    uri: file.uri,
    mime,
    size: file.size ?? 0,
    from: cleanBrowsingUrl(from) ?? '',
    savedAt: Date.now(),
  };
  const files = [entry, ...data.files].slice(0, MAX_FILES);
  update({ files });
  save(KEYS.files, files);
  return entry;
}

/** Saves a file the page handed over (base64) into Downloads. */
export async function saveFile(input: { base64: string; name: string; mime: string; from: string }): Promise<SavedFile> {
  const mime = cleanMime(input.mime) || mimeForName(input.name) || 'application/octet-stream';
  const name = nameWithExtension(input.name || fileNameFromUrl(input.from) || 'download', mime);
  const file = freshFile(name);
  file.create({ intermediates: true });
  await file.write(input.base64, { encoding: 'base64' });
  return remember(file, name, mime, input.from);
}

/** Page PDFs are A4 (in points). iPhones get a small margin; Android's print layout adds its own. */
const PAGE_PDF = {
  width: 595,
  height: 842,
  ...(Platform.OS === 'ios' ? { margins: { top: 18, bottom: 18, left: 18, right: 18 } } : {}),
};

/** How long making a page PDF may take, and how long Android's print screen may take to open. */
const PDF_RENDER_MS = 60_000;
const PRINT_SCREEN_MS = 45_000;

/** Where a page PDF stopped: making it, keeping it in Downloads, or opening the phone's print screen. */
export type PrintStage = 'render' | 'save' | 'print-screen';

/** A page PDF that wasn't made, with the phone's own reason, so the student (and we) can see it. */
export class PrintError extends Error {
  readonly stage: PrintStage;
  readonly detail: string;
  constructor(stage: PrintStage, cause: unknown) {
    const detail = errorDetail(cause);
    super(`${stage}: ${detail}`);
    this.name = 'PrintError';
    this.stage = stage;
    this.detail = detail;
  }
}

/** The error's own words and code, on one short line. */
export function errorDetail(cause: unknown): string {
  const e = cause && typeof cause === 'object' ? (cause as { message?: unknown; code?: unknown }) : null;
  const message = typeof e?.message === 'string' ? e.message : typeof cause === 'string' ? cause : '';
  const code = typeof e?.code === 'string' && e.code !== 'ERR_UNKNOWN' && !message.includes(e.code) ? ` (${e.code})` : '';
  const text = `${message.trim()}${code}`.replace(/\s+/g, ' ').trim();
  return (text || 'No reason was given').slice(0, 200);
}

/** Rejects if the promise takes longer than `ms` (a page that never finishes loading in the PDF maker). */
function within<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${what} took longer than ${Math.round(ms / 1000)} seconds`)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (e: unknown) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

/** Pages in a PDF, counted from the file itself (Android's own count can say 1 for a longer page). */
function pdfPageCount(base64: string): number {
  if (base64.length > 40_000_000) return 0;
  try {
    return (atob(base64).match(/\/Type\s*\/Page(?![A-Za-z])/g) ?? []).length;
  } catch {
    return 0;
  }
}

/**
 * Turns a copy of a page into an A4 PDF in Downloads. expo-print hands the PDF back as base64 and
 * it's written straight into Downloads: its own file sits in a cache folder that Expo Go may not
 * let the app move. A failure is a PrintError that says which step stopped and why.
 */
export async function savePrintedPage(input: { html: string; title: string; from: string }): Promise<SavedFile & { pages: number }> {
  let made: Print.FilePrintResult;
  try {
    made = await within(Print.printToFileAsync({ html: input.html, ...PAGE_PDF, base64: true }), PDF_RENDER_MS, 'Making the PDF');
  } catch (e) {
    throw new PrintError('render', e);
  }
  try {
    const base64 = made.base64 ?? '';
    if (!base64) throw new Error('The PDF came back empty');
    const name = nameWithExtension(input.title.trim() || hostOf(input.from) || 'page', 'application/pdf');
    const file = freshFile(name);
    file.create({ intermediates: true });
    await file.write(base64, { encoding: 'base64' });
    removeQuietly(made.uri);
    const entry = await remember(file, name, 'application/pdf', input.from);
    return { ...entry, pages: pdfPageCount(base64) || made.numberOfPages };
  } catch (e) {
    throw new PrintError('save', e);
  }
}

/**
 * When a PDF can't be made here, the page goes to the phone's own print screen instead: on Android
 * it has Save as PDF at the top. 'cancelled' is an iPhone print screen closed without printing.
 */
export async function printOnPhone(html: string): Promise<'opened' | 'cancelled'> {
  try {
    // Android answers once its print screen is up; an iPhone only when its print screen closes.
    const shown = Print.printAsync({ html, ...PAGE_PDF });
    await (Platform.OS === 'android' ? within(shown, PRINT_SCREEN_MS, 'Opening the print screen') : shown);
    return 'opened';
  } catch (e) {
    if (Platform.OS === 'ios' && /did not complete/i.test(errorDetail(e))) return 'cancelled';
    throw new PrintError('print-screen', e);
  }
}

/** Deletes a temporary file if this app may; the phone clears its cache folder anyway. */
function removeQuietly(uri: string) {
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch {
    // Not ours to delete (Expo Go keeps it in its own cache): the phone clears it later.
  }
}

/** Types that say nothing about a file's content: allowed where a PDF is expected, and checked by name. */
const GENERIC_TYPE = /^(application\/(octet-stream|force-download|x-download|download)|binary\/octet-stream)$/;

function base64Of(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : '');
    };
    reader.onerror = () => reject(reader.error ?? new Error('read'));
    reader.readAsDataURL(blob);
  });
}

/** What a browser would send as Referer: the whole page address on its own site, else just the site. */
function refererFor(fileUrl: string, pageUrl: string) {
  try {
    const file = new URL(fileUrl);
    const page = new URL(pageUrl);
    if (!/^https?:$/.test(page.protocol)) return undefined;
    page.hash = '';
    return file.origin === page.origin ? page.toString() : `${page.origin}/`;
  } catch {
    return undefined;
  }
}

/**
 * The app fetches a file itself, when the page couldn't (a file on another site, or a page
 * that went away). It sends the in-app browser's cookies (Android shares the browser's cookie
 * store with the app; on iPhone the browser copies its cookies to the app), so files behind a
 * sign-in still download. `pdfOnly` is for printing: anything but a PDF is refused.
 */
export async function downloadWithSession(
  url: string,
  options: { userAgent?: string; pageUrl?: string; name?: string; pdfOnly?: boolean },
): Promise<SavedFile> {
  const headers: Record<string, string> = {};
  if (options.userAgent) headers['User-Agent'] = options.userAgent;
  const referer = options.pageUrl ? refererFor(url, options.pageUrl) : undefined;
  if (referer) headers.Referer = referer;
  let response: Response;
  try {
    response = await fetch(url, { credentials: 'include', headers });
  } catch {
    throw new PortalFileError('offline', "The file didn't download. Check your data or Wi-Fi.");
  }
  if (!response.ok) throw new PortalFileError('failed', `The school's site answered with error ${response.status}.`);
  const mime = cleanMime(response.headers.get('content-type'));
  if (mime === 'text/html' || mime === 'application/xhtml+xml') {
    throw isFileUrl(url) || options.pdfOnly
      ? new PortalFileError('signed-out', 'The portal sent a page instead of the file. It may want you to sign in again.')
      : new PortalFileError('not-a-file', 'That link opens a page, not a file.');
  }
  if (options.pdfOnly && mime && mime !== 'application/pdf' && !GENERIC_TYPE.test(mime)) {
    throw new PortalFileError('not-a-file', "This page isn't a PDF, so it can't be printed from here.");
  }
  const length = Number(response.headers.get('content-length'));
  if (length > MAX_FILE_BYTES) throw new PortalFileError('too-big', 'This file is over 25 MB.');
  const blob = await response.blob();
  if (blob.size > MAX_FILE_BYTES) throw new PortalFileError('too-big', 'This file is over 25 MB.');
  if (blob.size === 0) throw new PortalFileError('failed', 'The file was empty.');
  const base64 = await base64Of(blob);
  const name = options.name || fileNameFromDisposition(response.headers.get('content-disposition')) || fileNameFromUrl(response.url || url);
  return saveFile({ base64, name, mime: mime || blob.type, from: url });
}

function forget(id: string) {
  const files = data.files.filter((f) => f.id !== id);
  update({ files });
  save(KEYS.files, files);
}

const UTI: Record<string, string> = {
  'application/pdf': 'com.adobe.pdf',
  'image/jpeg': 'public.jpeg',
  'image/png': 'public.png',
  'text/plain': 'public.plain-text',
  'text/csv': 'public.comma-separated-values-text',
  'application/zip': 'public.zip-archive',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'org.openxmlformats.wordprocessingml.document',
  'application/msword': 'com.microsoft.word.doc',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'org.openxmlformats.spreadsheetml.sheet',
  'application/vnd.ms-excel': 'com.microsoft.excel.xls',
};

/** The phone's share sheet for a saved file: WhatsApp, Drive, Files, Save to device… */
export async function shareSavedFile(file: SavedFile) {
  await ready();
  if (!fileExists(file.uri)) {
    forget(file.id);
    throw new PortalFileError('failed', 'That file is no longer on this phone.');
  }
  if (!(await Sharing.isAvailableAsync())) throw new PortalFileError('failed', "Sharing isn't available on this device.");
  await Sharing.shareAsync(file.uri, { mimeType: file.mime, UTI: UTI[file.mime] ?? 'public.data', dialogTitle: file.name });
}

/** Opens a saved file in the phone's viewer, or the share sheet where the viewer isn't available. */
export async function openSavedFile(file: SavedFile): Promise<'opened' | 'shared'> {
  await ready();
  if (!fileExists(file.uri)) {
    forget(file.id);
    throw new PortalFileError('failed', 'That file is no longer on this phone.');
  }
  try {
    const local = new File(file.uri);
    if (await File.canPreview(local)) {
      await File.preview(local, { title: file.name, mimeType: file.mime });
      return 'opened';
    }
  } catch {
    // An older Expo Go without the viewer: the share sheet below lets the student pick an app.
  }
  await shareSavedFile(file);
  return 'shared';
}

/** The phone's print dialog for a saved PDF, where "Save as PDF" and nearby printers are offered. */
export async function printSavedFile(file: SavedFile) {
  await Print.printAsync({ uri: file.uri });
}

export async function deleteSavedFile(id: string) {
  await ready();
  const file = data.files.find((f) => f.id === id);
  if (file) {
    try {
      const local = new File(file.uri);
      if (local.exists) local.delete();
    } catch {
      // Already gone.
    }
  }
  forget(id);
}

/* ------------------------------------------------------------------ clearing */

/**
 * Removes the in-app browser's cookies. The app has one web view (school portals), and the
 * SchoolVault account signs in with its own storage, never cookies, so this signs the student
 * out of portals only.
 */
export function clearPortalCookies(): Promise<boolean> {
  if (Platform.OS === 'web') return Promise.resolve(false);
  return new Promise((resolve) => {
    try {
      Networking.clearCookies((cleared) => resolve(!!cleared));
    } catch {
      resolve(false);
    }
  });
}

/** "2.4 MB", "830 KB". */
export function formatFileSize(bytes: number) {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(bytes >= 10 * 1024 * 1024 ? 0 : 1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}
