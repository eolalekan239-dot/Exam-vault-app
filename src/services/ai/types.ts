import type { StoreAction } from '@/store/app-store';

/** What the student was looking at when they asked: the screen passes it to ExamVault AI. */
export type AiFocus =
  /** A question in CBT practice. `chosen` is the option the student picked, if any. */
  | { kind: 'question'; packId: string; questionId: string; position?: string; chosen?: number; revealed?: boolean }
  /** A question in a course's practice quiz: `index` in the course's quiz, `position` as the student sees it. */
  | { kind: 'quiz'; courseId: string; index: number; position?: string; chosen?: number; revealed?: boolean }
  | { kind: 'news'; schoolId: string; id: string }
  | { kind: 'storefront'; id: string }
  | { kind: 'note'; id: string }
  | { kind: 'course'; id: string }
  | { kind: 'school'; id: string }
  /** Study Notebook sources the student ticked. */
  | { kind: 'notebook'; ids: string[] }
  | { kind: 'notebook_source'; id: string }
  | { kind: 'notebook_output'; id: string };

/** Screens ExamVault AI can offer to open, with a button the student taps. */
export const AI_SCREENS = [
  'home',
  'past_questions',
  'school_hub',
  'vault',
  'feed',
  'cbt',
  'question_packs',
  'practice_pack',
  'notes',
  'note',
  'notebook',
  'notebook_source',
  'notebook_output',
  'calendar',
  'timetable',
  'cgpa',
  'reading',
  'campus',
  'storefront',
  'storefront_page',
  'news_article',
  'course',
  'pg',
  'settings',
  'ai_settings',
  'website_past_papers',
  'website_plans',
] as const;

export type AiScreen = (typeof AI_SCREENS)[number];

/** Screens that need the id of what to open. */
export const SCREENS_WITH_ID: readonly AiScreen[] = ['practice_pack', 'note', 'notebook_source', 'notebook_output', 'storefront_page', 'news_article', 'course'];

export type AiLink = { screen: AiScreen; id?: string; label: string };

/** A change ExamVault AI made, as a card in the chat. Undo replays `undo` in order. */
export type AiAction = {
  icon: 'note' | 'calendar' | 'clock' | 'calculator' | 'flame' | 'quiz' | 'store';
  title: string;
  detail: string;
  open?: AiLink;
  undo: UndoStep[];
  undone?: boolean;
  /** The model has been told about the Undo, with a later message. */
  undoTold?: boolean;
};

/** The store changes that take an action back. A pack's question file is deleted with it. */
export type UndoStep = Extract<
  StoreAction,
  { type: 'deleteNote' | 'deleteEvent' | 'removeClass' | 'removeCgpaCourse' | 'removeSemester' | 'readingGoal' | 'targetCgpa' | 'removePack' | 'deleteStoreItem' }
>;

/** What the chat shows. The conversation sent to the model is kept separately (see transcript.ts). */
export type ChatItem =
  | { id: string; type: 'user'; text: string; context?: string }
  /** `savedId`: the answer is saved in the Study Notebook, for reading offline. */
  | { id: string; type: 'assistant'; text: string; status?: 'stopped' | 'cut'; savedId?: string; model?: string }
  | { id: string; type: 'action'; action: AiAction }
  | { id: string; type: 'link'; link: AiLink }
  /** `fix`: a button to the AI settings, or to the key, fixes it. */
  | { id: string; type: 'notice'; tone: 'info' | 'danger'; text: string; fix?: 'key' | 'settings' };
