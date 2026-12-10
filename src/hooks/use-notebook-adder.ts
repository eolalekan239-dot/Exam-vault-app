import { useEffect, useRef, useState } from 'react';

import { geminiSetup, useAiConfig } from '@/services/ai/settings';
import { addLink, addMedia, addPastedText, addPickedFile, pickFiles, type AddOutcome, type MediaPick, type PickedFile } from '@/services/notebook/add';
import { pickMedia, type MediaFrom } from '@/services/notebook/media';
import { contentsLine, fileSize, readsByItself } from '@/services/notebook/notebooks';
import { startRead } from '@/services/notebook/runs';
import { useStore } from '@/store/app-store';
import type { AppData, NotebookSource } from '@/store/types';
import { haptic } from '@/utils/haptics';

/** What adding just did. `settings`: a permission was refused for good, so only the phone's settings can allow it. */
export type AdderStatus = { tone: 'success' | 'danger'; text: string; settings?: boolean } | null;

/** Where to add from: the gallery or the camera (see services/notebook/media), or the file picker. */
export type PickFrom = MediaFrom | 'file';

type Item = { kind: 'file'; file: PickedFile } | { kind: 'media'; pick: MediaPick };

/**
 * Adding to a notebook: photos and videos from the gallery or the camera, files of any kind,
 * website links and pasted text. Photos, scanned pages and short videos go to Gemini to read
 * as soon as they're added. `target` gives the notebook to add to at that moment (it may make
 * one, like SchoolVault AI's chat notebook). With `reuse`, something already in the notebook
 * counts as added (the chat attaches it again) instead of being a problem.
 */
export function useNotebookAdder(target: () => string, options: { reuse?: boolean } = {}) {
  const reuse = !!options.reuse;
  const { data, dispatch } = useStore();
  const config = useAiConfig();
  const [busy, setBusy] = useState<string | null>(null);
  const [status, setStatus] = useState<AdderStatus>(null);
  const dataRef = useRef<AppData>(data);
  const busyRef = useRef(false);
  useEffect(() => {
    dataRef.current = data;
  }, [data]);

  /** Starts AI reading what needs it and says what happened. */
  const finish = (added: NotebookSource[], problems: string[], reused: NotebookSource[] = []) => {
    const reader = geminiSetup(config);
    const waiting = added.filter((s) => s.status === 'needs-ai');
    const reading = reader ? waiting.filter(readsByItself) : [];
    if (reader) for (const source of reading) startRead(source, reader, dispatch);
    const parts: string[] = [];
    if (added.length) parts.push(addedText(added, waiting, reading, !!reader));
    parts.push(...problems);
    if (parts.length) setStatus({ tone: problems.length && !added.length && !reused.length ? 'danger' : 'success', text: parts.join('\n') });
    if (added.length || reused.length) haptic.success();
    else if (problems.length) haptic.error();
  };

  const addItems = async (items: Item[]) => {
    const notebookId = target();
    const added: NotebookSource[] = [];
    const reused: NotebookSource[] = [];
    const problems: string[] = [];
    let known = dataRef.current.notebook.sources;
    const photos = items.filter((i) => i.kind === 'media' && i.pick.kind === 'photo').length;
    let photo = 0;
    for (const [i, item] of items.entries()) {
      const context = { notebookId, sources: known, dispatch, now: Date.now() };
      let outcome: AddOutcome;
      if (item.kind === 'file') {
        const counter = items.length > 1 ? ` (${i + 1} of ${items.length})` : '';
        setBusy(`Reading ${item.file.name}${counter}…`);
        outcome = await addPickedFile(item.file, { ...context, onProgress: (done, total) => setBusy(`Reading ${item.file.name}${counter}: page ${done} of ${total}…`) });
      } else {
        if (item.pick.kind === 'photo') photo += 1;
        setBusy(item.pick.kind === 'video' ? 'Saving the video…' : photos > 1 ? `Adding photo ${photo} of ${photos}…` : 'Adding the photo…');
        outcome = await addMedia(item.pick, context);
      }
      if (outcome.ok) {
        added.push(outcome.source);
        known = [outcome.source, ...known];
      } else if (reuse && outcome.existing) reused.push(outcome.existing);
      else problems.push(items.length > 1 || item.kind === 'file' ? `${outcome.name}: ${outcome.problem}` : outcome.problem);
    }
    setBusy(null);
    finish(added, problems, reused);
    return [...added, ...reused];
  };

  /** Frees the adder for the next tap and clears the busy line, however the work ended. */
  const release = () => {
    busyRef.current = false;
    setBusy(null);
  };

  const pickAndAdd = async (from: PickFrom, onPicked?: () => void): Promise<NotebookSource[]> => {
    let items: Item[];
    if (from === 'file') {
      let files: PickedFile[];
      try {
        files = await pickFiles(true);
      } catch {
        files = [];
        setStatus({ tone: 'danger', text: "Your files couldn't open. Try again." });
      }
      items = files.map((file) => ({ kind: 'file', file }));
    } else {
      const result = await pickMedia(from);
      if (!result.ok) {
        onPicked?.();
        if (!result.cancelled) {
          haptic.error();
          setStatus({ tone: 'danger', text: result.problem, ...(result.settings ? { settings: true } : null) });
        }
        return [];
      }
      items = result.picks.map((pick) => ({ kind: 'media', pick }));
    }
    onPicked?.();
    if (!items.length) return [];
    return addItems(items);
  };

  /**
   * Opens the gallery, the camera or the file picker, and adds what the student picks. On the
   * web it must be called straight from a tap. `onPicked` runs once the picker has closed.
   */
  const add = (from: PickFrom, options: { onPicked?: () => void } = {}): Promise<NotebookSource[]> => {
    if (busyRef.current) return Promise.resolve([]);
    setStatus(null);
    busyRef.current = true;
    return pickAndAdd(from, options.onPicked).finally(release);
  };

  const fetchLink = async (url: string): Promise<NotebookSource | null> => {
    const outcome = await addLink(url, { notebookId: target(), sources: dataRef.current.notebook.sources, dispatch, now: Date.now() });
    setBusy(null);
    if (outcome.ok) {
      finish([outcome.source], []);
      return outcome.source;
    }
    if (reuse && outcome.existing) {
      finish([], [], [outcome.existing]);
      return outcome.existing;
    }
    finish([], [outcome.problem]);
    return null;
  };

  /** Fetches a website link (or a link to a file) and adds its text. */
  const addUrl = (url: string): Promise<NotebookSource | null> => {
    if (busyRef.current || !url.trim()) return Promise.resolve(null);
    busyRef.current = true;
    setStatus(null);
    setBusy('Fetching the page…');
    return fetchLink(url).finally(release);
  };

  /** Saves pasted or typed text as a source. */
  const addText = async (title: string, text: string): Promise<NotebookSource | null> => {
    if (busyRef.current) return null;
    const outcome = await addPastedText({ title, text }, { notebookId: target(), dispatch, now: Date.now() });
    if (outcome.ok) {
      finish([outcome.source], []);
      return outcome.source;
    }
    setStatus({ tone: 'danger', text: outcome.problem });
    return null;
  };

  return { busy, status, setStatus, add, addUrl, addText };
}

/** "Added 3 photos. Gemini is reading them." */
function addedText(added: NotebookSource[], waiting: NotebookSource[], reading: NotebookSource[], canRead: boolean) {
  const names = added.length === 1 ? `"${added[0].title}"` : contentsLine(added).replace(/ · /g, ', ');
  const parts = [`Added ${names}.`];
  if (!waiting.length) return parts[0];
  if (!canRead) {
    parts.push('AI reads photos, videos and scanned pages with a free Gemini key: add one in AI settings, or open a video to add your own notes.');
    return parts.join(' ');
  }
  if (reading.length) {
    const video = reading.length === 1 && reading[0].format === 'video';
    if (reading.length === added.length) parts.push(reading.length === 1 ? `Gemini is ${video ? 'writing it out' : 'reading it'}.` : 'Gemini is reading them.');
    else parts.push(`Gemini is reading ${reading.length === 1 ? `"${reading[0].title}"` : `${reading.length} of them`}.`);
  }
  const big = waiting.filter((s) => !reading.includes(s));
  if (big.length === 1) {
    const size = big[0].bytes ? ` (${fileSize(big[0].bytes)})` : '';
    parts.push(`"${big[0].title}"${size} is long: open it to have AI write it out over Wi-Fi, or add your own notes.`);
  } else if (big.length > 1) parts.push(`${big.length} videos are long: open each to have AI write it out, or add your own notes.`);
  return parts.join(' ');
}
