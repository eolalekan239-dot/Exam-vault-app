/**
 * SchoolVault AI's part in Applicant practice:
 *   - AI Practice Drills: original questions at IJMB, JUPEB, NCE or Pre-Degree level (or any
 *     entry exam), always labelled as written by AI, never as past questions;
 *   - worked solutions for questions that came without one (ALOC's past questions have none).
 * The parser accepts the shapes models really send back: a bare list, options as an object,
 * answers like "(B)" or "Option B", and an answer cut off part-way (the complete questions are kept).
 */
import { classifyTopic, cleanText, subjectName, type BankQuestion } from '@/services/questionBank';

import { EXAM_LABEL, type ApplicantExam } from './exams';

type Loose = Record<string, unknown>;

const LETTERS = ['A', 'B', 'C', 'D', 'E'] as const;

/** At most this many questions in one AI answer, so it fits and comes back whole. */
export const AI_BATCH = 10;

export const AI_DRILL_SCHEMA = {
  type: 'object',
  properties: {
    questions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          question: { type: 'string' },
          options: { type: 'array', items: { type: 'string' }, description: 'Exactly four options, in order A to D, without letters.' },
          answer: { type: 'string', enum: ['A', 'B', 'C', 'D'], description: 'Letter of the right option.' },
          steps: { type: 'array', items: { type: 'string' }, description: 'Two to four short steps that work out the answer.' },
          topic: { type: 'string', description: 'The syllabus topic, in a few words.' },
        },
        required: ['question', 'options', 'answer', 'steps'],
      },
    },
  },
  required: ['questions'],
} as const;

export const AI_DRILL_SYSTEM = `You write practice questions for Nigerian students preparing for entry and pre-degree exams (UTME, WAEC, NECO, Post-UTME, IJMB, JUPEB, NCE and university pre-degree programmes).

- Write original questions at the level of the named exam's syllabus. Never present them as real past questions or say which year they came from.
- Each question has exactly four options and one right answer. Wrong options are plausible mistakes, not jokes.
- Mix recall, understanding and application. Use Nigerian contexts and names where it helps. Write formulas in plain text (x^2, H2O, sqrt(3)).
- For each question, give two to four short steps that work out the answer, and name its syllabus topic in a few words.`;

export function aiDrillPrompt(options: { exam: ApplicantExam; subject: string; topic?: string; count: number }) {
  const topic = options.topic?.trim();
  return `Write ${Math.min(options.count, AI_BATCH)} multiple-choice practice questions for ${EXAM_LABEL[options.exam]} ${subjectName(options.subject)}${
    topic ? `, on this topic: ${topic}` : ', spread across the main topics of its syllabus'
  }.`;
}

export const EXPLAIN_SYSTEM = `You explain answers to Nigerian exam questions (UTME, WAEC, NECO, Post-UTME, IJMB, JUPEB, NCE and pre-degree) to a student, step by step.

- Write two to five short steps, one per line, that lead to the right answer. Where it helps, say in one step why a tempting wrong option is wrong.
- Plain text only: no headings, no bold, no bullet symbols. Formulas in plain text (x^2, H2O, sqrt(3)).
- Don't repeat the whole question. Finish with the answer's letter and text.`;

/** The question, its options and the right answer, for the AI to explain. */
export function explainPrompt(question: BankQuestion, exam: ApplicantExam) {
  const options = question.o.map((o, i) => `${LETTERS[i]}. ${o}`).join('\n');
  return `${EXAM_LABEL[exam]} ${subjectName(question.subject)}${question.year ? ` (${question.year})` : ''}.
${question.passage ? `Passage or instruction:\n${question.passage.slice(0, 3000)}\n\n` : ''}Question: ${question.q}
${options}
The right answer is ${LETTERS[question.k]}. Explain how to get it.`;
}

/** Steps from an AI answer or a stored explanation: one per line, numbering and bullets removed. */
export function stepsFromText(text: string): string[] {
  return cleanText(text, 4000)
    .split(/\n+/)
    .map((line) =>
      line
        .replace(/\*\*/g, '')
        .replace(/^\s*(?:step\s*\d+\s*[:.)-]?|\d+\s*[.):-]|[-*•])\s*/i, '')
        .trim(),
    )
    .filter(Boolean)
    .slice(0, 12);
}

// ---------- reading what the AI sent ----------

function stripFences(raw: string) {
  const fenced = /```(?:json)?\s*([\s\S]*?)(?:```|$)/.exec(raw);
  return (fenced ? fenced[1] : raw).trim();
}

/** The index of the brace that closes the one at `start`, or -1 when the text ends first. */
function closingBrace(text: string, start: number) {
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (c === '\\') i++;
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') inString = true;
    else if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function looksLikeQuestion(value: unknown): value is Loose {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const v = value as Loose;
  return typeof (v.question ?? v.q ?? v.text ?? v.stem) === 'string' && !!(v.options ?? v.choices ?? v.o);
}

/** Every whole question object in the text, for an answer that was cut off part-way. */
function wholeQuestions(text: string): Loose[] {
  const found: Loose[] = [];
  for (let i = text.indexOf('{'); i >= 0 && i < text.length; i = text.indexOf('{', i + 1)) {
    const end = closingBrace(text, i);
    if (end < 0) continue;
    try {
      const value: unknown = JSON.parse(text.slice(i, end + 1));
      if (looksLikeQuestion(value)) {
        found.push(value);
        i = end;
      }
    } catch {
      // Not valid on its own: look inside it.
    }
  }
  return found;
}

/** The list of question objects in an AI answer, however it was wrapped. */
export function questionObjects(raw: string): Loose[] {
  const text = stripFences(raw);
  const listIn = (value: unknown): Loose[] | null => {
    if (Array.isArray(value)) return value.filter(looksLikeQuestion);
    if (!value || typeof value !== 'object') return null;
    const v = value as Loose;
    for (const key of ['questions', 'items', 'quiz', 'drill', 'data']) {
      const inner = listIn(v[key]);
      if (inner?.length) return inner;
    }
    return looksLikeQuestion(v) ? [v] : null;
  };
  try {
    const whole = listIn(JSON.parse(text));
    if (whole?.length) return whole;
  } catch {
    // Cut off, or text around the JSON.
  }
  for (const [open, close] of [
    ['{', '}'],
    ['[', ']'],
  ] as const) {
    const start = text.indexOf(open);
    const end = text.lastIndexOf(close);
    if (start < 0 || end <= start) continue;
    try {
      const inner = listIn(JSON.parse(text.slice(start, end + 1)));
      if (inner?.length) return inner;
    } catch {
      // Try the next shape.
    }
  }
  return wholeQuestions(text);
}

const stripLetter = (text: string) => text.replace(/^\s*(?:\(?[A-Ea-e][.):]|\([A-Ea-e]\))\s+/, '').trim();

function optionsOf(value: unknown): string[] {
  let list: unknown[] = [];
  if (Array.isArray(value)) list = value.map((o) => (o && typeof o === 'object' ? ((o as Loose).text ?? (o as Loose).value ?? (o as Loose).option) : o));
  else if (value && typeof value === 'object') {
    const v = value as Loose;
    list = ['a', 'b', 'c', 'd', 'e'].map((l) => v[l] ?? v[l.toUpperCase()]).filter((o) => o !== undefined);
  }
  return list.map((o) => stripLetter(cleanText(o, 400))).filter(Boolean);
}

/** The right option's index from "B", "(b)", "B.", "Option B", "B) Lagos", a number, or the option's text. */
export function answerIndex(value: unknown, options: string[], zeroBased: boolean): number {
  if (typeof value === 'number' && Number.isInteger(value)) {
    const index = zeroBased ? value : value - 1;
    return index >= 0 && index < options.length ? index : -1;
  }
  const text = cleanText(value, 400);
  if (!text) return -1;
  // The option's own words first: "A bag of rice" is an option, not the letter A.
  const exact = options.findIndex((o) => o.toLowerCase() === text.toLowerCase());
  if (exact >= 0) return exact;
  const letter = /^(?:(?:option|answer)\s*[:-]?\s*)?\(?([A-Ea-e])\)?(?:[.):]|\s|$)/i.exec(text)?.[1];
  if (letter) {
    const index = LETTERS.indexOf(letter.toUpperCase() as (typeof LETTERS)[number]);
    if (index >= 0 && index < options.length) return index;
  }
  const plain = stripLetter(text).toLowerCase();
  const stripped = options.findIndex((o) => o.toLowerCase() === plain);
  if (stripped >= 0) return stripped;
  if (/^\d+$/.test(text)) {
    const n = Number(text);
    const index = zeroBased ? n : n - 1;
    return index >= 0 && index < options.length ? index : -1;
  }
  return -1;
}

function stepsOf(item: Loose): string[] | undefined {
  const raw = item.steps ?? item.solution ?? item.explanation ?? item.working ?? item.reason;
  const steps = Array.isArray(raw) ? raw.map((s) => stepsFromText(cleanText(s, 600)).join(' ')).filter(Boolean) : typeof raw === 'string' ? stepsFromText(raw) : [];
  return steps.length ? steps.slice(0, 8) : undefined;
}

/**
 * The usable questions in an AI answer. A question needs its wording, two to five options and an
 * answer that is one of them; anything else is left out.
 */
export function parseDrill(raw: string, subject: string, topic?: string): BankQuestion[] {
  const seen = new Set<string>();
  const out: BankQuestion[] = [];
  questionObjects(raw).forEach((item, i) => {
    const q = cleanText(item.question ?? item.q ?? item.text ?? item.stem, 2500);
    const o = optionsOf(item.options ?? item.choices ?? item.o);
    if (!q || o.length < 2 || o.length > 5) return;
    const zeroBased = 'k' in item || 'answerIndex' in item || 'answer_index' in item;
    const k = answerIndex(item.answer ?? item.correct ?? item.correct_answer ?? item.correctAnswer ?? item.key ?? item.k ?? item.answerIndex ?? item.answer_index, o, zeroBased);
    if (k < 0) return;
    const id = `${q.toLowerCase().replace(/\s+/g, ' ')}|${o.join('|').toLowerCase()}`;
    if (seen.has(id)) return;
    seen.add(id);
    const named = cleanText(item.topic, 80) || topic?.trim().slice(0, 80) || classifyTopic(subject, q);
    const s = stepsOf(item);
    out.push({ id: `ai-${i + 1}`, subject, q, o, k, ...(s ? { s } : null), ...(named ? { topic: named } : null) });
  });
  return out;
}
