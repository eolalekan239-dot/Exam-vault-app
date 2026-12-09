/**
 * Website links for the Study Notebook. The phone fetches the page and keeps its readable text
 * (the article, not the menus). When a page can't be read that way (a site that builds its
 * pages with scripts, or that turns apps away), a reader service, r.jina.ai, fetches it and
 * returns its text. Links to files (a PDF, a Word file) are read like picked files, and Google
 * Docs, Sheets, Slides and Drive links that anyone can open are fetched as their text or file.
 */
import { extractFile, MAX_FILE, type Extracted } from '@/services/notebook/extract';
import { pageText, readerText } from '@/services/notebook/text';

export const READER_BASE = 'https://r.jina.ai/';

export type LinkResult =
  | { ok: true; kind: 'page'; url: string; title?: string; text: string; via: 'page' | 'reader' }
  /** A link to a file: read like a picked one, and kept if AI needs to read it. */
  | { ok: true; kind: 'file'; url: string; name: string; mimeType?: string; bytes: Uint8Array; extracted: Extracted; google?: 'doc' | 'sheet' | 'slides' | 'drive' }
  | { ok: false; problem: string };

export type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

/** The link in what the student pasted (shared text often has other words around it). */
export function normalizeUrl(input: string): string | null {
  let value = input.trim();
  const found = /https?:\/\/[^\s<>"'`]+/i.exec(value);
  if (found) value = found[0].replace(/[.,;:!?)\]]+$/, '');
  else if (/^[\w-]+(\.[\w-]+)+(:\d+)?(\/\S*)?$/.test(value)) value = `https://${value}`;
  else return null;
  try {
    const url = new URL(value);
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || !url.hostname.includes('.')) return null;
    return url.toString();
  } catch {
    return null;
  }
}

/** Google Docs, Sheets, Slides and Drive links, as the address of their text or file. */
export function directUrl(url: string): { url: string; google?: 'doc' | 'sheet' | 'slides' | 'drive' } {
  const doc = /^https:\/\/docs\.google\.com\/document\/d\/([\w-]{20,})/.exec(url);
  if (doc) return { url: `https://docs.google.com/document/d/${doc[1]}/export?format=txt`, google: 'doc' };
  const sheet = /^https:\/\/docs\.google\.com\/spreadsheets\/d\/([\w-]{20,})/.exec(url);
  if (sheet) {
    const gid = /[#&?]gid=(\d+)/.exec(url)?.[1];
    return { url: `https://docs.google.com/spreadsheets/d/${sheet[1]}/export?format=csv${gid ? `&gid=${gid}` : ''}`, google: 'sheet' };
  }
  const slides = /^https:\/\/docs\.google\.com\/presentation\/d\/([\w-]{20,})/.exec(url);
  if (slides) return { url: `https://docs.google.com/presentation/d/${slides[1]}/export/txt`, google: 'slides' };
  const drive = /^https:\/\/drive\.google\.com\/(?:file\/d\/([\w-]{20,})|open\?id=([\w-]{20,})|uc\?(?:[^#]*&)?id=([\w-]{20,}))/.exec(url);
  if (drive) return { url: `https://drive.google.com/uc?export=download&id=${drive[1] ?? drive[2] ?? drive[3]}`, google: 'drive' };
  return { url };
}

/** A file name for a link to a file: its last path part, or the content-disposition name. */
function fileName(url: string, response: Response, fallback: string) {
  const disposition = response.headers.get('content-disposition') ?? '';
  const named = /filename\*=UTF-8''([^;]+)/i.exec(disposition)?.[1] ?? /filename="?([^";]+)"?/i.exec(disposition)?.[1];
  if (named) {
    try {
      return decodeURIComponent(named.trim());
    } catch {
      return named.trim();
    }
  }
  try {
    const last = new URL(url).pathname.split('/').filter(Boolean).pop();
    return last ? decodeURIComponent(last) : fallback;
  } catch {
    return fallback;
  }
}

async function withTimeout<T>(ms: number, signal: AbortSignal | undefined, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  const stop = () => controller.abort();
  signal?.addEventListener('abort', stop);
  try {
    return await run(controller.signal);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
  }
}

const isHtml = (type: string) => /^(text\/html|application\/xhtml\+xml)/.test(type);

/** The reader service's text of a page. */
async function viaReader(url: string, fetchImpl: Fetch, signal?: AbortSignal): Promise<LinkResult> {
  try {
    return await withTimeout(30_000, signal, async (s) => {
      const res = await fetchImpl(READER_BASE + url, { headers: { Accept: 'text/plain' }, signal: s });
      if (!res.ok) {
        return {
          ok: false,
          problem:
            res.status === 451 || res.status === 403
              ? "That site doesn't let apps read its pages. Open it in the browser, copy the part you need, and use Paste text."
              : res.status === 429
                ? 'Too many links at once. Wait a minute and try again.'
                : `That page couldn't be read (${res.status}). Check the link, or copy the text and use Paste text.`,
        } satisfies LinkResult;
      }
      const { title, text } = readerText(await res.text());
      if (text.length < 80) return { ok: false, problem: "That page has little or no text to read. If it's a video or a picture, add a written source instead." } satisfies LinkResult;
      return { ok: true, kind: 'page', url, title, text, via: 'reader' } satisfies LinkResult;
    });
  } catch {
    if (signal?.aborted) return { ok: false, problem: 'Stopped.' };
    return { ok: false, problem: "Couldn't reach that link. Check your connection and try again." };
  }
}

/**
 * Fetches a link and reads it. `allowReader` lets a page that can't be read directly go to the
 * reader service (the student is told this in the app).
 */
export async function readLink(input: string, options: { fetch?: Fetch; signal?: AbortSignal; allowReader?: boolean } = {}): Promise<LinkResult> {
  const url = normalizeUrl(input);
  if (!url) return { ok: false, problem: "That doesn't look like a web link. Paste a link that starts with https://" };
  const fetchImpl: Fetch = options.fetch ?? ((u, init) => fetch(u, init));
  const allowReader = options.allowReader !== false;
  const direct = directUrl(url);
  let reason = '';
  try {
    const outcome = await withTimeout(25_000, options.signal, async (signal): Promise<LinkResult | null> => {
      const res = await fetchImpl(direct.url, { headers: { Accept: 'text/html,application/xhtml+xml,application/pdf,text/plain;q=0.9,*/*;q=0.8' }, signal });
      if (!res.ok) {
        reason = String(res.status);
        if (res.status === 404 || res.status === 410) return { ok: false, problem: "That page wasn't found. Check the link." };
        return null;
      }
      const type = (res.headers.get('content-type') ?? '').toLowerCase();
      const size = Number(res.headers.get('content-length') ?? 0);
      if (size > MAX_FILE) return { ok: false, problem: 'That file is too large to add (over 60 MB).' };
      const finalUrl = res.url || direct.url;
      // A Google file that isn't shared openly sends the student to a sign-in page.
      if (direct.google && /accounts\.google\.com|ServiceLogin/.test(finalUrl)) {
        return { ok: false, problem: "That Google file isn't open to anyone with the link. Ask for a link anyone can open, or download it and add the file." };
      }
      if (isHtml(type)) {
        if (direct.google) {
          return { ok: false, problem: "Google didn't send the file (it may be private or too large). Download it, then add it with Add files." };
        }
        const page = pageText(await res.text());
        if (page.text.length >= 400) return { ok: true, kind: 'page', url, title: page.title, text: page.text, via: 'page' };
        reason = 'little text';
        return null;
      }
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.length > MAX_FILE) return { ok: false, problem: 'That file is too large to add (over 60 MB).' };
      const fallbackName = direct.google === 'doc' ? 'Google Doc.txt' : direct.google === 'sheet' ? 'Google Sheet.csv' : direct.google === 'slides' ? 'Google Slides.txt' : 'Linked file';
      const name = direct.google && direct.google !== 'drive' ? fallbackName : fileName(finalUrl, res, fallbackName);
      const mimeType = type.split(';')[0] || undefined;
      const extracted = await extractFile({ bytes, name, mimeType });
      return { ok: true, kind: 'file', url, name, mimeType, bytes, extracted, ...(direct.google ? { google: direct.google } : null) };
    });
    if (outcome) return outcome;
  } catch {
    if (options.signal?.aborted) return { ok: false, problem: 'Stopped.' };
    reason = 'unreachable';
  }
  if (direct.google) {
    return { ok: false, problem: "That Google file couldn't be fetched. Make sure anyone with the link can open it, or download it and add the file." };
  }
  if (!allowReader) {
    return {
      ok: false,
      problem: reason === 'unreachable' ? "Couldn't reach that link. Check your connection and try again." : "That page couldn't be read here. Copy the text you need and use Paste text.",
    };
  }
  return viaReader(url, fetchImpl, options.signal);
}
