/**
 * Notebook jobs that take a while: a study action (breakdown, key points, quiz, ask) and AI
 * reading a photo, a video or a scanned PDF. They run outside any screen, so a student can leave
 * and come back: the result is saved in the notebook when it's done either way.
 */
import { useSyncExternalStore } from 'react';

import { describeFailure } from '@/services/ai/agent';
import { ProviderError, type FailureText } from '@/services/ai/errors';
import { aiFetch } from '@/services/ai/http';
import { makeGenerator, type Setup } from '@/services/ai/llm';
import { modelLabel } from '@/services/ai/providers';
import { runTool } from '@/services/ai/tools';
import {
  actionPrompt,
  buildMaterial,
  materialBudget,
  NOTEBOOK_SYSTEM,
  OUTPUT_KIND,
  parseQuiz,
  QUIZ_SCHEMA,
  QUIZ_SIZE,
  quizText,
  type NotebookAction,
  type SourceText,
} from '@/services/notebook/actions';
import { readSourceWithAi } from '@/services/notebook/add';
import { saveOutput, titleFrom } from '@/services/notebook/outputs';
import { loadText } from '@/services/notebook/storage';
import type { VideoStep } from '@/services/notebook/video';
import { makeId, type StoreAction } from '@/store/app-store';
import type { AppData, NotebookSource } from '@/store/types';

type Dispatch = (action: StoreAction) => void;

export type RunState = {
  id: string;
  action: NotebookAction;
  /** The notebook its sources are in, when they're all in one. */
  notebookId?: string;
  sourceIds: string[];
  sourceTitles: string[];
  question?: string;
  phase: 'running' | 'done' | 'failed';
  /** The write-up so far, as it streams in. */
  text: string;
  /** For a quiz: how much has been written (it arrives as data, not text to show). */
  written: number;
  /** A line about the model, like another one answering because the chosen one reached its limit. */
  notice?: string;
  /** Long sources were cut to fit. */
  cut?: boolean;
  /** The write-up stopped at the length limit. */
  short?: boolean;
  failure?: FailureText;
  outputId?: string;
  packId?: string;
  questions?: number;
  model?: string;
  startedAt: number;
};

/** AI reading a source: for a long video, its upload (`progress`, 0 to 1) and Google getting it ready come first. */
export type ReadState = { sourceId: string; phase: 'running' | 'failed'; chars: number; step?: VideoStep; progress?: number; failure?: FailureText };

const runs = new Map<string, RunState>();
const reads = new Map<string, ReadState>();
const controllers = new Map<string, AbortController>();
/** Reads under way, to wait for (like a photo attached in the chat, before the message goes). */
const reading = new Map<string, Promise<void>>();
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | null = null;
// What screens read: replaced (never changed in place) whenever something changes.
let readSnapshot: ReadonlyMap<string, ReadState> = new Map();
let activeSnapshot: RunState[] = [];

function notify() {
  listeners.forEach((l) => l());
}

function emit(now = false) {
  readSnapshot = new Map(reads);
  activeSnapshot = [...runs.values()].filter((r) => r.phase === 'running').sort((a, b) => b.startedAt - a.startedAt);
  if (now) {
    if (timer) clearTimeout(timer);
    timer = null;
    notify();
    return;
  }
  // Streaming text arrives in many small pieces: screens update a few times a second.
  if (timer) return;
  timer = setTimeout(() => {
    timer = null;
    notify();
  }, 90);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function patchRun(id: string, patch: Partial<RunState>, now = true) {
  const run = runs.get(id);
  if (!run) return;
  runs.set(id, { ...run, ...patch });
  emit(now);
}

/** A run's state, kept up to date. */
export function useRun(id: string | undefined): RunState | undefined {
  const snapshot = () => (id ? runs.get(id) : undefined);
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

/** A run's state now, outside React. */
export function getRun(id: string): RunState | undefined {
  return runs.get(id);
}

const getReads = () => readSnapshot;
const getActive = () => activeSnapshot;

/** Every AI read under way or failed, by source id. */
export function useReads(): ReadonlyMap<string, ReadState> {
  return useSyncExternalStore(subscribe, getReads, getReads);
}

/** Runs not yet done, newest first (to show on the notebook). */
export function useActiveRuns(): RunState[] {
  return useSyncExternalStore(subscribe, getActive, getActive);
}

export function stopRun(id: string) {
  controllers.get(id)?.abort();
}

export function stopRead(sourceId: string) {
  controllers.get(`read:${sourceId}`)?.abort();
}

function sourceLine(titles: string[]) {
  return titles.length > 1 ? `${titles[0]} + ${titles.length - 1} more` : (titles[0] ?? 'your sources');
}

function outputTitle(action: NotebookAction, titles: string[], question?: string) {
  if (action === 'ask') return titleFrom(question ?? 'Question');
  if (action === 'breakdown') return `Topic breakdown: ${sourceLine(titles)}`;
  return `Exam key points: ${sourceLine(titles)}`;
}

function failureOf(error: unknown): FailureText {
  if (error instanceof ProviderError) return describeFailure('error', error);
  return { text: "Couldn't reach the AI service. Check your connection and try again." };
}

/**
 * Starts a study action on the given (readable) sources and returns its id. The write-up is
 * saved in the notebook when it's done; a quiz is also saved as a practice pack.
 */
export function startRun(input: {
  action: NotebookAction;
  sources: NotebookSource[];
  question?: string;
  setup: Setup;
  data: () => AppData;
  dispatch: Dispatch;
}): string {
  const id = makeId();
  const controller = new AbortController();
  controllers.set(id, controller);
  const sources = input.sources.filter((s) => s.status === 'ready');
  const notebookId = sources[0]?.notebookId;
  const run: RunState = {
    id,
    action: input.action,
    ...(notebookId && sources.every((s) => s.notebookId === notebookId) ? { notebookId } : null),
    sourceIds: sources.map((s) => s.id),
    sourceTitles: sources.map((s) => s.title),
    ...(input.question ? { question: input.question.trim() } : null),
    phase: 'running',
    text: '',
    written: 0,
    startedAt: Date.now(),
  };
  runs.set(id, run);
  emit(true);
  void execute(run, sources, input, controller.signal).finally(() => controllers.delete(id));
  return id;
}

async function execute(
  run: RunState,
  sources: NotebookSource[],
  input: { action: NotebookAction; setup: Setup; data: () => AppData; dispatch: Dispatch },
  signal: AbortSignal,
) {
  const { action, setup, dispatch } = input;
  try {
    const texts: SourceText[] = [];
    for (const source of sources) {
      const text = await loadText('source', source.id);
      if (text) texts.push({ source, text });
    }
    if (!texts.length) {
      patchRun(run.id, { phase: 'failed', failure: { text: "The ticked sources' text isn't on this phone any more. Add them again." } });
      return;
    }
    const { material, cut } = buildMaterial(texts, materialBudget(setup), action === 'ask' ? run.question : undefined);
    if (cut) patchRun(run.id, { cut });
    const generator = makeGenerator(setup, aiFetch);
    const titles = texts.map((t) => t.source.title);
    let streamed = '';
    const reply = await generator.generate({
      system: NOTEBOOK_SYSTEM,
      turns: [{ role: 'user', text: actionPrompt(action, { question: run.question, count: QUIZ_SIZE, titles }), material }],
      ...(action === 'quiz' ? { json: QUIZ_SCHEMA as unknown as Record<string, unknown> } : null),
      maxOutputTokens: 16_384,
      signal,
      onText: (delta) => {
        streamed += delta;
        if (action === 'quiz') patchRun(run.id, { written: streamed.length }, false);
        else patchRun(run.id, { text: streamed }, false);
      },
      onReset: () => {
        streamed = '';
        patchRun(run.id, { text: '', written: 0 });
      },
      onNotice: (notice) => patchRun(run.id, { notice }),
    });
    const model = modelLabel(reply.provider, reply.model);
    if (reply.finish === 'blocked') {
      patchRun(run.id, { phase: 'failed', model, failure: { text: 'The AI service declined to write this. Try other sources, or ask another way.' } });
      return;
    }
    const sourceIds = texts.map((t) => t.source.id);
    if (action === 'quiz') {
      const quiz = parseQuiz(reply.text);
      if (!quiz) {
        patchRun(run.id, {
          phase: 'failed',
          model,
          failure: {
            text:
              reply.finish === 'length'
                ? 'The quiz was cut short before it was finished. Tick fewer sources and try again.'
                : "The questions didn't come back in a form the app can read. Try again.",
          },
        });
        return;
      }
      const made = await runTool('create_practice_pack', quiz, { data: input.data, dispatch, makeId, now: () => new Date() });
      let packId: string | undefined;
      try {
        packId = (JSON.parse(made.content) as { pack_id?: string }).pack_id;
      } catch {
        packId = undefined;
      }
      if (made.isError || !packId) {
        patchRun(run.id, { phase: 'failed', model, failure: { text: "The questions couldn't be saved as a practice pack. Try again." } });
        return;
      }
      const text = quizText(quiz);
      const output = await saveOutput({ kind: 'quiz', title: quiz.title, text, sourceIds, sourceTitles: titles, packId, model, notebookId: run.notebookId }, dispatch);
      patchRun(run.id, { phase: 'done', text, model, outputId: output.id, packId, questions: quiz.questions.length });
      return;
    }
    const text = reply.text.trim();
    if (!text) {
      patchRun(run.id, { phase: 'failed', model, failure: { text: 'No answer came back. Try again.' } });
      return;
    }
    const output = await saveOutput(
      {
        kind: OUTPUT_KIND[action],
        title: outputTitle(action, titles, run.question),
        text,
        sourceIds,
        sourceTitles: titles,
        question: run.question,
        model,
        notebookId: run.notebookId,
      },
      dispatch,
    );
    patchRun(run.id, { phase: 'done', text, model, outputId: output.id, short: reply.finish === 'length' });
  } catch (error) {
    patchRun(run.id, { phase: 'failed', failure: signal.aborted ? { text: 'Stopped. Nothing was saved.' } : failureOf(error) });
  }
}

/** Starts Gemini reading a kept photo, video or scanned PDF; the source gets its text when done. */
export function startRead(source: NotebookSource, setup: Setup, dispatch: Dispatch) {
  const key = `read:${source.id}`;
  if (controllers.has(key)) return;
  const controller = new AbortController();
  controllers.set(key, controller);
  let state: ReadState = { sourceId: source.id, phase: 'running', chars: 0 };
  const update = (patch: Partial<ReadState>, now = false) => {
    state = { ...state, ...patch };
    reads.set(source.id, state);
    emit(now);
  };
  update({}, true);
  const done = readSourceWithAi(source, setup, {
    dispatch,
    signal: controller.signal,
    onText: (chars) => update({ chars, step: source.format === 'video' ? 'writing' : undefined }),
    onStep: (step, progress) => update({ step, progress }, step !== 'uploading'),
  })
    .then((result) => {
      if (result.ok) reads.delete(source.id);
      else reads.set(source.id, { sourceId: source.id, phase: 'failed', chars: 0, failure: { text: result.text, fix: result.fix } });
    })
    .catch(() => {
      reads.set(source.id, { sourceId: source.id, phase: 'failed', chars: 0, failure: { text: 'Something went wrong. Try again.' } });
    })
    .finally(() => {
      controllers.delete(key);
      reading.delete(source.id);
      emit(true);
    });
  reading.set(source.id, done);
}

/** Waits until AI has finished reading these sources (those being read; the rest at once). */
export async function whenRead(sourceIds: string[]) {
  await Promise.all(sourceIds.map((id) => reading.get(id)).filter(Boolean));
}

/** Whether AI is reading a source now. */
export function isReading(sourceId: string) {
  return reading.has(sourceId);
}

/** Forgets a failed read, so the source shows its "Read with AI" button again. */
export function clearRead(sourceId: string) {
  if (reads.get(sourceId)?.phase === 'failed') {
    reads.delete(sourceId);
    emit(true);
  }
}
