import { useEffect, useRef, useState } from 'react';

import { admissionChoiceNow } from '@/services/admissionChoice';
import { describeFailure, runTurn } from '@/services/ai/agent';
import { chatSize, clearChat, FULL_CHAT, LONG_CHAT, loadChat, saveChat } from '@/services/ai/chat-store';
import { contextMessage, type FocusContent } from '@/services/ai/context';
import { helpBlockFor } from '@/services/ai/help';
import { aiFetch } from '@/services/ai/http';
import { makeGenerator } from '@/services/ai/llm';
import { modelLabel } from '@/services/ai/providers';
import { activeSetup, useAiConfig } from '@/services/ai/settings';
import type { ChatTurn } from '@/services/ai/transcript';
import type { AppChip, Attachment, ChatItem } from '@/services/ai/types';
import { saveOutput, titleFrom } from '@/services/notebook/outputs';
import { deleteQuestions } from '@/services/questionBank';
import { studyModeNow } from '@/services/studyMode';
import { makeId, reduceAppData, useStore } from '@/store/app-store';
import type { AppData } from '@/store/types';
import { haptic } from '@/utils/haptics';

/**
 * `run`: a chip the student asked for in this turn, for the screen to do now the answer is
 * written (the last one, if there were several: the app can only open one screen).
 */
export type SendResult = { sent: true; run?: { id: string; chip: AppChip } } | { sent: false; fix?: 'key' | 'settings' };

type AssistantItem = Extract<ChatItem, { type: 'assistant' }>;

/**
 * SchoolVault AI's chat: the saved conversation, the answer being written, and sending,
 * stopping, undoing, saving answers to the Study Notebook and starting over. The service,
 * model and key come from AI settings.
 *
 * The chat (items) and the conversation sent to the model (turns) are kept in refs as well as
 * state, so changes made just after an answer, like a chip the app runs, save the latest of both.
 */
export function useAssistant() {
  const { data, dispatch } = useStore();
  const config = useAiConfig();
  const setup = activeSetup(config);
  const [chatLoaded, setChatLoaded] = useState(false);
  const [items, setItems] = useState<ChatItem[]>([]);
  const [long, setLong] = useState(false);
  const [draft, setDraft] = useState('');
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const dataRef = useRef<AppData>(data);
  const itemsRef = useRef<ChatItem[]>([]);
  const turnsRef = useRef<ChatTurn[]>([]);
  const busyRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  /** Goes up with each new chat, so an answer still finishing doesn't write into the next chat. */
  const chatRef = useRef(0);

  useEffect(() => {
    dataRef.current = data;
  }, [data]);

  const showItems = (next: ChatItem[]) => {
    itemsRef.current = next;
    setItems(next);
  };

  const setTurns = (next: ChatTurn[]) => {
    turnsRef.current = next;
    setLong(chatSize(next) > LONG_CHAT);
  };

  /** Shows and saves the chat as it is now. */
  const commit = (next: ChatItem[]) => {
    showItems(next);
    saveChat(turnsRef.current, next, Date.now());
  };

  useEffect(() => {
    let alive = true;
    loadChat().then((chat) => {
      if (!alive) return;
      if (chat) {
        itemsRef.current = chat.items;
        setItems(chat.items);
        turnsRef.current = chat.turns;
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

  /**
   * Sends a message. `attachments` were attached with the + button: `material` is their text
   * (see services/ai/attachments.ts), `summary` a line naming them, and `notebookId` the
   * notebook their photos, videos, files and links were added to.
   */
  const send = async (
    text: string,
    screen: string,
    focus: FocusContent | null,
    options: { voice?: boolean; attachments?: Attachment[]; material?: string; summary?: string; notebookId?: string } = {},
  ): Promise<SendResult> => {
    const question = text.trim();
    if (!question || busyRef.current || !setup) return { sent: false };
    const before = turnsRef.current;
    const push = (item: ChatItem) => showItems([...itemsRef.current, item]);
    if (chatSize(before) > FULL_CHAT) {
      push({ id: makeId(), type: 'notice', tone: 'info', text: 'This chat is full. Start a new chat to keep going.' });
      return { sent: false };
    }

    const controller = new AbortController();
    const chat = chatRef.current;
    abortRef.current = controller;
    busyRef.current = true;
    push({
      id: makeId(),
      type: 'user',
      text: question,
      ...(focus ? { context: focus.label } : null),
      ...(options.voice ? { voice: true } : null),
      ...(options.attachments?.length ? { attachments: options.attachments } : null),
      ...(options.notebookId ? { notebookId: options.notebookId } : null),
    });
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

    // Undos and chip taps the model hasn't heard about go with this message, so it doesn't count on
    // what was taken back and knows what the student opened. They're kept with the chat.
    const sent = itemsRef.current;
    const untold = new Set(sent.filter((i) => i.type === 'action' && i.action.undone && !i.action.undoTold).map((i) => i.id));
    const tapped = new Set(sent.filter((i) => i.type === 'app' && i.tapped).map((i) => i.id));
    let context = contextMessage(dataRef.current, new Date(), screen, studyModeNow(), admissionChoiceNow());
    if (untold.size) {
      const what = sent.flatMap((i) => (untold.has(i.id) && i.type === 'action' ? [`${i.action.title} (${i.action.detail})`] : []));
      context += `\n- Since the last message the student pressed Undo on: ${what.join('; ')}`;
    }
    if (tapped.size) {
      const what = sent.flatMap((i) => (tapped.has(i.id) && i.type === 'app' ? [i.chip.label] : []));
      context += `\n- Since the last message the student tapped these buttons, and the app did them: ${what.join('; ')}`;
    }
    if (options.voice) context += '\n- The student spoke this message and AI wrote it out, so allow for a misheard word.';
    if (options.summary) context += `\n- The student attached to this message: ${options.summary}. Their text is in the <attachments> block.`;
    if (!setup.tools) context += "\n- The model in use can't use the app's tools: answer from the conversation, and tell the student when a tool would be needed.";

    // Questions about using the app get the Help Center guides that answer them (none for study questions).
    const material = [focus?.text, options.material, helpBlockFor(question)].filter(Boolean).join('\n\n');

    // Tools work on a copy that takes in their own changes at once; the store gets every change too.
    let working = dataRef.current;
    let run: { id: string; chip: AppChip } | undefined;
    const result = await runTurn({
      generator: makeGenerator(setup, aiFetch),
      history: before,
      user: { role: 'user', text: question, context, ...(material ? { material } : null) },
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
        onOutcome: ({ action, chip, auto }) => {
          if (action) {
            haptic.success();
            push({ id: makeId(), type: 'action', action });
          }
          if (chip) {
            const id = makeId();
            push({ id, type: 'app', chip, ...(auto ? { auto: true } : null) });
            if (auto) run = { id, chip };
          }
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
    busyRef.current = false;
    if (abortRef.current === controller) abortRef.current = null;
    // The student started a new chat while this answer was being written: it's gone with the old one.
    if (chatRef.current !== chat) return { sent: false };

    if (result.ok) {
      if (leftover) push({ id: makeId(), type: 'assistant', text: leftover, model: answeredBy });
      let list = itemsRef.current;
      if (untold.size || tapped.size) {
        list = list.map((i) =>
          untold.has(i.id) && i.type === 'action' ? { ...i, action: { ...i.action, undoTold: true } } : tapped.has(i.id) && i.type === 'app' ? { ...i, tapped: false } : i,
        );
      }
      if (result.cut) {
        const last = lastAnswerIndex(list);
        if (last >= 0) list = list.map((item, i) => (i === last && item.type === 'assistant' ? { ...item, status: 'cut' } : item));
      }
      showItems(list);
      setTurns(result.turns);
      await saveChat(result.turns, list, Date.now());
      return { sent: true, ...(run ? { run } : null) };
    }

    // The turn is dropped from the conversation; what it changed in the app stays, with its Undo.
    if (leftover) push({ id: makeId(), type: 'assistant', text: leftover, status: 'stopped', model: answeredBy });
    const failure = describeFailure(result.reason, result.error);
    push({ id: makeId(), type: 'notice', tone: result.reason === 'aborted' ? 'info' : 'danger', text: failure.text, ...(failure.fix ? { fix: failure.fix } : null) });
    if (result.reason !== 'aborted') haptic.error();
    await saveChat(before, itemsRef.current, Date.now());
    return { sent: false, fix: failure.fix };
  };

  const stop = () => {
    abortRef.current?.abort();
  };

  const undo = (id: string) => {
    if (busyRef.current) return;
    const item = itemsRef.current.find((i) => i.id === id);
    if (!item || item.type !== 'action' || item.action.undone) return;
    for (const step of item.action.undo) {
      dispatch(step);
      if (step.type === 'removePack') deleteQuestions(step.id);
    }
    haptic.tap();
    commit(itemsRef.current.map((i) => (i.id === id && i.type === 'action' ? { ...i, action: { ...i.action, undone: true } } : i)));
  };

  /**
   * Saves a reply (its answer texts, in order) in the Study Notebook, to read offline.
   * Returns the saved write-up's id.
   */
  const saveAnswer = async (ids: string[]): Promise<string | null> => {
    const all = itemsRef.current;
    const parts = all.filter((i): i is AssistantItem => i.type === 'assistant' && ids.includes(i.id));
    if (!parts.length) return null;
    const saved = parts.find((p) => p.savedId)?.savedId;
    if (saved && dataRef.current.notebook.outputs.some((o) => o.id === saved)) return saved;
    const text = parts.map((p) => p.text).join('\n\n');
    let question = '';
    for (let i = all.indexOf(parts[0]) - 1; i >= 0 && !question; i--) {
      const earlier = all[i];
      if (earlier.type === 'user') question = earlier.text;
    }
    const output = await saveOutput({ kind: 'answer', title: titleFrom(question || text), text, question: question || undefined, model: parts[parts.length - 1].model }, dispatch);
    haptic.success();
    commit(itemsRef.current.map((i) => (i.type === 'assistant' && ids.includes(i.id) ? { ...i, savedId: output.id } : i)));
    return output.id;
  };

  /** Marks a chip done. One the student tapped (not one the app did as asked) is told to the model next time. */
  const markRan = (id: string, by: 'tap' | 'app') => {
    commit(itemsRef.current.map((i) => (i.id === id && i.type === 'app' ? { ...i, ran: true, ...(by === 'tap' ? { tapped: true } : null) } : i)));
  };

  /** A line from the app in the chat, like a button whose screen has gone. */
  const notice = (text: string) => {
    commit([...itemsRef.current, { id: makeId(), type: 'notice', tone: 'info', text }]);
  };

  const newChat = () => {
    chatRef.current += 1;
    abortRef.current?.abort();
    abortRef.current = null;
    showItems([]);
    setTurns([]);
    setDraft('');
    setStatus(null);
    clearChat();
  };

  return { loaded: chatLoaded && config.loaded, setup, config, items, draft, status, busy, long, send, stop, undo, saveAnswer, markRan, notice, newChat };
}

/** Where the chat's last written answer is, or -1. */
function lastAnswerIndex(list: ChatItem[]) {
  for (let i = list.length - 1; i >= 0; i--) if (list[i].type === 'assistant') return i;
  return -1;
}
