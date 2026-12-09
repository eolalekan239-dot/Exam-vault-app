/**
 * The reading timer's clock. A plan is a run of phases (focus, break, focus, …); where the
 * student is comes from the seconds on the clock, so nothing has to tick while the app sleeps.
 */
import type { ActiveReading, ReadingPlan, ReadingSession } from '@/store/types';
import { addDays, ymd } from '@/utils/calendar';

export type PhaseKind = 'focus' | 'break';
export type Phase = { kind: PhaseKind; round: number; seconds: number };

export type ReadingStatus = {
  index: number;
  kind: PhaseKind;
  round: number;
  rounds: number;
  /** Length of the current phase, and how far into it the clock is. */
  phaseSeconds: number;
  phaseElapsed: number;
  remaining: number;
  /** Focus time read so far (breaks don't count). */
  focusSeconds: number;
  totalRemaining: number;
  done: boolean;
};

/** What a session is for, as the timer, alarms and log show it: its topic, else its course. */
export function readingTitle(plan: Pick<ReadingPlan, 'courseCode' | 'topic'>) {
  return plan.topic || plan.courseCode || '';
}

/** A reading plan for a number of minutes: one focus session, or a marathon of rounds with breaks. */
export function readingPlanFor(options: { minutes: number; rounds?: number; rest?: number; courseCode?: string; topic?: string }): ReadingPlan {
  const rounds = Math.max(1, Math.round(options.rounds ?? 1));
  return {
    mode: rounds > 1 ? 'marathon' : 'focus',
    focus: Math.max(1, Math.round(options.minutes)),
    rest: rounds > 1 ? Math.max(1, Math.round(options.rest ?? 10)) : 10,
    rounds,
    ...(options.courseCode ? { courseCode: options.courseCode } : null),
    ...(options.topic ? { topic: options.topic } : null),
  };
}

export function roundsOf(plan: ReadingPlan) {
  return plan.mode === 'marathon' ? Math.max(1, Math.round(plan.rounds)) : 1;
}

export function phasesOf(plan: ReadingPlan): Phase[] {
  const rounds = roundsOf(plan);
  const list: Phase[] = [];
  for (let round = 1; round <= rounds; round++) {
    list.push({ kind: 'focus', round, seconds: Math.max(1, plan.focus) * 60 });
    if (round < rounds && plan.rest > 0) list.push({ kind: 'break', round, seconds: plan.rest * 60 });
  }
  return list;
}

export function totalSeconds(plan: ReadingPlan) {
  return phasesOf(plan).reduce((sum, p) => sum + p.seconds, 0);
}

/** Minutes of reading the plan holds, breaks left out. */
export function focusMinutes(plan: ReadingPlan) {
  return roundsOf(plan) * plan.focus;
}

export function elapsedOf(active: Pick<ActiveReading, 'runningSince' | 'elapsedBefore'>, now: number) {
  return active.elapsedBefore + (active.runningSince !== undefined ? Math.max(0, now - active.runningSince) / 1000 : 0);
}

export function statusAt(plan: ReadingPlan, elapsed: number): ReadingStatus {
  const list = phasesOf(plan);
  const rounds = roundsOf(plan);
  const total = totalSeconds(plan);
  let start = 0;
  let focus = 0;
  for (let index = 0; index < list.length; index++) {
    const phase = list[index];
    if (elapsed < start + phase.seconds) {
      const into = Math.max(0, elapsed - start);
      return {
        index,
        kind: phase.kind,
        round: phase.round,
        rounds,
        phaseSeconds: phase.seconds,
        phaseElapsed: into,
        remaining: phase.seconds - into,
        focusSeconds: focus + (phase.kind === 'focus' ? into : 0),
        totalRemaining: total - elapsed,
        done: false,
      };
    }
    if (phase.kind === 'focus') focus += phase.seconds;
    start += phase.seconds;
  }
  const last = list[list.length - 1];
  return {
    index: list.length - 1,
    kind: last.kind,
    round: rounds,
    rounds,
    phaseSeconds: last.seconds,
    phaseElapsed: last.seconds,
    remaining: 0,
    focusSeconds: focus,
    totalRemaining: 0,
    done: true,
  };
}

export type Alarm = { at: number; title: string; body: string };

/** Alarms for the ends of the phases still to come, while the clock runs. */
export function upcomingAlarms(active: ActiveReading, label: string, max = 8): Alarm[] {
  if (active.runningSince === undefined) return [];
  const list = phasesOf(active);
  const rounds = roundsOf(active);
  const alarms: Alarm[] = [];
  let end = 0;
  for (let index = 0; index < list.length; index++) {
    const phase = list[index];
    end += phase.seconds;
    if (end <= active.elapsedBefore) continue;
    const at = active.runningSince + (end - active.elapsedBefore) * 1000;
    const last = index === list.length - 1;
    if (last) {
      alarms.push({
        at,
        title: active.mode === 'marathon' ? 'Reading marathon done' : 'Reading session done',
        body: `${focusMinutes(active)} minutes of ${label}. Well done: take a proper break now.`,
      });
    } else if (phase.kind === 'focus') {
      alarms.push({
        at,
        title: 'Break time',
        body: `Round ${phase.round} of ${rounds} done. Rest for ${active.rest} min, then the next round starts.`,
      });
    } else {
      alarms.push({ at, title: 'Back to reading', body: `Round ${phase.round + 1} of ${rounds}: ${active.focus} min of ${label}.` });
    }
    if (alarms.length >= max) break;
  }
  return alarms;
}

/** Minutes read on a day ("YYYY-MM-DD"). */
export function minutesOn(sessions: ReadingSession[], day: string) {
  return sessions.filter((s) => ymd(new Date(s.at)) === day).reduce((sum, s) => sum + s.minutes, 0);
}

/** The seven days ending today, oldest first. */
export function weekTotals(sessions: ReadingSession[], today: string) {
  const totals = new Map<string, number>();
  for (const s of sessions) {
    const day = ymd(new Date(s.at));
    totals.set(day, (totals.get(day) ?? 0) + s.minutes);
  }
  return Array.from({ length: 7 }, (_, i) => {
    const day = addDays(today, i - 6);
    return { day, minutes: totals.get(day) ?? 0 };
  });
}

export function readingDays(sessions: ReadingSession[]) {
  return new Set(sessions.filter((s) => s.minutes > 0).map((s) => ymd(new Date(s.at))));
}

/** "45 min", "1 h 30 min", "2 h". */
export function hoursMinutes(minutes: number) {
  const m = Math.round(minutes);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
}
