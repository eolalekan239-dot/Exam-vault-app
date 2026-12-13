import { useEffect, useEffectEvent, useRef, useState } from 'react';

import { describeProviderError, ProviderError, type FailureText } from '@/services/ai/errors';
import { aiFetch } from '@/services/ai/http';
import { activeSetup, useAiConfig } from '@/services/ai/settings';
import { askCampusAi, campusAiKey, CampusAiError, type CampusAiPick } from '@/services/campusAi';
import { fold, type Destination } from '@/utils/campus-places';

export type CampusAiSearch =
  /** Nothing to show: no search, or SchoolVault AI not asked yet (`ask` asks it). */
  | { phase: 'idle' }
  /** It will be asked once typing pauses. */
  | { phase: 'waiting' }
  | { phase: 'thinking' }
  | { phase: 'done'; picks: CampusAiPick[] }
  | { phase: 'failed'; failure: FailureText };

type Held = { key: string; phase: 'thinking' } | { key: string; phase: 'done'; picks: CampusAiPick[] } | { key: string; phase: 'failed'; failure: FailureText };

/** How long typing must pause before SchoolVault AI is asked on its own. */
const PAUSE_MS = 900;

/** Answers already given, by search: asking again, or coming back to a search, costs nothing. */
const remembered = new Map<string, { id: string; why: string }[]>();
const MAX_REMEMBERED = 60;

function remember(key: string, picks: CampusAiPick[]) {
  remembered.delete(key);
  remembered.set(key, picks.map((p) => ({ id: p.destination.id, why: p.why })));
  while (remembered.size > MAX_REMEMBERED) remembered.delete(remembered.keys().next().value!);
}

function recall(key: string, destinations: Destination[]): CampusAiPick[] | null {
  const saved = remembered.get(key);
  if (!saved) return null;
  const byId = new Map(destinations.map((d) => [d.id, d]));
  return saved.flatMap(({ id, why }) => {
    const destination = byId.get(id);
    return destination ? [{ destination, why }] : [];
  });
}

function failureOf(error: unknown): FailureText {
  if (error instanceof ProviderError) return describeProviderError(error);
  if (error instanceof CampusAiError) {
    return error.kind === 'blocked'
      ? { text: 'SchoolVault AI declined this search. Try other words.' }
      : { text: "SchoolVault AI's answer couldn't be read. Try again." };
  }
  return { text: "Couldn't reach SchoolVault AI. Check your connection and try again." };
}

/**
 * SchoolVault AI's picks for a campus map search, on the student's chosen service. With `auto`,
 * it's asked once typing pauses; otherwise when `ask` is called. Each answer is remembered, and
 * a search that changes stops the one before.
 */
export function useCampusAiSearch(options: { school: { id: string; name: string } | null; query: string; destinations: Destination[]; auto: boolean }) {
  const { school, query, destinations, auto } = options;
  const config = useAiConfig();
  const setup = activeSetup(config);
  const ready = !!setup;
  const key = school && fold(query) ? campusAiKey(school.id, query, destinations) : '';
  const [held, setHeld] = useState<Held | null>(null);
  const controller = useRef<AbortController | null>(null);

  function run(forKey: string) {
    if (!setup || !school || !forKey || forKey !== key) return;
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    setHeld({ key: forKey, phase: 'thinking' });
    askCampusAi({ setup, fetch: aiFetch, school: school.name, query, destinations, signal: current.signal }).then(
      (picks) => {
        if (controller.current !== current) return;
        remember(forKey, picks);
        setHeld({ key: forKey, phase: 'done', picks });
      },
      (error: unknown) => {
        if (controller.current !== current || current.signal.aborted) return;
        setHeld({ key: forKey, phase: 'failed', failure: failureOf(error) });
      },
    );
  }

  const startLater = useEffectEvent((forKey: string) => run(forKey));

  const known = !!key && remembered.has(key);
  useEffect(() => {
    if (!key || !auto || !ready || known) return;
    const timer = setTimeout(() => startLater(key), PAUSE_MS);
    return () => clearTimeout(timer);
  }, [key, auto, ready, known]);

  // A new search, or leaving the map, stops the request for the one before.
  useEffect(
    () => () => {
      controller.current?.abort();
      controller.current = null;
    },
    [key],
  );

  let search: CampusAiSearch = { phase: 'idle' };
  if (key) {
    const saved = held?.key === key && held.phase === 'done' ? held.picks : recall(key, destinations);
    if (saved) search = { phase: 'done', picks: saved };
    else if (held?.key === key && held.phase === 'thinking') search = { phase: 'thinking' };
    else if (held?.key === key && held.phase === 'failed') search = { phase: 'failed', failure: held.failure };
    else if (auto && ready) search = { phase: 'waiting' };
  }

  return {
    search,
    /** The student has a service and key set up. */
    ready,
    loaded: config.loaded,
    /** Asks now, for the search as it is. */
    ask: () => run(key),
  };
}

export type CampusAiSearchHook = ReturnType<typeof useCampusAiSearch>;
