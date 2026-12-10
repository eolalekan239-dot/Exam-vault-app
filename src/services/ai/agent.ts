/**
 * SchoolVault AI's agent loop: one student message in, the model's answer out, with as many tool
 * rounds as it needs in between. The tools run here on the phone, on the phone's own data.
 *
 * The conversation only grows: earlier turns, the instructions and the tool list are sent the
 * same way on every request. A turn that fails is dropped whole; nothing earlier changes.
 */
import { describeProviderError, ProviderError, type FailureText } from '@/services/ai/errors';
import type { Generator } from '@/services/ai/llm';
import { AI_MAX_TOKENS, SYSTEM_PROMPT } from '@/services/ai/prompt';
import { AI_TOOLS, runTool, toolStatus, type ToolEnv } from '@/services/ai/tools';
import type { ChatTurn, ToolResult, UserTurn } from '@/services/ai/transcript';
import type { AiAction, AppChip } from '@/services/ai/types';

/** A tool round's worth of requests is plenty for one question; more means something is stuck. */
const MAX_ROUNDS = 10;
/** A reply with broken tool calls, or no reply at all, is asked for again this many times. */
const MAX_RETRIES = 2;

export type TurnEvents = {
  /** More of the answer being written. */
  onText: (delta: string) => void;
  /** The text written in this round so far is void: the request is being made again. */
  onRetry: () => void;
  /** One model response is complete: later text starts a new bubble. */
  onRoundEnd: () => void;
  /** What the app is doing for the model right now, or null when it's done. */
  onStatus: (status: string | null) => void;
  /**
   * A tool changed something (`action`, a card with Undo) or gave a chip that opens or starts
   * something in the app; `auto` when the student asked for it, so the app does it after the answer.
   */
  onOutcome: (outcome: { action?: AiAction; chip?: AppChip; auto?: boolean }) => void;
  /** A line from the app, like another model answering because the chosen one reached its limit. */
  onNotice?: (text: string) => void;
};

export type TurnFailure = 'refusal' | 'too-long' | 'limit' | 'empty' | 'aborted' | 'error';

export type TurnResult =
  /** `turns` is the whole conversation including this turn; `cut` when the answer hit the length limit. */
  | { ok: true; turns: ChatTurn[]; cut?: boolean; model: string }
  | { ok: false; reason: TurnFailure; error?: unknown };

/**
 * Runs one turn: the student's message (with the app's context and what's on their screen),
 * then the model's answer and any tools it calls. On failure the caller keeps the conversation
 * it had before the turn.
 */
export async function runTurn(options: {
  generator: Generator;
  history: ChatTurn[];
  user: UserTurn;
  env: ToolEnv;
  events: TurnEvents;
  signal: AbortSignal;
}): Promise<TurnResult> {
  const { generator, env, events, signal } = options;
  const turns: ChatTurn[] = [...options.history, options.user];
  let model = generator.model;
  try {
    for (let round = 0; round < MAX_ROUNDS; round++) {
      let reply;
      for (let attempt = 0; ; attempt++) {
        reply = await generator.generate({
          system: SYSTEM_PROMPT,
          turns,
          tools: AI_TOOLS,
          maxOutputTokens: AI_MAX_TOKENS,
          signal,
          onText: events.onText,
          onReset: events.onRetry,
          onNotice: events.onNotice,
        });
        const empty = reply.finish === 'stop' && !reply.text.trim() && !reply.calls.length;
        if ((reply.finish !== 'malformed' && !empty) || attempt >= MAX_RETRIES || signal.aborted) break;
        events.onRetry();
      }
      model = reply.model;
      // A blocked answer can stop mid-sentence or mid-tool-call: never use its content.
      if (reply.finish === 'blocked') return { ok: false, reason: 'refusal' };
      if (reply.finish === 'malformed') return { ok: false, reason: 'error', error: new ProviderError(reply.provider, 'busy', 'The model sent a broken tool call.') };
      if (!reply.text.trim() && !reply.calls.length) return { ok: false, reason: 'empty' };
      const turn: ChatTurn = { role: 'model', text: reply.text, provider: reply.provider, model: reply.model, ...(reply.calls.length ? { calls: reply.calls } : null), ...(reply.parts ? { parts: reply.parts } : null) };
      if (reply.finish === 'length') {
        // A tool call cut off by the length limit may look complete but isn't: don't run it.
        if (reply.calls.length) return { ok: false, reason: 'too-long' };
        turns.push(turn);
        events.onRoundEnd();
        return { ok: true, turns, cut: true, model };
      }
      turns.push(turn);
      events.onRoundEnd();
      if (!reply.calls.length) return { ok: true, turns, model };

      // Every result goes back together, in the order the model asked.
      const results: ToolResult[] = [];
      for (const call of reply.calls) {
        if (signal.aborted) return { ok: false, reason: 'aborted' };
        events.onStatus(toolStatus(call.name, call.args));
        const outcome = await runTool(call.name, call.args, env);
        if (outcome.action || outcome.chip) events.onOutcome({ action: outcome.action, chip: outcome.chip, auto: outcome.auto });
        results.push({ id: call.id, name: call.name, content: outcome.content, ...(outcome.isError ? { isError: true } : null), ...(call.madeUpId ? { madeUpId: true } : null) });
      }
      events.onStatus(null);
      turns.push({ role: 'tool', results });
    }
    return { ok: false, reason: 'limit' };
  } catch (error) {
    events.onStatus(null);
    if (signal.aborted) return { ok: false, reason: 'aborted' };
    return { ok: false, reason: 'error', error };
  }
}

/** What went wrong, in words for the student, and what fixes it. */
export function describeFailure(reason: TurnFailure, error?: unknown): FailureText {
  switch (reason) {
    case 'refusal':
      return { text: "SchoolVault AI can't help with that request. Try asking another way, or about something else." };
    case 'too-long':
      return { text: 'That was too much to do in one go. Ask for a smaller part, like fewer questions at a time.' };
    case 'limit':
      return { text: 'That took too many steps, so SchoolVault AI stopped. Try a simpler request. Anything it already changed shows above.' };
    case 'empty':
      return { text: 'No answer came back. Try again, or ask another way.' };
    case 'aborted':
      return { text: 'Stopped.' };
    case 'error':
      break;
  }
  if (error instanceof ProviderError) return describeProviderError(error);
  return { text: 'Something went wrong. Try again.' };
}
