/**
 * Google Gemini's generateContent API, streamed, on the student's own key.
 * https://ai.google.dev/api/generate-content
 */
import { googleError, ProviderError } from '@/services/ai/errors';
import { modelLabel, type ModelOption } from '@/services/ai/providers';
import { readEvents, type FetchLike } from '@/services/ai/sse';
import { modelAsText, resultsAsText, type ChatTurn, type InlineFile, type ToolCall, type ToolResult, type ToolSpec, type UserTurn } from '@/services/ai/transcript';

export const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta';

export type GeminiPart = {
  text?: string;
  thought?: boolean;
  thoughtSignature?: string;
  functionCall?: { name: string; args?: Record<string, unknown>; id?: string };
  functionResponse?: { name: string; id?: string; response: Record<string, unknown> };
  inlineData?: { mimeType: string; data: string };
  fileData?: { mimeType: string; fileUri: string };
};

export type GeminiContent = { role: 'user' | 'model'; parts: GeminiPart[] };

export type Finish = 'stop' | 'length' | 'blocked' | 'malformed';

/** One reply: its text, the tool calls in it, and Gemini's parts to send back later. */
export type RawReply = { text: string; calls: ToolCall[]; parts?: unknown[]; finish: Finish; detail?: string };

const BLOCKED = new Set(['SAFETY', 'RECITATION', 'PROHIBITED_CONTENT', 'SPII', 'BLOCKLIST', 'IMAGE_SAFETY', 'LANGUAGE']);
const MALFORMED = new Set(['MALFORMED_FUNCTION_CALL', 'UNEXPECTED_TOOL_CALL', 'TOO_MANY_TOOL_CALLS']);

const bare = (model: string) => model.replace(/^models\//, '');

function userParts(turn: UserTurn): GeminiPart[] {
  const parts: GeminiPart[] = [];
  if (turn.context) parts.push({ text: `<app_context>\n${turn.context}\n</app_context>` });
  if (turn.material) parts.push({ text: turn.material });
  parts.push({ text: turn.text });
  return parts;
}

/** A tool's result as Gemini wants it: a JSON object. */
function responseOf(result: ToolResult): Record<string, unknown> {
  if (result.isError) return { error: result.content };
  try {
    const value: unknown = JSON.parse(result.content);
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : { result: value };
  } catch {
    return { result: result.content };
  }
}

/**
 * The conversation as Gemini contents. Replies this model wrote go back exactly as they came
 * (with their thought signatures); replies from another model or service are told as text,
 * because tool calls can only go back to the model that made them. `allText` tells every reply
 * as text, for when Gemini won't take the conversation as it is.
 */
export function geminiContents(turns: ChatTurn[], model: string, options: { allText?: boolean; files?: InlineFile[] } = {}): GeminiContent[] {
  const out: GeminiContent[] = [];
  const add = (role: GeminiContent['role'], parts: GeminiPart[]) => {
    const last = out[out.length - 1];
    if (last && last.role === role) last.parts.push(...parts);
    else out.push({ role, parts: [...parts] });
  };
  let nativeCalls = false;
  turns.forEach((turn) => {
    if (turn.role === 'user') {
      nativeCalls = false;
      add('user', userParts(turn));
    } else if (turn.role === 'model') {
      const native = !options.allText && turn.provider === 'gemini' && bare(turn.model) === bare(model) && Array.isArray(turn.parts) && turn.parts.length > 0;
      nativeCalls = native;
      add('model', native ? (turn.parts as GeminiPart[]) : [{ text: modelAsText(turn) }]);
    } else if (nativeCalls) {
      add(
        'user',
        turn.results.map((r) => ({ functionResponse: { name: r.name, ...(r.madeUpId ? null : { id: r.id }), response: responseOf(r) } })),
      );
    } else {
      add('user', [{ text: resultsAsText(turn) }]);
    }
  });
  // Files go with the student's latest message, before its text.
  if (options.files?.length) {
    const last = [...out].reverse().find((c) => c.role === 'user');
    last?.parts.unshift(...options.files.map((file): GeminiPart => ('data' in file ? { inlineData: file } : { fileData: { mimeType: file.mimeType, fileUri: file.fileUri } })));
  }
  return out;
}

/** Gemini takes JSON Schema for tool input, without `additionalProperties`. */
function forGemini(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(forGemini);
  if (!schema || typeof schema !== 'object') return schema;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(schema)) {
    if (key === 'additionalProperties') continue;
    out[key] = forGemini(value);
  }
  return out;
}

export function geminiTools(tools: ToolSpec[]) {
  return [{ functionDeclarations: tools.map((t) => ({ name: t.name, description: t.description, parametersJsonSchema: forGemini(t.parameters) })) }];
}

let callCount = 0;

/** One streamed request. Errors come back as ProviderError; a stopped request as the fetch's own AbortError. */
export async function geminiGenerate(options: {
  fetch: FetchLike;
  key: string;
  model: string;
  system: string;
  contents: GeminiContent[];
  tools?: ToolSpec[];
  json?: Record<string, unknown>;
  maxOutputTokens: number;
  thinking: boolean;
  /** Reads pictures and video at low resolution: enough for speech, boards and slides, at a fraction of the tokens. */
  lowMedia?: boolean;
  signal: AbortSignal;
  onText?: (delta: string) => void;
}): Promise<RawReply> {
  const body = {
    systemInstruction: { parts: [{ text: options.system }] },
    contents: options.contents,
    ...(options.tools?.length ? { tools: geminiTools(options.tools) } : null),
    generationConfig: {
      maxOutputTokens: options.maxOutputTokens,
      ...(options.thinking ? { thinkingConfig: { thinkingLevel: 'MEDIUM' } } : null),
      ...(options.json ? { responseMimeType: 'application/json', responseJsonSchema: options.json } : null),
      ...(options.lowMedia ? { mediaResolution: 'MEDIA_RESOLUTION_LOW' } : null),
    },
  };
  let response: Response;
  try {
    response = await options.fetch(`${GEMINI_BASE}/models/${encodeURIComponent(bare(options.model))}:streamGenerateContent?alt=sse`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': options.key },
      body: JSON.stringify(body),
      signal: options.signal,
    });
  } catch (error) {
    if (options.signal.aborted) throw error;
    throw new ProviderError('gemini', 'offline', error instanceof Error ? error.message : 'Network error');
  }
  // A refused streaming request says so in a plain JSON body, whatever its content type.
  if (!response.ok) throw googleError(response.status, await response.text().catch(() => ''), response.headers.get('retry-after'));

  const parts: GeminiPart[] = [];
  let text = '';
  let finishReason = '';
  let blockReason = '';
  const add = (part: GeminiPart) => {
    const isText = typeof part.text === 'string' && !part.functionCall && !part.inlineData && !part.fileData && !part.thought;
    if (isText) {
      text += part.text;
      if (part.text) options.onText?.(part.text);
      const last = parts[parts.length - 1];
      // Streamed text comes in pieces: they're one part, unless a signature closed the last one.
      if (last && typeof last.text === 'string' && !last.thought && !last.thoughtSignature && !last.functionCall) {
        last.text += part.text ?? '';
        if (part.thoughtSignature) last.thoughtSignature = part.thoughtSignature;
        return;
      }
    }
    parts.push({ ...part });
  };
  try {
    await readEvents(response, (data) => {
      let chunk: {
        error?: { code?: number };
        promptFeedback?: { blockReason?: string };
        candidates?: { content?: { parts?: GeminiPart[] }; finishReason?: string }[];
      };
      try {
        chunk = JSON.parse(data);
      } catch {
        return;
      }
      if (chunk.error) throw googleError(chunk.error.code ?? 500, data);
      if (chunk.promptFeedback?.blockReason) blockReason = chunk.promptFeedback.blockReason;
      const candidate = chunk.candidates?.[0];
      if (!candidate) return;
      if (candidate.finishReason) finishReason = candidate.finishReason;
      for (const part of candidate.content?.parts ?? []) add(part);
    });
  } catch (error) {
    if (options.signal.aborted || error instanceof ProviderError) throw error;
    throw new ProviderError('gemini', 'busy', 'The answer stopped arriving.');
  }

  const calls: ToolCall[] = parts.flatMap((part) => {
    if (!part.functionCall) return [];
    callCount += 1;
    const given = part.functionCall.id;
    return [{ id: given || `call-${Date.now().toString(36)}-${callCount}`, ...(given ? null : { madeUpId: true }), name: part.functionCall.name, args: part.functionCall.args ?? {} }];
  });
  if (blockReason) return { text, calls: [], parts, finish: 'blocked', detail: blockReason };
  if (finishReason === 'MISSING_THOUGHT_SIGNATURE') throw new ProviderError('gemini', 'signature', 'Gemini needs the thought signatures of this conversation.');
  const finish: Finish = finishReason === 'MAX_TOKENS' ? 'length' : BLOCKED.has(finishReason) ? 'blocked' : MALFORMED.has(finishReason) ? 'malformed' : 'stop';
  return { text, calls, parts, finish, ...(finish === 'blocked' || finish === 'malformed' ? { detail: finishReason } : null) };
}

type ApiModel = { name?: string; displayName?: string; description?: string; supportedGenerationMethods?: string[] };

const NOT_FOR_CHAT = /embedding|imagen|image|tts|audio|live|aqa|veo|lyria|robotics|computer-use|native/i;

/** The Gemini models this key can chat with, newest names first. */
export async function listGeminiModels(fetchImpl: FetchLike, key: string, signal?: AbortSignal): Promise<ModelOption[]> {
  let response: Response;
  try {
    response = await fetchImpl(`${GEMINI_BASE}/models?pageSize=200`, { method: 'GET', headers: { 'x-goog-api-key': key }, signal });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new ProviderError('gemini', 'offline', error instanceof Error ? error.message : 'Network error');
  }
  if (!response.ok) throw googleError(response.status, await response.text().catch(() => ''));
  const json = (await response.json()) as { models?: ApiModel[] };
  return (json.models ?? [])
    .filter((m) => m.name?.startsWith('models/gemini') && m.supportedGenerationMethods?.includes('generateContent') && !NOT_FOR_CHAT.test(m.name))
    .map((m) => {
      const id = bare(m.name ?? '');
      return { id, label: m.displayName || modelLabel('gemini', id), tools: true };
    })
    .sort((a, b) => b.id.localeCompare(a.id, undefined, { numeric: true }));
}
