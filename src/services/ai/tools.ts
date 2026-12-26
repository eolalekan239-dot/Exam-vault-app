/**
 * SchoolVault AI's tools: how the model reads the student's data on the phone and acts in the app.
 * They are the same for Gemini and Pollinations.
 *
 * Every input is checked here before anything runs: a model can send input that doesn't match
 * the schema. Read tools return JSON. Tools that change something add to the student's data
 * only, never delete or overwrite it, and each returns an AiAction whose `undo` takes the change back.
 */
import { COURSES, findCourseByCode, getCourse, getKeyPoints, getTrack } from '@/data/catalog';
import { categoryLabel, getHelpArticle, roleLabel } from '@/data/helpCenterRegistry';
import { getInstitution, kindOf, placeOf, websiteOf } from '@/data/institutions';
import { ACTION_TOOLS, actionStatus, packPractice, runActionTool } from '@/services/ai/aiActionExecutor';
import { packSource, packsOf, questionText } from '@/services/ai/context';
import { helpScreen } from '@/services/ai/help';
import { BadInput, choice, clip, integer, json, MAX_RESULT, obj, oneOf, str, text, time, type Input } from '@/services/ai/input';
import type { ToolSpec } from '@/services/ai/transcript';
import type { AiAction, ToolEnv, ToolOutcome } from '@/services/ai/types';
import { loadCampusData } from '@/services/campusData';
import { readNewsCache, type NewsItem } from '@/services/newsSync';
import { contentsLine, kindOfSource, notebooksByRecent } from '@/services/notebook/notebooks';
import { loadText } from '@/services/notebook/storage';
import { loadAllQuestions, loadQuestions, makePackMeta, readQuestion, saveQuestions, searchQuestions, subjectName, subjectSlug, type BankQuestion } from '@/services/questionBank';
import type { AppData, CalendarEvent, ClassEntry, ClassKind, NotebookSource, StoreItem, StoreKind } from '@/store/types';
import { addDays, shortDate, streak, upcoming, ymd } from '@/utils/calendar';
import { bankItems } from '@/utils/cbtSession';
import { OSM_ATTRIBUTION } from '@/utils/campus-places';
import { classOf, cumulative, formatGpa, gradesFor, semesterTotals } from '@/utils/grades';
import { myCourseCodes } from '@/utils/my-courses';
import { notePreview, noteTitle, voiceSummary } from '@/utils/notes';
import { elapsedOf, minutesOn, readingDays, weekTotals } from '@/utils/reading';
import { itemText, matchesItem, MAX_BODY, MAX_DESCRIPTION, MAX_TITLE, normalizeCourseCode } from '@/utils/storefront';
import { DAY_NAMES, minutesOf, voiceClock } from '@/utils/time';
import { SHOW_PARTNER_WEBSITE } from '@/utils/website';
import { searchHelp } from '@/utils/helpSearch';
import { workspaceLine, workspaceOf } from '@/services/roles';

export type { ToolEnv, ToolOutcome } from '@/services/ai/types';
export { json } from '@/services/ai/input';

const LETTERS = ['A', 'B', 'C', 'D', 'E'] as const;
const SECTIONS = ['profile', 'courses', 'timetable', 'calendar', 'cgpa', 'reading', 'cbt', 'notes', 'notebook', 'storefront', 'news', 'campus'] as const;
const ITEM_KINDS = ['note', 'notebook', 'notebook_source', 'notebook_output', 'storefront', 'news', 'course', 'pack', 'question', 'help_article'] as const;
const SEARCH_SCOPES = ['all', 'notes', 'notebook', 'storefront', 'news', 'courses', 'questions', 'help'] as const;
/** A long notebook source is read in parts of this many characters. */
const PART = 10_000;
/** Campus buildings listed for the assistant (each is about 100 characters). */
const CAMPUS_PLACES_SHOWN = 80;
const CLASS_KINDS: ClassKind[] = ['lecture', 'lab', 'tutorial', 'study'];
const PAGE_KINDS: Exclude<StoreKind, 'pack'>[] = ['course', 'notes', 'guide'];
const MAX_PACK_QUESTIONS = 50;

/* ------------------------------------------------------------ definitions */

const DEFINITIONS: ToolSpec[] = [
  {
    name: 'get_app_data',
    description:
      "Reads one part of the student's data saved in the app. profile: name, role, level, school and goals. courses: registered courses (from the school portal and timetable), saved catalogue courses and quiz scores. timetable: weekly classes. calendar: upcoming exams, tests, deadlines and plans. cgpa: semesters, grades, GPA, CGPA, class of degree and target. reading: daily goal, minutes read today and this week, streak, the session on the clock. cbt: question packs and recent CBT scores. notes: the student's notes (titles and previews), including voice notes they recorded. notebook: their Study Notebook's notebooks and what's in each (photos, videos, documents, web pages and text), which sources are ticked, and AI write-ups and answers saved there. storefront: course pages, lecture notes, guides and packs in their storefront. news: recent stories from the school the app follows. campus: places saved on their campus map, and the campus's buildings, halls and offices from OpenStreetMap once the campus map has loaded them.",
    parameters: obj({ section: oneOf(SECTIONS, 'Which part to read.') }, ['section']),
  },
  {
    name: 'read_item',
    description:
      'Reads one thing in full by its id: a note, a Study Notebook notebook (its sources, with the start of each), a notebook source (a photo, video, file or web page the student added; long ones come in parts) or saved notebook write-up, a storefront page, a news story, a catalogue course (its id or course code, with key points by topic), a question pack (its questions with answers), a single question (give pack_id too) or a School Vault Help Center guide (help_article: its steps for using the app). Ids come from get_app_data, search, the context or the Help Center list in your instructions.',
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
      "Searches the app by words: the student's notes, the text of their Study Notebook files and web pages, storefront pages, saved school news, the SchoolVault course catalogue (codes and titles), the questions in every question pack on the phone, and the School Vault Help Center's guides to using the app (scope help). Use a scope to search one of them.",
    parameters: obj({ query: str('Words to look for.'), scope: oneOf(SEARCH_SCOPES, 'Where to search.') }, ['query', 'scope']),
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
];

/** The tools, as both providers take them. */
export const AI_TOOLS: ToolSpec[] = [...DEFINITIONS, ...ACTION_TOOLS];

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
    default:
      return actionStatus(name) ?? 'Updating the app…';
  }
}

/* ------------------------------------------------------------ helpers */

const day = (timestamp: number) => ymd(new Date(timestamp));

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
  if (source.format === 'image') return `a photo the student added${source.readByAi ? ', written out by AI' : ''}: outside material`;
  if (source.format === 'video') return `a video the student added (outside material): ${source.readByAi ? "AI's write-out of it, after the student's own notes if any" : "the student's own notes on it"}`;
  return `a file the student added (${source.fileName ?? source.format})${source.readByAi ? ', read by AI' : ''}: outside material`;
}

/** Why a source has no text yet, for the model. */
function notReadYet(source: NotebookSource) {
  if (source.format === 'video') return 'not written out yet: the student can open it to have AI write it out, or add notes';
  if (source.format === 'image') return 'not read yet: AI reads photos with a Gemini key';
  return 'not read yet: a scanned PDF the student can read with AI';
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
          workspace: workspaceLine(workspaceOf(profile)),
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
                topic: active.topic,
                focus_minutes: active.focus,
                break_minutes: active.rest,
                rounds: active.rounds,
                minutes_done: Math.round(elapsedOf(active, now.getTime()) / 60),
                paused: !active.runningSince,
              }
            : null,
          recent_sessions: sessions.slice(0, 12).map((s) => ({ date: day(s.at), minutes: s.minutes, course: s.courseCode, topic: s.topic, mode: s.mode })),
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
          notes: notes.slice(0, 40).map((n) => ({
            id: n.id,
            title: noteTitle(n),
            course: n.courseCode,
            pinned: n.pinned || undefined,
            updated: day(n.updatedAt),
            preview: notePreview(n, 160),
            ...(n.audio ? { voice: voiceSummary(n.audio) } : null),
          })),
        }),
      };
    }
    case 'notebook': {
      const { notebooks, sources, outputs, selected } = data.notebook;
      return {
        content: json({
          notebooks: notebooksByRecent(data.notebook)
            .slice(0, 30)
            .map((n) => {
              const inside = sources.filter((s) => s.notebookId === n.id);
              return { id: n.id, title: n.title, contents: contentsLine(inside), updated: day(n.updatedAt) };
            }),
          sources: sources.slice(0, 80).map((s) => ({
            id: s.id,
            notebook_id: s.notebookId,
            title: s.title,
            kind: kindOfSource(s),
            format: s.format,
            from: s.url ?? s.fileName,
            ...(s.seconds ? { length: voiceClock(s.seconds) } : null),
            characters: s.chars,
            status: s.status === 'ready' ? undefined : s.status === 'needs-ai' ? notReadYet(s) : 'unreadable',
            ticked: selected.includes(s.id) || undefined,
            added: day(s.addedAt),
          })),
          saved: outputs.slice(0, 40).map((o) => ({
            id: o.id,
            kind: o.kind,
            title: o.title,
            notebook_id: o.notebookId && notebooks.some((n) => n.id === o.notebookId) ? o.notebookId : undefined,
            from: o.sourceTitles.slice(0, 5),
            saved: day(o.createdAt),
          })),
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
      return {
        content: json({
          id: note.id,
          title: noteTitle(note),
          course: note.courseCode,
          updated: day(note.updatedAt),
          ...(note.audio ? { voice: { ...voiceSummary(note.audio), note: 'A voice recording. You see only the text written out from it.' } } : null),
          body: note.body.slice(0, MAX_RESULT - 500),
        }),
      };
    }
    case 'notebook': {
      const notebook = data.notebook.notebooks.find((n) => n.id === id);
      if (!notebook) return { content: `No notebook with id ${id}. Use get_app_data notebook to find it.`, isError: true };
      const inside = data.notebook.sources.filter((s) => s.notebookId === notebook.id);
      const items: Record<string, unknown>[] = [];
      for (const source of inside.slice(0, 40)) {
        const text = source.status === 'ready' ? ((await loadText('source', source.id)) ?? '') : '';
        items.push({
          id: source.id,
          title: source.title,
          kind: kindOfSource(source),
          ...(source.seconds ? { length: voiceClock(source.seconds) } : null),
          ...(text ? { characters: text.length, start: clip(text, 500) } : { status: notReadYet(source) }),
          ticked: data.notebook.selected.includes(source.id) || undefined,
        });
      }
      const made = data.notebook.outputs.filter((o) => o.notebookId === notebook.id);
      return {
        content: json({
          id: notebook.id,
          title: notebook.title,
          contents: contentsLine(inside),
          sources: items,
          ...(inside.length > 40 ? { note: `Only the first 40 of ${inside.length} sources are listed.` } : null),
          saved_from_it: made.slice(0, 20).map((o) => ({ id: o.id, kind: o.kind, title: o.title })),
          next: 'read_item notebook_source reads a source in full; open_notebook_mode opens it for the student.',
        }),
      };
    }
    case 'notebook_source': {
      const source = data.notebook.sources.find((s) => s.id === id);
      if (!source) return { content: `No notebook source with id ${id}. Use get_app_data notebook to find it.`, isError: true };
      const text = source.status === 'ready' ? await loadText('source', source.id) : null;
      if (!text) return { content: json({ id: source.id, title: source.title, kind: kindOfSource(source), status: source.status, problem: source.problem ?? 'Its text is not on this phone.' }) };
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
      if (!course) return { content: `"${id}" isn't in the SchoolVault catalogue. Try search with scope courses.`, isError: true };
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
          past_papers_on_website: SHOW_PARTNER_WEBSITE ? course.papers.map((p) => p.label) : undefined,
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
    case 'help_article': {
      const article = getHelpArticle(id);
      if (!article) return { content: `No Help Center guide with id ${id}. Use search with scope help to find one.`, isError: true };
      return {
        content: json({
          id: article.id,
          title: article.title,
          for: roleLabel(article.role),
          category: categoryLabel(article.category),
          summary: article.summary,
          steps: article.steps,
          notes: article.notes,
          screen: helpScreen(article),
          related: article.related,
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
  if (want('help')) {
    out.help = searchHelp(query)
      .slice(0, scope === 'all' ? 3 : 6)
      .map(({ article }) => ({ id: article.id, title: article.title, for: roleLabel(article.role), summary: article.summary }));
  }
  return { content: json(out) };
}

/* ------------------------------------------------------------ action tools */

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
      open: { action: { type: 'open', screen: 'timetable' }, label: 'Open timetable' },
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
      open: { action: { type: 'open', screen: 'cgpa' }, label: 'Open CGPA' },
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
    action: { icon: 'flame', title: 'Updated your goals', detail: parts.join(' · '), open: { action: { type: 'open', screen: minutes !== undefined ? 'reading_timer' : 'cgpa' }, label: 'Open' }, undo },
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
      open: { action: packPractice({ id: packId, subjects: [...new Set(questions.map((q) => q.subject))] }), label: 'Practise now' },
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
      open: { action: { type: 'open', screen: 'storefront_page', id: item.id }, label: 'Open page' },
      undo: [{ type: 'deleteStoreItem', id: item.id }],
    },
  };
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
      default:
        return (await runActionTool(name, args, env)) ?? { content: `There is no tool called ${name}.`, isError: true };
    }
  } catch (error) {
    if (error instanceof BadInput) return { content: `Invalid input: ${error.message} Nothing was changed.`, isError: true };
    return { content: `The app couldn't do that: ${error instanceof Error ? error.message : 'unknown error'}. Nothing was changed.`, isError: true };
  }
}
