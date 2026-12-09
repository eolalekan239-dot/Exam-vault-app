import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

import { setReadingAlarms } from '@/services/notifications';
import { makeId, useStore } from '@/store/app-store';
import type { ActiveReading, ReadingPlan } from '@/store/types';
import { haptic } from '@/utils/haptics';
import { elapsedOf, readingTitle, statusAt, totalSeconds, upcomingAlarms } from '@/utils/reading';

type Dispatch = ReturnType<typeof useStore>['dispatch'];

export const readingLabel = (plan: Pick<ReadingPlan, 'courseCode' | 'topic'>) => readingTitle(plan) || 'reading';

/** Logs what was read (a minute or more) and clears the clock. */
function finish(dispatch: Dispatch, active: ActiveReading, now: number, save: boolean) {
  const total = totalSeconds(active);
  const status = statusAt(active, Math.min(total, elapsedOf(active, now)));
  const minutes = Math.round(status.focusSeconds / 60);
  // A session that ran out while the app was closed counts on the day it ended.
  const at = status.done && active.runningSince ? active.runningSince + (total - active.elapsedBefore) * 1000 : now;
  if (save && minutes >= 1) {
    dispatch({ type: 'addReading', session: { id: active.id, minutes, courseCode: active.courseCode, ...(active.topic ? { topic: active.topic } : null), mode: active.mode, at } });
  }
  dispatch({ type: 'readingActive', value: undefined });
  setReadingAlarms([]);
  return minutes;
}

/**
 * The reading timer: one session on the clock at a time, kept in the app's data so it
 * survives the app closing, with alarms at the end of each round when the student allows them.
 * A small display elsewhere (like Home's) passes `primary: false`: it keeps time and logs a
 * finished session, but leaves haptics and alarms to the timer screen.
 */
export function useReadingTimer({ primary = true }: { primary?: boolean } = {}) {
  const { data, dispatch } = useStore();
  const active = data.reading.active;
  const alarmsOn = data.notifications.study && data.notifications.readingAlarms;
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!active?.runningSince) return;
    let last = statusAt(active, elapsedOf(active, Date.now())).index;
    let finished = false;
    const tick = () => {
      if (finished) return;
      const t = Date.now();
      setNow(t);
      const status = statusAt(active, elapsedOf(active, t));
      if (status.done) {
        finished = true;
        if (primary) haptic.success();
        finish(dispatch, active, t, true);
      } else if (status.index !== last) {
        last = status.index;
        if (!primary) return;
        haptic.success();
        // Tops up the alarms for long marathons (only the next eight are scheduled at a time).
        if (alarmsOn) setReadingAlarms(upcomingAlarms(active, readingLabel(active)));
      }
    };
    const timer = setInterval(tick, 1000);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') tick();
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, [active, alarmsOn, dispatch, primary]);

  const status = active ? statusAt(active, elapsedOf(active, active.runningSince ? Math.max(now, active.runningSince) : now)) : null;

  const run = (next: ActiveReading) => {
    dispatch({ type: 'readingActive', value: next });
    setNow(Date.now());
    setReadingAlarms(alarmsOn && next.runningSince ? upcomingAlarms(next, readingLabel(next)) : []);
  };

  return {
    active,
    status,
    alarmsOn,
    start(plan: ReadingPlan) {
      const t = Date.now();
      haptic.success();
      run({ ...plan, id: makeId(), startedAt: t, runningSince: t, elapsedBefore: 0 });
    },
    pause() {
      if (!active?.runningSince) return;
      haptic.tap();
      run({ ...active, runningSince: undefined, elapsedBefore: elapsedOf(active, Date.now()) });
    },
    resume() {
      if (!active || active.runningSince) return;
      haptic.tap();
      run({ ...active, runningSince: Date.now() });
    },
    /** Jumps from a break to the next focus round. */
    skipBreak() {
      if (!active) return;
      const t = Date.now();
      const current = statusAt(active, elapsedOf(active, t));
      if (current.kind !== 'break' || current.done) return;
      haptic.tap();
      run({ ...active, elapsedBefore: elapsedOf(active, t) + current.remaining, runningSince: active.runningSince ? t : undefined });
    },
    /** Ends the session now; returns the minutes logged. */
    end(save = true) {
      if (!active) return 0;
      return finish(dispatch, active, Date.now(), save);
    },
    /** Turns alarms on or off for the session already on the clock. */
    syncAlarms(enabled: boolean) {
      setReadingAlarms(enabled && active?.runningSince ? upcomingAlarms(active, readingLabel(active)) : []);
    },
  };
}
