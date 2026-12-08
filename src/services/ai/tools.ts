/**
 * ExamVault AI's tools: how the model reads the student's data on the phone and acts in the app.
 * They are the same for Gemini and Pollinations.
 *
 * Every input is checked here before anything runs: a model can send input that doesn't match
 * the schema. Read tools return JSON. Tools that change something add to the student's data
 * only, never delete or overwrite it, and each returns an AiAction whose `undo` takes the change back.
 */
import { COURSES, findCourseByCode, getCourse, getKeyPoints, getTrack } from '@/data/catalog';
import { getInstitution, kindOf, placeOf, websiteOf } from '@/data/institutions';
import { packSource, packsOf, questionText } from '@/services/ai/context';
import { linkTarget } from '@/services/ai/links';
import type { ToolSpec } from '@/services/ai/transcript';
import { AI_SCREENS, SCREENS_WITH_ID, type AiAction, type AiLink, type AiScreen } from '@/services/ai/types';
import { loadCampusData } from '@/services/campusData';
import { readNewsCache, type NewsItem } from '@/services/newsSync';
import { loadText } from '@/services/notebook/storage';
import { loadAllQuestions, loadQuestions, makePackMeta, readQuestion, saveQuestions, searchQuestions, subjectName, subjectSlug, type BankQuestion } from '@/services/questionBank';
import type { StoreAction } from '@/store/app-store';
import type { AppData, CalendarEvent, CalendarKind, ClassEntry, ClassKind, Note, NotebookSource, StoreItem, StoreKind } from '@/store/types';
import { addDays, parseYmd, shortDate, streak, upcoming, ymd } from '@/utils/calendar';
import { bankItems } from '@/utils/cbtSession';
import { OSM_ATTRIBUTION } from '@/utils/campus-places';
import { classOf, cumulative, formatGpa, gradesFor, semesterTotals } from '@/utils/grades';
import { myCourseCodes } from '@/utils/my-courses';
import { notePreview, noteTitle } from '@/utils/notes';
import { elapsedOf, minutesOn, readingDays, weekTotals } from '@/utils/reading';
import { itemText, matchesItem, MAX_BODY, MAX_DESCRIPTION, MAX_TITLE, normalizeCourseCode } from '@/utils/storefront';
import { DAY_NAMES, minutesOf } from '@/utils/time';

/** What the tools work on: the app's data now, a way to change it, ids and the clock. */
export type ToolEnv = {
  data: () => AppData;
  dispatch: (action: StoreAction) => void;
  makeId: () => string;
  now: () => Date;
};

export type ToolOutcome = { content: string; isError?: boolean; action?: AiAction; link?: AiLink };

/** Tool results stay under this size; lists are cut and say so. */
const MAX_RESULT = 12_000;
const LETTERS = ['A', 'B', 'C', 'D', 'E'] as const;
const SECTIONS = ['profile', 'courses', 'timetable', 'calendar', 'cgpa', 'reading', 'cbt', 'notes', 'notebook', 'storefront', 'news', 'campus'] as const;
const ITEM_KINDS = ['note', 'notebook_source', 'notebook_output', 'storefront', 'news', 'course', 'pack', 'question'] as const;
const SEARCH_SCOPES = ['all', 'notes', 'notebook', 'storefront', 'news', 'courses', 'questions'] as const;
/** A long notebook source is read in parts of this many characters. */
const PART = 10_000;
/** Campus buildings listed for the assistant (each is about 100 characters). */
const CAMPUS_PLACES_SHOWN = 80;
const CALENDAR_KINDS: CalendarKind[] = ['exam', 'test', 'assignment', 'class', 'reading', 'other'];
const CLASS_KINDS: ClassKind[] = ['lecture', 'lab', 'tutorial', 'study'];
const PAGE_KINDS: Exclude<StoreKind, 'pack'>[] = ['course', 'notes', 'guide'];
const MAX_PACK_QUESTIONS = 50;

/* ------------------------------------------------------------ definitions */

const obj = (properties: Record<string, unknown>, required: string[]) => ({
  type: 'object' as const,
  properties,
  required,
  additionalProperties: false,
});
const str = (description: string) => ({ type: 'string', description });
const oneOf = (values: readonly string[], description: string) => ({ type: 'string', enum: [...values], description });

const DEFINITIONS: ToolSpec[] = [
  {
    name: 'get_app_data',
    description:
      "Reads one part of the student's data saved in the app. profile: name, role, level, school and goals. courses: registered courses (from the school portal and timetable), saved catalogue courses and quiz scores. timetable: weekly classes. calendar: upcoming exams, tests, deadlines and plans. cgpa: semesters, grades, GPA, CGPA, class of degree and target. reading: daily goal, minutes read today and this week, streak, the session on the clock. cbt: question packs and recent CBT scores. notes: the student's notes (titles and previews). notebook: the files and web pages in their Study Notebook, which ones are ticked, and AI write-ups and answers saved there. storefront: course pages, lecture notes, guides and packs in their storefront. news: recent stories from the school the app follows. campus: places saved on their campus map, and the campus's buildings, halls and offices from OpenStreetMap once the campus map has loaded them.",
    parameters: obj({ section: oneOf(SECTIONS, 'Which part to read.') }, ['section']),
  },
  {
    name: 'read_item',
    description:
      'Reads one thing in full by its id: a note, a Study Notebook source (a file or web page the student added; long ones come in parts) or saved notebook write-up, a storefront page, a news story, a catalogue course (its id or course code, with key points by topic), a question pack (its questions with answers) or a single question (give pack_id too). Ids come from get_app_data, search or the context.',
    parameters: obj(
      {
        kind: oneOf(ITEM_KINDS, 'What to read.'),
        id: str('Its id. For a course, the catalogue id or a course code like "MTH 101".'),
        pack_id: str('For a question: the id of its pack.'),
        part: { type: 'integer', description: 'For a long notebook source: which part to read, from 1. Default 1.' },
      },
      ['kind', 'id'],
    ),
  },
  {
    name: 'search',
    description:
      "Searches the app by words: the student's notes, the text of their Study Notebook files and web pages, storefront pages, saved school news, the ExamVault course catalogue (codes and titles), and the questions in every question pack on the phone. Use a scope to search one of them.",
    parameters: obj({ query: str('Words to look for.'), scope: oneOf(SEARCH_SCOPES, 'Where to search.') }, ['query', 'scope']),
  },
  {
    name: 'save_note',
    description: "Saves a new note in the student's notes. Use for summaries, flashcards, study plans or anything they want to keep. Plain text with the app's simple formatting.",
    parameters: obj(
      { title: str('A short title.'), body: str('The note.'), course_code: str('The course it belongs to, like "CHM 101", if any.') },
      ['title', 'body'],
    ),
  },
  {
    name: 'add_calendar_event',
    description: "Adds an exam, test, assignment deadline, class or reading plan to the student's study calendar. The app reminds them before it.",
    parameters: obj(
      {
        title: str('What it is, like "MTH 101 exam".'),
        date: str('The day, as YYYY-MM-DD.'),
        time: str('The time as 24-hour HH:MM, if known.'),
        kind: oneOf(CALENDAR_KINDS, 'What kind of item.'),
        note: str('A short note, like the venue or what to bring.'),
        remind_minutes: { type: 'integer', description: 'Minutes before the time to remind them. Default 30.' },
      },
      ['title', 'date', 'kind'],
    ),
  },
  {
    name: 'add_timetable_class',
    description: "Adds a weekly class to the student's timetable. The app reminds them before each class.",
    parameters: obj(
      {
        day: oneOf(DAY_NAMES, 'The weekday.'),
        start: str('Start time, 24-hour HH:MM.'),
        end: str('End time, 24-hour HH:MM.'),
        code: str('Course code, like "PHY 102".'),
        title: str('Course title.'),
        kind: oneOf(CLASS_KINDS, 'Kind of class.'),
        venue: str('Where it holds.'),
        lecturer: str("The lecturer's name."),
      },
      ['day', 'start', 'end', 'code', 'title', 'kind'],
    ),
  },
  {
    name: 'add_cgpa_result',
    description:
      "Records one course result in the student's CGPA calculator: the semester (made if it doesn't exist), course code, credit units and letter grade on the calculator's scale. Returns the new GPA and CGPA. It can't change a result already recorded.",
    parameters: obj(
      {
        semester: str('Semester name as the student says it, like "100 Level First Semester".'),
        course_code: str('Course code.'),
        units: { type: 'integer', description: 'Credit units.' },
        grade: str('Letter grade, like "A" or "B" (on the 4-point scale also "AB", "BC", "CD").'),
      },
      ['semester', 'course_code', 'units', 'grade'],
    ),
  },
  {
    name: 'set_study_goal',
    description: "Sets the student's daily reading goal (minutes a day) and/or their target CGPA. Give at least one.",
    parameters: obj(
      {
        daily_reading_minutes: { type: 'integer', description: 'Minutes of reading a day.' },
        target_cgpa: { type: 'number', description: "Target CGPA on the calculator's scale (5.0 or 4.0)." },
      },
      [],
    ),
  },
  {
    name: 'create_practice_pack',
    description:
      'Writes a practice question pack that the student can take in the CBT engine (timed or untimed, with explanations). Write original questions at the right level; never present them as real past questions. Up to 50 questions, each with 2 to 5 options and one right answer.',
    parameters: obj(
      {
        title: str('Pack title, like "PHY 101: Motion practice".'),
        course_code: str('Course code or UTME subject, like "PHY 101" or "Mathematics".'),
        questions: {
          type: 'array',
          description: 'The questions.',
          items: obj(
            {
              question: str('The question.'),
              options: { type: 'array', items: { type: 'string' }, description: 'The options, in order A to E, without letters.' },
              answer: oneOf(LETTERS, 'Letter of the right option.'),
              explanation: str('Short worked explanation.'),
            },
            ['question', 'options', 'answer'],
          ),
        },
      },
      ['title', 'questions'],
    ),
  },
  {
    name: 'publish_storefront_page',
    description:
      "Publishes a course page, lecture notes or study guide to the student's course storefront under their name. They can edit it, share it with classmates as a file, or delete it. Only when they ask for it.",
    parameters: obj(
      {
        kind: oneOf(PAGE_KINDS, 'course: a course outline page; notes: lecture notes; guide: a study guide.'),
        title: str('Title.'),
        course_code: str('Course code, if any.'),
        description: str('One or two sentences about it.'),
        body: str('The page, with the app formatting: "# " heading, "## " subheading, "- " points, "1. " steps.'),
      },
      ['kind', 'title', 'description', 'body'],
    ),
  },
  {
    name: 'show_button',
    description:
      'Shows a button in the chat that opens a screen of the app when the student taps it (nothing opens by itself). Screens: home, past_questions (catalogue), school_hub (school websites and portals), vault, feed (campus feed and school news), cbt, question_packs, practice_pack (id: a pack id, starts practice), notes, note (id), notebook (Study Notebook: add files and links, run study actions), notebook_source (id), notebook_output (id: a saved write-up), calendar, timetable, cgpa, reading (reading timer), campus (campus map with search and walking directions), storefront, storefront_page (id), news_article (id), course (id: catalogue course id), pg (postgraduate and research tools), settings, ai_settings (AI service, model and key), website_past_papers (paid past papers on examvault.com.ng), website_plans (ExamVault access plans).',
    parameters: obj(
      { screen: oneOf(AI_SCREENS, 'The screen.'), label: str('Button text, a few words.'), id: str('The id, for screens that need one.') },
      ['screen', 'label'],
    ),
  },
];

/** The tools, as both providers take them. */
export const AI_TOOLS: ToolSpec[] = DEFINITIONS;

/** What the chat says while a tool runs. */
export function toolStatus(name: string, input: unknown): string {
  const section = input && typeof input === 'object' ? (input as Record<string, unknown>).section : undefined;
  switch (name) {
    case 'get_app_data':
      return typeof section === 'string'
        ? `Checking your ${section === 'cbt' ? 'CBT results' : section === 'cgpa' ? 'CGPA' : section === 'notebook' ? 'Study Notebook' : section}…`
        : 'Checking your data…';
    case 'read_item':
      return 'Reading…';
    case 'search':
      return 'Searching…';
    case 'create_practice_pack':
      return 'Writing your questions…';
    case 'show_button':
      return 'Finding the screen…';
    default:
      return 'Updating the app…';
  }
}

/* ------------------------------------------------------------ input checks */

class BadInput extends Error {}

type Input = Record<string, unknown>;

function text(input: Input, key: string, max: number, required: true): string;
function text(input: Input, key: string, max: number, required?: false): string | undefined;
function text(input: Input, key: string, max: number, required = false) {
  const value = input[key];
  if (value === undefined || value === null || (typeof value === 'string' && !value.trim())) {
    if (required) throw new BadInput(`"${key}" is required.`);
    return undefined;
  }
  if (typeof value !== 'string') throw new BadInput(`"${key}" must be text.`);
  if (value.length > max) throw new BadInput(`"${key}" is too long (at most ${max} characters).`);
  return value.trim();
}

function choice<T extends string>(input: Input, key: string, values: readonly T[]): T {
  const value = input[key];
  if (typeof value !== 'string' || !values.includes(value as T)) throw new BadInput(`"${key}" must be one of: ${values.join(', ')}.`);
  return value as T;
}

function integer(input: Input, key: string, min: number, max: number, required = false): number | undefined {
  const value = input[key];
  if (value === undefined || value === null) {
    if (required) throw new BadInput(`"${key}" is required.`);
    return undefined;
  }
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new BadInput(`"${key}" must be a whole number from ${min} to ${max}.`);
  }
  return value;
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

function time(input: Input, key: string, required: boolean) {
  const value = text(input, key, 5, required as false);
  if (value === undefined) return undefined;
  const padded = /^\d:\d\d$/.test(value) ? `0${value}` : value;
  if (!TIME.test(padded)) throw new BadInput(`"${key}" must be a 24-hour time like 09:00 or 14:30.`);
  return padded;
}

/* ------------------------------------------------------------ helpers */

const clip = (value: string | undefined, max: number) => {
  const flat = (value ?? '').replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};

const day = (timestamp: number) => ymd(new Date(timestamp));

/** JSON for the model, cut to size: the longest list is shortened until it fits. */
export function json(value: unknown): string {
  let out = JSON.stringify(value);
  if (out.length <= MAX_RESULT) return out;
  const copy = JSON.parse(out) as Record<string, unknown>;
  for (let i = 0; i < 12 && out.length > MAX_RESULT; i++) {
    const longest = Object.entries(copy)
      .filter(([, v]) => Array.isArray(v) && v.length > 1)
      .sort((a, b) => JSON.stringify(b[1]).length - JSON.stringify(a[1]).length)[0];
    if (!longest) break;
    const list = longest[1] as unknown[];
    copy[longest[0]] = list.slice(0, Math.max(1, Math.floor(list.length / 2)));
    copy.note = 'Some lists were shortened to fit. Use search or read_item for the rest.';
    out = JSON.stringify(copy);
  }
  return out.length <= MAX_RESULT ? out : `${out.slice(0, MAX_RESULT)}…`;
}

function schoolInfo(id: string | undefined) {
  const school = getInstitution(id);
  if (!school) return null;
  return { id: school.id, name: school.name, acronym: school.acronym || undefined, kind: kindOf(school), place: placeOf(school), website: websiteOf(school) || null };
}

const activeSchoolId = (data: AppData) => data.activeSchoolId ?? data.profile.schoolId;

/** Where a notebook source came from, said plainly: it's outside material. */
export function sourceLabel(source: NotebookSource) {
  if (source.origin === 'link') return `a web page the student added (${source.url ?? 'link'}): outside material`;
  if (source.origin === 'text') return 'text the student pasted';
  return `a file the student added (${source.fileName ?? source.format})${source.readByAi ? ', read by AI' : ''}: outside material`;
}

function findNews(cache: { items: NewsItem[] } | null, id: string) {
  return cache?.items.find((item) => item.id === id);
}

function newsText(item: NewsItem) {
  if (item.blocks?.length) {
    return item.blocks
      .map((b) => ('text' in b ? (b.t === 'li' ? `- ${b.text}` : b.t === 'h' ? `## ${b.text}` : b.text) : ''))
      .filter(Boolean)
      .join('\n');
  }
  return `${item.excerpt}\n(Only the summary is saved. The student can open the story in Campus feed to download all of it.)`;
}

function words(query: string) {
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter((w) => w.length > 1);
}

function matches(hay: string, query: string) {
  const list = words(query);
  const lower = hay.toLowerCase();
  return list.length > 0 && list.every((w) => lower.includes(w));
}

function compactQuestion(q: BankQuestion) {
  return {
    id: q.id,
    subject: subjectName(q.subject),
    question: q.q,
    options: q.o.map((o, i) => `${LETTERS[i]}. ${o}`).join(' | '),
    answer: LETTERS[q.k],
    explanation: q.s?.length ? clip(q.s.join(' '), 300) : undefined,
    year: q.year,
  };
}

/* ------------------------------------------------------------ read tools */

async function getAppData(input: Input, env: ToolEnv): Promise<ToolOutcome> {
  const section = choice(input, 'section', SECTIONS);
  const data = env.data();
  const now = env.now();
  const today = ymd(now);
  switch (section) {
    case 'profile': {
      const { profile } = data;
      const portal = profile.schoolId ? data.portal[profile.schoolId] : undefined;
      const following = activeSchoolId(data);
      return {
        content: json({
          name: profile.name || null,
          role: profile.role,
          level: profile.level ?? null,
          department: profile.department ?? null,
          track: getTrack(profile.track)?.name ?? null,
          school: schoolInfo(profile.schoolId),
          app_follows_school: following && following !== profile.schoolId ? schoolInfo(following) : undefined,
          portal_profile: portal
            ? {
                department: portal.profile.department,
                faculty: portal.profile.faculty,
                programme: portal.profile.programme,
                level: portal.profile.level,
                session: portal.profile.session,
                semester: portal.profile.semester,
                synced: day(portal.syncedAt),
              }
            : null,
          daily_reading_goal_minutes: data.reading.dailyGoal,
          target_cgpa: data.targetCgpa ?? null,
        }),
      };
    }
    case 'courses': {
      const codes = myCourseCodes(data);
      const track = data.profile.track;
      return {
        content: json({
          my_course_codes: codes,
          portal_courses: Object.values(data.portal).flatMap((snap) =>
            snap.courses.map((c) => ({ code: c.code, title: c.title, units: c.units, school: getInstitution(snap.schoolId)?.acronym || snap.schoolId })),
          ),
          in_catalogue: codes
            .map((code) => findCourseByCode(code, track))
            .filter((c) => !!c)
            .map((c) => ({ id: c.id, code: c.code, title: c.title })),
          saved_courses: data.savedCourses
            .map((id) => getCourse(id))
            .filter((c) => !!c)
            .map((c) => ({ id: c.id, code: c.code, title: c.title, level: c.level, semester: c.semester })),
          recently_opened: data.recentCourses
            .slice(0, 8)
            .map((id) => getCourse(id))
            .filter((c) => !!c)
            .map((c) => ({ id: c.id, code: c.code, title: c.title })),
          quiz_scores: Object.entries(data.quiz).map(([id, s]) => ({
            course: getCourse(id)?.code ?? id,
            course_id: id,
            best: s.best,
            last: s.last,
            out_of: s.total,
            attempts: s.attempts,
          })),
        }),
      };
    }
    case 'timetable': {
      const classes = [...data.timetable].sort((a, b) => a.day - b.day || minutesOf(a.start) - minutesOf(b.start));
      return {
        content: json({
          today: DAY_NAMES[(now.getDay() + 6) % 7] ?? 'Sunday',
          classes: classes.map((c) => ({
            day: DAY_NAMES[c.day],
            start: c.start,
            end: c.end,
            code: c.code,
            title: c.title,
            kind: c.kind,
            venue: c.venue || undefined,
            lecturer: c.lecturer || undefined,
          })),
        }),
      };
    }
    case 'calendar': {
      const overdue = data.calendar.filter((e) => !e.done && e.date < today && e.date >= addDays(today, -30));
      const show = (e: CalendarEvent) => ({ title: e.title, date: e.date, day: shortDate(e.date), time: e.time, kind: e.kind, note: e.note });
      return {
        content: json({
          today,
          upcoming: upcoming(data.calendar, today, 40).map(show),
          past_not_done: overdue.map(show),
          done_count: data.calendar.filter((e) => e.done).length,
        }),
      };
    }
    case 'cgpa': {
      const { scale, semesters } = data.cgpa;
      const total = cumulative(scale, semesters);
      return {
        content: json({
          scale: `${scale}-point`,
          grades_on_this_scale: gradesFor(scale),
          semesters: semesters.map((s) => {
            const t = semesterTotals(scale, s);
            return { name: s.name, gpa: formatGpa(t.gpa), graded_units: t.units, courses: s.courses.map((c) => ({ code: c.code, units: c.units, grade: c.grade || 'not graded yet' })) };
          }),
          cgpa: total.units ? formatGpa(total.cgpa) : null,
          graded_units: total.units,
          quality_points: total.points,
          class: total.units ? classOf(scale, total.cgpa) : null,
          target_cgpa: data.targetCgpa ?? null,
        }),
      };
    }
    case 'reading': {
      const { sessions, dailyGoal, active } = data.reading;
      return {
        content: json({
          daily_goal_minutes: dailyGoal,
          today_minutes: minutesOn(sessions, today),
          last_7_days: weekTotals(sessions, today),
          streak_days: streak(readingDays(sessions), today),
          on_the_clock: active
            ? {
                mode: active.mode,
                course: active.courseCode,
                focus_minutes: active.focus,
                break_minutes: active.rest,
                rounds: active.rounds,
                minutes_done: Math.round(elapsedOf(active, now.getTime()) / 60),
                paused: !active.runningSince,
              }
            : null,
          recent_sessions: sessions.slice(0, 12).map((s) => ({ date: day(s.at), minutes: s.minutes, course: s.courseCode, mode: s.mode })),
        }),
      };
    }
    case 'cbt': {
      const bySubject = new Map<string, { correct: number; total: number }>();
      for (const attempt of data.cbt.attempts) {
        for (const s of attempt.subjects) {
          const sum = bySubject.get(s.subject) ?? { correct: 0, total: 0 };
          sum.correct += s.correct;
          sum.total += s.total;
          bySubject.set(s.subject, sum);
        }
      }
      return {
        content: json({
          packs: packsOf(data).map((p) => ({ id: p.id, title: p.title, subjects: p.subjects.map(subjectName), questions: p.count, source: packSource(p) })),
          accuracy_by_subject: [...bySubject].map(([subject, s]) => ({ subject: subjectName(subject), correct: s.correct, answered: s.total, percent: s.total ? Math.round((100 * s.correct) / s.total) : 0 })),
          recent_attempts: data.cbt.attempts.slice(0, 10).map((a) => ({
            title: a.title,
            date: day(a.at),
            minutes: Math.round(a.seconds / 60),
            results: a.subjects.map((s) => `${subjectName(s.subject)} ${s.correct}/${s.total}`),
          })),
          bookmarked_questions: data.cbt.bookmarks.length,
        }),
      };
    }
    case 'notes': {
      const notes = [...data.notes].sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updatedAt - a.updatedAt);
      return {
        content: json({
          total: notes.length,
          notes: notes.slice(0, 40).map((n) => ({ id: n.id, title: noteTitle(n), course: n.courseCode, pinned: n.pinned || undefined, updated: day(n.updatedAt), preview: notePreview(n, 160) })),
        }),
      };
    }
    case 'notebook': {
      const { sources, outputs, selected } = data.notebook;
      return {
        content: json({
          sources: sources.slice(0, 60).map((s) => ({
            id: s.id,
            title: s.title,
            format: s.format,
            from: s.url ?? s.fileName,
            characters: s.chars,
            status: s.status === 'ready' ? undefined : s.status === 'needs-ai' ? 'not read yet: a picture or scanned PDF the student can read with AI' : 'unreadable',
            ticked: selected.includes(s.id) || undefined,
            added: day(s.addedAt),
          })),
          saved: outputs.slice(0, 40).map((o) => ({ id: o.id, kind: o.kind, title: o.title, from: o.sourceTitles.slice(0, 5), saved: day(o.createdAt) })),
        }),
      };
    }
    case 'storefront':
      return {
        content: json({
          total: data.storefront.length,
          pages: data.storefront.slice(0, 40).map((i) => ({
            id: i.id,
            kind: i.kind,
            title: i.title,
            course: i.courseCode,
            author: i.author,
            by_lecturer: i.authorRole === 'lecturer' || undefined,
            from_someone_else: i.imported || undefined,
            pack_id: i.packId,
            published: day(i.createdAt),
          })),
        }),
      };
    case 'news': {
      const id = activeSchoolId(data);
      const school = getInstitution(id);
      if (!id || !school) return { content: json({ news: [], note: "The student hasn't chosen a school yet." }) };
      const cache = await readNewsCache(id);
      if (!cache?.items.length) {
        return { content: json({ school: school.name, news: [], note: 'No news saved yet. Opening Campus feed downloads the latest stories.' }) };
      }
      return {
        content: json({
          school: school.name,
          source: "the school's website",
          checked: day(cache.fetchedAt),
          stories: cache.items.slice(0, 15).map((i) => ({ id: i.id, title: i.title, date: i.date ? day(i.date) : undefined, summary: clip(i.excerpt, 200), read: cache.read.includes(i.id) || undefined })),
        }),
      };
    }
    case 'campus': {
      const id = activeSchoolId(data);
      const pins = id ? (data.campusPins[id] ?? []) : [];
      // Buildings and halls from OpenStreetMap, when the campus map has loaded them on this phone.
      const mapData = id ? await loadCampusData(id) : null;
      return {
        content: json({
          school: getInstitution(id)?.name ?? null,
          places: pins.map((p) => ({ name: p.name, category: p.category, note: p.note, lat: Number(p.lat.toFixed(5)), lon: Number(p.lon.toFixed(5)) })),
          // Top-level, so a long list is shortened to fit like the others.
          ...(mapData
            ? {
                campus_buildings_source: `OpenStreetMap (${OSM_ATTRIBUTION}), saved ${day(mapData.fetchedAt)}: ${mapData.places.length} named places`,
                campus_buildings: mapData.places
                  .slice(0, CAMPUS_PLACES_SHOWN)
                  .map((p) => ({ name: p.name, kind: p.kind, category: p.category, lat: Number(p.lat.toFixed(5)), lon: Number(p.lon.toFixed(5)) })),
              }
            : null),
        }),
      };
    }
  }
}

async function readItem(input: Input, env: ToolEnv): Promise<ToolOutcome> {
  const kind = choice(input, 'kind', ITEM_KINDS);
  const id = text(input, 'id', 200, true);
  const data = env.data();
  switch (kind) {
    case 'note': {
      const note = data.notes.find((n) => n.id === id);
      if (!note) return { content: `No note with id ${id}. Use get_app_data notes or search to find it.`, isError: true };
      return { content: json({ id: note.id, title: noteTitle(note), course: note.courseCode, updated: day(note.updatedAt), body: note.body.slice(0, MAX_RESULT - 500) }) };
    }
    case 'notebook_source': {
      const source = data.notebook.sources.find((s) => s.id === id);
      if (!source) return { content: `No notebook source with id ${id}. Use get_app_data notebook to find it.`, isError: true };
      const text = source.status === 'ready' ? await loadText('source', source.id) : null;
      if (!text) return { content: json({ id: source.id, title: source.title, status: source.status, problem: source.problem ?? 'Its text is not on this phone.' }) };
      const parts = Math.max(1, Math.ceil(text.length / PART));
      const part = Math.min(integer(input, 'part', 1, 100_000) ?? 1, parts);
      return {
        content: json({
          id: source.id,
          title: source.title,
          source: sourceLabel(source),
          part,
          parts,
          text: text.slice((part - 1) * PART, part * PART),
          ...(parts > 1 ? { note: `Part ${part} of ${parts}. Ask for another part, or search with scope notebook to find a topic.` } : null),
        }),
      };
    }
    case 'notebook_output': {
      const output = data.notebook.outputs.find((o) => o.id === id);
      if (!output) return { content: `No saved notebook write-up with id ${id}.`, isError: true };
      const text = (await loadText('output', output.id)) ?? output.preview;
      return { content: json({ id: output.id, kind: output.kind, title: output.title, from: output.sourceTitles, question: output.question, text: text.slice(0, MAX_RESULT - 600) }) };
    }
    case 'storefront': {
      const item = data.storefront.find((i) => i.id === id);
      if (!item) return { content: `No storefront page with id ${id}.`, isError: true };
      const questions = item.kind === 'pack' && item.packId ? await loadQuestions(item.packId) : [];
      return {
        content: json({
          id: item.id,
          kind: item.kind,
          source: item.imported ? `shared by ${item.author || 'a classmate'} (outside material)` : 'published by the student',
          text: itemText(item).slice(0, 8000),
          pack_id: item.packId,
          questions: questions.slice(0, 15).map(compactQuestion),
          question_count: questions.length || undefined,
        }),
      };
    }
    case 'news': {
      const ids = [...new Set([activeSchoolId(data), data.profile.schoolId].filter((s): s is string => !!s))];
      for (const schoolId of ids) {
        const item = findNews(await readNewsCache(schoolId), id);
        if (item) {
          return {
            content: json({
              source: `${getInstitution(schoolId)?.name ?? 'school'} website (outside material)`,
              title: item.title,
              date: item.date ? day(item.date) : undefined,
              link: item.link,
              text: newsText(item).slice(0, 9000),
            }),
          };
        }
      }
      return { content: `No saved news story with id ${id}.`, isError: true };
    }
    case 'course': {
      const course = getCourse(id) ?? findCourseByCode(id, data.profile.track);
      if (!course) return { content: `"${id}" isn't in the ExamVault catalogue. Try search with scope courses.`, isError: true };
      return {
        content: json({
          id: course.id,
          code: course.code,
          title: course.title,
          school_type: getTrack(course.track)?.name,
          faculty: course.faculty,
          department: course.department,
          level: course.level || undefined,
          semester: course.semester,
          practice_quiz_questions: course.quiz,
          free_key_points: course.free,
          past_papers_on_website: course.papers.map((p) => p.label),
          key_points: getKeyPoints(course.id).map((t) => ({ topic: t.topic, points: t.points.slice(0, 8).map((p) => p.t) })),
        }),
      };
    }
    case 'pack': {
      const pack = packsOf(data).find((p) => p.id === id);
      if (!pack) return { content: `No question pack with id ${id}.`, isError: true };
      const questions = await loadQuestions(pack.id);
      return {
        content: json({
          id: pack.id,
          title: pack.title,
          source: packSource(pack),
          subjects: pack.subjects.map(subjectName),
          question_count: questions.length,
          questions: questions.slice(0, 25).map(compactQuestion),
        }),
      };
    }
    case 'question': {
      const packId = text(input, 'pack_id', 200);
      if (!packId) return { content: 'Give pack_id too: the id of the pack the question is in.', isError: true };
      const pack = packsOf(data).find((p) => p.id === packId);
      const question = pack ? (await loadQuestions(pack.id)).find((q) => q.id === id) : undefined;
      if (!pack || !question) return { content: `No question ${id} in pack ${packId}.`, isError: true };
      return { content: json({ pack: pack.title, source: packSource(pack), question: questionText(question, true) }) };
    }
  }
}

async function search(input: Input, env: ToolEnv): Promise<ToolOutcome> {
  const query = text(input, 'query', 200, true);
  const scope = choice(input, 'scope', SEARCH_SCOPES);
  if (!words(query).length) return { content: 'Search for at least one word of two letters or more.', isError: true };
  const data = env.data();
  const limit = scope === 'all' ? 5 : 12;
  const want = (s: (typeof SEARCH_SCOPES)[number]) => scope === 'all' || scope === s;
  const out: Record<string, unknown> = { query };
  if (want('notes')) {
    out.notes = data.notes
      .filter((n) => matches(`${n.title} ${n.courseCode ?? ''} ${n.body}`, query))
      .slice(0, limit)
      .map((n) => ({ id: n.id, title: noteTitle(n), course: n.courseCode, preview: notePreview(n, 140) }));
  }
  if (want('notebook')) {
    const found: { source_id: string; title: string; part: number; snippet: string }[] = [];
    const list = words(query);
    for (const source of data.notebook.sources) {
      if (found.length >= limit) break;
      if (source.status !== 'ready') continue;
      const text = await loadText('source', source.id);
      if (!text) continue;
      const lower = text.toLowerCase();
      const at = lower.indexOf(list[0]);
      if (at < 0 || !list.every((w) => lower.includes(w))) {
        if (matches(source.title, query)) found.push({ source_id: source.id, title: source.title, part: 1, snippet: clip(text.slice(0, 280), 280) });
        continue;
      }
      found.push({ source_id: source.id, title: source.title, part: Math.floor(at / PART) + 1, snippet: clip(text.slice(Math.max(0, at - 120), at + 200), 320) });
    }
    out.notebook = found;
  }
  if (want('storefront')) {
    out.storefront = data.storefront
      .filter((i) => matchesItem(i, query) || matches(i.body, query))
      .slice(0, limit)
      .map((i) => ({ id: i.id, kind: i.kind, title: i.title, course: i.courseCode, author: i.author }));
  }
  if (want('news')) {
    const id = activeSchoolId(data);
    const cache = id ? await readNewsCache(id) : null;
    out.news = (cache?.items ?? [])
      .filter((i) => matches(`${i.title} ${i.excerpt}`, query))
      .slice(0, limit)
      .map((i) => ({ id: i.id, title: i.title, date: i.date ? day(i.date) : undefined }));
  }
  if (want('courses')) {
    const compact = query.replace(/\s+/g, '').toUpperCase();
    out.courses = COURSES.filter((c) => c.code.replace(/\s+/g, '').toUpperCase() === compact || matches(`${c.code} ${c.title} ${c.department}`, query))
      .slice(0, limit + 3)
      .map((c) => ({ id: c.id, code: c.code, title: c.title, level: c.level || undefined, semester: c.semester, department: c.department }));
  }
  if (want('questions')) {
    const items = bankItems(await loadAllQuestions(data.packs));
    out.questions = searchQuestions(items, query, undefined, limit).map(({ pack, question }) => ({
      pack_id: pack.id,
      id: question.id,
      subject: subjectName(question.subject),
      question: clip(question.q, 180),
      year: question.year,
    }));
  }
  return { content: json(out) };
}

/* ------------------------------------------------------------ action tools */

function saveNote(input: Input, env: ToolEnv): ToolOutcome {
  const title = text(input, 'title', 120, true);
  const body = text(input, 'body', 20_000, true);
  const code = normalizeCourseCode(text(input, 'course_code', 20) ?? '');
  const now = env.now().getTime();
  const note: Note = { id: env.makeId(), title, body, ...(code ? { courseCode: code } : null), createdAt: now, updatedAt: now };
  env.dispatch({ type: 'saveNote', note });
  return {
    content: json({ saved: true, note_id: note.id }),
    action: { icon: 'note', title: 'Saved a note', detail: title, open: { screen: 'note', id: note.id, label: 'Open note' }, undo: [{ type: 'deleteNote', id: note.id }] },
  };
}

function addCalendarEvent(input: Input, env: ToolEnv): ToolOutcome {
  const title = text(input, 'title', 120, true);
  const date = text(input, 'date', 10, true);
  if (!parseYmd(date)) throw new BadInput('"date" must be a real day written YYYY-MM-DD.');
  const at = time(input, 'time', false);
  const kind = choice(input, 'kind', CALENDAR_KINDS);
  const note = text(input, 'note', 500);
  const remind = integer(input, 'remind_minutes', 0, 10_080);
  const event: CalendarEvent = {
    id: env.makeId(),
    title,
    date,
    kind,
    ...(at ? { time: at, remind: remind ?? 30 } : null),
    ...(note ? { note } : null),
  };
  env.dispatch({ type: 'saveEvent', event });
  const when = `${shortDate(date, env.now().getFullYear())}${at ? ` at ${at}` : ''}`;
  return {
    content: json({ added: true, event_id: event.id, when }),
    action: { icon: 'calendar', title: 'Added to your calendar', detail: `${title} · ${when}`, open: { screen: 'calendar', label: 'Open calendar' }, undo: [{ type: 'deleteEvent', id: event.id }] },
  };
}

function addTimetableClass(input: Input, env: ToolEnv): ToolOutcome {
  const dayName = choice(input, 'day', DAY_NAMES);
  const start = time(input, 'start', true) as string;
  const end = time(input, 'end', true) as string;
  if (minutesOf(end) <= minutesOf(start)) throw new BadInput('"end" must be after "start".');
  const code = normalizeCourseCode(text(input, 'code', 20, true));
  const entry: ClassEntry = {
    id: env.makeId(),
    day: DAY_NAMES.indexOf(dayName),
    start,
    end,
    code,
    title: text(input, 'title', 120, true),
    kind: choice(input, 'kind', CLASS_KINDS),
    venue: text(input, 'venue', 80) ?? '',
    lecturer: text(input, 'lecturer', 80) ?? '',
  };
  const clash = env.data().timetable.find((c) => c.day === entry.day && minutesOf(c.start) < minutesOf(end) && minutesOf(start) < minutesOf(c.end));
  env.dispatch({ type: 'addClass', entry });
  return {
    content: json({ added: true, class_id: entry.id, clashes_with: clash ? `${clash.code} ${clash.start}–${clash.end}` : undefined }),
    action: {
      icon: 'clock',
      title: 'Added to your timetable',
      detail: `${code} · ${dayName} ${start}–${end}`,
      open: { screen: 'timetable', label: 'Open timetable' },
      undo: [{ type: 'removeClass', id: entry.id }],
    },
  };
}

function addCgpaResult(input: Input, env: ToolEnv): ToolOutcome {
  const data = env.data();
  const { scale } = data.cgpa;
  const semesterName = text(input, 'semester', 80, true).replace(/\s+/g, ' ');
  const code = normalizeCourseCode(text(input, 'course_code', 20, true));
  const units = integer(input, 'units', 1, 15, true) as number;
  const grade = text(input, 'grade', 3, true).toUpperCase();
  if (!gradesFor(scale).includes(grade)) throw new BadInput(`"grade" must be one of ${gradesFor(scale).join(', ')} on the ${scale}-point scale.`);
  const existing = data.cgpa.semesters.find((s) => s.name.trim().toLowerCase() === semesterName.toLowerCase());
  const recorded = existing?.courses.find((c) => normalizeCourseCode(c.code) === code);
  if (recorded) {
    return { content: `${code} is already recorded in ${existing?.name} with ${recorded.grade || 'no grade'}. The student can change it in the CGPA calculator.`, isError: true };
  }
  const semesterId = existing?.id ?? env.makeId();
  const course = { id: env.makeId(), code, units, grade };
  if (!existing) env.dispatch({ type: 'addSemester', name: semesterName, id: semesterId });
  env.dispatch({ type: 'addCgpaCourse', semesterId, course });
  const semesters = existing
    ? data.cgpa.semesters.map((s) => (s.id === semesterId ? { ...s, courses: [...s.courses, course] } : s))
    : [...data.cgpa.semesters, { id: semesterId, name: semesterName, courses: [course] }];
  const semester = semesters.find((s) => s.id === semesterId);
  const total = cumulative(scale, semesters);
  return {
    content: json({
      recorded: true,
      semester: semesterName,
      new_semester: !existing || undefined,
      semester_gpa: semester ? formatGpa(semesterTotals(scale, semester).gpa) : undefined,
      cgpa: formatGpa(total.cgpa),
      class: classOf(scale, total.cgpa),
    }),
    action: {
      icon: 'calculator',
      title: 'Recorded a result',
      detail: `${code} · ${units} ${units === 1 ? 'unit' : 'units'} · ${grade} · ${semesterName}`,
      open: { screen: 'cgpa', label: 'Open CGPA' },
      undo: [{ type: 'removeCgpaCourse', semesterId, courseId: course.id }, ...(existing ? [] : [{ type: 'removeSemester' as const, semesterId }])],
    },
  };
}

function setStudyGoal(input: Input, env: ToolEnv): ToolOutcome {
  const data = env.data();
  const minutes = integer(input, 'daily_reading_minutes', 5, 720);
  const rawTarget = input.target_cgpa;
  let target: number | undefined;
  if (rawTarget !== undefined && rawTarget !== null) {
    const scale = data.cgpa.scale;
    if (typeof rawTarget !== 'number' || !Number.isFinite(rawTarget) || rawTarget <= 0 || rawTarget > scale) {
      throw new BadInput(`"target_cgpa" must be a number above 0 and at most ${scale}.`);
    }
    target = Math.round(rawTarget * 100) / 100;
  }
  if (minutes === undefined && target === undefined) throw new BadInput('Give daily_reading_minutes, target_cgpa or both.');
  const undo: AiAction['undo'] = [];
  const parts: string[] = [];
  if (minutes !== undefined) {
    undo.push({ type: 'readingGoal', minutes: data.reading.dailyGoal });
    env.dispatch({ type: 'readingGoal', minutes });
    parts.push(`Reading ${minutes} min a day`);
  }
  if (target !== undefined) {
    undo.push({ type: 'targetCgpa', value: data.targetCgpa });
    env.dispatch({ type: 'targetCgpa', value: target });
    parts.push(`Target CGPA ${formatGpa(target)}`);
  }
  return {
    content: json({ updated: true, daily_reading_minutes: minutes, target_cgpa: target }),
    action: { icon: 'flame', title: 'Updated your goals', detail: parts.join(' · '), open: { screen: minutes !== undefined ? 'reading' : 'cgpa', label: 'Open' }, undo },
  };
}

async function createPracticePack(input: Input, env: ToolEnv): Promise<ToolOutcome> {
  const title = text(input, 'title', 80, true);
  const course = text(input, 'course_code', 40);
  const subject = course ? subjectSlug(/\d/.test(course) ? normalizeCourseCode(course) : course) || 'general' : 'general';
  const raw = input.questions;
  if (!Array.isArray(raw) || !raw.length) throw new BadInput('"questions" must list at least one question.');
  if (raw.length > MAX_PACK_QUESTIONS) throw new BadInput(`At most ${MAX_PACK_QUESTIONS} questions in one pack.`);
  const questions: BankQuestion[] = raw.map((item, i) => {
    if (!item || typeof item !== 'object') throw new BadInput(`Question ${i + 1} must be an object.`);
    const q = item as Input;
    const question = text(q, 'question', 2500, true);
    const options = q.options;
    if (!Array.isArray(options) || options.length < 2 || options.length > 5 || options.some((o) => typeof o !== 'string' || !o.trim())) {
      throw new BadInput(`Question ${i + 1} needs 2 to 5 options, each some text.`);
    }
    const answer = choice(q, 'answer', LETTERS);
    const k = LETTERS.indexOf(answer);
    if (k >= options.length) throw new BadInput(`Question ${i + 1}: answer ${answer} isn't one of its ${options.length} options.`);
    const explanation = text(q, 'explanation', 2000);
    const read = readQuestion({ id: `q${i + 1}`, subject, q: question, o: options, k, s: explanation ? [explanation] : undefined }, subject, i);
    if (!read) throw new BadInput(`Question ${i + 1} couldn't be read.`);
    return read;
  });
  const packId = env.makeId();
  await saveQuestions(packId, questions);
  env.dispatch({ type: 'savePack', pack: makePackMeta(packId, title, questions, 'written') });
  return {
    content: json({ created: true, pack_id: packId, questions: questions.length }),
    action: {
      icon: 'quiz',
      title: 'Wrote a practice pack',
      detail: `${title} · ${questions.length} ${questions.length === 1 ? 'question' : 'questions'}`,
      open: { screen: 'practice_pack', id: packId, label: 'Practise now' },
      undo: [{ type: 'removePack', id: packId }],
    },
  };
}

function publishStorefrontPage(input: Input, env: ToolEnv): ToolOutcome {
  const data = env.data();
  const kind = choice(input, 'kind', PAGE_KINDS);
  const title = text(input, 'title', MAX_TITLE, true);
  const code = normalizeCourseCode(text(input, 'course_code', 20) ?? '');
  const schoolId = activeSchoolId(data);
  const item: StoreItem = {
    id: env.makeId(),
    kind,
    title,
    ...(code ? { courseCode: code } : null),
    description: text(input, 'description', MAX_DESCRIPTION, true),
    body: text(input, 'body', MAX_BODY, true),
    author: data.profile.name.trim() || 'A classmate',
    authorRole: data.profile.role,
    ...(schoolId ? { schoolId } : null),
    createdAt: env.now().getTime(),
  };
  env.dispatch({ type: 'saveStoreItem', item });
  return {
    content: json({ published: true, page_id: item.id }),
    action: {
      icon: 'store',
      title: 'Published to your storefront',
      detail: title,
      open: { screen: 'storefront_page', id: item.id, label: 'Open page' },
      undo: [{ type: 'deleteStoreItem', id: item.id }],
    },
  };
}

function showButton(input: Input, env: ToolEnv): ToolOutcome {
  const screen = choice(input, 'screen', AI_SCREENS) as AiScreen;
  const label = text(input, 'label', 40, true);
  const id = text(input, 'id', 200);
  if (SCREENS_WITH_ID.includes(screen) && !id) throw new BadInput(`The ${screen} screen needs an id.`);
  const link: AiLink = { screen, label, ...(id ? { id } : null) };
  const target = linkTarget(link, env.data());
  if (target.kind === 'missing') return { content: target.reason, isError: true };
  if (screen === 'course' && id && !getCourse(id)) return { content: `No catalogue course with id ${id}. Use read_item or search to get its id.`, isError: true };
  return { content: json({ shown: true }), link };
}

/* ------------------------------------------------------------ dispatcher */

/** Runs one tool call. Bad input comes back as an error the model can correct, never as an exception. */
export async function runTool(name: string, input: unknown, env: ToolEnv): Promise<ToolOutcome> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { content: JSON.stringify({ INVALID_JSON: JSON.stringify(input ?? null) }), isError: true };
  }
  const args = input as Input;
  try {
    switch (name) {
      case 'get_app_data':
        return await getAppData(args, env);
      case 'read_item':
        return await readItem(args, env);
      case 'search':
        return await search(args, env);
      case 'save_note':
        return saveNote(args, env);
      case 'add_calendar_event':
        return addCalendarEvent(args, env);
      case 'add_timetable_class':
        return addTimetableClass(args, env);
      case 'add_cgpa_result':
        return addCgpaResult(args, env);
      case 'set_study_goal':
        return setStudyGoal(args, env);
      case 'create_practice_pack':
        return await createPracticePack(args, env);
      case 'publish_storefront_page':
        return publishStorefrontPage(args, env);
      case 'show_button':
        return showButton(args, env);
      default:
        return { content: `There is no tool called ${name}.`, isError: true };
    }
  } catch (error) {
    if (error instanceof BadInput) return { content: `Invalid input: ${error.message} Nothing was changed.`, isError: true };
    return { content: `The app couldn't do that: ${error instanceof Error ? error.message : 'unknown error'}. Nothing was changed.`, isError: true };
  }
}
