/**
 * Voice: the recordings behind voice notes and spoken questions to SchoolVault AI, where they are
 * kept, and writing them out with Gemini (on the student's Gemini key, whichever AI service they
 * chose: only Gemini listens to audio).
 *
 * Recordings are AAC in an ADTS stream (.aac), mono at 32 kb/s: small for speech, played by
 * both phones, and a format Gemini takes as audio/aac.
 */
import { Directory, File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';

import { describeFailure } from '@/services/ai/agent';
import { ProviderError, type FailureText } from '@/services/ai/errors';
import { aiFetch } from '@/services/ai/http';
import { makeGenerator, type Setup } from '@/services/ai/llm';
import type { FetchLike } from '@/services/ai/sse';

export { voiceClock } from '@/utils/time';

/** Recording works on the phones; the web build has no microphone recording here. */
export const VOICE_AVAILABLE = Platform.OS === 'ios' || Platform.OS === 'android';

export const VOICE_MIME = 'audio/aac';
export const VOICE_EXTENSION = '.aac';
export const VOICE_SAMPLE_RATE = 22_050;
export const VOICE_BIT_RATE = 32_000;

/** A voice note stops by itself at 45 minutes: about 11 MB, inside what Gemini takes in one go. */
export const MAX_NOTE_SECONDS = 45 * 60;
/** A spoken question stops by itself at two minutes. */
export const MAX_MESSAGE_SECONDS = 2 * 60;
/** Gemini takes 20 MB in one request; base64 is a third bigger than the file. */
const MAX_BASE64 = 19_000_000;

/* ------------------------------------------------------------ files */

const FOLDER = 'voice';

function folder() {
  const dir = new Directory(Paths.document, FOLDER);
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  return dir;
}

const safe = (name: string) => name.replace(/[^\w.-]/g, '_');

/** A kept recording, by the file name saved with its note. */
export const voiceFile = (name: string) => new File(Paths.document, FOLDER, safe(name));

/**
 * Moves a new recording into the app's own folder for good, named for its note. Returns the
 * kept file's name, or null when the recording couldn't be kept.
 */
export async function keepRecording(uri: string, noteId: string): Promise<string | null> {
  const name = `${safe(noteId)}${VOICE_EXTENSION}`;
  try {
    const target = new File(folder(), name);
    if (target.exists) target.delete();
    await new File(uri).copy(target);
    deleteRecording(uri);
    return name;
  } catch {
    return null;
  }
}

/** Deletes a recording: a kept voice note (by file name) or a fresh one (by its uri). */
export function deleteRecording(fileOrUri: string | undefined) {
  if (!fileOrUri) return;
  try {
    const file = /^[\w.-]+$/.test(fileOrUri) ? voiceFile(fileOrUri) : new File(fileOrUri);
    if (file.exists) file.delete();
  } catch {
    // Already gone.
  }
}

/** Where a kept recording plays from, or null when it isn't on this phone (like a note restored on another phone). */
export function recordingOnPhone(name: string): string | null {
  try {
    const file = voiceFile(name);
    return file.exists ? file.uri : null;
  } catch {
    return null;
  }
}

/**
 * Deletes kept recordings that no note uses any more, like one whose note was never saved
 * because the app closed. Only call it with the notes loaded: `used` is every note's file.
 */
export function pruneRecordings(used: Set<string>) {
  try {
    const dir = new Directory(Paths.document, FOLDER);
    if (!dir.exists) return;
    for (const entry of dir.list()) {
      if (entry instanceof File && !used.has(entry.name)) entry.delete();
    }
  } catch {
    // Tidying up can wait for next time.
  }
}

/** Deletes every kept recording, for resetting the app. */
export function deleteAllRecordings() {
  try {
    const dir = new Directory(Paths.document, FOLDER);
    if (dir.exists) dir.delete();
  } catch {
    // Nothing to delete.
  }
}

/* ------------------------------------------------------------ writing out */

const PROMPTS = {
  message: `You write out what a Nigerian student says to their study assistant, from a short recording.
- Write exactly what they say, in the language they speak (English, Nigerian Pidgin, Yoruba, Hausa or Igbo), with normal punctuation.
- Leave out sounds like "em" or "ehn" and false starts. Don't answer it, translate it or add anything.
- If nothing is said, or no words can be made out, write nothing at all.`,
  note: `You write out a student's voice note so they can read and revise from it in their notes.
- Write what they say, in the language they speak, with punctuation and paragraphs. Where they list things, use lines starting with "- ".
- Leave out filler sounds and false starts, but keep their own words and meaning. Don't add to it, comment on it or summarise it.
- Write maths and science in plain text, like x^2 + 3x - 4 = 0.
- If nothing is said, or no words can be made out, write nothing at all.`,
};

export type VoiceKind = keyof typeof PROMPTS;

export type TranscribeResult = { ok: true; text: string } | ({ ok: false } & FailureText);

/**
 * Gemini writes out a recording: what the student said to SchoolVault AI (`message`) or a voice
 * note, tidied for reading (`note`). `onText` gets the text so far as it streams in.
 */
export async function transcribe(
  file: File,
  kind: VoiceKind,
  setup: Setup,
  options: { signal: AbortSignal; fetch?: FetchLike; onText?: (text: string) => void },
): Promise<TranscribeResult> {
  let data: string;
  try {
    data = await file.base64();
  } catch {
    return { ok: false, text: "The recording couldn't be read. Record it again." };
  }
  if (!data) return { ok: false, text: 'The recording is empty. Record it again.' };
  if (data.length > MAX_BASE64) return { ok: false, text: 'This recording is too long for AI to write out in one go.' };
  const generator = makeGenerator(setup, options.fetch ?? aiFetch);
  let text = '';
  try {
    const reply = await generator.generate({
      system: PROMPTS[kind],
      turns: [{ role: 'user', text: kind === 'message' ? 'Write out what I said in this recording.' : 'Write out my voice note.' }],
      files: [{ mimeType: VOICE_MIME, data }],
      maxOutputTokens: kind === 'message' ? 2_048 : 16_384,
      signal: options.signal,
      onText: (delta) => {
        text += delta;
        options.onText?.(text);
      },
      onReset: () => {
        text = '';
        options.onText?.('');
      },
    });
    if (reply.finish === 'blocked') return { ok: false, text: "Gemini wouldn't write out this recording." };
    const written = reply.text.trim();
    if (!written) return { ok: false, text: 'No words were heard. Try again, closer to the phone.' };
    return { ok: true, text: written };
  } catch (error) {
    if (options.signal.aborted) return { ok: false, text: 'Stopped.' };
    return { ok: false, ...(error instanceof ProviderError ? describeFailure('error', error) : { text: "Couldn't reach Gemini. Check your connection and try again." }) };
  }
}
