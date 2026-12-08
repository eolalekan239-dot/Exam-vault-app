/**
 * Pollinations' OpenAI-compatible chat API, streamed, on the student's own secret key.
 * https://gen.pollinations.ai
 */
import { pollinationsError, ProviderError } from '@/services/ai/errors';
import type { Finish, RawReply } from '@/services/ai/gemini';
import { modelLabel, type ModelOption } from '@/services/ai/providers';
import { readEvents, type FetchLike } from '@/services/ai/sse';
import { modelAsText, resultsAsText, userText, type ChatTurn, type ToolCall, type ToolSpec } from '@/services/ai/transcript';

export const POLLINATIONS_BASE = 'https://gen.pollinations.ai';
export const POLLINATIONS_CHAT = `${POLLINATIONS_BASE}/v1/chat/completions`;

type ApiToolCall = { id: string; type: 'function'; function: { name: string; arguments: string } };

export type OpenAiMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: ApiToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string };

/**
 * The conversation as chat messages. Tool calls go back as they were, whichever model made
 * them; for a model that can't use tools they are told as text instead.
 */
export function openAiMessages(system: string, turns: ChatTurn[], tools: boolean): OpenAiMessage[] {
  const out: OpenAiMessage[] = [{ role: 'system', content: system }];
  for (const turn of turns) {
    if (turn.role === 'user') out.push({ role: 'user', content: userText(turn) });
    else if (turn.role === 'model') {
      if (!tools && turn.calls?.length) out.push({ role: 'assistant', content: modelAsText(turn) });
      else if (turn.calls?.length) {
        out.push({
          role: 'assistant',
          content: turn.text || null,
          tool_calls: turn.calls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } })),
        });
      } else out.push({ role: 'assistant', content: turn.text || '(No reply.)' });
    } else if (!tools) out.push({ role: 'user', content: resultsAsText(turn) });
    else for (const r of turn.results) out.push({ role: 'tool', tool_call_id: r.id, content: r.isError ? `Error: ${r.content}` : r.content });
  }
  return out;
}

type Delta = { content?: string | null; tool_calls?: { index?: number; id?: string; function?: { name?: string; arguments?: string } }[] };
type Choice = { delta?: Delta; message?: Delta; finish_reason?: string | null };

/** One streamed request. Errors come back as ProviderError; a stopped request as the fetch's own AbortError. */
export async function pollinationsGenerate(options: {
  fetch: FetchLike;
  key: string;
  model: string;
  messages: OpenAiMessage[];
  tools?: ToolSpec[];
  json?: Record<string, unknown>;
  signal: AbortSignal;
  onText?: (delta: string) => void;
}): Promise<RawReply> {
  const body = {
    model: options.model,
    messages: options.messages,
    stream: true,
    ...(options.tools?.length
      ? { tools: options.tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.parameters } })), tool_choice: 'auto' }
      : null),
    ...(options.json ? { response_format: { type: 'json_schema', json_schema: { name: 'answer', schema: options.json } } } : null),
  };
  let response: Response;
  try {
    response = await options.fetch(POLLINATIONS_CHAT, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'text/event-stream', authorization: `Bearer ${options.key}` },
      body: JSON.stringify(body),
      signal: options.signal,
    });
  } catch (error) {
    if (options.signal.aborted) throw error;
    throw new ProviderError('pollinations', 'offline', error instanceof Error ? error.message : 'Network error');
  }
  if (!response.ok) throw pollinationsError(response.status, await response.text().catch(() => ''), response.headers.get('retry-after'));

  let text = '';
  let finishReason = '';
  const pending: { id: string; name: string; args: string }[] = [];
  const take = (choice: Choice | undefined) => {
    if (!choice) return;
    const delta = choice.delta ?? choice.message;
    if (typeof delta?.content === 'string' && delta.content) {
      text += delta.content;
      options.onText?.(delta.content);
    }
    for (const call of delta?.tool_calls ?? []) {
      const index = call.index ?? pending.length;
      pending[index] ??= { id: '', name: '', args: '' };
      if (call.id) pending[index].id = call.id;
      if (call.function?.name) pending[index].name += call.function.name;
      if (call.function?.arguments) pending[index].args += call.function.arguments;
    }
    if (choice.finish_reason) finishReason = choice.finish_reason;
  };

  try {
    if (!(response.headers.get('content-type') ?? '').includes('event-stream')) {
      // Some models answer in one piece.
      const raw = await response.text();
      const json = JSON.parse(raw) as { choices?: Choice[]; error?: unknown };
      if (json.error) throw pollinationsError(500, raw);
      take(json.choices?.[0]);
    } else {
      await readEvents(response, (data) => {
        if (data.trim() === '[DONE]') return;
        let chunk: { choices?: Choice[]; error?: { code?: number | string; status?: number } };
        try {
          chunk = JSON.parse(data);
        } catch {
          return;
        }
        if (chunk.error) throw pollinationsError(typeof chunk.error.status === 'number' ? chunk.error.status : 500, data);
        take(chunk.choices?.[0]);
      });
    }
  } catch (error) {
    if (options.signal.aborted || error instanceof ProviderError) throw error;
    throw new ProviderError('pollinations', 'busy', 'The answer stopped arriving.');
  }

  const calls: ToolCall[] = [];
  let broken = false;
  pending.forEach((call, i) => {
    if (!call?.name) return;
    try {
      const args: unknown = call.args.trim() ? JSON.parse(call.args) : {};
      calls.push({ id: call.id || `call-${Date.now().toString(36)}-${i}`, name: call.name, args: args && typeof args === 'object' && !Array.isArray(args) ? (args as Record<string, unknown>) : {} });
    } catch {
      broken = true;
    }
  });
  const finish: Finish = finishReason === 'length' ? 'length' : finishReason === 'content_filter' ? 'blocked' : broken ? 'malformed' : 'stop';
  return { text, calls: finish === 'malformed' ? [] : calls, finish, ...(finish === 'blocked' ? { detail: finishReason } : null) };
}

type ApiModel = { id?: string; category?: string; tools?: boolean; paid_only?: boolean; output_modalities?: string[] };

/** Pollinations' text models, those the free daily pollen covers first. Needs no key. */
export async function listPollinationsModels(fetchImpl: FetchLike, signal?: AbortSignal): Promise<ModelOption[]> {
  let response: Response;
  try {
    response = await fetchImpl(`${POLLINATIONS_BASE}/v1/models`, { method: 'GET', signal });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new ProviderError('pollinations', 'offline', error instanceof Error ? error.message : 'Network error');
  }
  if (!response.ok) throw pollinationsError(response.status, await response.text().catch(() => ''));
  const json = (await response.json()) as { data?: ApiModel[] };
  return (json.data ?? [])
    .filter((m): m is ApiModel & { id: string } => !!m.id && (m.category ?? 'text') === 'text')
    .map((m) => ({ id: m.id, label: modelLabel('pollinations', m.id), tools: m.tools !== false, paid: !!m.paid_only }))
    .sort((a, b) => Number(!!a.paid) - Number(!!b.paid) || a.id.localeCompare(b.id));
}

/** Checks a secret key with Pollinations without spending any pollen. */
export async function checkPollinationsKey(fetchImpl: FetchLike, key: string, signal?: AbortSignal): Promise<{ ok: true } | { ok: false; error: ProviderError }> {
  let response: Response;
  try {
    response = await fetchImpl(`${POLLINATIONS_BASE}/account/key`, { method: 'GET', headers: { authorization: `Bearer ${key}` }, signal });
  } catch (error) {
    return { ok: false, error: new ProviderError('pollinations', 'offline', error instanceof Error ? error.message : 'Network error') };
  }
  if (response.ok) return { ok: true };
  return { ok: false, error: pollinationsError(response.status, await response.text().catch(() => '')) };
}

