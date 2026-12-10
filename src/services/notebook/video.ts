/**
 * Videos in the Study Notebook: their file types, and Gemini watching one to write out what's
 * said and shown in it, on the student's Gemini key (only Gemini watches video).
 *
 * A short video goes with the request itself. A longer one is first uploaded to Google's Files
 * API, straight from the phone's storage, which keeps it for 48 hours: that works on the phone
 * only. Video is read at Gemini's low media resolution, which is plenty for speech, boards and
 * slides and uses far less of the free limit.
 * https://ai.google.dev/gemini-api/docs/video-understanding
 */
import { UploadType, type File } from 'expo-file-system';
import { Platform } from 'react-native';

import { describeFailure } from '@/services/ai/agent';
import { googleError, ProviderError, type FailureText } from '@/services/ai/errors';
import { GEMINI_BASE } from '@/services/ai/gemini';
import { aiFetch } from '@/services/ai/http';
import { makeGenerator, type Setup } from '@/services/ai/llm';
import { modelLabel } from '@/services/ai/providers';
import { pause, type FetchLike } from '@/services/ai/sse';
import type { InlineFile } from '@/services/ai/transcript';
import { MAX_AI_FILE } from '@/services/notebook/extract';
import { loadOriginalBase64, originalOnPhone } from '@/services/notebook/storage';
import type { NotebookSource } from '@/store/types';

const TYPES: Record<string, string> = {
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  mov: 'video/quicktime',
  '3gp': 'video/3gpp',
  '3gpp': 'video/3gpp',
  webm: 'video/webm',
  mkv: 'video/x-matroska',
  avi: 'video/x-msvideo',
  mpeg: 'video/mpeg',
  mpg: 'video/mpeg',
  wmv: 'video/x-ms-wmv',
  flv: 'video/x-flv',
};

/** The types Gemini watches, by the names it uses for them. */
const FOR_GEMINI: Record<string, string> = {
  'video/mp4': 'video/mp4',
  'video/quicktime': 'video/mov',
  'video/mov': 'video/mov',
  'video/3gpp': 'video/3gpp',
  'video/webm': 'video/webm',
  'video/x-msvideo': 'video/avi',
  'video/avi': 'video/avi',
  'video/mpeg': 'video/mpeg',
  'video/mpg': 'video/mpg',
  'video/x-ms-wmv': 'video/wmv',
  'video/wmv': 'video/wmv',
  'video/x-flv': 'video/x-flv',
};

/** A video's file extension, from its name or type ("mp4" when neither says). */
export function videoExtension(name: string, mimeType?: string) {
  const ext = /\.([a-z0-9]{2,4})$/i.exec(name.trim())?.[1].toLowerCase();
  if (ext && TYPES[ext]) return ext;
  return Object.entries(TYPES).find(([, mime]) => mime === mimeType)?.[0] ?? 'mp4';
}

export function videoMime(ext: string, mimeType?: string) {
  return mimeType?.startsWith('video/') ? mimeType : (TYPES[ext] ?? 'video/mp4');
}

/** The type to tell Gemini, or null for a video it can't watch. */
export function geminiVideoType(mimeType: string | undefined) {
  return FOR_GEMINI[(mimeType ?? 'video/mp4').toLowerCase()] ?? null;
}

/** Videos up to this size go with the request; larger ones are uploaded first. */
export const INLINE_VIDEO = MAX_AI_FILE;

/** The step a video read is at: uploading (with how much is sent), Google getting it ready, Gemini writing. */
export type VideoStep = 'uploading' | 'processing' | 'writing';

const WATCH = `You turn a video a Nigerian student recorded or saved (a lecture, a tutorial, a class demonstration or a screen recording) into notes they can revise from.

Write, in this order:
# A short title for what the video is about
## What was said
What is said, word for word as far as you can, in paragraphs, in the language spoken. Start each paragraph with its time in square brackets, like [02:15]. Leave out filler sounds and false starts. Mark a word you can't make out as [unclear]. If nothing is said, write one line saying so.
## What was shown
The text on the board, slides or screen, written out (equations in plain text, like x^2 + 3x - 4 = 0), and each diagram, experiment or demonstration described in a short paragraph that starts with its time.

Write only the notes: no introduction, and no comments about the video or this task.`;

export type VideoReadResult = { ok: true; text: string; title?: string; model: string; cut: boolean } | ({ ok: false } & FailureText);

const gone = (): VideoReadResult => ({
  ok: false,
  text:
    Platform.OS === 'web'
      ? 'The browser keeps a video only until the page closes. Remove this video and add it again.'
      : "The video isn't on this phone any more. Remove it and add it again.",
});

function failed(error: unknown, signal: AbortSignal): { ok: false } & FailureText {
  if (signal.aborted) return { ok: false, text: 'Stopped.' };
  if (error instanceof ProviderError) return { ok: false, ...describeFailure('error', error) };
  return { ok: false, text: "Couldn't reach Gemini. Check your connection and try again." };
}

/**
 * Gemini watches a kept video and writes out what's said and shown in it. `onStep` follows a
 * long video's upload; `onText` the write-up as it streams in.
 */
export async function readVideoWithAi(
  source: NotebookSource,
  setup: Setup,
  context: {
    signal: AbortSignal;
    fetch?: FetchLike;
    onText?: (chars: number) => void;
    onStep?: (step: VideoStep, progress?: number) => void;
  },
): Promise<VideoReadResult> {
  const mimeType = geminiVideoType(source.mimeType);
  if (!mimeType) return { ok: false, text: 'AI watches MP4, MOV, WEBM, 3GP, AVI, MPEG and WMV videos. Save this one as an MP4, then add it again.' };
  const fetchImpl = context.fetch ?? aiFetch;
  let file: InlineFile;
  if ((source.bytes ?? 0) <= INLINE_VIDEO) {
    const data = await loadOriginalBase64(source.id, source.ext);
    if (!data) return gone();
    file = { mimeType, data };
  } else {
    const onPhone = originalOnPhone(source.id, source.ext);
    if (!onPhone) {
      if (Platform.OS === 'web') return { ok: false, text: 'In the browser, AI writes out videos up to 14 MB. Open SchoolVault on your phone for longer videos.' };
      return gone();
    }
    const uploaded = await uploadVideo(onPhone, { mimeType, title: source.title, key: setup.key, fetch: fetchImpl, signal: context.signal, onStep: context.onStep });
    if (!uploaded.ok) return uploaded;
    file = { mimeType, fileUri: uploaded.uri };
  }

  context.onStep?.('writing');
  const generator = makeGenerator(setup, fetchImpl);
  let streamed = 0;
  try {
    const reply = await generator.generate({
      system: WATCH,
      turns: [{ role: 'user', text: `Write out the video "${source.title}" as notes, following your instructions.` }],
      files: [file],
      lowMedia: true,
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
    if (reply.finish === 'blocked') return { ok: false, text: "Gemini wouldn't watch this video. Try a different one." };
    const { title, body } = splitTitle(reply.text);
    if (body.length < 2) return { ok: false, text: 'Nothing came back. Try again.' };
    return { ok: true, text: body, ...(title ? { title } : null), model: modelLabel(reply.provider, reply.model), cut: reply.finish === 'length' };
  } catch (error) {
    return failed(error, context.signal);
  }
}

/** The "# Title" line Gemini starts with, and the notes after it. */
export function splitTitle(text: string): { title?: string; body: string } {
  const trimmed = text.trim();
  const match = /^#\s+(.+)\n/.exec(trimmed);
  if (!match) return { body: trimmed };
  return { title: match[1].trim().slice(0, 90), body: trimmed.slice(match[0].length).trim() };
}

/**
 * Uploads a video to Google's Files API (a resumable upload, sent in one go) and waits until
 * Google has it ready to watch. Its address is good for 48 hours.
 * https://ai.google.dev/api/files
 */
async function uploadVideo(
  file: File,
  options: { mimeType: string; title: string; key: string; fetch: FetchLike; signal: AbortSignal; onStep?: (step: VideoStep, progress?: number) => void },
): Promise<{ ok: true; uri: string } | ({ ok: false } & FailureText)> {
  const { key, signal } = options;
  options.onStep?.('uploading', 0);
  let url: string | null;
  try {
    const start = await options.fetch('https://generativelanguage.googleapis.com/upload/v1beta/files', {
      method: 'POST',
      headers: {
        'x-goog-api-key': key,
        'x-goog-upload-protocol': 'resumable',
        'x-goog-upload-command': 'start',
        'x-goog-upload-header-content-length': String(file.size),
        'x-goog-upload-header-content-type': options.mimeType,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ file: { display_name: options.title.slice(0, 120) } }),
      signal,
    });
    if (!start.ok) throw googleError(start.status, await start.text().catch(() => ''), start.headers.get('retry-after'));
    url = start.headers.get('x-goog-upload-url');
  } catch (error) {
    return failed(error, signal);
  }
  if (!url) return { ok: false, text: "Google didn't take the video. Try again." };

  let body: string;
  try {
    const sent = await file.upload(url, {
      httpMethod: 'POST',
      uploadType: UploadType.BINARY_CONTENT,
      headers: { 'x-goog-upload-offset': '0', 'x-goog-upload-command': 'upload, finalize' },
      onProgress: ({ bytesSent, totalBytes }) => options.onStep?.('uploading', totalBytes > 0 ? Math.min(1, bytesSent / totalBytes) : 0),
      sessionType: 'foreground',
      signal,
    });
    if (sent.status < 200 || sent.status >= 300) throw googleError(sent.status, sent.body, sent.headers['retry-after'] ?? sent.headers['Retry-After']);
    body = sent.body;
  } catch (error) {
    if (signal.aborted) return { ok: false, text: 'Stopped.' };
    if (error instanceof ProviderError) return failed(error, signal);
    return { ok: false, text: 'The video upload was cut off. Check your connection and try again.' };
  }

  let info: { name?: string; uri?: string; state?: string } = {};
  try {
    info = (JSON.parse(body) as { file?: typeof info }).file ?? {};
  } catch {
    info = {};
  }
  if (!info.name || !info.uri) return { ok: false, text: "Google didn't take the video. Try again." };

  // Google gets the video ready to watch: a few seconds, or a minute or two for a long one.
  options.onStep?.('processing');
  let state = info.state ?? 'PROCESSING';
  for (let i = 0; state !== 'ACTIVE'; i++) {
    if (state === 'FAILED') return { ok: false, text: "Google couldn't open this video. Try another one, or save it as an MP4." };
    if (i >= 150) return { ok: false, text: 'Google is taking too long to get this video ready. Try again later.' };
    await pause(i < 5 ? 2_000 : 4_000, signal);
    if (signal.aborted) return { ok: false, text: 'Stopped.' };
    try {
      const check = await options.fetch(`${GEMINI_BASE}/${info.name}`, { headers: { 'x-goog-api-key': key }, signal });
      if (!check.ok) throw googleError(check.status, await check.text().catch(() => ''), check.headers.get('retry-after'));
      state = ((await check.json()) as { state?: string }).state ?? state;
    } catch (error) {
      return failed(error, signal);
    }
  }
  return { ok: true, uri: info.uri };
}
