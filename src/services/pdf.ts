/**
 * HTML to PDF on the phone (expo-print), done the same way everywhere it's used: course forms from
 * school portals and the lecturer's exam papers.
 *
 * - The PDF comes back as base64 and is written into a folder of the app's own. expo-print's own
 *   file sits in a cache folder that Expo Go may not let the app move or share.
 * - Making it gives up after a minute instead of waiting for ever (a page that never finishes).
 * - When a PDF can't be made, the phone's own print screen is the way out: on Android it has
 *   Save as PDF at the top.
 * - A failure is a PrintError: which step stopped, and the phone's own reason.
 */

import { File } from 'expo-file-system';
import * as Print from 'expo-print';
import { Platform } from 'react-native';

/** A page size in points, with optional margins (iPhone only: Android's print layout adds its own). */
export type PdfPage = { width: number; height: number; margins?: { top: number; bottom: number; left: number; right: number } };

/** A4. iPhones get a small margin; Android's print layout adds its own. */
export const A4_PAGE: PdfPage = {
  width: 595,
  height: 842,
  ...(Platform.OS === 'ios' ? { margins: { top: 18, bottom: 18, left: 18, right: 18 } } : {}),
};

/**
 * How long making a PDF may take, and how long Android's print screen may take to open. Android
 * answers once the screen is up, not when it closes, and for a page it first makes the PDF, so the
 * same minute applies.
 */
const PDF_RENDER_MS = 60_000;
const PRINT_SCREEN_MS = PDF_RENDER_MS;

/** Said when the phone's own print screen opened because the PDF couldn't be made here. */
export const PRINT_SCREEN_NOTE =
  Platform.OS === 'android'
    ? "Your phone's print screen opened instead. Pick Save as PDF at the top, then tap the PDF button."
    : 'The print screen opened instead. Print from there, or use its Share button to save a PDF.';

/** Where a PDF stopped: making it, keeping it on the phone, or opening the phone's print screen. */
export type PrintStage = 'render' | 'save' | 'print-screen';

/** A PDF that wasn't made or printed, with the phone's own reason, so the student (and we) can see it. */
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
  if (cause instanceof PrintError) return cause.detail;
  const e = cause && typeof cause === 'object' ? (cause as { message?: unknown; code?: unknown }) : null;
  const message = typeof e?.message === 'string' ? e.message : typeof cause === 'string' ? cause : '';
  const code = typeof e?.code === 'string' && e.code !== 'ERR_UNKNOWN' && !message.includes(e.code) ? ` (${e.code})` : '';
  const text = `${message.trim()}${code}`.replace(/\s+/g, ' ').trim();
  return (text || 'No reason was given').slice(0, 200);
}

/** Rejects if the promise takes longer than `ms`. */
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

/** Deletes a file if this app may; the phone clears its cache folders anyway. */
export function removeQuietly(file: File | string) {
  try {
    const target = typeof file === 'string' ? new File(file) : file;
    if (target.exists) target.delete();
  } catch {
    // Not ours to delete (Expo Go keeps it in its own cache): the phone clears it later.
  }
}

/**
 * Makes a PDF of `html` and writes it into `target`, a file in one of the app's own folders,
 * replacing what's there. Returns how many pages it has.
 */
export async function writePdf(html: string, target: File, page: PdfPage = A4_PAGE): Promise<{ pages: number }> {
  let made: Print.FilePrintResult;
  try {
    made = await within(Print.printToFileAsync({ html, ...page, base64: true }), PDF_RENDER_MS, 'Making the PDF');
  } catch (e) {
    throw new PrintError('render', e);
  }
  try {
    const base64 = made.base64 ?? '';
    if (!base64) throw new Error('The PDF came back empty');
    if (target.exists) target.delete();
    target.create({ intermediates: true });
    await target.write(base64, { encoding: 'base64' });
    return { pages: pdfPageCount(base64) || made.numberOfPages };
  } catch (e) {
    removeQuietly(target);
    throw new PrintError('save', e);
  } finally {
    removeQuietly(made.uri);
  }
}

/** An iPhone's print screen closed without printing: not a problem. */
function cancelled(e: unknown) {
  return Platform.OS === 'ios' && /did not complete/i.test(errorDetail(e));
}

async function printScreen(options: Print.PrintOptions): Promise<'opened' | 'cancelled'> {
  try {
    // Android answers once its print screen is up; an iPhone only when its print screen closes.
    const shown = Print.printAsync(options);
    await (Platform.OS === 'android' ? within(shown, PRINT_SCREEN_MS, 'Opening the print screen') : shown);
    return 'opened';
  } catch (e) {
    if (cancelled(e)) return 'cancelled';
    throw new PrintError('print-screen', e);
  }
}

/**
 * The phone's own print screen for `html` (on Android it has Save as PDF at the top). With no page
 * size, the printer's own paper is used.
 */
export function printOnPhone(html: string, page?: PdfPage): Promise<'opened' | 'cancelled'> {
  return printScreen({ html, ...page });
}

/** The phone's own print screen for a PDF the app keeps. */
export function printPdfFile(uri: string): Promise<'opened' | 'cancelled'> {
  return printScreen({ uri });
}
