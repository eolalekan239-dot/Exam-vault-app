import type { ProviderId } from '@/services/ai/providers';

/**
 * A conversation in the app's own words, so it can be sent to either provider and moved
 * between them. Each provider's module turns it into that provider's request format.
 */

/** A tool the model can call: its name, what it does and a JSON schema for its input. */
export type ToolSpec = { name: string; description: string; parameters: Record<string, unknown> };

/** One tool call the model asked for. `madeUpId` marks an id the app made because the provider gave none. */
export type ToolCall = { id: string; name: string; args: Record<string, unknown>; madeUpId?: boolean };

export type ToolResult = { id: string; name: string; content: string; isError?: boolean; madeUpId?: boolean };

/**
 * A file sent with a request, for a provider that reads files (Gemini): its base64 `data`, or the
 * `fileUri` of one uploaded to Google's Files API (a long video). Never saved in a chat.
 */
export type InlineFile = { mimeType: string; data: string } | { mimeType: string; fileUri: string };

export type UserTurn = {
  role: 'user';
  /** The student's own words. */
  text: string;
  /** The <app_context> block: the time, the screen and the student, from the app. */
  context?: string;
  /** Material the student is looking at or chose: <on_screen> or <sources> blocks. */
  material?: string;
};

export type ModelTurn = {
  role: 'model';
  text: string;
  calls?: ToolCall[];
  provider: ProviderId;
  model: string;
  /**
   * Gemini's reply parts exactly as they came, with their thought signatures: Gemini needs them
   * back unchanged when the same model continues the conversation.
   */
  parts?: unknown[];
};

export type ToolTurn = { role: 'tool'; results: ToolResult[] };

export type ChatTurn = UserTurn | ModelTurn | ToolTurn;

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** The student's message as one text: the app's context, then the material, then their words. */
export function userText(turn: UserTurn) {
  return [turn.context ? `<app_context>\n${turn.context}\n</app_context>` : '', turn.material ?? '', turn.text].filter(Boolean).join('\n\n');
}

/** A reply from another model, told as text: tool calls can only go back to the model that made them. */
export function modelAsText(turn: ModelTurn) {
  const lines = [turn.text.trim()];
  for (const call of turn.calls ?? []) lines.push(`(Used the app's ${call.name} tool: ${clip(JSON.stringify(call.args), 400)})`);
  return lines.filter(Boolean).join('\n') || '(No reply.)';
}

/** Tool results for a reply told as text. */
export function resultsAsText(turn: ToolTurn) {
  return `(What the app's tools returned:\n${turn.results.map((r) => `- ${r.name}${r.isError ? ' (error)' : ''}: ${clip(r.content, 1500)}`).join('\n')})`;
}
