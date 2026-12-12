import { useEffect, useRef, useState } from 'react';

import { describeProviderError, ProviderError, type FailureText } from '@/services/ai/errors';
import { aiFetch } from '@/services/ai/http';
import { makeGenerator } from '@/services/ai/llm';
import { modelLabel } from '@/services/ai/providers';
import { activeSetup, useAiConfig } from '@/services/ai/settings';

export type AiWriterState = {
  phase: 'idle' | 'running' | 'done' | 'failed';
  /** The answer so far while it streams, then the whole answer. */
  text: string;
  failure?: FailureText;
  /** A line from the service, like another model answering. */
  notice?: string;
  model?: string;
  /** The answer reached its length limit before it was finished. */
  cut?: boolean;
};

export type AiWriteInput = {
  system: string;
  prompt: string;
  /** What the answer is about: the student's draft, sources or answers, sent ahead of the prompt. */
  material?: string;
  /** A JSON schema the answer must follow. The text then arrives in one piece, not streamed. */
  json?: Record<string, unknown>;
  maxOutputTokens?: number;
};

const IDLE: AiWriterState = { phase: 'idle', text: '' };

/**
 * One AI answer at a time for a workspace tool (a concept note section, a course outline, an
 * examiner's question), on the student's chosen service (Gemini or Pollinations). The answer
 * streams into `text`; `write` resolves with the whole answer, or null if it failed or was stopped.
 */
export function useAiWriter() {
  const config = useAiConfig();
  const setup = activeSetup(config);
  const [state, setState] = useState<AiWriterState>(IDLE);
  const controller = useRef<AbortController | null>(null);

  useEffect(() => () => controller.current?.abort(), []);

  async function write(input: AiWriteInput): Promise<string | null> {
    if (!setup) {
      setState({ phase: 'failed', text: '', failure: { text: 'Set up SchoolVault AI first: add a free Gemini key, or choose Pollinations.', fix: 'key' } });
      return null;
    }
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    setState({ phase: 'running', text: '' });
    let streamed = '';
    try {
      const reply = await makeGenerator(setup, aiFetch).generate({
        system: input.system,
        turns: [{ role: 'user', text: input.prompt, ...(input.material ? { material: input.material } : null) }],
        ...(input.json ? { json: input.json } : null),
        maxOutputTokens: input.maxOutputTokens ?? 8192,
        signal: current.signal,
        onText: (delta) => {
          streamed += delta;
          if (!input.json && controller.current === current) setState((s) => ({ ...s, text: streamed }));
        },
        onReset: () => {
          streamed = '';
          if (controller.current === current) setState((s) => ({ ...s, text: '' }));
        },
        onNotice: (notice) => {
          if (controller.current === current) setState((s) => ({ ...s, notice }));
        },
      });
      if (controller.current !== current) return null;
      const model = modelLabel(reply.provider, reply.model);
      if (reply.finish === 'blocked') {
        setState({ phase: 'failed', text: '', model, failure: { text: 'The AI service declined to write this. Change the wording and try again.' } });
        return null;
      }
      const text = reply.text.trim();
      if (!text) {
        setState({ phase: 'failed', text: '', model, failure: { text: 'No answer came back. Try again.' } });
        return null;
      }
      setState({ phase: 'done', text, model, cut: reply.finish === 'length' });
      return text;
    } catch (error) {
      if (controller.current !== current) return null;
      if (current.signal.aborted) {
        // Keep what was written before Stop, so it can still be copied.
        setState((s) => (s.text ? { ...s, phase: 'done', cut: true } : IDLE));
        return null;
      }
      setState({
        phase: 'failed',
        text: '',
        failure: error instanceof ProviderError ? describeProviderError(error) : { text: "Couldn't reach the AI service. Check your connection and try again." },
      });
      return null;
    }
  }

  return {
    ...state,
    /** The student has a service and key set up. */
    ready: !!setup,
    loaded: config.loaded,
    write,
    stop: () => controller.current?.abort(),
    reset: () => {
      controller.current?.abort();
      controller.current = null;
      setState(IDLE);
    },
  };
}

export type AiWriter = ReturnType<typeof useAiWriter>;
