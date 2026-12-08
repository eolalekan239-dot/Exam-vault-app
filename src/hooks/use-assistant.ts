import { useEffect, useRef, useState } from 'react';

import { describeFailure, runTurn, type ContentBlockParam, type MessageParam } from '@/services/ai/agent';
import { chatSize, clearChat, FULL_CHAT, LONG_CHAT, loadChat, saveChat } from '@/services/ai/chat-store';
import { checkKey, makeClient } from '@/services/ai/client';
import { contextMessage, type FocusContent } from '@/services/ai/context';
import { getClaudeKey, keyProblem, setClaudeKey } from '@/services/ai/key';
import { AI_MODEL } from '@/services/ai/prompt';
import type { ChatItem } from '@/services/ai/types';
import { deleteQuestions } from '@/services/questionBank';
import { makeId, reduceAppData, useStore } from '@/store/app-store';
import type { AppData } from '@/store/types';
import { haptic } from '@/utils/haptics';

export type SendResult = { sent: true } | { sent: false; keyProblem?: boolean };

/**
 * ExamVault AI's chat: the saved conversation, the answer being written, the student's key,
 * and sending, stopping, undoing and starting over.
 */
export function useAssistant() {
  const { data, dispatch } = useStore();
  const [loaded, setLoaded] = useState(false);
  const [apiKey, setApiKey] = useState<string | null>(null);
  const [items, setItems] = useState<ChatItem[]>([]);
  const [messages, setMessages] = useState<MessageParam[]>([]);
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
    Promise.all([getClaudeKey(), loadChat()]).then(([key, chat]) => {
      if (!alive) return;
      setApiKey(key);
      if (chat) {
        setItems(chat.items);
        setMessages(chat.messages);
        setLong(chatSize(chat.messages) > LONG_CHAT);
      }
      setLoaded(true);
    });
    return () => {
      alive = false;
      // Closing the assistant stops an answer still being written.
      abortRef.current?.abort();
    };
  }, []);

  const send = async (text: string, screen: string, focus: FocusContent | null): Promise<SendResult> => {
    const question = text.trim();
    if (!question || busy || !apiKey) return { sent: false };
    const before = messages;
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
      if (written) push({ id: makeId(), type: 'assistant', text: written });
    };

    // Undos Claude hasn't heard about go with this message, so it doesn't count on what was taken back.
    // They are kept with the chat, so this works after the assistant is closed and opened again.
    const untold = new Set(list.filter((i) => i.type === 'action' && i.action.undone && !i.action.undoTold).map((i) => i.id));
    let context = contextMessage(dataRef.current, new Date(), screen);
    if (untold.size) {
      const what = list.flatMap((i) => (untold.has(i.id) && i.type === 'action' ? [`${i.action.title} (${i.action.detail})`] : []));
      context += `\n- Since the last message the student pressed Undo on: ${what.join('; ')}`;
    }
    const user: ContentBlockParam[] = focus ? [{ type: 'text', text: focus.text }, { type: 'text', text: question }] : [{ type: 'text', text: question }];

    // Tools work on a copy that takes in their own changes at once; the store gets every change too.
    let working = dataRef.current;
    const client = makeClient(apiKey);
    const result = await runTurn({
      stream: (body, options) => client.beta.messages.stream(body, options),
      history: before,
      user,
      context,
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
      if (leftover) push({ id: makeId(), type: 'assistant', text: leftover });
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
      setMessages(result.messages);
      setLong(chatSize(result.messages) > LONG_CHAT);
      await saveChat(result.messages, list, Date.now());
      return { sent: true };
    }

    // The turn is dropped from the conversation; what it changed in the app stays, with its Undo.
    if (leftover) push({ id: makeId(), type: 'assistant', text: leftover, status: 'stopped' });
    const failure = describeFailure(result.reason, result.error);
    push({ id: makeId(), type: 'notice', tone: result.reason === 'aborted' ? 'info' : 'danger', text: failure.text });
    if (result.reason !== 'aborted') haptic.error();
    await saveChat(before, list, Date.now());
    return { sent: false, keyProblem: failure.keyProblem };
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
    saveChat(messages, next, Date.now());
  };

  /** A line from the app in the chat, like a button whose screen has gone. */
  const notice = (text: string) => {
    const next: ChatItem[] = [...items, { id: makeId(), type: 'notice', tone: 'info', text }];
    setItems(next);
    saveChat(messages, next, Date.now());
  };

  const newChat = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setItems([]);
    setMessages([]);
    setLong(false);
    setDraft('');
    setStatus(null);
    clearChat();
  };

  /** Checks a pasted key with Anthropic and keeps it in secure storage. Returns a problem to show, if any. */
  const saveKey = async (value: string): Promise<{ error?: string; note?: string }> => {
    const problem = keyProblem(value);
    if (problem) return { error: problem };
    const check = await checkKey(value.trim(), AI_MODEL);
    if (check === 'invalid') return { error: "Anthropic didn't accept that key. Copy it again from the Claude Console." };
    if (check === 'no-access') return { error: "That key can't use the Claude model ExamVault AI runs on. Check the key's workspace in the Claude Console." };
    await setClaudeKey(value);
    setApiKey(value.trim());
    haptic.success();
    return check === 'offline' ? { note: "Saved. You seem to be offline, so it'll be checked with your first question." } : {};
  };

  const removeKey = async () => {
    await setClaudeKey(null);
    setApiKey(null);
  };

  return { loaded, apiKey, items, draft, status, busy, long, send, stop, undo, notice, newChat, saveKey, removeKey };
}
