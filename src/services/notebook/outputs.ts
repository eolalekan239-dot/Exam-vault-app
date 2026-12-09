import { saveText } from '@/services/notebook/storage';
import { makeId, type StoreAction } from '@/store/app-store';
import type { NotebookOutput, NotebookOutputKind } from '@/store/types';

const flat = (text: string) => text.replace(/[#*_>`]+/g, '').replace(/\s+/g, ' ').trim();

/** A short title from a question or a write-up's first line. */
export function titleFrom(text: string, max = 70) {
  const line = flat(text.split('\n').find((l) => l.trim()) ?? '');
  return line.length > max ? `${line.slice(0, max - 1)}…` : line || 'Untitled';
}

/**
 * Saves a write-up or an AI answer in the Study Notebook: its text in a file on the phone, its
 * description in the app's data. Saved write-ups read offline.
 */
export async function saveOutput(
  input: {
    kind: NotebookOutputKind;
    title: string;
    text: string;
    sourceIds?: string[];
    sourceTitles?: string[];
    question?: string;
    packId?: string;
    model?: string;
    notebookId?: string;
  },
  dispatch: (action: StoreAction) => void,
  now = Date.now(),
): Promise<NotebookOutput> {
  const output: NotebookOutput = {
    id: makeId(),
    kind: input.kind,
    ...(input.notebookId ? { notebookId: input.notebookId } : null),
    title: input.title,
    sourceIds: input.sourceIds ?? [],
    sourceTitles: input.sourceTitles ?? [],
    ...(input.question ? { question: input.question } : null),
    ...(input.packId ? { packId: input.packId } : null),
    chars: input.text.length,
    preview: flat(input.text).slice(0, 220),
    ...(input.model ? { model: input.model } : null),
    createdAt: now,
  };
  await saveText('output', output.id, input.text);
  dispatch({ type: 'saveNotebookOutput', output });
  return output;
}

export const OUTPUT_KINDS: Record<NotebookOutputKind, { label: string; icon: 'layers' | 'flag' | 'quiz' | 'sparkles' | 'bookmarkFill' }> = {
  breakdown: { label: 'Topic breakdown', icon: 'layers' },
  keypoints: { label: 'Exam key points', icon: 'flag' },
  quiz: { label: 'Practice quiz', icon: 'quiz' },
  ask: { label: 'Answer from your sources', icon: 'sparkles' },
  answer: { label: 'Saved AI answer', icon: 'bookmarkFill' },
};
