import { router } from 'expo-router';

import { makeId, useStore } from '@/store/app-store';
import { haptic } from '@/utils/haptics';

/** Saves text as a new note (a template, a topic, a checklist) and opens it to edit. */
export function useSaveNote() {
  const { data, dispatch } = useStore();
  return {
    save(title: string, body: string, options: { open?: boolean; courseCode?: string } = {}) {
      const now = Date.now();
      const note = { id: makeId(), title, body, courseCode: options.courseCode, createdAt: now, updatedAt: now };
      dispatch({ type: 'saveNote', note });
      haptic.success();
      if (options.open ?? true) router.push({ pathname: '/notes/[id]', params: { id: note.id } });
      return note.id;
    },
    /** Adds lines to the end of the note with this title, making it if there is none. */
    append(title: string, line: string) {
      const now = Date.now();
      const existing = data.notes.find((n) => n.title.trim().toLowerCase() === title.toLowerCase());
      const note = existing
        ? { ...existing, body: existing.body.trim() ? `${existing.body.trimEnd()}\n\n${line}` : line, updatedAt: now }
        : { id: makeId(), title, body: line, createdAt: now, updatedAt: now };
      dispatch({ type: 'saveNote', note });
      haptic.success();
      return note.id;
    },
  };
}
