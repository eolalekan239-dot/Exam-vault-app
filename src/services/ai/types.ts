import type { NotebookAction } from '@/services/notebook/actions';
import type { StoreAction } from '@/store/app-store';
import type { AppData, NotebookFormat } from '@/store/types';
import type { PortalAction } from '@/utils/portalResolver';

/** What the student was looking at when they asked: the screen passes it to SchoolVault AI. */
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
  /** A notebook in the Study Notebook (Notebook Mode), and the sources ticked in it, if any. */
  | { kind: 'notebook'; id: string; ids?: string[] }
  | { kind: 'notebook_source'; id: string }
  | { kind: 'notebook_output'; id: string }
  /** A Help Center guide ("Ask AI to walk me through this"): its id in data/helpCenterRegistry.ts. */
  | { kind: 'help'; id: string };

/** The app's screens, by the names SchoolVault AI uses for them (open_screen). */
export const APP_SCREENS = [
  'home',
  'courses',
  'my_vault',
  'school_hub',
  'school',
  'social_feed',
  'school_news',
  'create_page',
  'join_page',
  'chat',
  'cbt_practice',
  'question_packs',
  'notes',
  'note',
  'voice_note',
  'study_notebook',
  'notebook_source',
  'notebook_output',
  'calendar',
  'timetable',
  'cgpa',
  'reading_timer',
  'study_mode',
  'campus_map',
  'map_your_campus',
  'storefront',
  'storefront_page',
  'news_article',
  'course',
  'pg_research',
  'admission_hub',
  'admission_subjects',
  'entry_practice',
  'direct_entry_checker',
  'entry_packs',
  'mistake_vault',
  'points_calculator',
  'passes',
  'thesis_studio',
  'concept_note',
  'journal_checker',
  'defense_practice',
  'pg_readiness',
  'pg_funding',
  'citations',
  'thesis_templates',
  'research_topics',
  'faculty_hub',
  'grant_concept_note',
  'reviewer_response',
  'promotion_calculator',
  'course_outline',
  'exam_papers',
  'supervision',
  'lecturer_card',
  'suggestions_room',
  'chat_rooms',
  'friends',
  'links_directory',
  'campus_account',
  'purchased_codes',
  'help_center',
  'help_article',
  'profile',
  'notifications',
  'ai_settings',
  'website_past_papers',
  'website_plans',
] as const;

export type AppScreen = (typeof APP_SCREENS)[number];

/** Screens that need the id of what to open. */
export const SCREENS_WITH_ID: readonly AppScreen[] = ['school', 'note', 'notebook_source', 'notebook_output', 'storefront_page', 'news_article', 'course', 'help_article'];

/** Ways to add to a notebook: photos and videos from the gallery, the camera, a video recorded now, a file, a link or text. */
export type NotebookAddMode = 'photos' | 'camera' | 'video' | 'record' | 'file' | 'link' | 'text';

/**
 * Something the app does for the student from SchoolVault AI's chat: open a screen, or open one
 * and start something there. It's kept with the chat and checked again each time it runs,
 * since what it points at can have changed (see aiActionExecutor.ts).
 */
export type AppAction =
  | { type: 'open'; screen: AppScreen; id?: string }
  /** A school's campus map at a place, with the way there from the student; `walk` starts walking directions. */
  | { type: 'campus'; schoolId: string; place: string; placeId?: string; walk: boolean }
  /** A reading session: one focus round, or a marathon of rounds with breaks between them. */
  | { type: 'reading'; focus: number; rounds: number; rest: number; courseCode?: string; topic?: string }
  /** CBT practice from the question packs on the phone; `exam` is the timed UTME simulator. */
  | { type: 'practice'; subjects: string[]; count: number; packId?: string; timed: boolean; exam: boolean }
  /**
   * A notebook in Notebook Mode (`notebookId`; else the one the sources are in, else the latest)
   * with these sources ticked, then a study action on it or a way to add to it, if any.
   */
  | { type: 'notebook'; notebookId?: string; sourceIds: string[]; run?: NotebookAction; question?: string; add?: NotebookAddMode }
  /** One of a school's pages (portal, course registration, results, news, website) in the in-app browser. */
  | { type: 'portal'; schoolId: string; page: PortalAction };

/** A tappable chip in the chat that does an AppAction. */
export type AppChip = { action: AppAction; label: string };

/** A change SchoolVault AI made, as a card in the chat. Undo replays `undo` in order. */
export type AiAction = {
  icon: 'note' | 'calendar' | 'clock' | 'calculator' | 'flame' | 'quiz' | 'store' | 'school' | 'layers';
  title: string;
  detail: string;
  open?: AppChip;
  undo: UndoStep[];
  undone?: boolean;
  /** The model has been told about the Undo, with a later message. */
  undoTold?: boolean;
};

/** The store changes that take an action back. A pack's question file is deleted with it. */
export type UndoStep = Extract<
  StoreAction,
  {
    type:
      | 'deleteNote'
      | 'deleteEvent'
      | 'removeClass'
      | 'removeCgpaCourse'
      | 'removeSemester'
      | 'readingGoal'
      | 'targetCgpa'
      | 'removePack'
      | 'deleteStoreItem'
      | 'activeSchool'
      | 'profile';
  }
>;

/**
 * Something attached to a message with the + button: a photo, video, file or link (added to a
 * notebook as a source), a whole notebook, or a note. Its title is kept for when it's gone.
 */
export type Attachment =
  | { kind: 'source'; id: string; title: string; format: NotebookFormat }
  | { kind: 'notebook'; id: string; title: string }
  | { kind: 'note'; id: string; title: string };

/** What the chat shows. The conversation sent to the model is kept separately (see transcript.ts). */
export type ChatItem =
  | {
      id: string;
      type: 'user';
      text: string;
      context?: string;
      /** Spoken, then written out by AI. */
      voice?: boolean;
      attachments?: Attachment[];
      /** The notebook the photos, videos, files and links attached here were added to. */
      notebookId?: string;
    }
  /** `savedId`: the answer is saved in the Study Notebook, for reading offline. */
  | { id: string; type: 'assistant'; text: string; status?: 'stopped' | 'cut'; savedId?: string; model?: string }
  | { id: string; type: 'action'; action: AiAction }
  /**
   * A chip that opens a screen or starts something. `auto`: the student asked for it, so the
   * app does it as soon as the answer is written. `ran`: it has been done (by the app or a tap).
   * `tapped`: the student tapped it and the model hasn't been told yet.
   */
  | { id: string; type: 'app'; chip: AppChip; auto?: boolean; ran?: boolean; tapped?: boolean }
  /** `fix`: a button to the AI settings, or to the key, fixes it. */
  | { id: string; type: 'notice'; tone: 'info' | 'danger'; text: string; fix?: 'key' | 'settings' };

/** What SchoolVault AI's tools work on: the app's data now, a way to change it, ids and the clock. */
export type ToolEnv = {
  data: () => AppData;
  dispatch: (action: StoreAction) => void;
  makeId: () => string;
  now: () => Date;
};

/**
 * What a tool sends back: its result for the model, and for the chat a change card (`action`)
 * or a chip (`chip`), which the app does by itself once the answer is written when `auto`.
 */
export type ToolOutcome = { content: string; isError?: boolean; action?: AiAction; chip?: AppChip; auto?: boolean };
