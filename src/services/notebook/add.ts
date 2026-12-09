/**
 * Adding sources to a notebook in the Study Notebook: picked files of any kind, photos and
 * videos, website links and pasted text. Text is read on the phone; photos, videos and scanned
 * PDFs are kept so Gemini can read them (and the student can see them).
 */
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import { Platform } from 'react-native';

import { describeFailure } from '@/services/ai/agent';
import { ProviderError, type FailureText } from '@/services/ai/errors';
import { aiFetch } from '@/services/ai/http';
import { makeGenerator, type Setup } from '@/services/ai/llm';
import { modelLabel } from '@/services/ai/providers';
import type { FetchLike } from '@/services/ai/sse';
import { extractFile, MAX_AI_FILE, MAX_FILE, type Extracted } from '@/services/notebook/extract';
import { readLink, type Fetch } from '@/services/notebook/link';
import type { PickedFile } from '@/services/sharing';
import { deleteSourceFiles, keepOriginal, loadOriginalBase64, loadText, saveText } from '@/services/notebook/storage';
import { readVideoWithAi, videoExtension, videoMime } from '@/services/notebook/video';
import { cleanText, latin1, MAX_SOURCE_TEXT } from '@/services/notebook/text';
import { makeId, type StoreAction } from '@/store/app-store';
import type { NotebookSource } from '@/store/types';

type Dispatch = (action: StoreAction) => void;

export type { PickedFile };

/** A photo or video from the camera or the gallery (see services/notebook/media). */
export type MediaPick = {
  kind: 'photo' | 'video';
  name: string;
  uri: string;
  mimeType?: string;
  size?: number;
  /** A video's length, in seconds. */
  seconds?: number;
  /** Taken with the camera just now. */
  camera?: boolean;
  webFile?: Blob;
};

/** Where an added source goes and what's already there. */
export type AddContext = { notebookId: string; sources: NotebookSource[]; dispatch: Dispatch; now: number };

/** Videos larger than this aren't added: trim them first. */
export const MAX_VIDEO = 500 * 1024 * 1024;

/** Files the student picks: any kind, several at once. Empty when they cancel. */
export async function pickFiles(multiple = true): Promise<PickedFile[]> {
  const result = await DocumentPicker.getDocumentAsync({ type: '*/*', multiple, copyToCacheDirectory: true });
  if (result.canceled || !result.assets?.length) return [];
  return result.assets.map((a) => ({ name: a.name, uri: a.uri, mimeType: a.mimeType ?? undefined, size: a.size ?? undefined, webFile: a.file }));
}

export async function readBytes(file: PickedFile): Promise<Uint8Array> {
  if (Platform.OS === 'web') {
    const blob = file.webFile ?? (await (await fetch(file.uri)).blob());
    return new Uint8Array(await blob.arrayBuffer());
  }
  return new File(file.uri).bytes();
}

/** "CHM101_Lecture-notes (2).pdf" → "CHM101 Lecture notes (2)". */
export function titleFromName(name: string) {
  const base = name.replace(/\.[a-z0-9]{1,8}$/i, '').replace(/[_]+/g, ' ').replace(/(\S)-(\S)/g, '$1 $2').replace(/\s+/g, ' ').trim();
  return (base || name || 'Untitled').slice(0, 90);
}

function titleFromText(text: string) {
  const line = (text.split('\n').find((l) => l.trim()) ?? '').trim().replace(/^#+\s*/, '');
  return line.length > 80 ? `${line.slice(0, 79)}…` : line || 'Pasted text';
}

function hostTitle(url: string) {
  try {
    const u = new URL(url);
    const path = u.pathname.split('/').filter(Boolean).pop();
    return `${u.hostname.replace(/^www\./, '')}${path ? ` · ${decodeURIComponent(path).replace(/[-_]+/g, ' ').replace(/\.\w+$/, '')}` : ''}`.slice(0, 90);
  } catch {
    return url.slice(0, 90);
  }
}

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "9 Dec, 14:05" */
export function dayAndTime(at: number) {
  const d = new Date(at);
  return `${d.getDate()} ${SHORT_MONTHS[d.getMonth()]}, ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** Names cameras and galleries make up ("IMG_20261209_140512.jpg", "PXL_…", a long id) say nothing. */
const MADE_UP_NAME = /^(img|image|photo|pxl|dsc|dcim|vid|video|mov|screenshot|scan|camera|cam|picture|pic|rpreplay|trim|wa\d*|[0-9a-f]{8}-)[\w-]*$|^[\d_\s-]+$|^[0-9a-f-]{20,}$/i;

/** A title the app made from when a photo or video was taken, which AI can replace with what it shows. */
export function isMadeUpTitle(title: string) {
  return /^(Photo|Video) · /.test(title);
}

/** A photo or video's title: its own file name when it means something, otherwise when it was taken. */
export function mediaTitle(pick: Pick<MediaPick, 'kind' | 'name' | 'camera'>, now: number) {
  const base = pick.name.replace(/\.[a-z0-9]{1,8}$/i, '');
  const word = pick.kind === 'video' ? 'Video' : 'Photo';
  if (pick.camera || !base || MADE_UP_NAME.test(base)) return `${word} · ${dayAndTime(now)}`;
  return titleFromName(pick.name);
}

const WHY: Record<'picture' | 'scanned' | 'locked' | 'video', string> = {
  picture: 'A picture: AI reads the text and diagrams in it.',
  video: "A video: AI can write out what's said and shown in it, or you can add your own notes.",
  scanned: 'Scanned pages with no text to copy: AI can read them.',
  locked: "This PDF is protected, so the phone can't read it: AI may be able to.",
};

/** `existing`: it's already in the notebook, as that source. */
export type AddOutcome = { ok: true; source: NotebookSource; needsAi: boolean } | { ok: false; name: string; problem: string; existing?: NotebookSource };

function duplicateOf(sources: NotebookSource[], match: (s: NotebookSource) => boolean) {
  return sources.find(match);
}

/** Saves what was read from a file (picked, or fetched from a link) as a source. */
async function saveExtracted(
  extracted: Extracted,
  meta: { name: string; mimeType?: string; size: number; url?: string; origin: 'file' | 'link'; title?: string },
  original: { uri?: string; bytes?: Uint8Array },
  context: { notebookId: string; dispatch: Dispatch; now: number },
): Promise<AddOutcome> {
  const { dispatch, now } = context;
  if (extracted.status === 'failed') return { ok: false, name: meta.name, problem: extracted.problem };
  const id = makeId();
  const base = {
    id,
    notebookId: context.notebookId,
    format: extracted.format,
    origin: meta.origin,
    fileName: meta.name,
    ...(meta.mimeType ? { mimeType: meta.mimeType } : null),
    ...(meta.url ? { url: meta.url } : null),
    bytes: meta.size,
    addedAt: now,
  };
  if (extracted.status === 'ready') {
    await saveText('source', id, extracted.text);
    const source: NotebookSource = {
      ...base,
      title: meta.title ?? extracted.title ?? titleFromName(meta.name),
      chars: extracted.text.length,
      ...(extracted.pages ? { pages: extracted.pages } : null),
      status: 'ready',
      ...(extracted.note ? { note: extracted.note } : null),
    };
    dispatch({ type: 'saveNotebookSource', source });
    return { ok: true, source, needsAi: false };
  }
  // A picture or a scanned PDF: keep the file so AI can read it.
  if (meta.size > MAX_AI_FILE) {
    return { ok: false, name: meta.name, problem: `${WHY[extracted.why]} But it's too large for AI to read (over 14 MB). Split it into smaller files, or take clearer, smaller photos.` };
  }
  const web = Platform.OS === 'web';
  const kept = await keepOriginal(
    id,
    web
      ? { base64: original.bytes ? toBase64(original.bytes) : undefined }
      : original.uri
        ? { uri: original.uri }
        : { bytes: original.bytes },
  );
  if (!kept) return { ok: false, name: meta.name, problem: "That file couldn't be saved on this phone. Check there's free space, then try again." };
  const source: NotebookSource = {
    ...base,
    mimeType: extracted.mimeType,
    title: meta.title ?? titleFromName(meta.name),
    chars: 0,
    ...(extracted.pages ? { pages: extracted.pages } : null),
    status: 'needs-ai',
    problem: WHY[extracted.why],
    hasOriginal: true,
  };
  dispatch({ type: 'saveNotebookSource', source });
  return { ok: true, source, needsAi: true };
}

/** Base64 on the web, where the browser has btoa. */
function toBase64(bytes: Uint8Array) {
  return globalThis.btoa(latin1(bytes));
}

/** Reads a picked file and adds it to the notebook. `title` names it (a photo's), instead of its file name. */
export async function addPickedFile(
  file: PickedFile,
  context: AddContext & { title?: string; onProgress?: (done: number, total: number) => void },
): Promise<AddOutcome> {
  if ((file.size ?? 0) > MAX_FILE) return { ok: false, name: file.name, problem: 'That file is too large to add (over 60 MB).' };
  const same = duplicateOf(
    context.sources,
    (s) => s.notebookId === context.notebookId && s.origin === 'file' && s.fileName === file.name && !!file.size && s.bytes === file.size,
  );
  if (same) return { ok: false, name: file.name, problem: `It's already in this notebook as "${same.title}".`, existing: same };
  let bytes: Uint8Array;
  try {
    bytes = await readBytes(file);
  } catch {
    return { ok: false, name: file.name, problem: "That file couldn't be opened. If it's in a cloud drive, download it to the phone first." };
  }
  if (bytes.length > MAX_FILE) return { ok: false, name: file.name, problem: 'That file is too large to add (over 60 MB).' };
  const extracted = await extractFile({ bytes, name: file.name, mimeType: file.mimeType }, context.onProgress);
  return saveExtracted(extracted, { name: file.name, mimeType: file.mimeType, size: bytes.length, origin: 'file', title: context.title }, { uri: file.uri, bytes }, context);
}

/** Adds a photo (read by AI like a picture file) or a video from the camera or the gallery. */
export async function addMedia(pick: MediaPick, context: AddContext & { onProgress?: (done: number, total: number) => void }): Promise<AddOutcome> {
  const title = mediaTitle(pick, context.now);
  if (pick.kind === 'video') return addVideo(pick, title, context);
  return addPickedFile({ name: pick.name, uri: pick.uri, mimeType: pick.mimeType, size: pick.size, webFile: pick.webFile }, { ...context, title });
}

/**
 * Keeps a video in the notebook. AI writes out what's said and shown in it when asked (see
 * services/notebook/video), or the student adds their own notes; until then it has no text.
 */
async function addVideo(pick: MediaPick, title: string, context: AddContext): Promise<AddOutcome> {
  const size = pick.size ?? pick.webFile?.size ?? 0;
  if (size > MAX_VIDEO) return { ok: false, name: pick.name, problem: 'That video is too large to add (over 500 MB). Trim it to the part you need, then add it again.' };
  const same = duplicateOf(context.sources, (s) => s.notebookId === context.notebookId && s.format === 'video' && s.fileName === pick.name && !!size && s.bytes === size);
  if (same) return { ok: false, name: pick.name, problem: `It's already in this notebook as "${same.title}".`, existing: same };
  const id = makeId();
  const ext = videoExtension(pick.name, pick.mimeType);
  const web = Platform.OS === 'web';
  let blob = pick.webFile;
  if (web && !blob) {
    try {
      blob = await (await fetch(pick.uri)).blob();
    } catch {
      blob = undefined;
    }
  }
  const kept = await keepOriginal(id, web ? { blob } : { uri: pick.uri, move: true }, ext);
  if (!kept) return { ok: false, name: pick.name, problem: "That video couldn't be saved on this phone. Check there's free space, then try again." };
  const source: NotebookSource = {
    id,
    notebookId: context.notebookId,
    title,
    format: 'video',
    origin: 'file',
    fileName: pick.name,
    mimeType: videoMime(ext, pick.mimeType),
    ...(size ? { bytes: size } : null),
    ...(pick.seconds ? { seconds: Math.round(pick.seconds) } : null),
    ext,
    chars: 0,
    status: 'needs-ai',
    problem: WHY.video,
    hasOriginal: true,
    addedAt: context.now,
  };
  context.dispatch({ type: 'saveNotebookSource', source });
  return { ok: true, source, needsAi: true };
}

/** Fetches a website link (or a link to a file) and adds what it says. */
export async function addLink(input: string, context: AddContext & { signal?: AbortSignal; fetch?: Fetch }): Promise<AddOutcome> {
  const result = await readLink(input, { signal: context.signal, ...(context.fetch ? { fetch: context.fetch } : null) });
  if (!result.ok) return { ok: false, name: input.trim(), problem: result.problem };
  const same = duplicateOf(context.sources, (s) => s.notebookId === context.notebookId && s.origin === 'link' && s.url === result.url);
  if (same) return { ok: false, name: result.url, problem: `That link is already in this notebook as "${same.title}".`, existing: same };
  if (result.kind === 'file') {
    return saveExtracted(
      result.extracted,
      {
        name: result.name,
        mimeType: result.mimeType,
        size: result.bytes.length,
        url: result.url,
        origin: 'link',
        // A Google Doc, Sheet or Slides export has no name of its own: its first line is its title.
        title: result.google && result.extracted.status === 'ready' ? titleFromText(result.extracted.text) : undefined,
      },
      { bytes: result.bytes },
      context,
    );
  }
  const id = makeId();
  const text = result.text.slice(0, MAX_SOURCE_TEXT);
  await saveText('source', id, text);
  const source: NotebookSource = {
    id,
    notebookId: context.notebookId,
    title: result.title?.slice(0, 120) || hostTitle(result.url),
    format: 'link',
    origin: 'link',
    url: result.url,
    chars: text.length,
    status: 'ready',
    ...(result.via === 'reader' ? { note: 'Read through the r.jina.ai reader service: the page could not be read directly.' } : null),
    addedAt: context.now,
  };
  context.dispatch({ type: 'saveNotebookSource', source });
  return { ok: true, source, needsAi: false };
}

/** Adds text the student pasted or typed. */
export async function addPastedText(input: { title: string; text: string }, context: Omit<AddContext, 'sources'>): Promise<AddOutcome> {
  const text = cleanText(input.text).slice(0, MAX_SOURCE_TEXT);
  if (!text) return { ok: false, name: input.title || 'Pasted text', problem: 'Paste or type some text first.' };
  const id = makeId();
  await saveText('source', id, text);
  const source: NotebookSource = {
    id,
    notebookId: context.notebookId,
    title: input.title.trim().slice(0, 120) || titleFromText(text),
    format: 'text',
    origin: 'text',
    chars: text.length,
    status: 'ready',
    addedAt: context.now,
  };
  context.dispatch({ type: 'saveNotebookSource', source });
  return { ok: true, source, needsAi: false };
}

export async function removeSource(source: Pick<NotebookSource, 'id' | 'ext'>, dispatch: Dispatch) {
  await deleteSourceFiles(source.id, source.ext);
  dispatch({ type: 'removeNotebookSource', id: source.id });
}

/**
 * The student's own notes on a video (or a transcript they pasted) become its text, so it can be
 * studied like any other source. What AI wrote out from it, if anything, stays below them.
 */
export async function saveVideoNotes(source: NotebookSource, notes: string, written: string | null, dispatch: Dispatch): Promise<NotebookSource> {
  const own = cleanText(notes);
  const ai = written ? aiPart(written) : '';
  const text = [own ? `## My notes\n${own}` : '', ai].filter(Boolean).join('\n\n').slice(0, MAX_SOURCE_TEXT);
  await saveText('source', source.id, text);
  const updated: NotebookSource = text
    ? { ...source, chars: text.length, status: 'ready', problem: undefined }
    : { ...source, chars: 0, status: 'needs-ai', problem: WHY.video, readByAi: undefined, note: undefined };
  dispatch({ type: 'saveNotebookSource', source: updated });
  return updated;
}

export const AI_HEADING = '## Written out by AI';

/** The part of a video's text that AI wrote, with its heading; '' when there's none. */
function aiPart(text: string) {
  const at = text.indexOf(AI_HEADING);
  return at >= 0 ? text.slice(at).trim() : '';
}

/** The student's own notes in a video's text, without their heading. */
export function ownVideoNotes(text: string) {
  const at = text.indexOf(AI_HEADING);
  const own = (at >= 0 ? text.slice(0, at) : text).trim();
  return own.replace(/^## My notes\n?/, '').trim();
}

/** A video's text once AI has written it out: the student's notes first, if any. */
export function withAiTranscript(current: string | null, written: string) {
  const own = current ? ownVideoNotes(current) : '';
  return [own ? `## My notes\n${own}` : '', `${AI_HEADING}\n${written.trim()}`].filter(Boolean).join('\n\n');
}

const TRANSCRIBE = `You turn a student's study file (a photo of notes, a scanned page, slides, a diagram or a PDF) into clean text for their study notebook.

- Write out all of the text, word for word, in reading order. Keep headings as lines starting with #, points as lines starting with "- ", tables as rows with " | " between cells, and equations in plain text (like x^2 + 3x - 4 = 0).
- For handwriting, write what it says. Mark a word you can't read as [unclear].
- Describe each diagram, chart or figure in a short paragraph starting "Figure:", with its labels and what it shows.
- If it's a photo or drawing with little or no text, describe what it shows in detail, as notes a student could revise from.
- For a file with several pages, start each page with a line "## Page N".
- Write only the file's content: no introduction, no comments about the file or this task.`;

export type AiReadResult = { ok: true; source: NotebookSource } | ({ ok: false } & FailureText);

/**
 * Gemini reads a kept picture or scanned PDF and its text becomes the source's text. Only Gemini
 * reads files, so this uses the student's Gemini key whichever service they chose.
 */
export async function readSourceWithAi(
  source: NotebookSource,
  setup: Setup,
  context: {
    dispatch: Dispatch;
    signal: AbortSignal;
    fetch?: FetchLike;
    onText?: (chars: number) => void;
    /** A video's upload: how much is sent (0 to 1), then 'processing' while Google gets it ready. */
    onStep?: (step: 'uploading' | 'processing' | 'writing', progress?: number) => void;
  },
): Promise<AiReadResult> {
  if (source.format === 'video') return readVideo(source, setup, context);
  const data = await loadOriginalBase64(source.id);
  if (!data) {
    return {
      ok: false,
      text:
        Platform.OS === 'web'
          ? 'The browser keeps the original file only until the page closes. Remove this source and add the file again.'
          : "The original file isn't on this phone any more. Remove this source and add the file again.",
    };
  }
  const generator = makeGenerator(setup, context.fetch ?? aiFetch);
  let streamed = 0;
  try {
    const reply = await generator.generate({
      system: TRANSCRIBE,
      turns: [{ role: 'user', text: `Write out "${source.title}" as text, following your instructions.` }],
      files: [{ mimeType: source.mimeType ?? (source.format === 'pdf' ? 'application/pdf' : 'image/jpeg'), data }],
      maxOutputTokens: 32_768,
      signal: context.signal,
      onText: (delta) => {
        streamed += delta.length;
        context.onText?.(streamed);
      },
      onReset: () => {
        streamed = 0;
        context.onText?.(0);
      },
    });
    if (reply.finish === 'blocked') return { ok: false, text: "Gemini wouldn't read this file. Try a different picture or file." };
    const text = cleanText(reply.text).slice(0, MAX_SOURCE_TEXT);
    if (text.length < 2) return { ok: false, text: 'No text came back. Try again, or use a clearer picture.' };
    await saveText('source', source.id, text);
    // A photo named only by when it was taken is named by its first heading instead.
    const heading = /^#\s+(.{3,90})$/m.exec(text.split('\n', 1)[0])?.[1].trim();
    const updated: NotebookSource = {
      ...source,
      ...(heading && isMadeUpTitle(source.title) ? { title: heading } : null),
      chars: text.length,
      status: 'ready',
      problem: undefined,
      readByAi: true,
      note: `Read by ${modelLabel(reply.provider, reply.model)}${reply.finish === 'length' ? '. Very long: only the first part was read.' : '.'}`,
    };
    context.dispatch({ type: 'saveNotebookSource', source: updated });
    return { ok: true, source: updated };
  } catch (error) {
    if (context.signal.aborted) return { ok: false, text: 'Stopped.' };
    return { ok: false, ...(error instanceof ProviderError ? describeFailure('error', error) : { text: "Couldn't reach Gemini. Check your connection and try again." }) };
  }
}


/** Gemini watches a kept video and writes out what's said and shown; the student's notes stay on top. */
async function readVideo(
  source: NotebookSource,
  setup: Setup,
  context: Parameters<typeof readSourceWithAi>[2],
): Promise<AiReadResult> {
  const result = await readVideoWithAi(source, setup, context);
  if (!result.ok) return result;
  // The student may have added notes while it was being written out: they stay on top.
  const current = await loadText('source', source.id);
  const text = withAiTranscript(current, cleanText(result.text)).slice(0, MAX_SOURCE_TEXT);
  await saveText('source', source.id, text);
  const updated: NotebookSource = {
    ...source,
    ...(result.title && isMadeUpTitle(source.title) ? { title: result.title } : null),
    chars: text.length,
    status: 'ready',
    problem: undefined,
    readByAi: true,
    note: `Written out by ${result.model}${result.cut ? '. Very long: only the first part was written out.' : '.'}`,
  };
  context.dispatch({ type: 'saveNotebookSource', source: updated });
  return { ok: true, source: updated };
}
