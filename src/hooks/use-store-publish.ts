import { makePackMeta, saveQuestions, type BankQuestion } from '@/services/questionBank';
import { makeId, useStore } from '@/store/app-store';
import type { StoreItem, StoreKind } from '@/store/types';
import { MAX_AUTHOR, MAX_BODY, MAX_DESCRIPTION, MAX_TITLE, normalizeCourseCode } from '@/utils/storefront';

export type StoreDraft = {
  kind: StoreKind;
  title: string;
  courseCode: string;
  description: string;
  body: string;
  author: string;
  schoolId?: string;
  /** For a pack: one of the student's packs… */
  packId?: string;
  /** …or questions written for it, saved as a new pack. */
  questions?: BankQuestion[];
};

/** Saves a page the student wrote to their storefront, with a written pack's questions. */
export function useStorePublish() {
  const { data, dispatch } = useStore();
  return async (draft: StoreDraft, existing?: StoreItem): Promise<StoreItem> => {
    const now = Date.now();
    const title = draft.title.replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE);
    let packId = draft.kind === 'pack' ? draft.packId : undefined;
    if (draft.kind === 'pack' && draft.questions?.length) {
      // Rewriting a pack written here keeps its id; anything else becomes a new pack.
      const previous = existing?.packId ? data.packs.find((p) => p.id === existing.packId) : undefined;
      packId = previous?.source === 'written' ? previous.id : makeId();
      await saveQuestions(packId, draft.questions);
      dispatch({ type: 'savePack', pack: makePackMeta(packId, title, draft.questions, 'written') });
    }
    const code = normalizeCourseCode(draft.courseCode);
    const schoolId = existing?.schoolId ?? draft.schoolId;
    const item: StoreItem = {
      id: existing?.id ?? makeId(),
      kind: draft.kind,
      title,
      ...(code ? { courseCode: code } : null),
      description: draft.description.trim().slice(0, MAX_DESCRIPTION),
      body: draft.kind === 'pack' ? '' : draft.body.trim().slice(0, MAX_BODY),
      ...(packId ? { packId } : null),
      author: draft.author.replace(/\s+/g, ' ').trim().slice(0, MAX_AUTHOR) || 'A classmate',
      authorRole: data.profile.role,
      ...(schoolId ? { schoolId } : null),
      createdAt: existing?.createdAt ?? now,
    };
    dispatch({ type: 'saveStoreItem', item });
    return item;
  };
}
