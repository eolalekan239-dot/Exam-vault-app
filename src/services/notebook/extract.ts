/**
 * Works out what a picked file is and reads its text on the phone: PDF, Word, PowerPoint,
 * Excel, OpenDocument, EPUB, RTF, Markdown, CSV, JSON, web pages and plain text. Pictures and
 * scanned PDFs hold no text to read: they're marked for AI to read instead.
 */
import { zipText, type ZipKind } from '@/services/notebook/office';
import { extractPdf } from '@/services/notebook/pdf';
import { cleanText, cp1252, decodeUtf8, latin1, looksLikeText, MAX_SOURCE_TEXT, pageText, rtfText } from '@/services/notebook/text';
import type { NotebookFormat } from '@/store/types';

/** Gemini reads files sent with a question up to 20 MB in all, so the file itself must be smaller. */
export const MAX_AI_FILE = 14 * 1024 * 1024;

/** Files larger than this aren't opened: the phone would run out of memory. */
export const MAX_FILE = 60 * 1024 * 1024;

export type Extracted =
  | { status: 'ready'; format: NotebookFormat; text: string; title?: string; pages?: number; note?: string }
  /** A picture, a scanned PDF or a locked one: AI can read it from the original file. */
  | { status: 'needs-ai'; format: NotebookFormat; mimeType: string; pages?: number; why: 'picture' | 'scanned' | 'locked' }
  | { status: 'failed'; format: NotebookFormat; problem: string };

const EXTENSIONS: Record<string, NotebookFormat> = {
  pdf: 'pdf',
  docx: 'docx', docm: 'docx', dotx: 'docx',
  pptx: 'pptx', ppsx: 'pptx', potx: 'pptx', pptm: 'pptx',
  xlsx: 'xlsx', xlsm: 'xlsx',
  odt: 'odf', odp: 'odf', ods: 'odf',
  epub: 'epub',
  rtf: 'rtf',
  txt: 'txt', text: 'txt', log: 'txt', srt: 'txt', vtt: 'txt', tex: 'txt',
  md: 'md', markdown: 'md', mdown: 'md',
  csv: 'csv', tsv: 'csv',
  json: 'json',
  html: 'html', htm: 'html', xhtml: 'html',
  jpg: 'image', jpeg: 'image', png: 'image', webp: 'image', heic: 'image', heif: 'image', gif: 'image', bmp: 'image', tif: 'image', tiff: 'image',
};

const OLD_OFFICE: Record<string, string> = { doc: 'Word', xls: 'Excel', ppt: 'PowerPoint', pps: 'PowerPoint' };

/** The picture types Gemini reads. */
const AI_PICTURES = ['image/png', 'image/jpeg', 'image/webp', 'image/heic', 'image/heif'];

export function extensionOf(name: string) {
  const m = /\.([a-z0-9]{1,8})$/i.exec(name.trim());
  return m ? m[1].toLowerCase() : '';
}

export function formatFromName(name: string, mimeType?: string): NotebookFormat {
  const byName = EXTENSIONS[extensionOf(name)];
  if (byName) return byName;
  const mime = (mimeType ?? '').toLowerCase();
  if (mime === 'application/pdf') return 'pdf';
  if (mime.startsWith('image/')) return 'image';
  if (mime.includes('wordprocessingml')) return 'docx';
  if (mime.includes('presentationml')) return 'pptx';
  if (mime.includes('spreadsheetml')) return 'xlsx';
  if (mime.includes('opendocument')) return 'odf';
  if (mime === 'text/markdown') return 'md';
  if (mime === 'text/csv') return 'csv';
  if (mime === 'application/json') return 'json';
  if (mime === 'text/html') return 'html';
  if (mime.startsWith('text/')) return 'txt';
  return 'other';
}

const starts = (bytes: Uint8Array, ...sig: number[]) => sig.every((b, i) => bytes[i] === b);

/** A picture's type from its first bytes, whatever its name says. */
export function pictureType(bytes: Uint8Array): string | null {
  if (starts(bytes, 0x89, 0x50, 0x4e, 0x47)) return 'image/png';
  if (starts(bytes, 0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (starts(bytes, 0x47, 0x49, 0x46, 0x38)) return 'image/gif';
  if (starts(bytes, 0x42, 0x4d)) return 'image/bmp';
  if (starts(bytes, 0x52, 0x49, 0x46, 0x46) && latin1(bytes.subarray(8, 12)) === 'WEBP') return 'image/webp';
  if (starts(bytes, 0x49, 0x49, 0x2a, 0x00) || starts(bytes, 0x4d, 0x4d, 0x00, 0x2a)) return 'image/tiff';
  const brand = latin1(bytes.subarray(4, 12));
  if (/^ftyp(heic|heix|hevc|hevx)/.test(brand)) return 'image/heic';
  if (/^ftyp(mif1|msf1|heif)/.test(brand)) return 'image/heif';
  if (/^ftypavi[fs]/.test(brand)) return 'image/avif';
  return null;
}

/** Text in UTF-8, UTF-16 (with its byte-order mark) or, failing those, Windows-1252. */
export function decodeText(bytes: Uint8Array) {
  if (starts(bytes, 0xff, 0xfe) || starts(bytes, 0xfe, 0xff)) {
    const little = bytes[0] === 0xff;
    let out = '';
    for (let i = 2; i + 1 < bytes.length; i += 2) out += String.fromCharCode(little ? bytes[i] | (bytes[i + 1] << 8) : (bytes[i] << 8) | bytes[i + 1]);
    return out;
  }
  const text = decodeUtf8(bytes);
  const bad = (text.match(/�/g) ?? []).length;
  if (bad > Math.max(3, text.length * 0.002)) {
    let out = '';
    for (const b of bytes) out += cp1252(b);
    return out;
  }
  return text;
}

/** UTF-16 text has a zero byte in most pairs: it doesn't "look like text" byte by byte. */
function isUtf16(bytes: Uint8Array) {
  return starts(bytes, 0xff, 0xfe) || starts(bytes, 0xfe, 0xff);
}

const ZIP_FORMATS: Record<ZipKind, NotebookFormat> = { docx: 'docx', pptx: 'pptx', xlsx: 'xlsx', odf: 'odf', epub: 'epub' };

function plainFormat(name: string, mimeType?: string): NotebookFormat {
  const format = formatFromName(name, mimeType);
  return format === 'md' || format === 'csv' || format === 'json' || format === 'html' ? format : 'txt';
}

/** JSON is easier to read laid out, unless it's too large to be worth it. */
function readableJson(text: string) {
  if (text.length > 500_000) return text;
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

function capped(text: string) {
  return text.length > MAX_SOURCE_TEXT ? { text: text.slice(0, MAX_SOURCE_TEXT), note: 'Very long: only the first part was kept.' } : { text };
}

/** Reads a file's text, or says why it couldn't, or that AI can read it. */
export async function extractFile(
  input: { bytes: Uint8Array; name: string; mimeType?: string },
  onProgress?: (done: number, total: number) => void,
): Promise<Extracted> {
  const { bytes, name, mimeType } = input;
  const guess = formatFromName(name, mimeType);
  if (!bytes.length) return { status: 'failed', format: guess, problem: 'That file is empty.' };

  // What the file is, from its first bytes; its name can be wrong.
  const head = latin1(bytes.subarray(0, 1024));
  if (head.includes('%PDF-')) {
    const pdf = await extractPdf(bytes, onProgress);
    if (pdf.kind === 'text') return { status: 'ready', format: 'pdf', text: pdf.text, pages: pdf.pages, ...(pdf.cut ? { note: 'Very long: only the first part was kept.' } : null) };
    if (pdf.kind === 'broken') return { status: 'failed', format: 'pdf', problem: "That PDF couldn't be opened. It may be damaged or not fully downloaded." };
    return { status: 'needs-ai', format: 'pdf', mimeType: 'application/pdf', pages: pdf.pages, why: pdf.kind };
  }

  if (starts(bytes, 0x50, 0x4b, 0x03, 0x04)) {
    let result: ReturnType<typeof zipText> = null;
    try {
      result = zipText(bytes);
    } catch {
      return { status: 'failed', format: guess, problem: "That file couldn't be opened. It may be damaged." };
    }
    if (!result) return { status: 'failed', format: 'other', problem: "That's a zip file SchoolVault can't read. Unzip it and add the documents inside." };
    const format = ZIP_FORMATS[result.kind];
    if (!result.text.trim()) return { status: 'failed', format, problem: 'That document has no text in it.' };
    return { status: 'ready', format, ...capped(result.text), title: result.title, pages: result.pages };
  }

  if (starts(bytes, 0xd0, 0xcf, 0x11, 0xe0)) {
    const app = OLD_OFFICE[extensionOf(name)] ?? 'Office';
    return {
      status: 'failed',
      format: 'other',
      problem: `That's an old ${app} file. Open it in ${app === 'Office' ? 'Word, PowerPoint or Excel' : app} or Google Drive, save it as a new file (or a PDF), then add it again.`,
    };
  }

  const picture = pictureType(bytes);
  if (picture || guess === 'image') {
    const type = picture ?? (mimeType?.startsWith('image/') ? mimeType : 'image/jpeg');
    if (!AI_PICTURES.includes(type)) {
      return { status: 'failed', format: 'image', problem: 'AI reads JPG, PNG, WEBP and HEIC pictures. Save this one as a JPG or PNG, then add it again.' };
    }
    return { status: 'needs-ai', format: 'image', mimeType: type, why: 'picture' };
  }

  if (head.startsWith('{\\rtf')) {
    const text = rtfText(latin1(bytes));
    return text ? { status: 'ready', format: 'rtf', ...capped(text) } : { status: 'failed', format: 'rtf', problem: 'That document has no text in it.' };
  }

  if (looksLikeText(bytes) || isUtf16(bytes)) {
    const raw = decodeText(bytes);
    const format = plainFormat(name, mimeType);
    if (format === 'html' || (format === 'txt' && /^\s*(<!doctype html|<html\b)/i.test(raw))) {
      const page = pageText(raw);
      return page.text ? { status: 'ready', format: 'html', ...capped(page.text), title: page.title } : { status: 'failed', format: 'html', problem: 'That page has no text in it.' };
    }
    const text = cleanText(format === 'json' ? readableJson(raw) : raw);
    if (!text) return { status: 'failed', format, problem: 'That file is empty.' };
    return { status: 'ready', format, ...capped(text) };
  }

  if (guess === 'docx' || guess === 'pptx' || guess === 'xlsx' || guess === 'odf' || guess === 'epub' || guess === 'pdf') {
    return { status: 'failed', format: guess, problem: "That file couldn't be opened. It may be damaged or not fully downloaded." };
  }
  return {
    status: 'failed',
    format: 'other',
    problem: "SchoolVault can't read this kind of file. Add PDFs, Word, PowerPoint or Excel files, text, Markdown, CSV or JSON files, or pictures of your notes.",
  };
}
