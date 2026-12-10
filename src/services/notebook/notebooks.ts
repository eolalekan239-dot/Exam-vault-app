/**
 * The Study Notebook's notebooks: one per course or topic, each with its own files, photos,
 * videos, links and text, and the write-ups AI made from them.
 */
import { deleteSourceFiles } from '@/services/notebook/storage';
import { makeId, type StoreAction } from '@/store/app-store';
import type { Notebook, NotebookSource, StudyNotebook } from '@/store/types';

type Dispatch = (action: StoreAction) => void;

/** Notebooks, the one added to most recently first. */
export function notebooksByRecent(book: StudyNotebook): Notebook[] {
  return [...book.notebooks].sort((a, b) => b.updatedAt - a.updatedAt);
}

export function sourcesIn(book: StudyNotebook, notebookId: string): NotebookSource[] {
  return book.sources.filter((s) => s.notebookId === notebookId);
}

export function makeNotebook(title: string, now: number): Notebook {
  return { id: makeId(), title: cleanTitle(title) || 'Untitled notebook', createdAt: now, updatedAt: now };
}

export function cleanTitle(title: string) {
  return title.replace(/\s+/g, ' ').trim().slice(0, 80);
}

/** Makes a notebook and returns it. */
export function createNotebook(title: string, dispatch: Dispatch, now = Date.now()): Notebook {
  const notebook = makeNotebook(title, now);
  dispatch({ type: 'saveNotebook', notebook });
  return notebook;
}

/** The notebook to add to when none was chosen: the latest one, or a new "My notebook". */
export function notebookToAddTo(book: StudyNotebook, dispatch: Dispatch, now = Date.now()): string {
  return notebooksByRecent(book)[0]?.id ?? createNotebook('My notebook', dispatch, now).id;
}

/** The name of the notebook made for what's attached in an SchoolVault AI chat. */
export function chatNotebookTitle(now: number) {
  const d = new Date(now);
  const month = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()];
  return `From AI chat · ${d.getDate()} ${month}`;
}

/** Deletes a notebook and everything in it from the phone. Write-ups made from it stay. */
export async function deleteNotebook(book: StudyNotebook, id: string, dispatch: Dispatch) {
  for (const source of sourcesIn(book, id)) await deleteSourceFiles(source.id, source.ext);
  dispatch({ type: 'removeNotebook', id });
}

export type SourceKind = 'photo' | 'video' | 'file' | 'link' | 'text';

/** What a source is, as Notebook Mode groups them. A link to a PDF is a link. */
export function kindOfSource(source: Pick<NotebookSource, 'format' | 'origin'>): SourceKind {
  if (source.format === 'image') return 'photo';
  if (source.format === 'video') return 'video';
  if (source.origin === 'link') return 'link';
  if (source.origin === 'text') return 'text';
  return 'file';
}

const KIND_WORDS: Record<SourceKind, [string, string]> = {
  photo: ['photo', 'photos'],
  video: ['video', 'videos'],
  file: ['file', 'files'],
  link: ['link', 'links'],
  text: ['text', 'texts'],
};

/** "3 photos · 1 video · 2 files" ("Empty" for none). */
export function contentsLine(sources: Pick<NotebookSource, 'format' | 'origin'>[]) {
  const counts = new Map<SourceKind, number>();
  for (const s of sources) counts.set(kindOfSource(s), (counts.get(kindOfSource(s)) ?? 0) + 1);
  const parts = (Object.keys(KIND_WORDS) as SourceKind[])
    .filter((k) => counts.get(k))
    .map((k) => {
      const n = counts.get(k) ?? 0;
      return `${n} ${KIND_WORDS[k][n === 1 ? 0 : 1]}`;
    });
  return parts.join(' · ') || 'Empty';
}

/**
 * Videos up to this size are written out by AI as soon as they're added (when a Gemini key is
 * set). Larger ones wait for the student to ask, since they're uploaded over their data.
 */
export const AUTO_READ_VIDEO = 25 * 1024 * 1024;

/** Whether AI reads a source as soon as it's added: photos, scanned PDFs and short videos. */
export function readsByItself(source: Pick<NotebookSource, 'status' | 'format' | 'bytes'>) {
  if (source.status !== 'needs-ai') return false;
  return source.format !== 'video' || (source.bytes ?? 0) <= AUTO_READ_VIDEO;
}

/** Today's notebook for what's attached in SchoolVault AI's chat, if there is one. */
export function chatNotebookToday(book: StudyNotebook, now: number): Notebook | undefined {
  const title = chatNotebookTitle(now);
  return notebooksByRecent(book).find((n) => n.title === title);
}

/** "4.2 MB" */
export function fileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  const mb = bytes / (1024 * 1024);
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
}
