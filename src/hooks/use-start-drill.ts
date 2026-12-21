import { router } from 'expo-router';
import { useState } from 'react';

import { DRILLS_SETTING_UP, nextFreeDrillAt, timeOf, useFreeDrill } from '@/components/applicant/access';
import { openUnlock, type UnlockFeature } from '@/components/unlock-feature-modal';
import { claimFreeDrill, loadSet, type DrillQuestion, type LoadResult } from '@/services/applicant/bank';
import { stepsFromText } from '@/services/applicant/drills';
import type { ApplicantExam } from '@/services/applicant/exams';
import { FREE_DRILL_SIZE, FREE_SOLUTIONS, startDrill } from '@/services/applicant/session';
import { toSocialError } from '@/services/social/client';
import { haptic } from '@/utils/haptics';

export type DrillPart = { subject: string; count: number; year?: number; topic?: string };

export type DrillPlan = {
  exam: ApplicantExam;
  title: string;
  parts: DrillPart[];
  timed: boolean;
  minutes?: number;
  /**
   * Pre-degree exams: SchoolVault AI writes what the bank doesn't have yet (the questions are added
   * to the bank for the next student). Returns what it wrote, or throws with a message.
   */
  topUp?: (part: DrillPart, need: number) => Promise<DrillQuestion[]>;
};

export type DrillProblem = { text: string; action?: 'key' | 'signIn' | 'ai' | 'simulator'; unlock?: UnlockFeature };

/** Thrown by a plan's topUp when SchoolVault AI couldn't write the questions: its message is shown as it is. */
export class TopUpError extends Error {
  constructor(
    message: string,
    readonly fix?: 'key' | 'settings',
  ) {
    super(message);
    this.name = 'TopUpError';
  }
}

/** The fewest questions a free drill starts with: fewer, and the day's drill isn't spent on it. */
const FREE_MINIMUM = 5;

/** What went wrong when a set came back short, in words for the student. */
export function shortSetProblem(set: LoadResult | null): DrillProblem {
  switch (set?.problem) {
    case 'no_key':
      return { text: "SchoolVault can't fetch new past questions for that choice right now. Add your own free ALOC key, or try another subject or year.", action: 'key' };
    case 'key':
      return { text: "The ALOC key isn't working. Check your own key, or remove it to use SchoolVault's.", action: 'key' };
    case 'none':
      return { text: 'There are no questions for that choice yet. Try another year, or Any year.' };
    case 'busy':
      return { text: 'ALOC is busy. Try again in a minute.' };
    case 'tier':
      return { text: 'That choice needs a paid ALOC plan. Try Any year.' };
    case 'network':
      return { text: "You're offline, or the question service didn't answer. Check your connection and try again." };
    case 'need_ai':
      return { text: 'The question bank has too few questions for that choice yet. Write an AI Practice Drill to add some.', action: 'ai' };
    default:
      return { text: set?.message ?? 'Too few questions came back. Try another subject or year.' };
  }
}

/**
 * Starts an Applicant drill. Without a pass: one 10-question drill a day (one subject, answers
 * checked as you go, worked solutions on the first two), recorded on the server before it opens.
 * With the Exam & CBT Pack: any length, several subjects, timed or not.
 */
export function useStartDrill() {
  const free = useFreeDrill();
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<DrillProblem | null>(null);

  const start = async (plan: DrillPlan): Promise<boolean> => {
    setProblem(null);
    if (!free.configured) {
      setProblem({ text: "SchoolVault accounts aren't set up in this version of the app yet." });
      return false;
    }
    if (!free.signedIn) {
      router.push({ pathname: '/social/account', params: { next: 'back' } });
      return false;
    }
    const paid = free.paid;
    if (!paid && free.settingUp) {
      // A free drill is recorded on the server, which doesn't have the tables for it yet.
      setProblem({ text: DRILLS_SETTING_UP, action: 'simulator' });
      return false;
    }
    if (!paid && (plan.timed || plan.parts.length > 1)) {
      openUnlock('cbt');
      return false;
    }
    if (!paid && free.left === 0) {
      setProblem({ text: `Today's free drill is done. The next one opens at ${timeOf(nextFreeDrillAt(free.status?.resetsAt ?? null))}.`, unlock: 'cbt' });
      return false;
    }

    setBusy('Getting your questions…');
    try {
      const items: DrillQuestion[] = [];
      let short: LoadResult | null = null;
      for (const part of paid ? plan.parts : plan.parts.slice(0, 1)) {
        const count = paid ? part.count : FREE_DRILL_SIZE;
        if (plan.parts.length > 1) setBusy(`Getting ${part.subject.replace(/-/g, ' ')}…`);
        const set = await loadSet({ exam: plan.exam, subject: part.subject, year: part.year, topic: part.topic, count, free: !paid });
        const got = [...set.questions];
        if (got.length < count && set.problem === 'need_ai' && plan.topUp) {
          setBusy('SchoolVault AI is writing practice questions…');
          const seen = new Set(got.map((q) => q.hash));
          const written = (await plan.topUp(part, count - got.length)).filter((q) => !seen.has(q.hash));
          got.push(...written.slice(0, count - got.length));
        }
        if (got.length < count) short = set;
        items.push(...got);
      }

      if (!paid) {
        if (items.length < FREE_MINIMUM) {
          setProblem(shortSetProblem(short));
          return false;
        }
        const claim = await claimFreeDrill(items.map((q) => q.hash));
        if (!claim.ok) {
          void free.reload();
          if (claim.reason === 'used') {
            setProblem({ text: `Today's free drill is done. The next one opens at ${timeOf(nextFreeDrillAt(claim.resetsAt))}.`, unlock: 'cbt' });
          } else if (claim.reason === 'signed_out') {
            setProblem({ text: 'Sign in again to start your free drill.', action: 'signIn' });
          } else {
            setProblem({ text: "The drill couldn't start. Try again." });
          }
          return false;
        }
        if (!claim.entitled) {
          // The first two show the bank's worked solutions; the rest keep the answer only.
          const shown = items.map((q, i) => {
            if (i >= FREE_SOLUTIONS) {
              const { s: _hidden, ...question } = q.question;
              return { ...q, question };
            }
            const text = claim.explanations[q.hash];
            const steps = text ? stepsFromText(text) : [];
            return steps.length ? { ...q, hasExplanation: true, question: { ...q.question, s: steps } } : q;
          });
          const id = startDrill({ kind: 'free', title: plan.title, exam: plan.exam, items: shown, solutionsShown: FREE_SOLUTIONS, timed: false });
          void free.reload();
          haptic.success();
          router.push({ pathname: '/admission/drill', params: { id } });
          return true;
        }
      }

      if (!items.length) {
        setProblem(shortSetProblem(short));
        return false;
      }
      const id = startDrill({
        kind: 'paid',
        title: plan.title,
        exam: plan.exam,
        items,
        solutionsShown: items.length,
        timed: plan.timed,
        minutes: plan.minutes,
      });
      haptic.success();
      router.push({ pathname: '/admission/drill', params: { id } });
      return true;
    } catch (error) {
      if (error instanceof TopUpError) {
        setProblem({ text: error.message, action: error.fix ? 'ai' : undefined });
        return false;
      }
      const problem = toSocialError(error);
      if (problem.kind === 'not_ready') setProblem({ text: DRILLS_SETTING_UP, action: 'simulator' });
      else if (problem.kind === 'signed_out') setProblem({ text: 'Sign in again to practise.', action: 'signIn' });
      else if (problem.kind === 'not_allowed') setProblem({ text: problem.message, unlock: 'cbt' });
      else setProblem({ text: problem.message });
      return false;
    } finally {
      setBusy(null);
    }
  };

  return { free, busy, problem, setProblem, start };
}
