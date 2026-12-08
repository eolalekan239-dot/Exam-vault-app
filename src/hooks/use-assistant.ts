import { useEffect, useRef, useState } from 'react';

import { describeFailure, runTurn } from '@/services/ai/agent';
import { chatSize, clearChat, FULL_CHAT, LONG_CHAT, loadChat, saveChat } from '@/services/ai/chat-store';
import { contextMessage, type FocusContent } from '@/services/ai/context';
import { aiFetch } from '@/services/ai/http';
import { makeGenerator } from '@/services/ai/llm';
import { modelLabel } from '@/services/ai/providers';
import { activeSetup, useAiConfig } from '@/services/ai/settings';
import type { ChatTurn } from '@/services/ai/transcript';
import type { ChatItem } from '@/services/ai/types';
import { saveOutput, titleFrom } from '@/services/notebook/outputs';
import { deleteQuestions } from '@/services/questionBank';
import { makeId, reduceAppData, useStore } from '@/store/app-store';
import type { AppData } from '@/store/types';
import { haptic } from '@/utils/haptics';

export type SendResult = { sent: true } | { sent: false; fix?: 'key' | 'settings' };

/**
 * ExamVault AI's chat: the saved conversation, the answer being written, and sending,
 * stopping, undoing, saving answers to the Study Notebook and starting over. The service,
 * model and key come from AI settings.
 */
export function useAssistant() {
  const { data, dispatch } = useStore();
  const config = useAiConfig();
  const setup = activeSetup(config);
  const [chatLoaded, setChatLoaded] = useState(false);
  const [items, setItems] = useState<ChatItem[]>([]);
  const [turns, setTurns] = useState<ChatTurn[]>([]);
  const [long, setLong] = useState(false);
  const [draft, setDraft] = useState('');
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const dataRef = useRef<AppData>(data);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    dataRef.current = data;
  }, [data]);

  useEffect(() => {
    let alive = true;
    loadChat().then((chat) => {
      if (!alive) return;
      if (chat) {
        setItems(chat.items);
        setTurns(chat.turns);
        setLong(chatSize(chat.turns) > LONG_CHAT);
      }
      setChatLoaded(true);
    });
    return () => {
      alive = false;
      // Closing the assistant stops an answer still being written.
      abortRef.current?.abort();
    };
  }, []);

  const send = async (text: string, screen: string, focus: FocusContent | null): Promise<SendResult> => {
    const question = text.trim();
    if (!question || busy || !setup) return { sent: false };
    const before = turns;
    let list: ChatItem[] = items;
    const push = (item: ChatItem) => {
      list = [...list, item];
      setItems(list);
    };
    if (chatSize(before) > FULL_CHAT) {
      push({ id: makeId(), type: 'notice', tone: 'info', text: 'This chat is full. Start a new chat to keep going.' });
      return { sent: false };
    }

    const controller = new AbortController();
    abortRef.current = controller;
    push({ id: makeId(), type: 'user', text: question, ...(focus ? { context: focus.label } : null) });
    setBusy(true);
    setDraft('');
    haptic.tap();

    // The answer streams in: shown at most every 60 ms so long answers stay smooth.
    let roundText = '';
    let timer: ReturnType<typeof setTimeout> | null = null;
    let answeredBy = modelLabel(setup.provider, setup.model);
    const showDraft = () => {
      timer = null;
      setDraft(roundText);
    };
    const endRound = () => {
      if (timer) clearTimeout(timer);
      timer = null;
      const written = roundText.trim();
      roundText = '';
      setDraft('');
      if (written) push({ id: makeId(), type: 'assistant', text: written, model: answeredBy });
    };

    // Undos the model hasn't heard about go with this message, so it doesn't count on what was taken back.
    // They are kept with the chat, so this works after the assistant is closed and opened again.
    const untold = new Set(list.filter((i) => i.type === 'action' && i.action.undone && !i.action.undoTold).map((i) => i.id));
    let context = contextMessage(dataRef.current, new Date(), screen);
    if (untold.size) {
      const what = list.flatMap((i) => (untold.has(i.id) && i.type === 'action' ? [`${i.action.title} (${i.action.detail})`] : []));
      context += `\n- Since the last message the student pressed Undo on: ${what.join('; ')}`;
    }
    if (!setup.tools) context += "\n- The model in use can't use the app's tools: answer from the conversation, and tell the student when a tool would be needed.";

    // Tools work on a copy that takes in their own changes at once; the store gets every change too.
    let working = dataRef.current;
    const result = await runTurn({
      generator: makeGenerator(setup, aiFetch),
      history: before,
      user: { role: 'user', text: question, context, ...(focus ? { material: focus.text } : null) },
      env: {
        data: () => working,
        dispatch: (action) => {
          working = reduceAppData(working, action);
          dispatch(action);
        },
        makeId,
        now: () => new Date(),
      },
      events: {
        onText: (delta) => {
          roundText += delta;
          if (!timer) timer = setTimeout(showDraft, 60);
        },
        onRetry: () => {
          if (timer) clearTimeout(timer);
          timer = null;
          roundText = '';
          setDraft('');
        },
        onRoundEnd: endRound,
        onStatus: setStatus,
        onOutcome: ({ action, link }) => {
          if (action) {
            haptic.success();
            push({ id: makeId(), type: 'action', action });
          }
          if (link) push({ id: makeId(), type: 'link', link });
        },
        onNotice: (notice) => {
          const match = /so (.+) answered\.$/.exec(notice);
          if (match) answeredBy = match[1];
          push({ id: makeId(), type: 'notice', tone: 'info', text: notice });
        },
      },
      signal: controller.signal,
    });

    if (timer) clearTimeout(timer);
    const leftover = roundText.trim();
    setDraft('');
    setStatus(null);
    setBusy(false);
    if (abortRef.current === controller) abortRef.current = null;

    if (result.ok) {
      if (leftover) push({ id: makeId(), type: 'assistant', text: leftover, model: answeredBy });
      if (untold.size) {
        list = list.map((i) => (untold.has(i.id) && i.type === 'action' ? { ...i, action: { ...i.action, undoTold: true } } : i));
        setItems(list);
      }
      if (result.cut) {
        let last = list.length - 1;
        while (last >= 0 && list[last].type !== 'assistant') last--;
        if (last >= 0) {
          list = list.map((item, i) => (i === last && item.type === 'assistant' ? { ...item, status: 'cut' } : item));
          setItems(list);
        }
      }
      setTurns(result.turns);
      setLong(chatSize(result.turns) > LONG_CHAT);
      await saveChat(result.turns, list, Date.now());
      return { sent: true };
    }

    // The turn is dropped from the conversation; what it changed in the app stays, with its Undo.
    if (leftover) push({ id: makeId(), type: 'assistant', text: leftover, status: 'stopped', model: answeredBy });
    const failure = describeFailure(result.reason, result.error);
    push({ id: makeId(), type: 'notice', tone: result.reason === 'aborted' ? 'info' : 'danger', text: failure.text, ...(failure.fix ? { fix: failure.fix } : null) });
    if (result.reason !== 'aborted') haptic.error();
    await saveChat(before, list, Date.now());
    return { sent: false, fix: failure.fix };
  };

  const stop = () => {
    abortRef.current?.abort();
  };

  const undo = (id: string) => {
    if (busy) return;
    const item = items.find((i) => i.id === id);
    if (!item || item.type !== 'action' || item.action.undone) return;
    for (const step of item.action.undo) {
      dispatch(step);
      if (step.type === 'removePack') deleteQuestions(step.id);
    }
    const next = items.map((i) => (i.id === id && i.type === 'action' ? { ...i, action: { ...i.action, undone: true } } : i));
    setItems(next);
    haptic.tap();
    saveChat(turns, next, Date.now());
  };

  /** Saves an answer in the Study Notebook, to read offline. Returns the saved write-up's id. */
  const saveAnswer = async (id: string): Promise<string | null> => {
    const index = items.findIndex((i) => i.id === id);
    const item = items[index];
    if (!item || item.type !== 'assistant') return null;
    if (item.savedId && dataRef.current.notebook.outputs.some((o) => o.id === item.savedId)) return item.savedId;
    let question = '';
    for (let i = index - 1; i >= 0 && !question; i--) {
      const before = items[i];
      if (before.type === 'user') question = before.text;
    }
    const output = await saveOutput({ kind: 'answer', title: titleFrom(question || item.text), text: item.text, question: question || undefined, model: item.model }, dispatch);
    const next = items.map((i) => (i.id === id && i.type === 'assistant' ? { ...i, savedId: output.id } : i));
    setItems(next);
    haptic.success();
    saveChat(turns, next, Date.now());
    return output.id;
  };

  /** A line from the app in the chat, like a button whose screen has gone. */
  const notice = (text: string) => {
    const next: ChatItem[] = [...items, { id: makeId(), type: 'notice', tone: 'info', text }];
    setItems(next);
    saveChat(turns, next, Date.now());
  };

  const newChat = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setItems([]);
    setTurns([]);
    setLong(false);
    setDraft('');
    setStatus(null);
    clearChat();
  };

  return { loaded: chatLoaded && config.loaded, setup, config, items, draft, status, busy, long, send, stop, undo, saveAnswer, notice, newChat };
}
