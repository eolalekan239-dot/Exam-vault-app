/**
 * Applicant drills in progress. A drill lives in memory while the student practises it: nothing is
 * written to the phone (paid sets saved for offline use go through offline.ts, encrypted).
 */
import { forgetQuestions, rememberQuestions } from '@/services/questionBank';
import { paceMinutes } from '@/utils/cbtSession';

import type { DrillQuestion } from './bank';
import type { ApplicantExam } from './exams';

export type DrillKind = 'free' | 'paid' | 'retake' | 'offline';

export type DrillSession = {
  id: string;
  kind: DrillKind;
  title: string;
  exam: ApplicantExam;
  items: DrillQuestion[];
  /** How many questions, from the first, show their worked solution: two in a free drill, all otherwise. */
  solutionsShown: number;
  /** Answers are shown at the end, against the clock. */
  timed: boolean;
  minutes: number | null;
  /** Some questions were written by SchoolVault AI. */
  hasAi: boolean;
  createdAt: number;
};

/** The free drill shows worked solutions on its first two questions. */
export const FREE_SOLUTIONS = 2;
export const FREE_DRILL_SIZE = 10;

const sessions = new Map<string, DrillSession>();

/** The id the assistant reads a drill's questions under (see describeFocus). */
export const drillPackId = (id: string) => `drill-session-${id}`;

export function startDrill(input: Omit<DrillSession, 'id' | 'createdAt' | 'minutes' | 'hasAi'> & { minutes?: number | null }): string {
  const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const session: DrillSession = {
    ...input,
    id,
    minutes: input.timed ? (input.minutes ?? paceMinutes(input.items.length)) : null,
    hasAi: input.items.some((q) => q.ai),
    createdAt: Date.now(),
  };
  sessions.set(id, session);
  rememberQuestions(
    drillPackId(id),
    session.items.map((item) => item.question),
  );
  // Keep the last few drills only.
  if (sessions.size > 6) {
    const oldest = [...sessions.values()].sort((a, b) => a.createdAt - b.createdAt)[0];
    endDrill(oldest.id);
  }
  return id;
}

export function getDrill(id: string | undefined): DrillSession | undefined {
  return id ? sessions.get(id) : undefined;
}

/** Puts a worked solution SchoolVault AI wrote into the drill's copy of a question. */
export function setSolution(id: string, hash: string, steps: string[]) {
  const session = sessions.get(id);
  if (!session) return;
  session.items = session.items.map((item) => (item.hash === hash ? { ...item, hasExplanation: true, question: { ...item.question, s: steps } } : item));
  rememberQuestions(
    drillPackId(id),
    session.items.map((item) => item.question),
  );
}

export function endDrill(id: string) {
  sessions.delete(id);
  forgetQuestions(drillPackId(id));
}
