/**
 * AI-written practice drills: original multiple-choice questions on a syllabus topic, saved as a
 * practice pack that works offline in the CBT engine. They are always labelled as written by AI,
 * never as past questions.
 */
import { parseQuiz, type Quiz } from '@/services/notebook/actions';
import { makePackMeta, readQuestion, saveQuestions, subjectName, type BankQuestion } from '@/services/questionBank';
import { makeId } from '@/store/app-store';
import type { PackMeta } from '@/store/types';

const LETTERS = ['A', 'B', 'C', 'D', 'E'] as const;

/** The answer format for a drill. */
export const DRILL_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string', description: 'Short pack title, like "JUPEB Chemistry: Chemical equilibrium drill".' },
    questions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          question: { type: 'string' },
          options: { type: 'array', items: { type: 'string' }, description: 'Four options, in order A to D, without letters.' },
          answer: { type: 'string', enum: ['A', 'B', 'C', 'D'], description: 'Letter of the right option.' },
          explanation: { type: 'string', description: 'One to three sentences on why it is right.' },
        },
        required: ['question', 'options', 'answer', 'explanation'],
      },
    },
  },
  required: ['title', 'questions'],
} as const;

export const DRILL_SYSTEM = `You write practice questions for Nigerian students preparing for entry and pre-degree exams (UTME, WAEC, NECO, Post-UTME, IJMB, JUPEB, NCE and university pre-degree programmes).

- Write original questions at the level of the named exam's syllabus. Never present them as real past questions or say which year they came from.
- Each question has four options and exactly one right answer. Wrong options should be plausible mistakes, not jokes.
- Mix recall, understanding and application. Use Nigerian contexts and names where it helps. Write formulas in plain text.
- Explanations say in one to three sentences why the answer is right.`;

export function drillPrompt(options: { exam: string; subject: string; topic?: string; count: number }) {
  const topic = options.topic?.trim();
  return `Write ${options.count} multiple-choice practice questions for ${options.exam} ${subjectName(options.subject)}${
    topic ? `, on this topic: ${topic}` : ', spread across the main topics of its syllabus'
  }. Give the pack a short title naming the exam, subject and topic.`;
}

/** Saves a drill as a practice pack and returns it; the caller adds it to the store. */
export async function saveDrill(quiz: Quiz, subject: string, examType: string): Promise<PackMeta | null> {
  const questions = quiz.questions
    .map((q, i) =>
      readQuestion(
        { id: `q${i + 1}`, subject, q: q.question, o: q.options, k: LETTERS.indexOf(q.answer), s: q.explanation ? [q.explanation] : undefined },
        subject,
        i,
      ),
    )
    .filter((q): q is BankQuestion => !!q);
  if (!questions.length) return null;
  const id = `drill-${makeId()}`;
  await saveQuestions(id, questions);
  return makePackMeta(id, quiz.title, questions, 'written', 'SchoolVault AI', examType);
}

export { parseQuiz };
