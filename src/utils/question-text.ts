/**
 * Questions typed or pasted as plain text, the way past questions are usually written:
 *
 *   1. What is the SI unit of force?
 *   A. Joule
 *   B. Newton
 *   C. Watt
 *   D. Pascal
 *   Answer: B
 *   Explanation: F = ma, so force is measured in newtons.
 *
 * Options can also sit on one line ("A. 2   B. 4   C. 6   D. 8"), and the right one can be marked
 * with a * after it instead of an Answer line. Every question goes through the question bank's
 * own checks, so a written pack works like any other.
 */
import { readQuestion, type BankQuestion } from '@/services/questionBank';

const LETTERS = 'ABCDE';

/** "1. …", "1) …", "Q1. …", "Question 1: …" (but not "2.5 m/s …"). */
const QUESTION = /^(?:q(?:uestion)?\s*\.?\s*)?(\d{1,3})\s*[.):-]\s*(?=\D|$)(.*)$/i;
/** "A. …", "a) …", "(b) …", "C: …". */
const OPTION = /^\(?([a-e])\s*[.)\]:]\s*(.+)$/i;
/**
 * "Answer: B", "Ans - (c)", "Correct answer: Newton", "Key: A", "Ans. B". Without a colon or dash
 * only a lone letter counts, so an instruction like "Answer all the questions" stays text.
 */
const ANSWER = /^(?:ans(?:wer)?|correct(?:\s+(?:answer|option))?|key)\s*(?:[:=-]\s*(.+)|\.?\s+\(?([a-e])\)?\.?)$/i;
const ANSWER_LETTER = /^\(?([a-e])\)?(?:[.)\s]|$)/i;
/** "Explanation: …", "Solution: …". */
const EXPLAIN = /^(?:explanation|solution|working|reason)\s*[:.-]\s*(.*)$/i;
/** A mark after the right option: "Newton *", "Newton ✓", "Newton (correct)". */
const MARK = /\s*(?:\*|✓|✔|\(correct\)|\[correct\])\s*$/i;

type Draft = { label: string; q: string[]; o: string[]; marked: number; answer: string; s: string[]; explaining: boolean };

export type QuestionText = {
  questions: BankQuestion[];
  /** What couldn't be read, one line per question, like "Question 3 has no answer." */
  problems: string[];
};

/** Splits "A. 2   B. 4   C. 6" into its options, when the letters follow each other. */
function inlineOptions(line: string): { letter: number; text: string }[] {
  const first = OPTION.exec(line);
  if (!first) return [];
  const upper = first[1] === first[1].toUpperCase();
  const start = LETTERS.indexOf(first[1].toUpperCase());
  const found: { letter: number; at: number; end: number }[] = [{ letter: start, at: 0, end: line.length - first[2].length }];
  const marker = /\s\(?([a-e])\s*[.)\]:]\s+/gi;
  let match: RegExpExecArray | null;
  while ((match = marker.exec(line))) {
    const letter = match[1];
    if ((letter === letter.toUpperCase()) !== upper) continue;
    if (LETTERS.indexOf(letter.toUpperCase()) !== found[found.length - 1].letter + 1) continue;
    found.push({ letter: LETTERS.indexOf(letter.toUpperCase()), at: match.index, end: match.index + match[0].length });
  }
  return found.map((f, i) => ({ letter: f.letter, text: line.slice(f.end, found[i + 1]?.at ?? line.length).trim() }));
}

/** Reads questions from text. `subject` is a subject slug, like "physics" or "phy-101". */
export function parseQuestionText(text: string, subject: string): QuestionText {
  const drafts: Draft[] = [];
  let draft: Draft | null = null;
  const start = (label: string, first: string) => {
    draft = { label, q: first ? [first] : [], o: [], marked: -1, answer: '', s: [], explaining: false };
    drafts.push(draft);
    return draft;
  };

  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const current = draft as Draft | null;
    if (!line) {
      if (current) current.explaining = false;
      continue;
    }
    let match: RegExpExecArray | null;
    if ((match = QUESTION.exec(line))) {
      start(match[1], match[2].trim());
    } else if (current && (match = EXPLAIN.exec(line))) {
      current.explaining = true;
      if (match[1].trim()) current.s.push(match[1].trim());
    } else if (current && (match = ANSWER.exec(line))) {
      current.answer = (match[1] ?? match[2]).trim();
      current.explaining = false;
    } else if ((match = OPTION.exec(line)) && !current?.explaining) {
      // Options that start again from A (or go back a letter) belong to a new question.
      const restart = !current || LETTERS.indexOf(match[1].toUpperCase()) < current.o.length;
      const target = restart && current?.o.length ? start('', '') : (current ?? start('', ''));
      for (const option of inlineOptions(line)) {
        const marked = MARK.test(option.text);
        const value = option.text.replace(MARK, '').trim();
        if (!value) continue;
        if (marked) target.marked = target.o.length;
        target.o.push(value);
      }
    } else if (current?.explaining) {
      current.s.push(line);
    } else if (current && !current.o.length) {
      current.q.push(line);
    } else {
      // Plain text after a question's options starts the next question, for lists without numbers.
      start('', line);
    }
  }

  const questions: BankQuestion[] = [];
  const problems: string[] = [];
  let count = 0;
  for (const d of drafts) {
    // Unnumbered lines with no options are headings and instructions ("SECTION A", "Answer all
    // the questions"), not questions.
    if ((!d.label && !d.o.length) || (!d.q.length && !d.o.length)) continue;
    count++;
    const name = d.label ? `Question ${d.label}` : d.q.length ? `"${d.q[0].length > 40 ? `${d.q[0].slice(0, 40).trim()}…` : d.q[0]}"` : `Question ${count}`;
    let k = d.marked;
    if (d.answer) {
      const letter = ANSWER_LETTER.exec(d.answer)?.[1];
      k = letter ? LETTERS.indexOf(letter.toUpperCase()) : d.o.findIndex((o) => o.toLowerCase() === d.answer.toLowerCase());
    }
    const problem = !d.q.length
      ? `${name} has options but no question.`
      : d.o.length < 2
        ? `${name} needs at least two options (A. … B. …).`
        : d.o.length > 5
          ? `${name} has more than five options.`
          : k < 0 || k >= d.o.length
            ? d.answer
              ? `${name}: the answer "${d.answer}" isn't one of its options.`
              : `${name} has no answer: add "Answer: B" under it, or a * after the right option.`
            : null;
    if (problem) {
      problems.push(problem);
      continue;
    }
    const question = readQuestion({ id: `q${questions.length + 1}`, subject, q: d.q.join('\n'), o: d.o, k, s: d.s.length ? d.s : undefined }, subject, questions.length);
    if (question) questions.push(question);
    else problems.push(`${name} couldn't be read.`);
  }
  return { questions, problems };
}

/** Questions back as text, in the same layout, to edit or to send as a message. */
export function questionsToText(questions: BankQuestion[]) {
  return questions
    .map((question, i) => {
      const lines = [`${i + 1}. ${question.q}`, ...question.o.map((option, j) => `${LETTERS[j]}. ${option}`), `Answer: ${LETTERS[question.k]}`];
      if (question.s?.length) lines.push(`Explanation: ${question.s.join('\n')}`);
      return lines.join('\n');
    })
    .join('\n\n');
}
