/**
 * What SchoolVault AI is told about the moment: the <app_context> block the app adds to each
 * question (time, screen, student) and the <on_screen> block for what the student is looking at.
 */
import { getCourse, getKeyPoints, getQuiz } from '@/data/catalog';
import { getHelpArticle } from '@/data/helpCenterRegistry';
import { getInstitution, kindOf, placeOf, websiteOf } from '@/data/institutions';
import { helpArticleText } from '@/services/ai/help';
import type { AiFocus } from '@/services/ai/types';
import { readNewsCache } from '@/services/newsSync';
import { contentsLine, kindOfSource } from '@/services/notebook/notebooks';
import { loadText } from '@/services/notebook/storage';
import { loadQuestions, starterPack, subjectName, type BankQuestion } from '@/services/questionBank';
import type { AppData, PackMeta } from '@/store/types';
import { MONTHS } from '@/utils/calendar';
import { noteTitle } from '@/utils/notes';
import { levelText } from '@/utils/profile';
import { minutesLeftText, type StudyModeView } from '@/utils/studyMode';
import { itemText, kindInfo } from '@/utils/storefront';
import { STORE_BUILD } from '@/utils/storeBuild';
import { voiceClock } from '@/utils/time';
import { SHOW_PARTNER_WEBSITE } from '@/utils/website';
import { workspaceLine, workspaceOf } from '@/services/roles';
import { admissionChoiceLine, type AdmissionChoice } from '@/utils/admissionChoice';

const LETTERS = ['A', 'B', 'C', 'D', 'E'];
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
/** On-screen material is cut here: enough to discuss, small enough to keep chats quick. */
const MAX_FOCUS = 12_000;

/* ------------------------------------------------------------ screens */

const SCREENS: [RegExp, string][] = [
  [/^\/$/, 'Home'],
  [/^\/questions/, 'Past questions'],
  [/^\/school-hub/, 'School Hub'],
  [/^\/vault/, 'My Vault'],
  [/^\/feed/, 'Campus feed'],
  [/^\/cbt\/exam/, 'CBT practice session'],
  [/^\/cbt\/packs/, 'Question packs'],
  [/^\/cbt\/search/, 'Question search'],
  [/^\/cbt\/aggregate/, 'Admission aggregate calculator'],
  [/^\/cbt\/combination/, 'UTME subject combination checker'],
  [/^\/cbt/, 'CBT practice'],
  [/^\/cgpa/, 'CGPA calculator'],
  [/^\/timetable/, 'Timetable'],
  [/^\/calendar/, 'Study calendar'],
  [/^\/reading/, 'Reading timer'],
  [/^\/notes\/.+/, 'A note'],
  [/^\/notes/, 'Notes'],
  [/^\/notebook\/source/, 'A Study Notebook source'],
  [/^\/notebook\/output/, 'A saved notebook write-up'],
  [/^\/notebook\/(?!run$)[^/]+$/, 'Notebook Mode'],
  [/^\/notebook/, 'Study Notebook'],
  [/^\/ai-settings/, 'AI settings'],
  [/^\/campus/, 'Campus map'],
  [/^\/storefront\/edit/, 'Publishing to the storefront'],
  [/^\/storefront\/.+/, 'A storefront page'],
  [/^\/storefront/, 'Course storefront'],
  [/^\/article/, 'A school news story'],
  [/^\/course\/.+/, 'A course page'],
  [/^\/quiz\/.+/, 'A course practice quiz'],
  [/^\/admission\/subjects/, 'Course & subjects'],
  [/^\/admission\/practice/, 'Exam practice'],
  [/^\/admission\/drill/, 'A practice drill'],
  [/^\/admission\/direct-entry/, 'Direct Entry checker'],
  [/^\/admission\/points/, 'Points calculator'],
  [/^\/admission\/mistakes/, 'Mistake Vault'],
  [/^\/admission\/packs/, 'Pre-degree packs'],
  [/^\/admission/, 'Admission Hub'],
  [/^\/pg/, 'PG and research tools'],
  [/^\/study-mode/, 'Study Mode'],
  [/^\/settings/, 'Settings'],
  [/^\/notifications/, 'Notification settings'],
  [/^\/portal-data/, 'Portal data'],
  [/^\/page\/.+/, 'A campus page'],
  [/^\/post\/create/, 'Writing a post'],
  [/^\/school\/.+/, 'A school'],
  [/^\/help\/.+/, 'A Help Center guide'],
  [/^\/help/, 'Help Center'],
  [/^\/billing\/codes/, 'My purchased codes'],
  [/^\/billing\/package/, 'Choosing a package'],
  [/^\/billing\/verify/, 'Verified accounts'],
  [/^\/billing/, STORE_BUILD ? 'My packages' : 'Packages & access codes'],
];

/** A short name for the screen at this path, for the student and for the model. */
export function screenLabel(pathname: string | undefined) {
  if (!pathname) return 'SchoolVault';
  return SCREENS.find(([pattern]) => pattern.test(pathname))?.[1] ?? 'SchoolVault';
}

/* ------------------------------------------------------------ context message */

function pad(n: number) {
  return String(n).padStart(2, '0');
}

/** "Monday 7 December 2026, 14:05 (UTC+1)" in the phone's own time zone. */
export function describeTime(now: Date) {
  const offset = -now.getTimezoneOffset();
  const sign = offset >= 0 ? '+' : '-';
  const hours = Math.floor(Math.abs(offset) / 60);
  const minutes = Math.abs(offset) % 60;
  const zone = `UTC${sign}${hours}${minutes ? `:${pad(minutes)}` : ''}`;
  return `${DAY_NAMES[now.getDay()]} ${now.getDate()} ${MONTHS[now.getMonth()]} ${now.getFullYear()}, ${pad(now.getHours())}:${pad(now.getMinutes())} (${zone})`;
}

const clip = (text: string | undefined, max: number) => {
  const value = (text ?? '').replace(/\s+/g, ' ').trim();
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
};

function schoolLine(id: string | undefined) {
  const school = getInstitution(id);
  if (!school) return undefined;
  return `${school.name}${school.acronym ? ` (${school.acronym})` : ''}, a ${kindOf(school).toLowerCase()} in ${placeOf(school)}`;
}

/** Study Mode, in a line: whether campus social is paused now, and for how long. */
export function studyModeLine(view: Pick<StudyModeView, 'status' | 'breakLeft' | 'sessionLeft'>) {
  if (view.status === 'active') {
    return view.sessionLeft !== null
      ? `on, campus social paused (${minutesLeftText(view.sessionLeft)} of the session left)`
      : 'on, campus social paused until they end it';
  }
  if (view.status === 'break') return `on, but on a social break (${minutesLeftText(view.breakLeft)} left, then social pauses again)`;
  return 'off';
}

/** The <app_context> block the app adds to each of the student's messages. Only app facts. */
export function contextMessage(
  data: AppData,
  now: Date,
  screen: string,
  study?: Pick<StudyModeView, 'status' | 'breakLeft' | 'sessionLeft'>,
  admission?: AdmissionChoice,
) {
  const { profile } = data;
  const lines = [`- Now: ${describeTime(now)}`, `- Opened from: ${screen}`];
  const who = [clip(profile.name, 60) || 'name not set', profile.role === 'lecturer' ? 'lecturer' : 'student'];
  if (profile.level) who.push(levelText(profile.level));
  if (profile.department) who.push(clip(profile.department, 80));
  lines.push(`- User: ${who.join(', ')}`);
  lines.push(`- Workspace: ${workspaceLine(workspaceOf(profile))}`);
  const own = schoolLine(profile.schoolId);
  lines.push(`- Their school: ${own ?? 'not chosen yet'}`);
  const active = data.activeSchoolId && data.activeSchoolId !== profile.schoolId ? schoolLine(data.activeSchoolId) : undefined;
  if (active) lines.push(`- School the app is following (news, campus map, portal): ${active}`);
  const counts = [
    `${data.notes.length} notes`,
    `${data.notebook.sources.length} Study Notebook sources`,
    `${data.calendar.filter((e) => !e.done).length} calendar items`,
    `${data.timetable.length} timetable classes`,
    `${data.cgpa.semesters.length} CGPA semesters`,
    `${data.packs.length + 1} question packs`,
    `${data.storefront.length} storefront pages`,
  ];
  lines.push(`- On the phone: ${counts.join(', ')}`);
  if (study) lines.push(`- Study Mode: ${studyModeLine(study)}`);
  // The course and class from Course & subjects, saved on the phone.
  const admissionLine = admission ? admissionChoiceLine(admission) : null;
  if (admissionLine) lines.push(`- Admission choice: ${admissionLine}`);
  return lines.join('\n');
}

/* ------------------------------------------------------------ what's on screen */

export type FocusContent = { label: string; text: string };

/** Where a pack came from, said plainly, so the model knows how far to trust it. */
export function packSource(pack: PackMeta | undefined) {
  switch (pack?.source) {
    case 'bundled':
      return 'the starter pack that ships with SchoolVault';
    case 'written':
      return 'a pack the student wrote';
    case 'aloc':
      return 'the ALOC past-questions service';
    case 'store':
      return `a classmate's shared pack${pack.origin ? ` by ${clip(pack.origin, 60)}` : ''}`;
    case 'url':
    case 'file':
      return 'a pack the student imported from a file or link';
    case 'bank':
      return "SchoolVault's shared question bank (questions checked by its team before they appear)";
    default:
      return 'a question pack';
  }
}

export function packsOf(data: AppData): PackMeta[] {
  return [starterPack().meta, ...data.packs];
}

/** A question written out in full, with the answer only when `withAnswer`. */
export function questionText(q: BankQuestion, withAnswer: boolean) {
  const lines: string[] = [];
  const about = [subjectName(q.subject), q.topic, q.exam && q.year ? `${q.exam.toUpperCase()} ${q.year}` : q.year ? String(q.year) : undefined];
  lines.push(about.filter(Boolean).join(' · '));
  if (q.passage) lines.push(`Passage: ${q.passage}`);
  lines.push(q.q);
  q.o.forEach((option, i) => lines.push(`${LETTERS[i]}. ${option}`));
  if (q.image) lines.push('(This question has a diagram, which you can\'t see.)');
  if (withAnswer) {
    lines.push(`Correct answer: ${LETTERS[q.k] ?? '?'}`);
    if (q.s?.length) lines.push(`Explanation given: ${q.s.join(' ')}`);
  }
  return lines.join('\n');
}

/**
 * Outside material can't open or close the app's own blocks: a tag like </on_screen> in a web
 * page or file is changed to a look-alike, so it reads as text.
 */
export function neutralize(text: string) {
  return text.replace(/<(\/?)\s*(on_screen|app_context|sources|source|attachments|attachment|help_center)\b/gi, '‹$1$2');
}

const attr = (value: string) => value.replace(/["<>\n]/g, ' ').slice(0, 120);

function wrap(kind: string, source: string, body: string, max = MAX_FOCUS) {
  const clean = neutralize(body);
  const text = clean.length > max ? `${clean.slice(0, max)}…\n(cut short)` : clean;
  return `<on_screen kind="${attr(kind)}" source="${attr(source)}">\n${text}\n</on_screen>`;
}

function answerState(chosen: number | undefined, revealed: boolean | undefined, key: number) {
  if (chosen !== undefined) {
    const mark = chosen === key ? 'right' : 'wrong';
    return `The student chose ${LETTERS[chosen] ?? '?'} (${mark}).`;
  }
  if (revealed) return 'The student has seen the answer.';
  return "The student hasn't answered yet: lead with a hint unless they ask for the answer.";
}

/** Reads what the student is looking at, as a block for their message and a label for the chat. */
export async function describeFocus(focus: AiFocus, data: AppData): Promise<FocusContent | null> {
  switch (focus.kind) {
    case 'question': {
      const pack = packsOf(data).find((p) => p.id === focus.packId);
      const question = (await loadQuestions(focus.packId)).find((q) => q.id === focus.questionId);
      if (!question) return null;
      const shown = focus.chosen !== undefined || !!focus.revealed;
      const body = [
        `Practice question${focus.position ? ` ${focus.position}` : ''} from "${clip(pack?.title, 80)}"`,
        questionText(question, shown),
        answerState(focus.chosen, focus.revealed, question.k),
      ].join('\n');
      return { label: `${subjectName(question.subject)} question${focus.position ? ` ${focus.position}` : ''}`, text: wrap('practice question', packSource(pack), body) };
    }
    case 'quiz': {
      const course = getCourse(focus.courseId);
      const item = getQuiz(focus.courseId)[focus.index];
      if (!course || !item) return null;
      const shown = focus.chosen !== undefined || !!focus.revealed;
      const number = focus.position ?? String(focus.index + 1);
      const lines = [`Practice quiz question ${number} for ${course.code}: ${course.title}`, item.q];
      item.o.forEach((option, i) => lines.push(`${LETTERS[i]}. ${option}`));
      if (shown) {
        lines.push(`Correct answer: ${LETTERS[item.k]}`);
        if (item.s.length) lines.push(`Worked solution given: ${item.s.join(' ')}`);
      }
      lines.push(answerState(focus.chosen, focus.revealed, item.k));
      return { label: `${course.code} quiz question ${number}`, text: wrap('course quiz question', 'SchoolVault practice quiz', lines.join('\n')) };
    }
    case 'news': {
      const cache = await readNewsCache(focus.schoolId);
      const item = cache?.items.find((i) => i.id === focus.id);
      if (!item) return null;
      const school = getInstitution(focus.schoolId);
      const story = item.blocks?.length
        ? item.blocks.map((b) => ('text' in b ? (b.t === 'li' ? `- ${b.text}` : b.text) : '')).filter(Boolean).join('\n')
        : `${item.excerpt}\n(Only the summary was downloaded.)`;
      const date = item.date ? new Date(item.date).toDateString() : 'no date';
      return {
        label: `News: ${clip(item.title, 48)}`,
        text: wrap('news story', `${school?.acronym || school?.name || 'school'} website`, `${item.title}\nPublished: ${date}\nLink: ${item.link}\n\n${story}`),
      };
    }
    case 'storefront': {
      const item = data.storefront.find((i) => i.id === focus.id);
      if (!item) return null;
      let body = itemText(item);
      if (item.kind === 'pack' && item.packId) {
        const questions = await loadQuestions(item.packId);
        body += `\n\nPack id ${item.packId}, ${questions.length} questions. The first few:\n\n${questions
          .slice(0, 5)
          .map((q, i) => `${i + 1}. ${questionText(q, true)}`)
          .join('\n\n')}`;
      }
      const source = item.imported ? `a page shared by ${clip(item.author, 60) || 'a classmate'}` : 'a page the student published';
      return { label: `${kindInfo(item.kind).one}: ${clip(item.title, 40)}`, text: wrap('storefront page', source, body) };
    }
    case 'note': {
      const note = data.notes.find((n) => n.id === focus.id);
      if (!note) return null;
      const title = noteTitle(note);
      const voice = note.audio
        ? `\nVoice note: a ${voiceClock(note.audio.seconds)} recording, ${note.audio.written ? 'written out into the note by AI' : 'not written out yet (the student can tap Write it out with AI on the note; you only see its text)'}.`
        : '';
      const body = `Note: ${title}${note.courseCode ? ` (${note.courseCode})` : ''}\nNote id: ${note.id}${voice}\n\n${note.body}`;
      return { label: `Note: ${clip(title, 40)}`, text: wrap('note', "the student's own note", body) };
    }
    case 'course': {
      const course = getCourse(focus.id);
      if (!course) return null;
      const topics = getKeyPoints(course.id).map((t) => `- ${t.topic}: ${t.points.slice(0, 3).map((p) => p.t).join('; ')}`);
      const papers = course.papers.map((p) => p.label).join(', ');
      const body = [
        `${course.code}: ${course.title} (catalogue id ${course.id})`,
        `${course.department}, ${course.faculty}. ${course.level ? `${course.level} level` : ''} ${course.semester} semester.`.trim(),
        `${course.quiz} practice quiz questions in the app. ${course.free ? 'Free key points.' : ''}`.trim(),
        !SHOW_PARTNER_WEBSITE ? '' : papers ? `Past papers on examvault.com.ng (paid, open on the website): ${papers}` : 'No past papers listed on the website yet.',
        topics.length ? `Key points by topic:\n${topics.join('\n')}` : '',
      ].filter(Boolean);
      return { label: `${course.code}: ${clip(course.title, 36)}`, text: wrap('course page', 'SchoolVault catalogue', body.join('\n')) };
    }
    case 'school': {
      const school = getInstitution(focus.id);
      if (!school) return null;
      const site = websiteOf(school);
      const body = `${schoolLine(school.id)}.\nWebsite: ${site || 'not confirmed'}`;
      return { label: school.acronym || clip(school.name, 40), text: wrap('school', 'SchoolVault school directory', body) };
    }
    case 'notebook_source': {
      const source = data.notebook.sources.find((s) => s.id === focus.id);
      if (!source) return null;
      const text = (await loadText('source', source.id)) ?? '';
      const from = source.url ?? source.fileName ?? source.format;
      const body = `Study Notebook source: ${source.title}\nFrom: ${from}\nSource id: ${source.id} (${text.length} characters; read_item reads the rest in parts)\n\n${text || source.problem || 'No text yet.'}`;
      return { label: `Source: ${clip(source.title, 40)}`, text: wrap('notebook source', source.origin === 'text' ? 'text the student pasted' : `${from}, added by the student`, body) };
    }
    case 'notebook_output': {
      const output = data.notebook.outputs.find((o) => o.id === focus.id);
      if (!output) return null;
      const text = (await loadText('output', output.id)) ?? output.preview;
      const from = output.sourceTitles.length ? `Made from: ${output.sourceTitles.join('; ')}` : 'Saved from SchoolVault AI';
      return { label: `Saved: ${clip(output.title, 40)}`, text: wrap('saved notebook write-up', 'written by AI earlier', `${output.title}\n${from}\n\n${text}`) };
    }
    case 'help': {
      const article = getHelpArticle(focus.id);
      if (!article) return null;
      return { label: `Help: ${clip(article.title, 40)}`, text: wrap('help center guide', "School Vault's own Help Center", helpArticleText(article)) };
    }
    case 'notebook': {
      const notebook = data.notebook.notebooks.find((n) => n.id === focus.id);
      if (!notebook) return null;
      const all = data.notebook.sources.filter((s) => s.notebookId === notebook.id);
      const ticked = focus.ids?.length ? all.filter((s) => focus.ids?.includes(s.id)) : [];
      const sources = ticked.length ? ticked : all;
      const share = Math.max(1500, Math.floor(MAX_FOCUS / Math.max(1, Math.min(sources.length, 12))) - 200);
      const parts: string[] = [];
      for (const source of sources.slice(0, 12)) {
        const text = source.status === 'ready' ? ((await loadText('source', source.id)) ?? '') : '';
        const kind = kindOfSource(source);
        const state = source.status === 'ready' ? `${text.length} characters` : source.format === 'video' ? 'not written out yet' : 'not read yet';
        parts.push(`## ${source.title} (${kind}, source id ${source.id}, ${state})\n${text ? `${text.slice(0, share)}${text.length > share ? '…' : ''}` : source.problem ?? ''}`);
      }
      const which = ticked.length ? `the ${ticked.length} ticked of its ${all.length} sources` : `its ${all.length} sources`;
      const body = [
        `Notebook "${notebook.title}" (notebook id ${notebook.id}): ${contentsLine(all)}. Here are ${which}.${sources.length > 12 ? ` Only the first 12 are shown.` : ''} Only the start of each is here: read_item reads a source in full.`,
        parts.join('\n\n') || 'It is empty.',
      ].join('\n\n');
      return { label: `Notebook: ${clip(notebook.title, 40)}`, text: wrap('study notebook', 'photos, videos, files and web pages the student added', body, MAX_FOCUS + 2000) };
    }
  }
}

/* ------------------------------------------------------------ suggestions */

/** Questions to start with, for what's on screen or the screen itself. */
export function suggestionsFor(focus: AiFocus | undefined, screen: string): string[] {
  switch (focus?.kind) {
    case 'question':
    case 'quiz':
      return focus.chosen !== undefined || focus.revealed
        ? ['Explain the answer step by step', 'Why are the other options wrong?', 'Give me a similar question']
        : ['Give me a hint', 'Explain the topic behind this question', 'Show me the full answer'];
    case 'news':
      return ['Summarise this story', 'What does this mean for me?', 'Add any dates to my calendar'];
    case 'storefront':
      return ['Summarise this page', 'Quiz me on this', 'Turn this into a short note'];
    case 'note':
      return ['Quiz me on this note', 'What is missing from this note?', 'Turn this into a study guide'];
    case 'course':
      return ['Make a study plan for this course', 'Quiz me on this course', 'Explain the hardest topic simply'];
    case 'school':
      return ['What should I know about this school?', 'How do I check their admission news?'];
    case 'notebook_source':
      return ['Summarise this source', 'What are the key exam points here?', 'Quiz me on this'];
    case 'notebook_output':
      return ['Explain this more simply', 'Quiz me on this', 'Turn this into a note'];
    case 'notebook':
      return ['Give me a complete breakdown of this notebook', 'What are the exam key points here?', 'Quiz me on this notebook'];
    case 'help':
      return ['Walk me through this step by step', 'Take me there', "What if it doesn't work?"];
  }
  switch (screen) {
    case 'CGPA calculator':
      return ['What GPA do I need to reach my target?', 'Which courses pulled my CGPA down?', 'Set my target CGPA'];
    case 'Timetable':
      return ["What's my next class?", 'Find free time to read this week', 'Add a class to my timetable'];
    case 'Study calendar':
      return ["What's due this week?", 'Plan my revision before my next exam', 'Add a test to my calendar'];
    case 'Reading timer':
      return ['Start a 45-minute reading session', 'How did my reading go this week?', 'Set a realistic daily reading goal'];
    case 'CBT practice':
    case 'Question packs':
      return ['Practise JAMB Use of English', 'Which subject am I weakest in?', 'Write me a 10-question practice pack'];
    case 'Notes':
      return ['Quiz me on my latest note', 'Summarise my notes for one course'];
    case 'Study Notebook':
    case 'Notebook Mode':
      return ["What's in my Study Notebook?", 'Study my latest notebook with me', 'Quiz me on my notebook'];
    case 'Course storefront':
      return ["What's in my storefront?", 'Write a study guide for one of my courses'];
    case 'Campus map':
      return ['Take me to the library', 'Which campus places have I saved?', 'Plan my route between classes today'];
    case 'School Hub':
      return ['How do I check my result online?', 'What does my school have in the app?'];
    case 'Help Center':
    case 'A Help Center guide':
      return [STORE_BUILD ? 'What do my packages cover?' : 'How do I redeem an access code?', 'How do I switch my workspace?', 'Where do I find my school portal?'];
    case 'Packages & access codes':
      return ['Which package do I need?', 'How do I redeem an access code?', 'My payment went through but nothing unlocked'];
    case 'My packages':
      return ['What do my packages cover?', 'How do I get my package papers ready?'];
    case 'Choosing a package':
      return ['Which subjects can I pick for JAMB?', 'How many years can I choose for each subject?'];
    case 'My purchased codes':
      return ['How do I keep a code for one student?', 'How do my students redeem these codes?'];
    case 'Verified accounts':
      return ['What does a verified account give me?', 'How long does verification last?'];
    default:
      return ['Plan my study week', "What's due soon?", 'Practise JAMB Use of English'];
  }
}
