import { router } from 'expo-router';
import { useState } from 'react';

import { DRILLS_SETTING_UP, nextFreeDrillAt, timeOf, useFreeDrill } from '@/components/applicant/access';
import { openUnlock, type UnlockFeature } from '@/components/unlock-feature-modal';
import { BankRefusal, loadSet, loadUtmeMock, startFreeDrill, type DrillQuestion, type Preparing } from '@/services/applicant/bank';
import { EXAM_LABEL, isAlocBacked, type ApplicantExam } from '@/services/applicant/exams';
import { useApplicantAccess } from '@/services/applicant/packs';
import { FREE_DRILL_SIZE, FREE_SOLUTIONS, startDrill } from '@/services/applicant/session';
import { subjectName } from '@/services/questionBank';
import { toSocialError } from '@/services/social/client';
import { haptic } from '@/utils/haptics';

export type DrillPart = { subject: string; count: number; year?: number; topic?: string };

export type DrillPlan = {
  exam: ApplicantExam;
  title: string;
  parts: DrillPart[];
  timed: boolean;
  minutes?: number;
  /** The Complete package's UTME mock: Use of English and the three other parts' subjects. */
  mock?: boolean;
  /**
   * Pre-degree exams: SchoolVault AI writes what the bank doesn't have yet (the questions also go
   * to review, to join the bank). Returns what it wrote, or throws with a message.
   */
  topUp?: (part: DrillPart, need: number) => Promise<DrillQuestion[]>;
  /** SchoolVault AI is set up, so topUp can write questions now. */
  canTopUp?: boolean;
};

export type DrillProblem = { text: string; action?: 'signIn' | 'ai' | 'simulator'; unlock?: UnlockFeature };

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

/** The fewest questions a free drill opens with when SchoolVault AI can't add any. */
const FREE_MINIMUM = 5;
/** The UTME: 180 questions in 2 hours. */
const UTME_QUESTIONS = 180;
const UTME_MINUTES = 120;

const isPredegree = (exam: ApplicantExam) => !isAlocBacked(exam);

/** Papers still being copied into the bank, in words for the student. */
export function preparingLine(preparing: Preparing[]): string | null {
  if (!preparing.length) return null;
  const first = preparing[0];
  const what = `${subjectName(first.subject)}${first.year ? ` ${first.year}` : ''}`;
  const more = preparing.length > 1 ? ` and ${preparing.length - 1} more` : '';
  if (preparing.some((p) => p.state === 'busy' || p.state === 'paused' || p.state === 'lease_lost')) {
    return `SchoolVault is adding ${what}${more} to its question bank. Try again in a minute.`;
  }
  if (preparing.some((p) => p.state === 'backoff' || p.state === 'failed')) {
    return `${what}${more} couldn't be fetched just now. SchoolVault tries again by itself: check back in a few minutes.`;
  }
  return `${what}${more} isn't ready yet. Try again in a few minutes.`;
}

/** What went wrong when a set came back short or empty, in words for the student. */
export function shortSetProblem(preparing: Preparing[], exam: ApplicantExam): DrillProblem {
  const line = preparingLine(preparing);
  if (line) return { text: line };
  if (isPredegree(exam)) return { text: 'The question bank has too few questions for that choice yet. Write an AI Practice Drill to add some.', action: 'ai' };
  return { text: "There aren't enough checked past questions for that choice yet. Try another year or subject." };
}

/** A refusal from the server, as a problem with the way out. */
function refusalProblem(error: BankRefusal, exam: ApplicantExam): DrillProblem {
  switch (error.reason) {
    case 'needs_complete':
      return { text: error.message, unlock: 'cbt' };
    case 'not_covered':
    case 'subject_not_owned':
      return { text: `${error.message} ${EXAM_LABEL[exam]} sets need a package that covers them.`.trim(), unlock: 'solutions' };
    case 'mock_subjects':
      return { text: error.message };
    default:
      return { text: error.message, unlock: error.kind === 'not_allowed' ? 'solutions' : undefined };
  }
}

/**
 * Starts an Applicant drill. Every question comes from the server, which checks what the student
 * holds:
 *   - a subject a package or older pass covers: a set of up to 100 from the covered years, with
 *     worked solutions; several subjects at once or timed with the Complete package (or a pass);
 *   - the UTME mock: the Complete package (or a pass), from the student's JAMB years;
 *   - anything else: today's free drill, 10 questions of one subject a day, worked solutions on the
 *     first two, recorded on the server before it opens.
 */
export function useStartDrill() {
  const free = useFreeDrill();
  const access = useApplicantAccess();
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<DrillProblem | null>(null);

  const open = (input: Parameters<typeof startDrill>[0]) => {
    const id = startDrill(input);
    haptic.success();
    router.push({ pathname: '/admission/drill', params: { id } });
    return true;
  };

  const runMock = async (plan: DrillPlan) => {
    const others = plan.parts.map((p) => p.subject).filter((s) => s !== 'english');
    setBusy('Getting your UTME mock…');
    const set = await loadUtmeMock(others);
    if (!set.questions.length) {
      setProblem(shortSetProblem(set.preparing, 'JAMB'));
      return false;
    }
    // A short mock keeps the UTME's pace rather than its full two hours.
    const minutes = Math.max(5, Math.ceil((UTME_MINUTES * set.questions.length) / UTME_QUESTIONS));
    const title = set.questions.length < UTME_QUESTIONS ? `${plan.title} · ${set.questions.length} questions` : plan.title;
    if (set.questions.length < UTME_QUESTIONS) setProblem({ text: preparingLine(set.preparing) ?? `The bank has ${set.questions.length} of the mock's 180 questions for your years so far.` });
    return open({ kind: 'paid', title, exam: 'JAMB', items: set.questions, solutionsShown: set.questions.length, timed: true, minutes });
  };

  const runPaid = async (plan: DrillPlan) => {
    const items: DrillQuestion[] = [];
    const preparing: Preparing[] = [];
    setBusy('Getting your questions…');
    for (const part of plan.parts) {
      if (plan.parts.length > 1) setBusy(`Getting ${subjectName(part.subject)}…`);
      const set = await loadSet({ exam: plan.exam, subject: part.subject, year: part.year, topic: part.topic, count: part.count });
      const got = [...set.questions];
      preparing.push(...set.preparing);
      if (got.length < part.count && plan.topUp && plan.canTopUp !== false && isPredegree(plan.exam)) {
        setBusy('SchoolVault AI is writing practice questions…');
        const seen = new Set(got.map((q) => q.hash));
        const written = (await plan.topUp(part, part.count - got.length)).filter((q) => !seen.has(q.hash));
        got.push(...written.slice(0, part.count - got.length));
      }
      items.push(...got);
    }
    if (!items.length) {
      setProblem(shortSetProblem(preparing, plan.exam));
      return false;
    }
    const line = preparingLine(preparing);
    if (line) setProblem({ text: line });
    return open({ kind: 'paid', title: plan.title, exam: plan.exam, items, solutionsShown: items.length, timed: plan.timed, minutes: plan.minutes });
  };

  const runFree = async (plan: DrillPlan) => {
    const part = plan.parts[0];
    const canWrite = !!plan.topUp && plan.canTopUp !== false && isPredegree(plan.exam);
    setBusy("Getting today's free drill…");
    const drill = await startFreeDrill({ exam: plan.exam, subject: part.subject, allowShort: canWrite });
    void free.reload();
    if (!drill.ok) {
      if (drill.reason === 'used') {
        const on = drill.usedOn ? ` on ${EXAM_LABEL[drill.usedOn.exam as ApplicantExam] ?? drill.usedOn.exam} ${subjectName(drill.usedOn.subject)}` : '';
        setProblem({ text: `You used today's free drill${on}. The next one opens at ${timeOf(nextFreeDrillAt(drill.resetsAt))}.`, unlock: 'cbt' });
      } else if (drill.reason === 'too_few') {
        setProblem(shortSetProblem(drill.preparing, plan.exam));
      } else if (drill.reason === 'signed_out') {
        setProblem({ text: 'Sign in again to start your free drill.', action: 'signIn' });
      } else {
        setProblem({ text: "The drill couldn't start. Try again." });
      }
      return false;
    }
    const items = [...drill.questions];
    const need = Math.min(drill.needAi, FREE_DRILL_SIZE - items.length);
    if (need > 0 && canWrite && plan.topUp) {
      setBusy('SchoolVault AI is writing practice questions…');
      const seen = new Set(items.map((q) => q.hash));
      try {
        items.push(...(await plan.topUp(part, need)).filter((q) => !seen.has(q.hash)).slice(0, need));
      } catch (error) {
        // Today's drill is kept on the server: asking again for this subject today gives it back.
        if (items.length < FREE_MINIMUM) throw error;
      }
    }
    if (!items.length) {
      setProblem(shortSetProblem([], plan.exam));
      return false;
    }
    // The server sends worked solutions for the first two only; AI questions keep theirs there too.
    const shown = items.map((q, i) => {
      if (i < FREE_SOLUTIONS) return q;
      const { s: _hidden, ...question } = q.question;
      return { ...q, question };
    });
    return open({ kind: 'free', title: plan.title, exam: plan.exam, items: shown, solutionsShown: FREE_SOLUTIONS, timed: false });
  };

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
    const covered = plan.parts.length > 0 && plan.parts.every((p) => access.covers(plan.exam, p.subject));
    if (plan.mock) {
      if (!access.has('utme_mock', 'JAMB')) {
        openUnlock('cbt');
        return false;
      }
    } else if (!covered) {
      if (plan.timed || plan.parts.length > 1) {
        openUnlock('cbt');
        return false;
      }
      if (free.settingUp) {
        setProblem({ text: DRILLS_SETTING_UP, action: 'simulator' });
        return false;
      }
      if (free.doneFor(plan.exam, plan.parts[0].subject)) {
        setProblem({ text: `Today's free drill is done. The next one opens at ${timeOf(nextFreeDrillAt(free.status?.resetsAt ?? null))}.`, unlock: 'cbt' });
        return false;
      }
    } else if ((plan.timed || plan.parts.length > 1) && !access.has('cbt', plan.exam)) {
      openUnlock('cbt');
      return false;
    }

    try {
      if (plan.mock) return await runMock(plan);
      if (covered) return await runPaid(plan);
      return await runFree(plan);
    } catch (error) {
      if (error instanceof TopUpError) {
        setProblem({ text: error.message, action: error.fix ? 'ai' : undefined });
        return false;
      }
      if (error instanceof BankRefusal) {
        setProblem(refusalProblem(error, plan.exam));
        return false;
      }
      const failure = toSocialError(error);
      if (failure.kind === 'not_ready') setProblem({ text: failure.message, action: 'simulator' });
      else if (failure.kind === 'signed_out') setProblem({ text: 'Sign in again to practise.', action: 'signIn' });
      else setProblem({ text: failure.message });
      return false;
    } finally {
      setBusy(null);
    }
  };

  return { free, access, busy, problem, setProblem, start };
}
