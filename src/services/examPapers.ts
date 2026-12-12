/**
 * A lecturer's exam papers: multiple-choice (Section A) and theory questions (Section B), each
 * with its answer or marking scheme, saved on the phone. A paper turns into a question paper and a
 * separate marking scheme (as text or as a printable page for a PDF), and its questions can be sent
 * to SchoolVault's question bank for undergraduates once the team approves them.
 */
import type { BankDraft } from '@/services/questionBankRemote';
import { itemId, savedStore } from '@/services/workspaceStore';

export type PaperQuestion = {
  id: string;
  kind: 'mcq' | 'theory';
  text: string;
  /** Four options for multiple choice, without letters. */
  options: string[];
  /** The right option's index, for multiple choice. */
  answer: number | null;
  marks: number;
  /** The marking scheme (theory) or why the answer is right (multiple choice). */
  scheme: string;
  topic: string;
};

export type ExamPaper = {
  id: string;
  code: string;
  title: string;
  session: string;
  level: string;
  minutes: number;
  instructions: string;
  questions: PaperQuestion[];
  /** Questions already sent to the question bank. */
  sent: string[];
  createdAt: number;
  updatedAt: number;
};

export const LETTERS = ['A', 'B', 'C', 'D', 'E'] as const;

export const DEFAULT_INSTRUCTIONS = 'Answer ALL questions in Section A and any THREE questions in Section B.';

export function newPaper(): ExamPaper {
  const now = Date.now();
  return { id: itemId(), code: '', title: '', session: '', level: '', minutes: 120, instructions: DEFAULT_INSTRUCTIONS, questions: [], sent: [], createdAt: now, updatedAt: now };
}

export function newQuestion(kind: PaperQuestion['kind']): PaperQuestion {
  return { id: itemId(), kind, text: '', options: kind === 'mcq' ? ['', '', '', ''] : [], answer: null, marks: kind === 'mcq' ? 1 : 15, scheme: '', topic: '' };
}

const str = (value: unknown, max = 8_000) => (typeof value === 'string' ? value.slice(0, max) : '');
const positive = (value: unknown, fallback: number) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback);

function readQuestion(raw: unknown): PaperQuestion | null {
  if (!raw || typeof raw !== 'object') return null;
  const q = raw as Partial<PaperQuestion>;
  const kind = q.kind === 'theory' ? 'theory' : 'mcq';
  const options = Array.isArray(q.options) ? q.options.map((o) => str(o, 1_000)).slice(0, 5) : [];
  return {
    id: str(q.id, 64) || itemId(),
    kind,
    text: str(q.text),
    options: kind === 'mcq' ? (options.length ? options : ['', '', '', '']) : [],
    answer: kind === 'mcq' && typeof q.answer === 'number' && q.answer >= 0 && q.answer < Math.max(options.length, 4) ? q.answer : null,
    marks: positive(q.marks, kind === 'mcq' ? 1 : 15),
    scheme: str(q.scheme),
    topic: str(q.topic, 120),
  };
}

function readPaper(raw: unknown): ExamPaper | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Partial<ExamPaper>;
  if (typeof p.id !== 'string') return null;
  return {
    id: p.id,
    code: str(p.code, 20),
    title: str(p.title, 200),
    session: str(p.session, 80),
    level: str(p.level, 20),
    minutes: positive(p.minutes, 120),
    instructions: typeof p.instructions === 'string' ? p.instructions.slice(0, 2_000) : DEFAULT_INSTRUCTIONS,
    questions: Array.isArray(p.questions) ? p.questions.map(readQuestion).filter((q): q is PaperQuestion => !!q) : [],
    sent: Array.isArray(p.sent) ? p.sent.filter((s): s is string => typeof s === 'string') : [],
    createdAt: positive(p.createdAt, Date.now()),
    updatedAt: positive(p.updatedAt, Date.now()),
  };
}

export const papersStore = savedStore<ExamPaper[]>('exam-papers', [], (raw) =>
  Array.isArray(raw) ? raw.map(readPaper).filter((p): p is ExamPaper => !!p) : null,
);

/** The filled options in order, with the answer's index moved to match (an empty option C makes D the new C). */
export function compact(q: PaperQuestion): { options: string[]; answer: number | null } {
  const options: string[] = [];
  let answer: number | null = null;
  q.options.forEach((option, i) => {
    if (!option.trim()) return;
    if (q.answer === i) answer = options.length;
    options.push(option.trim());
  });
  return { options, answer };
}

/** A question is ready when it has its text (and, for multiple choice, two or more options and the answer). */
export function questionReady(q: PaperQuestion) {
  if (!q.text.trim()) return false;
  if (q.kind === 'theory') return true;
  const { options, answer } = compact(q);
  return options.length >= 2 && answer !== null;
}

export const paperName = (paper: Pick<ExamPaper, 'code' | 'title'>) =>
  [paper.code.trim().toUpperCase(), paper.title.trim()].filter(Boolean).join(': ') || 'Untitled paper';

export const totalMarks = (paper: ExamPaper) => paper.questions.reduce((sum, q) => sum + (q.marks || 0), 0);

const sections = (paper: ExamPaper) => ({
  mcq: paper.questions.filter((q) => q.kind === 'mcq'),
  theory: paper.questions.filter((q) => q.kind === 'theory'),
});

const marks = (n: number) => `${n} mark${n === 1 ? '' : 's'}`;

/** The question paper as plain text, without answers. */
export function paperText(paper: ExamPaper, school?: string) {
  const { mcq, theory } = sections(paper);
  return [
    school?.toUpperCase(),
    paperName(paper),
    [paper.session, paper.level ? `${paper.level} level` : '', `Time: ${paper.minutes} minutes`].filter(Boolean).join(' · '),
    `INSTRUCTIONS: ${paper.instructions}`,
    mcq.length
      ? `SECTION A: OBJECTIVE QUESTIONS\n\n${mcq
          .map((q, i) => `${i + 1}. ${q.text.trim()}\n${compact(q).options.map((o, j) => `   ${LETTERS[j]}. ${o}`).join('\n')}`)
          .join('\n\n')}`
      : '',
    theory.length ? `SECTION B: THEORY\n\n${theory.map((q, i) => `${i + 1}. ${q.text.trim()} (${marks(q.marks)})`).join('\n\n')}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
}

/** The marking scheme as plain text: the answer key, then each theory question's scheme. */
export function schemeText(paper: ExamPaper) {
  const { mcq, theory } = sections(paper);
  return [
    `MARKING SCHEME: ${paperName(paper)}`,
    `Total: ${marks(totalMarks(paper))}`,
    mcq.length
      ? `SECTION A: ANSWER KEY\n\n${mcq
          .map((q, i) => {
            const { answer } = compact(q);
            return `${i + 1}. ${answer === null ? '?' : LETTERS[answer]}${q.scheme.trim() ? `: ${q.scheme.trim()}` : ''}`;
          })
          .join('\n')}`
      : '',
    theory.length ? `SECTION B\n\n${theory.map((q, i) => `${i + 1}. (${marks(q.marks)}) ${q.text.trim()}\n${q.scheme.trim() || '[Marking scheme to add]'}`).join('\n\n')}` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
}

const escape = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const lines = (text: string) => escape(text.trim()).replace(/\n/g, '<br/>');

const PAGE_STYLE = `
  @page { margin: 18mm 16mm; }
  body { font-family: 'Times New Roman', Times, serif; font-size: 12pt; line-height: 1.45; color: #000; }
  h1 { font-size: 15pt; text-align: center; margin: 0 0 4px; text-transform: uppercase; }
  h2 { font-size: 13pt; margin: 18px 0 8px; text-transform: uppercase; }
  .meta { text-align: center; margin: 0 0 12px; }
  .rule { border-top: 1px solid #000; margin: 10px 0; }
  ol { padding-left: 22px; }
  li { margin: 0 0 10px; page-break-inside: avoid; }
  .options { list-style: upper-alpha; padding-left: 22px; margin: 4px 0 0; }
  .options li { margin: 0 0 2px; }
  .marks { float: right; font-style: italic; }
  .scheme { margin: 4px 0 0; padding-left: 10px; border-left: 2px solid #888; }
`;

/** The question paper, or the marking scheme, as a printable page for a PDF. */
export function paperHtml(paper: ExamPaper, kind: 'paper' | 'scheme', school?: string) {
  const { mcq, theory } = sections(paper);
  const head = `
    ${school ? `<h1>${escape(school)}</h1>` : ''}
    <h1>${escape(paperName(paper))}${kind === 'scheme' ? ': Marking scheme' : ''}</h1>
    <p class="meta">${escape([paper.session, paper.level ? `${paper.level} level` : '', `Time: ${paper.minutes} minutes`, `Total: ${marks(totalMarks(paper))}`].filter(Boolean).join(' · '))}</p>
    ${kind === 'paper' ? `<p><b>Instructions:</b> ${lines(paper.instructions)}</p>` : ''}
    <div class="rule"></div>`;
  const sectionA = mcq.length
    ? `<h2>Section A: Objective questions</h2><ol>${mcq
        .map((q) =>
          kind === 'paper'
            ? `<li>${lines(q.text)}<ol class="options">${compact(q)
                .options.map((o) => `<li>${lines(o)}</li>`)
                .join('')}</ol></li>`
            : `<li><b>${compact(q).answer === null ? '?' : LETTERS[compact(q).answer as number]}</b>${q.scheme.trim() ? `: ${lines(q.scheme)}` : ''}</li>`,
        )
        .join('')}</ol>`
    : '';
  const sectionB = theory.length
    ? `<h2>Section B: Theory</h2><ol>${theory
        .map(
          (q) =>
            `<li><span class="marks">${marks(q.marks)}</span>${lines(q.text)}${
              kind === 'scheme' ? `<div class="scheme">${q.scheme.trim() ? lines(q.scheme) : '<i>Marking scheme to add</i>'}</div>` : ''
            }</li>`,
        )
        .join('')}</ol>`
    : '';
  return `<!DOCTYPE html><html><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width, initial-scale=1"/><style>${PAGE_STYLE}</style></head><body>${head}${sectionA}${sectionB}</body></html>`;
}

/** The answer format when the AI writes questions for a paper. */
export const PAPER_SCHEMA = {
  type: 'object',
  properties: {
    questions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          question: { type: 'string' },
          options: { type: 'array', items: { type: 'string' }, description: 'Multiple choice only: four options in order A to D, without letters. Empty for theory.' },
          answer: { type: 'string', description: 'Multiple choice only: the letter of the right option (A to D). Empty for theory.' },
          marks: { type: 'number', description: 'Marks for the question.' },
          scheme: {
            type: 'string',
            description: 'Theory: the marking scheme, point by point with the marks for each point. Multiple choice: one sentence on why the answer is right.',
          },
          topic: { type: 'string', description: 'The topic, in a few words.' },
        },
        required: ['question', 'marks', 'scheme'],
      },
    },
  },
  required: ['questions'],
} as const;

export const PAPER_SYSTEM = `You set university examination questions for Nigerian lecturers, at the level and in the course named.
- Write original questions that test understanding and application, not only recall, in clear British English.
- Multiple choice: four options, exactly one right answer, wrong options that are plausible mistakes.
- Theory: questions in parts (a), (b), (c) where it helps, with a marking scheme that lists the points a full answer must make and the marks for each, adding up to the question's marks.
- Never copy real past questions or name a year or school.`;

/** Reads the AI's questions, keeping only the ones that are complete. */
export function parsePaperQuestions(raw: string, kind: PaperQuestion['kind'], marksEach: number): PaperQuestion[] {
  let text = raw.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/.exec(text);
  if (fenced) text = fenced[1];
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return [];
  let value: unknown;
  try {
    value = JSON.parse(text.slice(start, end + 1));
  } catch {
    return [];
  }
  const list = (value as { questions?: unknown })?.questions;
  if (!Array.isArray(list)) return [];
  const out: PaperQuestion[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const q = item as { question?: unknown; options?: unknown; answer?: unknown; marks?: unknown; scheme?: unknown; topic?: unknown };
    const question = str(q.question).trim();
    if (!question) continue;
    const base = { ...newQuestion(kind), text: question, scheme: str(q.scheme).trim(), topic: str(q.topic, 120).trim(), marks: positive(q.marks, marksEach) };
    if (kind === 'theory') {
      out.push(base);
      continue;
    }
    const options = Array.isArray(q.options)
      ? q.options.filter((o): o is string => typeof o === 'string' && !!o.trim()).map((o) => o.replace(/^\s*[A-E][.)]\s+/, '').trim())
      : [];
    if (options.length < 2 || options.length > 5) continue;
    const letter = typeof q.answer === 'string' ? q.answer.trim().toUpperCase().slice(0, 1) : '';
    const answer = LETTERS.indexOf(letter as (typeof LETTERS)[number]);
    if (answer < 0 || answer >= options.length) continue;
    out.push({ ...base, options, answer, marks: marksEach });
  }
  return out;
}

/** "CSC 201" → "csc201", the bank's subject for an undergraduate course. */
export const bankSubject = (code: string) => code.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 40);

/** A course code the bank accepts ("CSC 201", "GST111"), or undefined. */
export function bankCourseCode(code: string) {
  const match = /^([A-Za-z]{2,5})\s*([0-9]{3}[A-Za-z]?)$/.exec(code.trim());
  return match ? `${match[1].toUpperCase()} ${match[2]}` : undefined;
}

/** The paper's ready questions that haven't been sent, as question-bank drafts. */
export function bankDrafts(paper: ExamPaper, schoolId?: string): { ids: string[]; drafts: BankDraft[] } {
  const code = bankCourseCode(paper.code);
  const subject = bankSubject(paper.code) || bankSubject(paper.title);
  const ready = paper.questions.filter((q) => questionReady(q) && !paper.sent.includes(q.id));
  return {
    ids: ready.map((q) => q.id),
    drafts: ready.map((q) => ({
      kind: q.kind,
      subject,
      exam_type: 'undergraduate',
      question: q.text.trim(),
      ...(q.kind === 'mcq' ? { ...compact(q), answer: compact(q).answer ?? undefined, solution: q.scheme.trim() || undefined } : null),
      marks: q.marks,
      marking_scheme: q.kind === 'theory' ? q.scheme.trim() || undefined : undefined,
      topic: q.topic.trim() || undefined,
      course_code: code,
      school_id: schoolId,
      level: paper.level.trim() || undefined,
    })),
  };
}
