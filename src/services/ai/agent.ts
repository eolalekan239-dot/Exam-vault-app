/**
 * ExamVault AI's agent loop: one student message in, Claude's answer out, with as many tool
 * rounds as it needs in between. The tools run here on the phone, on the phone's own data.
 *
 * The conversation is append-only. Earlier messages, the instructions and the tool list are
 * sent exactly as before on every request, so the prompt cache keeps working and Claude's
 * earlier reasoning stays valid. A turn that fails is dropped whole; nothing earlier changes.
 */
import type AnthropicSDK from '@anthropic-ai/sdk';
import type { BetaMessageStreamParams } from '@anthropic-ai/sdk/resources/beta/messages';

import { AI_MAX_TOKENS, AI_MODEL, SYSTEM_PROMPT } from '@/services/ai/prompt';
import { Anthropic } from '@/services/ai/sdk';
import { AI_TOOLS, runTool, toolStatus, type ToolEnv } from '@/services/ai/tools';
import type { AiAction, AiLink } from '@/services/ai/types';

export type MessageParam = AnthropicSDK.Beta.Messages.BetaMessageParam;
export type ContentBlockParam = AnthropicSDK.Beta.Messages.BetaContentBlockParam;
type Message = AnthropicSDK.Beta.Messages.BetaMessage;
type ToolUseBlock = AnthropicSDK.Beta.Messages.BetaToolUseBlock;
type ToolResultBlockParam = AnthropicSDK.Beta.Messages.BetaToolResultBlockParam;
export type StreamParams = BetaMessageStreamParams;

/** What a request needs from the SDK: `client.beta.messages.stream`, or a stand-in in tests. */
export type Streamer = (
  body: StreamParams,
  options: { signal: AbortSignal },
) => { on(event: 'text', listener: (delta: string) => void): unknown; finalMessage(): Promise<Message> };

/** A tool round's worth of requests is plenty for one question; more means something is stuck. */
const MAX_ROUNDS = 10;
/** Tool input that arrives as broken JSON is asked for again this many times. */
const MAX_JSON_RETRIES = 2;

/** The request: the same instructions and tools every time, cached, with Claude's adaptive thinking. */
export function requestFor(messages: MessageParam[]): StreamParams {
  return {
    model: AI_MODEL,
    max_tokens: AI_MAX_TOKENS,
    thinking: { type: 'adaptive' },
    output_config: { effort: 'medium' },
    // If the model declines a request, the API re-runs it on the recommended fallback model.
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    cache_control: { type: 'ephemeral' },
    system: [{ type: 'text', text: SYSTEM_PROMPT, cache_control: { type: 'ephemeral' } }],
    tools: AI_TOOLS,
    messages,
  };
}

export type TurnEvents = {
  /** More of the answer being written. */
  onText: (delta: string) => void;
  /** The text written in this round so far is void: the request is being made again. */
  onRetry: () => void;
  /** One model response is complete: later text starts a new bubble. */
  onRoundEnd: () => void;
  /** What the app is doing for Claude right now, or null when it's done. */
  onStatus: (status: string | null) => void;
  /** A tool changed something or offered a button. */
  onOutcome: (outcome: { action?: AiAction; link?: AiLink }) => void;
};

export type TurnFailure = 'refusal' | 'too-long' | 'limit' | 'aborted' | 'error';

export type TurnResult =
  /** `messages` is the whole conversation including this turn; `cut` when the answer hit the length limit. */
  | { ok: true; messages: MessageParam[]; cut?: boolean }
  | { ok: false; reason: TurnFailure; error?: unknown };

/**
 * A reply as it goes back into the conversation. When a fallback model took over partway
 * through, the declined model's thinking and tool calls from before the last switch point are
 * left out (and those tool calls are never run), as the API asks. Its text stays, and so do the
 * switch points. The app uses no server tools, so there are no server tool calls to keep.
 */
export function replyContent(content: Message['content']): Message['content'] {
  const boundary = content.map((block) => block.type).lastIndexOf('fallback');
  if (boundary < 0) return content;
  return content.filter((block, index) => index >= boundary || block.type === 'text' || block.type === 'fallback');
}

function isToolJsonError(error: unknown) {
  return error instanceof Anthropic.AnthropicError && !(error instanceof Anthropic.APIError) && /tool parameter JSON/i.test(error.message);
}

/** One request, streamed. Broken tool JSON is retried; API errors (auth, limits, network) are not caught here. */
async function request(stream: Streamer, messages: MessageParam[], signal: AbortSignal, events: TurnEvents): Promise<Message> {
  for (let attempt = 0; ; attempt++) {
    const response = stream(requestFor(messages), { signal });
    response.on('text', (delta) => events.onText(delta));
    try {
      return await response.finalMessage();
    } catch (error) {
      if (!isToolJsonError(error) || attempt >= MAX_JSON_RETRIES || signal.aborted) throw error;
      events.onRetry();
    }
  }
}

/**
 * Runs one turn: the student's message (with what's on their screen), the app's context
 * message, then Claude's answer and any tools it calls. On failure the caller keeps the
 * conversation it had before the turn.
 */
export async function runTurn(options: {
  stream: Streamer;
  history: MessageParam[];
  user: ContentBlockParam[];
  context: string;
  env: ToolEnv;
  events: TurnEvents;
  signal: AbortSignal;
}): Promise<TurnResult> {
  const { stream, env, events, signal } = options;
  // The context message follows the student's message: it carries the app's facts with system authority.
  const messages: MessageParam[] = [...options.history, { role: 'user', content: options.user }, { role: 'system', content: options.context }];
  try {
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const message = await request(stream, messages, signal, events);
      // A refusal can stop mid-sentence or mid-tool-call: never use its content.
      if (message.stop_reason === 'refusal') return { ok: false, reason: 'refusal' };
      const content = replyContent(message.content);
      const toolUses = content.filter((block): block is ToolUseBlock => block.type === 'tool_use');
      if (message.stop_reason === 'max_tokens') {
        // A tool call cut off by the length limit may look complete but isn't: don't run it.
        if (toolUses.length) return { ok: false, reason: 'too-long' };
        messages.push({ role: 'assistant', content });
        events.onRoundEnd();
        return { ok: true, messages, cut: true };
      }
      messages.push({ role: 'assistant', content });
      events.onRoundEnd();
      if (message.stop_reason === 'pause_turn') continue;
      if (message.stop_reason !== 'tool_use' || !toolUses.length) return { ok: true, messages };

      // Every result goes back in one message, in the order Claude asked.
      const results: ToolResultBlockParam[] = [];
      for (const use of toolUses) {
        if (signal.aborted) return { ok: false, reason: 'aborted' };
        events.onStatus(toolStatus(use.name, use.input));
        const outcome = await runTool(use.name, use.input, env);
        if (outcome.action || outcome.link) events.onOutcome({ action: outcome.action, link: outcome.link });
        results.push({ type: 'tool_result', tool_use_id: use.id, content: outcome.content, ...(outcome.isError ? { is_error: true } : null) });
      }
      events.onStatus(null);
      messages.push({ role: 'user', content: results });
    }
    return { ok: false, reason: 'limit' };
  } catch (error) {
    events.onStatus(null);
    if (signal.aborted || error instanceof Anthropic.APIUserAbortError) return { ok: false, reason: 'aborted' };
    return { ok: false, reason: 'error', error };
  }
}

/** What went wrong, in words for the student, and whether their key is the problem. */
export function describeFailure(reason: TurnFailure, error?: unknown): { text: string; keyProblem?: boolean } {
  switch (reason) {
    case 'refusal':
      return { text: "ExamVault AI can't help with that request. Try asking another way, or about something else." };
    case 'too-long':
      return { text: 'That was too much to do in one go. Ask for a smaller part, like fewer questions at a time.' };
    case 'limit':
      return { text: "That took too many steps, so ExamVault AI stopped. Try a simpler request. Anything it already changed shows above." };
    case 'aborted':
      return { text: 'Stopped.' };
    case 'error':
      break;
  }
  if (error instanceof Anthropic.AuthenticationError) return { text: "Your Claude API key didn't work. Check it, or add a new one.", keyProblem: true };
  if (error instanceof Anthropic.PermissionDeniedError) return { text: "Your Claude API key can't use this model. Check your Anthropic account.", keyProblem: true };
  if (error instanceof Anthropic.PaymentRequiredError) return { text: 'Your Anthropic account is out of credit. Add credit in the Claude Console, then try again.', keyProblem: true };
  if (error instanceof Anthropic.RateLimitError) return { text: 'Too many requests on your key just now. Wait a minute and try again.' };
  if (error instanceof Anthropic.InternalServerError) return { text: 'Claude is busy right now. Try again in a moment.' };
  if (error instanceof Anthropic.APIConnectionError) return { text: "Can't reach Claude. Check your internet connection and try again." };
  if (error instanceof Anthropic.BadRequestError) {
    const detail = /credit balance/i.test(error.message) ? 'Your Anthropic account is out of credit. Add credit in the Claude Console.' : `Claude couldn't take that request: ${error.message.slice(0, 160)}`;
    return { text: detail, keyProblem: /credit balance/i.test(error.message) };
  }
  return { text: 'Something went wrong. Try again.' };
}
