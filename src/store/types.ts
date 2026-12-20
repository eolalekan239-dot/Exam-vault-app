export type Role = 'student' | 'lecturer';

/**
 * Which part of the app is in front: what an applicant, an undergraduate, a postgraduate student or a
 * lecturer needs. Picked in the profile panel; `role` follows it (lecturer, or student for the others).
 */
export type Workspace = 'applicant' | 'undergraduate' | 'postgraduate' | 'lecturer';

export type Profile = {
  name: string;
  role: Role;
  /** Unset for people who set up the app before workspaces: see services/roles, workspaceOf. */
  workspace?: Workspace;
  schoolId?: string;
  /** Website track slug: university, polytechnic, waec, ... */
  track?: string;
  department?: string;
  level?: string;
  onboarded: boolean;
};

export type QuizStat = { best: number; last: number; total: number; attempts: number; at: number };

export type GradeScale = 5 | 4;

export type CgpaCourse = { id: string; code: string; units: number; grade: string };
export type Semester = { id: string; name: string; courses: CgpaCourse[] };

export type ClassKind = 'lecture' | 'lab' | 'tutorial' | 'study';

export type ClassEntry = {
  id: string;
  /** 0 = Monday … 5 = Saturday */
  day: number;
  start: string;
  end: string;
  code: string;
  title: string;
  venue: string;
  lecturer: string;
  kind: ClassKind;
  /** Copied from a share: the share's id and the item's id in it, so copying again adds nothing. */
  sourceShareId?: string;
  sourceItemId?: string;
};

export type PageKind = 'lecturer' | 'student' | 'course';

export type Page = {
  id: string;
  name: string;
  kind: PageKind;
  courseCode?: string;
  description: string;
  inviteCode: string;
  ownerName: string;
  createdAt: number;
};

export type PostKind = 'update' | 'announcement' | 'lesson' | 'class' | 'material';

export type Post = {
  id: string;
  pageId: string;
  kind: PostKind;
  text: string;
  link?: string;
  courseId?: string;
  createdAt: number;
};

/** Light or dark: follow the phone, or always one of them. */
export type AppearancePreference = 'system' | 'light' | 'dark';

/** How much the app animates: automatic (lighter on low-memory phones), full or lite. */
export type MotionPreference = 'auto' | 'full' | 'lite';

export type AppData = {
  profile: Profile;
  appearance: AppearancePreference;
  motion: MotionPreference;
  dataSaver: boolean;
  savedCourses: string[];
  recentCourses: string[];
  quiz: Record<string, QuizStat>;
  cgpa: { scale: GradeScale; semesters: Semester[] };
  timetable: ClassEntry[];
  pages: Page[];
  joinedPages: string[];
  posts: Post[];
  likedPosts: string[];
  /** School Hub pages the student saved, keyed "<schoolId>:<action>" (see utils/portalResolver). */
  portalLinks: Record<string, string>;
  /**
   * The school the app is focused on: its news, campus map, portal data and alerts. Unset means
   * the student's own school (profile.schoolId).
   */
  activeSchoolId?: string;
  /** What the student's portal showed at the last sync, per school (see services/portalSync). */
  portal: Record<string, PortalSnapshot>;
  /** Schools with a portal login saved in the phone's secure storage. The login itself never leaves it. */
  savedLogins: string[];
  autofill: AutofillPrefs;
  notes: Note[];
  calendar: CalendarEvent[];
  reading: { sessions: ReadingSession[]; dailyGoal: number; active?: ActiveReading };
  cbt: { attempts: CbtAttempt[]; bookmarks: string[] };
  /** Question packs on this phone (their questions are stored in files, see services/questionBank). */
  packs: PackMeta[];
  storefront: StoreItem[];
  /** Places the student added to their campus map, per school. */
  campusPins: Record<string, CampusPin[]>;
  /** Where each campus is, found once from the school's name so its map opens there. */
  campusCenters: Record<string, { lat: number; lon: number }>;
  /** Campus places the student searched for and went to, per school, by place id: the map's "Top searched". */
  campusSearches: Record<string, Record<string, CampusSearchCount>>;
  notifications: NotificationPrefs;
  /** The CGPA the student is aiming for, used by the CGPA calculator and SchoolVault AI. */
  targetCgpa?: number;
  /** The Study Notebook: the student's notebooks of files, photos, videos and web pages, and what AI made from them. Texts live in files. */
  notebook: StudyNotebook;
};

/* ------------------------------------------------------------ study notebook */

/** What a notebook source was made from. */
export type NotebookFormat =
  | 'pdf'
  | 'docx'
  | 'pptx'
  | 'xlsx'
  | 'odf'
  | 'epub'
  | 'rtf'
  | 'txt'
  | 'md'
  | 'csv'
  | 'json'
  | 'html'
  | 'image'
  | 'video'
  | 'link'
  | 'text'
  | 'other';

/** A notebook in the Study Notebook: the files, photos, videos, links and text for one course or topic. */
export type Notebook = {
  id: string;
  title: string;
  createdAt: number;
  /** When something was last added to it. */
  updatedAt: number;
};

/**
 * A file, photo, video, web page or pasted text in a notebook. Its readable text is saved in a
 * file (see services/notebook/storage); `status` says whether there is any yet.
 */
export type NotebookSource = {
  id: string;
  /** The notebook it's in. */
  notebookId: string;
  title: string;
  format: NotebookFormat;
  origin: 'file' | 'link' | 'text';
  fileName?: string;
  mimeType?: string;
  url?: string;
  /** Size of the original file, in bytes. */
  bytes?: number;
  /** Length of the saved text, in characters. */
  chars: number;
  pages?: number;
  /** A video's length, in seconds. */
  seconds?: number;
  /** The kept original's file extension, when players need it (videos). */
  ext?: string;
  /** ready: the text is saved. needs-ai: only AI can read it (a picture, a video or a scanned PDF). failed: nothing could be read. */
  status: 'ready' | 'needs-ai' | 'failed';
  /** Why it needs AI or failed, for the student. */
  problem?: string;
  /** The original file is kept on the phone, so AI can read it later. */
  hasOriginal?: boolean;
  /** The text was read by AI from the original. */
  readByAi?: boolean;
  /** Something worth knowing about how it was read, like "Read by Gemini 3.8 Flash" or that a long file was cut. */
  note?: string;
  addedAt: number;
  /** Saved from a shared PDF: the share's id, so saving it again adds nothing. */
  sourceShareId?: string;
};

export type NotebookOutputKind = 'breakdown' | 'keypoints' | 'quiz' | 'ask' | 'answer';

/** Something AI wrote from notebook sources, or an answer saved from SchoolVault AI. Its text is saved in a file. */
export type NotebookOutput = {
  id: string;
  kind: NotebookOutputKind;
  /** The notebook its sources were in; none for an answer saved from a chat. */
  notebookId?: string;
  title: string;
  sourceIds: string[];
  /** The sources' titles when it was made, so it still says where it came from if a source is removed. */
  sourceTitles: string[];
  question?: string;
  /** For a practice quiz: the question pack it made. */
  packId?: string;
  chars: number;
  preview: string;
  /** The AI model that wrote it, as the student sees its name. */
  model?: string;
  createdAt: number;
};

export type StudyNotebook = {
  notebooks: Notebook[];
  sources: NotebookSource[];
  outputs: NotebookOutput[];
  /** The sources ticked for the next study action. */
  selected: string[];
};

/* ------------------------------------------------------------ portal sync */

export type PortalField = 'name' | 'matric' | 'department' | 'faculty' | 'programme' | 'level' | 'session' | 'semester' | 'email';

export type PortalCourse = { code: string; title: string; units?: number };

/** Profile details and registered courses read from the school portal's pages. */
export type PortalSnapshot = {
  schoolId: string;
  profile: Partial<Record<PortalField, string>>;
  courses: PortalCourse[];
  /** The portal page the details came from. */
  sourceHost: string;
  syncedAt: number;
};

export type AutofillPrefs = {
  /** Fill the saved login on the school's own sign-in page. */
  enabled: boolean;
  /** Also press Sign in, on simple forms with no captcha. */
  autoSubmit: boolean;
};

/* ------------------------------------------------------------ study tools */

/** A voice note's recording, kept in the app's own folder on the phone (services/voice.ts). */
export type NoteAudio = {
  /** The recording's file name in the voice folder. */
  file: string;
  seconds: number;
  /** AI has written it out into the note. */
  written?: boolean;
};

export type Note = {
  id: string;
  title: string;
  body: string;
  courseCode?: string;
  pinned?: boolean;
  /** A voice note: the student's recording, with or without text. */
  audio?: NoteAudio;
  createdAt: number;
  updatedAt: number;
};

export type CalendarKind = 'exam' | 'test' | 'assignment' | 'class' | 'reading' | 'event' | 'other';

/** An answer to an event: going, maybe or skipping it. */
export type Rsvp = 'going' | 'maybe' | 'skip';

export type CalendarEvent = {
  id: string;
  title: string;
  /** YYYY-MM-DD, in the phone's time zone. */
  date: string;
  /** HH:MM, 24-hour. */
  time?: string;
  kind: CalendarKind;
  note?: string;
  /** Minutes before the event to remind, when it has a time. */
  remind?: number;
  done?: boolean;
  /** For events (a departmental meeting, a seminar): whether the student is going. */
  rsvp?: Rsvp;
  /** Copied from a share: the share's id and the item's id in it, so copying again adds nothing. */
  sourceShareId?: string;
  sourceItemId?: string;
};

export type ReadingSession = { id: string; minutes: number; courseCode?: string; /** What was read, like "Organic chemistry". */ topic?: string; mode: 'focus' | 'marathon'; at: number };

/** A reading session or marathon: focus rounds of `focus` minutes with `rest`-minute breaks between them. */
export type ReadingPlan = {
  mode: 'focus' | 'marathon';
  focus: number;
  rest: number;
  rounds: number;
  courseCode?: string;
  /** What the student is reading, like "Organic chemistry": shown on the timer and kept in the log. */
  topic?: string;
};

/**
 * The session on the clock. Time is kept as timestamps, so it stays right while the phone
 * is locked or the app is closed.
 */
export type ActiveReading = ReadingPlan & {
  id: string;
  startedAt: number;
  /** When the clock was last started; unset while paused. */
  runningSince?: number;
  /** Seconds on the clock before `runningSince`. */
  elapsedBefore: number;
};

export type CbtAttempt = {
  id: string;
  title: string;
  subjects: { subject: string; correct: number; total: number }[];
  seconds: number;
  at: number;
};

export type PackSource = 'bundled' | 'aloc' | 'url' | 'file' | 'store' | 'written' | 'bank';

export type PackMeta = {
  id: string;
  title: string;
  subjects: string[];
  examType?: string;
  count: number;
  source: PackSource;
  /** Where it was imported from, for a link or ALOC pack. */
  origin?: string;
  addedAt: number;
};

export type StoreKind = 'course' | 'notes' | 'guide' | 'pack';

/** A course page, lecture notes, study guide or question pack published to the storefront. */
export type StoreItem = {
  id: string;
  kind: StoreKind;
  title: string;
  courseCode?: string;
  description: string;
  /** The page itself (plain text with simple markdown-style headings), or empty for a pack. */
  body: string;
  /** For a pack: the question pack it shares. */
  packId?: string;
  author: string;
  authorRole: Role;
  schoolId?: string;
  createdAt: number;
  /** Imported from a classmate's file rather than written on this phone. */
  imported?: boolean;
};

export type CampusCategory =
  | 'faculty'
  | 'department'
  | 'lecture_theatre'
  | 'exam'
  | 'library'
  | 'hostel'
  | 'admin'
  | 'gate'
  | 'medical'
  | 'bank_atm'
  | 'food'
  | 'security'
  | 'parking'
  | 'other';

/** A campus place the student looked for: its name, how often, and when last (ms). */
export type CampusSearchCount = { name: string; count: number; at: number };

export type CampusPin = {
  id: string;
  name: string;
  category: CampusCategory;
  lat: number;
  lon: number;
  note?: string;
  /** Saved from a shared place: the share's id, so saving it again adds nothing. */
  sourceShareId?: string;
};

/**
 * Notifications come in two groups with their own switches: the student's own study
 * reminders, and alerts for new posts on their school's website.
 */
export type NotificationPrefs = {
  study: boolean;
  /** Minutes before each timetable class; 0 turns class reminders off. */
  classLead: number;
  readingAlarms: boolean;
  calendarReminders: boolean;
  /** A daily nudge to study, HH:MM, or undefined for none. */
  dailyStudy?: string;
  news: boolean;
};
