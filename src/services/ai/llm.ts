/**
 * One way to ask either provider: the student's chosen service and model, with the retries
 * each needs. On Gemini, when a free model reaches its limit (or is withdrawn), the next free
 * model answers instead, and the student is told.
 */
import { ProviderError, type ErrorKind } from '@/services/ai/errors';
import { geminiContents, geminiGenerate, listGeminiModels, type Finish } from '@/services/ai/gemini';
import { checkPollinationsKey, listPollinationsModels, openAiMessages, pollinationsGenerate } from '@/services/ai/pollinations';
import { GEMINI_FREE_MODELS, modelLabel, PROVIDERS, takesThinkingLevel, type ModelOption, type ProviderId } from '@/services/ai/providers';
import { pause, type FetchLike } from '@/services/ai/sse';
import type { ChatTurn, InlineFile, ToolCall, ToolSpec } from '@/services/ai/transcript';

export type { Finish };

export type Reply = { text: string; calls: ToolCall[]; finish: Finish; detail?: string; provider: ProviderId; model: string; parts?: unknown[] };

export type GenerateOptions = {
  system: string;
  turns: ChatTurn[];
  tools?: ToolSpec[];
  /** A JSON schema the answer must follow. */
  json?: Record<string, unknown>;
  /** Files for Gemini to read with the latest message. */
  files?: InlineFile[];
  /** Read the files at Gemini's low media resolution (a long video). */
  lowMedia?: boolean;
  maxOutputTokens?: number;
  signal: AbortSignal;
  onText?: (delta: string) => void;
  /** The text streamed so far is void: the request is being made again. */
  onReset?: () => void;
  /** A line for the student, like another model answering because theirs reached its limit. */
  onNotice?: (text: string) => void;
};

/** The student's choice: service, model, key, and whether the model can use the app's tools. */
export type Setup = { provider: ProviderId; model: string; key: string; tools: boolean };

export type Generator = Setup & { generate(options: GenerateOptions): Promise<Reply> };

export const DEFAULT_MAX_TOKENS = 16_384;

/** Models that reached a limit lately, why, and until when (ms) to leave them be. */
const resting = new Map<string, { until: number; kind: ErrorKind; daily?: boolean }>();

/** Free Gemini limits reset at midnight Pacific time: 07:00 or 08:00 UTC. */
function nextDailyReset(now: number) {
  const reset = new Date(now);
  reset.setUTCHours(7, 5, 0, 0);
  if (reset.getTime() <= now) reset.setUTCDate(reset.getUTCDate() + 1);
  return reset.getTime();
}

function restFor(error: ProviderError, now: number) {
  if (error.kind === 'quota') return error.daily ? nextDailyReset(now) : now + Math.max(error.retryAfter ?? 60, 30) * 1000;
  if (error.kind === 'model') return now + 6 * 3600_000;
  return now + 60_000;
}

function whyResting(model: string) {
  const rest = resting.get(model);
  if (rest?.kind === 'quota') return rest.daily ? "has used today's free requests" : 'reached its limit for now';
  if (rest?.kind === 'model') return "isn't available on your key";
  return 'was busy';
}

/** The Gemini models to try, the student's first, leaving out those resting. */
export function geminiChain(chosen: string, now: number) {
  const order = [chosen, ...GEMINI_FREE_MODELS.filter((m) => m !== chosen)];
  const awake = order.filter((m) => (resting.get(m)?.until ?? 0) <= now);
  return awake.length ? awake : [chosen];
}

/** Forgets which models reached a limit (for tests, and when the student changes key). */
export function wakeModels() {
  resting.clear();
}

export function makeGenerator(setup: Setup, fetchImpl: FetchLike, clock: () => number = Date.now): Generator {
  const viaGemini = async (options: GenerateOptions): Promise<Reply> => {
    let lastError: unknown;
    for (const model of geminiChain(setup.model, clock())) {
      let thinking = takesThinkingLevel(model);
      let allText = false;
      for (let attempt = 0; attempt < 5; attempt++) {
        try {
          const raw = await geminiGenerate({
            fetch: fetchImpl,
            key: setup.key,
            model,
            system: options.system,
            contents: geminiContents(options.turns, model, { allText, files: options.files }),
            tools: setup.tools ? options.tools : undefined,
            json: options.json,
            maxOutputTokens: options.maxOutputTokens ?? DEFAULT_MAX_TOKENS,
            thinking,
            lowMedia: options.lowMedia,
            signal: options.signal,
            onText: options.onText,
          });
          if (model !== setup.model) {
            options.onNotice?.(`${modelLabel('gemini', setup.model)} ${whyResting(setup.model)}, so ${modelLabel('gemini', model)} answered.`);
          }
          return { ...raw, provider: 'gemini', model };
        } catch (error) {
          if (!(error instanceof ProviderError) || options.signal.aborted) throw error;
          options.onReset?.();
          if (error.kind === 'thinking' && thinking) {
            thinking = false;
            continue;
          }
          if (error.kind === 'signature' && !allText) {
            allText = true;
            continue;
          }
          if (error.kind === 'busy' && attempt === 0) {
            await pause(1500, options.signal);
            continue;
          }
          if (error.kind === 'quota' && !error.daily && (error.retryAfter ?? 99) <= 10 && attempt < 2) {
            await pause((error.retryAfter ?? 1) * 1000 + 250, options.signal);
            continue;
          }
          if (error.kind === 'quota' || error.kind === 'model' || error.kind === 'busy') {
            resting.set(model, { until: restFor(error, clock()), kind: error.kind, daily: error.daily });
            lastError = error;
            break;
          }
          throw error;
        }
      }
      if (options.signal.aborted) break;
    }
    throw lastError ?? new ProviderError('gemini', 'busy', 'No answer came back.');
  };

  const viaPollinations = async (options: GenerateOptions): Promise<Reply> => {
    for (let attempt = 0; ; attempt++) {
      try {
        const raw = await pollinationsGenerate({
          fetch: fetchImpl,
          key: setup.key,
          model: setup.model,
          messages: openAiMessages(options.system, options.turns, setup.tools),
          tools: setup.tools ? options.tools : undefined,
          json: options.json,
          signal: options.signal,
          onText: options.onText,
        });
        return { ...raw, provider: 'pollinations', model: setup.model };
      } catch (error) {
        if (!(error instanceof ProviderError) || options.signal.aborted) throw error;
        options.onReset?.();
        if (error.kind === 'busy' && attempt < 2) {
          await pause(1500 * (attempt + 1), options.signal);
          continue;
        }
        if (error.kind === 'quota' && (error.retryAfter ?? 99) <= 10 && attempt < 2) {
          await pause((error.retryAfter ?? 1) * 1000 + 250, options.signal);
          continue;
        }
        throw error;
      }
    }
  };

  return { ...setup, generate: setup.provider === 'gemini' ? viaGemini : viaPollinations };
}

export type KeyCheck = { status: 'ok' } | { status: 'invalid' | 'offline' | 'error'; error: ProviderError };

/** Checks a key with its provider without using any of its free requests or credit. */
export async function checkKey(provider: ProviderId, key: string, fetchImpl: FetchLike): Promise<KeyCheck> {
  if (provider === 'gemini') {
    try {
      await listGeminiModels(fetchImpl, key);
      return { status: 'ok' };
    } catch (error) {
      const failure = error instanceof ProviderError ? error : new ProviderError('gemini', 'offline', 'Network error');
      return { status: failure.kind === 'key' ? 'invalid' : failure.kind === 'offline' ? 'offline' : 'error', error: failure };
    }
  }
  const result = await checkPollinationsKey(fetchImpl, key);
  if (result.ok) return { status: 'ok' };
  return { status: result.error.kind === 'key' ? 'invalid' : result.error.kind === 'offline' ? 'offline' : 'error', error: result.error };
}

/** Every model the provider offers for chat. Gemini needs the key to list them. */
export async function listModels(provider: ProviderId, key: string | null, fetchImpl: FetchLike): Promise<ModelOption[]> {
  if (provider === 'gemini') {
    if (!key) return PROVIDERS.gemini.models;
    return listGeminiModels(fetchImpl, key);
  }
  return listPollinationsModels(fetchImpl);
}
