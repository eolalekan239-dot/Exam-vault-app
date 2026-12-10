/**
 * What the student attaches to a message in SchoolVault AI's chat with the + button: photos,
 * videos, documents and website links (each added to a notebook first, so AI reads it once and
 * it's kept to study later), whole notebooks, and notes. Their text goes with the message in an
 * <attachments> block, after the app's context and before the student's words.
 */
import { neutralize } from '@/services/ai/context';
import type { Attachment } from '@/services/ai/types';
import { formatLabel } from '@/services/notebook/actions';
import { chatNotebookTitle, chatNotebookToday, contentsLine, createNotebook, kindOfSource } from '@/services/notebook/notebooks';
import { loadText } from '@/services/notebook/storage';
import type { StoreAction } from '@/store/app-store';
import type { AppData, NotebookSource, StudyNotebook } from '@/store/types';
import { noteTitle } from '@/utils/notes';
import { voiceClock } from '@/utils/time';

/** The most attachments on one message. */
export const MAX_ATTACHMENTS = 10;

/** The most of a notebook's sources an attached notebook sends (read_item reads the others). */
const NOTEBOOK_SOURCES = 15;

/**
 * How much attached text one message carries. Attachments stay in the conversation for the
 * answers after it, so this is well under what a notebook study tool sends at once; read_item
 * reads the rest of anything long.
 */
export function attachmentBudget(provider: 'gemini' | 'pollinations') {
  return provider === 'gemini' ? 40_000 : 16_000;
}

export function sourceAttachment(source: Pick<NotebookSource, 'id' | 'title' | 'format'>): Attachment {
  return { kind: 'source', id: source.id, title: source.title, format: source.format };
}

export const sameAttachment = (a: Attachment, b: Attachment) => a.kind === b.kind && a.id === b.id;

/**
 * The notebook what's attached in the chat goes into: today's "From AI chat" notebook, made
 * the first time something is attached that day.
 */
export function chatNotebookId(book: StudyNotebook, dispatch: (action: StoreAction) => void, now = Date.now()) {
  return chatNotebookToday(book, now)?.id ?? createNotebook(chatNotebookTitle(now), dispatch, now).id;
}

const attr = (value: string) => value.replace(/["<>\n]/g, ' ').slice(0, 140);

function fit(text: string, share: number) {
  if (text.length <= share) return text;
  return `${text.slice(0, share)}\n[…${text.length - share} more characters: read_item reads the rest]`;
}

/** What a source is, for the model: "photo", "video, 3:24", "PDF, 12 pages", "web page, https://…". */
function kindText(source: NotebookSource) {
  const kind = kindOfSource(source);
  if (kind === 'photo') return 'photo';
  if (kind === 'video') return source.seconds ? `video, ${voiceClock(source.seconds)}` : 'video';
  if (kind === 'text') return 'pasted text';
  const label = formatLabel(source.format);
  const pages = source.pages ? `, ${source.pages} ${source.format === 'pptx' ? 'slides' : 'pages'}` : '';
  return kind === 'link' ? `${source.format === 'link' ? 'web page' : `${label} from a link`}, ${source.url ?? ''}` : `${label}${pages}`;
}

/** Why there's no text, said so the model can tell the student what to do. */
function notRead(source: NotebookSource) {
  if (source.status === 'failed') return source.problem ?? 'This file could not be read.';
  if (source.format === 'video') return 'Not written out yet: the student can open the video to have AI write it out (it needs a Gemini key), or add their own notes.';
  if (source.format === 'image') return 'Not read yet: AI reads photos with a Gemini key, which the student can add in AI settings.';
  return source.problem ?? 'Not read yet.';
}

async function sourceText(source: NotebookSource, share: number) {
  if (source.status !== 'ready') return `[${notRead(source)}]`;
  const text = await loadText('source', source.id);
  return text ? fit(text, share) : "[Its text isn't on this phone any more.]";
}

/**
 * The attachments for the model, within the budget, and a one-line summary of them for the
 * app's context. Something removed since it was attached is said to be gone.
 */
export async function attachmentMaterial(list: Attachment[], data: AppData, budget: number): Promise<{ material: string; summary: string }> {
  if (!list.length) return { material: '', summary: '' };
  const share = Math.max(2_000, Math.floor(budget / list.length) - 200);
  const blocks: string[] = [];
  const said: string[] = [];
  for (const [i, item] of list.entries()) {
    const n = i + 1;
    if (item.kind === 'source') {
      const source = data.notebook.sources.find((s) => s.id === item.id);
      if (!source) {
        blocks.push(`<attachment n="${n}" kind="removed" title="${attr(item.title)}">\n[The student removed it from their notebook.]\n</attachment>`);
        said.push(`"${item.title}" (removed)`);
        continue;
      }
      const body = neutralize(await sourceText(source, share));
      blocks.push(`<attachment n="${n}" kind="${attr(kindText(source))}" title="${attr(source.title)}" source_id="${source.id}" notebook_id="${source.notebookId}">\n${body}\n</attachment>`);
      said.push(`${kindOfSource(source)} "${source.title}"${source.status === 'ready' ? (source.readByAi ? ' (written out by AI)' : '') : ' (not read yet)'}`);
    } else if (item.kind === 'notebook') {
      const notebook = data.notebook.notebooks.find((b) => b.id === item.id);
      if (!notebook) {
        blocks.push(`<attachment n="${n}" kind="removed" title="${attr(item.title)}">\n[The student deleted this notebook.]\n</attachment>`);
        said.push(`notebook "${item.title}" (deleted)`);
        continue;
      }
      const inside = data.notebook.sources.filter((s) => s.notebookId === notebook.id);
      const shown = inside.slice(0, NOTEBOOK_SOURCES);
      const each = Math.max(800, Math.floor(share / Math.max(1, shown.length)) - 150);
      const parts: string[] = [];
      for (const source of shown) {
        parts.push(`<source title="${attr(source.title)}" kind="${attr(kindText(source))}" source_id="${source.id}">\n${neutralize(await sourceText(source, each))}\n</source>`);
      }
      const head = `Notebook "${notebook.title}" (notebook id ${notebook.id}): ${contentsLine(inside)}.${inside.length > shown.length ? ` The first ${shown.length} of its ${inside.length} sources are here.` : ''} Long sources are cut short: read_item reads one in full.`;
      blocks.push(`<attachment n="${n}" kind="notebook" title="${attr(notebook.title)}" notebook_id="${notebook.id}">\n${neutralize(head)}\n${parts.join('\n') || 'It is empty.'}\n</attachment>`);
      said.push(`notebook "${notebook.title}" (${contentsLine(inside)})`);
    } else {
      const note = data.notes.find((x) => x.id === item.id);
      if (!note) {
        blocks.push(`<attachment n="${n}" kind="removed" title="${attr(item.title)}">\n[The student deleted this note.]\n</attachment>`);
        said.push(`note "${item.title}" (deleted)`);
        continue;
      }
      const title = noteTitle(note);
      const body = note.body.trim() || (note.audio ? '[A voice note that has not been written out yet.]' : '[Empty.]');
      blocks.push(`<attachment n="${n}" kind="${note.audio ? 'voice note' : 'note'}" title="${attr(title)}" note_id="${note.id}"${note.courseCode ? ` course="${attr(note.courseCode)}"` : ''}>\n${neutralize(fit(body, share))}\n</attachment>`);
      said.push(`${note.audio ? 'voice note' : 'note'} "${title}"`);
    }
  }
  return { material: `<attachments>\n${blocks.join('\n\n')}\n</attachments>`, summary: said.join('; ') };
}
