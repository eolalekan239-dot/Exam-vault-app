/**
 * How many questions are waiting in the student's Mistake Vault, for the live badge. Free drills
 * log missed questions too, so the badge shows what the Mistake Vault would hold.
 */
import { useSyncExternalStore } from 'react';

import { openMistakeCount } from './bank';

let count = 0;
let generation = 0;
const listeners = new Set<() => void>();

function set(next: number) {
  if (next === count) return;
  count = next;
  for (const listener of listeners) listener();
}

/** Asks the server again; keeps the last number when offline or before the SQL is run. */
export async function refreshMistakeCount() {
  const mine = ++generation;
  try {
    const next = await openMistakeCount();
    if (mine === generation) set(next);
  } catch {
    // Keep the last number.
  }
}

export function resetMistakeCount() {
  generation++;
  set(0);
}

export function useMistakeCount() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => count,
    () => count,
  );
}
