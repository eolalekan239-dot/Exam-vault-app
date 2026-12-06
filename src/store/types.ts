export type Role = 'student' | 'lecturer';

export type Profile = {
  name: string;
  role: Role;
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
};
