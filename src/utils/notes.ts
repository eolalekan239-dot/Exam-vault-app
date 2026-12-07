import type { Note } from '@/store/types';

const firstLine = (text: string) => text.trim().split('\n')[0]?.trim() ?? '';

/** The note's title, else its first line. */
export function noteTitle(note: Pick<Note, 'title' | 'body'>) {
  return note.title.trim() || firstLine(note.body).replace(/^#+\s*/, '').slice(0, 80) || 'Untitled note';
}

/** A line or two of the body for the notes list (without the line used as the title). */
export function notePreview(note: Pick<Note, 'title' | 'body'>, max = 220) {
  let body = note.body.trim();
  if (!note.title.trim()) body = body.split('\n').slice(1).join('\n');
  return body
    .replace(/^#+\s*/gm, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

export function wordCount(text: string) {
  return text.trim() ? text.trim().split(/\s+/).length : 0;
}

/** The note as plain text, for sharing or copying. */
export function noteText(note: Pick<Note, 'title' | 'body' | 'courseCode'>) {
  return [note.title.trim(), note.courseCode ? `(${note.courseCode})` : '', note.body.trim()].filter(Boolean).join('\n\n');
}
