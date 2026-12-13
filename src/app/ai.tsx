import { File } from 'expo-file-system';
import { router, useIsFocused } from 'expo-router';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { KeyboardAvoidingView, Linking, ScrollView, StyleSheet, View, type ScrollViewInstance } from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ChatText } from '@/components/ai';
import { AiKeyCard } from '@/components/ai-setup';
import { AddStatus, AttachGrid, type AttachOption } from '@/components/attach';
import { Icon } from '@/components/icon';
import { Reveal } from '@/components/motion';
import { PressableScale } from '@/components/pressable-scale';
import { Backdrop, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { Chip, PrimaryButton, IconBadge, IconButton, TextField } from '@/components/ui';
import { readingText, SourceThumb } from '@/components/notebook';
import { RecordingBar } from '@/components/voice';
import { MaxContentWidth, Radius, Spacing } from '@/constants/theme';
import { useAppActions } from '@/hooks/use-app-actions';
import { useAssistant } from '@/hooks/use-assistant';
import { useNotebookAdder } from '@/hooks/use-notebook-adder';
import { useVoiceRecorder, type VoiceClip } from '@/hooks/use-voice-recorder';
import { chipAccent, chipFor, chipIcon, quickActions } from '@/services/ai/aiActionExecutor';
import { attachmentBudget, attachmentMaterial, chatNotebookId, MAX_ATTACHMENTS, sameAttachment, sourceAttachment } from '@/services/ai/attachments';
import { describeFocus, suggestionsFor, type FocusContent } from '@/services/ai/context';
import { currentLaunch } from '@/services/ai/launch';
import { modelLabel } from '@/services/ai/providers';
import { geminiSetup, type AiConfig } from '@/services/ai/settings';
import { chatRows, type ChatRows, type Reply } from '@/services/ai/chat-rows';
import type { AiAction, AppChip, Attachment } from '@/services/ai/types';
import { normalizeUrl } from '@/services/notebook/link';
import { formatLabel } from '@/services/notebook/actions';
import { contentsLine, notebooksByRecent } from '@/services/notebook/notebooks';
import { useReads, type ReadState } from '@/services/notebook/runs';
import { deleteRecording, MAX_MESSAGE_SECONDS, transcribe, VOICE_AVAILABLE } from '@/services/voice';
import { useStore } from '@/store/app-store';
import type { AppData } from '@/store/types';
import { createStyles, useColors, useMotion, useTokens } from '@/theme';
import { enterAnimation } from '@/theme/motion';
import { alpha, moduleAccent, size, space, tint, type as t } from '@/theme/tokens';
import { Button } from '@/ui/button';
import { GlowMark, ThinkingIndicator } from '@/ui/glow-mark';
import { confirmAction } from '@/utils/confirm';
import { haptic } from '@/utils/haptics';
import { notePreview, noteTitle } from '@/utils/notes';
import { voiceClock } from '@/utils/time';

/** How long a reply stays on screen before the app opens what the student asked for. */
const RUN_DELAY = 450;

/** The + button's options in the chat. */
const ATTACH_OPTIONS: AttachOption[] = ['photos', 'camera', 'video', 'record', 'file', 'link', 'saved'];

/** What's open above the message box: the + options, the link box, or the list of saved notebooks and notes. */
type Tray = 'none' | 'menu' | 'link' | 'saved';

/**
 * SchoolVault AI: a study assistant and agent that knows the screen it was opened from and the
 * student's data on the phone, tutors, makes changes in the app, and opens and starts the app's
 * features (the campus map, reading timer, CBT practice, Study Notebook and more) when asked.
 * What it opens or offers shows as tappable cards inside its replies.
 */
export default function AssistantScreen() {
  const { ready } = useStore();
  if (!ready) return <Backdrop>{null}</Backdrop>;
  return <Assistant />;
}

function Assistant() {
  const { accents, color } = useTokens();
  const AI = accents[moduleAccent.ai];
  const styles = useStyles();
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { data, dispatch } = useStore();
  const assistant = useAssistant();
  const doAction = useAppActions();
  const reads = useReads();
  const dataRef = useRef<AppData>(data);
  useEffect(() => {
    dataRef.current = data;
  }, [data]);
  // Photos, videos, files and links attached here go into today's "From AI chat" notebook.
  const adder = useNotebookAdder(() => chatNotebookId(dataRef.current.notebook, dispatch), { reuse: true });
  const [attached, setAttached] = useState<Attachment[]>([]);
  const [launch] = useState(currentLaunch);
  // Opened from Home's attach button: the attach options are open straight away.
  const [tray, setTray] = useState<Tray>(launch.start === 'attach' ? 'menu' : 'none');
  const [link, setLink] = useState('');
  const [find, setFind] = useState('');
  const [snapshot] = useState(data);
  const [focus, setFocus] = useState<FocusContent | null>(null);
  const [focusState, setFocusState] = useState<'none' | 'loading' | 'ready'>(launch.focus ? 'loading' : 'none');
  const [focusSent, setFocusSent] = useState(false);
  // Words typed on Home and not sent yet wait in the box.
  const [input, setInput] = useState(launch.draft ?? '');
  const [keyOpen, setKeyOpen] = useState(false);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const autoAsked = useRef(false);
  /** The words AI wrote out from the student's voice, while they're still unchanged in the box. */
  const spokenRef = useRef<string | null>(null);
  const runTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Only a chat on screen opens what was asked for: not one the student has gone back over.
  const focused = useIsFocused();
  const focusedRef = useRef(focused);
  useEffect(() => {
    focusedRef.current = focused;
  }, [focused]);
  useEffect(
    () => () => {
      if (runTimer.current) clearTimeout(runTimer.current);
    },
    [],
  );

  // What the student was looking at, read once when the assistant opens.
  useEffect(() => {
    if (!launch.focus) return;
    let alive = true;
    describeFocus(launch.focus, snapshot)
      .catch(() => null)
      .then((content) => {
        if (!alive) return;
        setFocus(content);
        setFocusState('ready');
      });
    return () => {
      alive = false;
    };
  }, [launch, snapshot]);

  /** Does a chip: from a tap, or by the app once the answer that asked for it is written. */
  const runChip = (id: string | null, chip: AppChip, by: 'tap' | 'app') => {
    const result = doAction(chip.action);
    if (!result.ok) {
      haptic.error();
      assistant.notice(result.reason);
      return;
    }
    haptic.tap();
    if (id) assistant.markRan(id, by);
    if (result.notice) assistant.notice(result.notice);
  };

  const pendingReads = attached.filter((a) => a.kind === 'source' && reads.get(a.id)?.phase === 'running');
  /** Attachments still being added or read: the message waits for them. */
  const waiting = !!adder.busy || pendingReads.length > 0;

  const submit = async (text: string) => {
    const list = attached;
    const question = text.trim() || (list.length ? (list.length === 1 ? 'Help me study this.' : 'Help me study these.') : '');
    if (!question || assistant.busy || (list.length && waiting)) return;
    const withFocus = focus && !focusSent ? focus : null;
    const voice = spokenRef.current !== null && spokenRef.current === question;
    spokenRef.current = null;
    if (withFocus) setFocusSent(true);
    setInput('');
    let extra = {};
    if (list.length && assistant.setup) {
      const now = dataRef.current;
      const built = await attachmentMaterial(list, now, attachmentBudget(assistant.setup.provider));
      const notebookId = list.flatMap((a) => (a.kind === 'source' ? [now.notebook.sources.find((s) => s.id === a.id)?.notebookId] : [])).find(Boolean);
      extra = { attachments: list, material: built.material, summary: built.summary, ...(notebookId ? { notebookId } : null) };
      setAttached([]);
      setTray('none');
      adder.setStatus(null);
    }
    const result = await assistant.send(question, launch.screen, withFocus, { voice, ...extra });
    if (!result.sent) {
      if (withFocus) setFocusSent(false);
      if (result.fix === 'key') setKeyOpen(true);
      // The question and what was attached go back in the box, to send again or change.
      setInput((current) => current || text.trim());
      if (list.length) setAttached((current) => (current.length ? current : list));
      return;
    }
    // "Open the campus map": once the answer is written, the app opens it.
    const run = result.run;
    if (run) {
      if (runTimer.current) clearTimeout(runTimer.current);
      runTimer.current = setTimeout(() => {
        runTimer.current = null;
        if (focusedRef.current) runChip(run.id, run.chip, 'app');
      }, RUN_DELAY);
    }
  };

  /* ---------- attaching */

  const attach = (items: Attachment[]) => {
    if (!items.length) return;
    setAttached((current) => {
      const next = [...current];
      for (const item of items) if (!next.some((a) => sameAttachment(a, item))) next.push(item);
      return next.slice(0, MAX_ATTACHMENTS);
    });
  };

  const full = attached.length >= MAX_ATTACHMENTS;

  const pickOption = (option: AttachOption) => {
    if (option === 'link' || option === 'saved') {
      adder.setStatus(null);
      setTray(option);
      return;
    }
    if (option === 'text') return;
    if (full) {
      adder.setStatus({ tone: 'danger', text: `A message can have up to ${MAX_ATTACHMENTS} attachments. Send these first.` });
      return;
    }
    // The picker opens over the chat; the options close once it's done.
    void adder.add(option, { onPicked: () => setTray('none') }).then((added) => attach(added.map(sourceAttachment)));
  };

  const submitLink = async () => {
    const url = link.trim();
    if (!url || adder.busy) return;
    const normalized = normalizeUrl(url);
    const existing = normalized ? dataRef.current.notebook.sources.find((s) => s.url === normalized) : undefined;
    const source = existing ?? (await adder.addUrl(url));
    if (!source) return;
    attach([sourceAttachment(source)]);
    setLink('');
    setTray('none');
  };

  const attachSaved = (item: Attachment) => {
    haptic.select();
    attach([item]);
    setFind('');
    setTray('none');
  };

  const removeAttachment = (item: Attachment) => {
    haptic.tap();
    setAttached((current) => current.filter((a) => !sameAttachment(a, item)));
  };

  /** Opens what was attached: a source's page, a notebook in Notebook Mode, or a note. */
  const openAttachment = (item: Attachment, sent: boolean) => {
    const now = dataRef.current;
    const here =
      item.kind === 'source'
        ? now.notebook.sources.some((s) => s.id === item.id)
        : item.kind === 'notebook'
          ? now.notebook.notebooks.some((n) => n.id === item.id)
          : now.notes.some((n) => n.id === item.id);
    if (!here) {
      if (sent) assistant.notice(`"${item.title}" isn't on this phone any more.`);
      else setAttached((current) => current.filter((a) => !sameAttachment(a, item)));
      return;
    }
    if (item.kind === 'source') router.push({ pathname: '/notebook/source/[id]', params: { id: item.id } });
    else if (item.kind === 'notebook') router.push({ pathname: '/notebook/[id]', params: { id: item.id } });
    else router.push({ pathname: '/notes/[id]', params: { id: item.id } });
  };

  const openNotebook = (id: string) => {
    if (!dataRef.current.notebook.notebooks.some((n) => n.id === id)) {
      assistant.notice("That notebook isn't in your Study Notebook any more.");
      return;
    }
    router.push({ pathname: '/notebook/[id]', params: { id } });
  };

  const dictation = useDictation(assistant.config, (text) => {
    spokenRef.current = text;
    setInput(text);
  });

  // A button like "Explain this question" opens the assistant with its question: ask it at once.
  const prompt = launch.prompt;
  const canAsk = assistant.loaded && !!assistant.setup && focusState !== 'loading' && !assistant.busy;
  useEffect(() => {
    if (!prompt || !canAsk) return;
    const timer = setTimeout(() => {
      if (autoAsked.current) return;
      autoAsked.current = true;
      submit(prompt);
    }, 0);
    return () => clearTimeout(timer);
  });

  // Opened from Home's microphone: start listening once the AI settings are read.
  const voiceAsked = useRef(false);
  const configLoaded = assistant.loaded;
  useEffect(() => {
    if (launch.start !== 'voice' || !configLoaded || voiceAsked.current) return;
    const timer = setTimeout(() => {
      if (voiceAsked.current) return;
      voiceAsked.current = true;
      void dictation.start();
    }, 0);
    return () => clearTimeout(timer);
  });

  const showKey = assistant.loaded && (!assistant.setup || keyOpen);
  const answering = assistant.setup ? modelLabel(assistant.setup.provider, assistant.setup.model) : null;
  const empty = !assistant.items.length && !assistant.busy;
  const suggestions = suggestionsFor(launch.focus, launch.screen);
  const rows = chatRows(assistant.items);
  const last = rows[rows.length - 1];
  const asked = assistant.items.filter((i) => i.type === 'user');
  // While an answer is written, it goes in the reply after the student's message (a new one if none yet).
  const liveReply = assistant.busy && last?.kind === 'reply' ? last.reply.id : null;

  // The key card sits above the chat: scroll up to it when it opens.
  useEffect(() => {
    if (showKey) scrollRef.current?.scrollTo({ y: 0, animated: true });
  }, [showKey]);

  const newChat = async () => {
    if (!(await confirmAction('Start a new chat?', 'This chat will be cleared. Changes SchoolVault AI made in the app and answers you saved stay.', 'New chat', false))) return;
    if (runTimer.current) clearTimeout(runTimer.current);
    runTimer.current = null;
    assistant.newChat();
    setFocusSent(false);
  };

  const fix = (what: 'key' | 'settings') => {
    if (what === 'key') setKeyOpen(true);
    else router.push('/ai-settings');
  };

  const saveReply = async (reply: Reply) => {
    const saved = reply.texts.find((t) => t.savedId)?.savedId;
    if (saved && data.notebook.outputs.some((o) => o.id === saved)) {
      router.push({ pathname: '/notebook/output/[id]', params: { id: saved } });
      return;
    }
    await assistant.saveAnswer(reply.texts.map((t) => t.id));
  };

  const live = (
    <>
      {assistant.draft ? <ChatText text={assistant.draft} /> : null}
      <View style={styles.working} accessibilityLiveRegion="polite">
        <ThinkingIndicator size={30} showLabel={false} label={assistant.status ?? (assistant.draft ? 'Writing' : 'Thinking')} />
        <AppText variant="small" color={color.textMuted}>
          {assistant.status ?? (assistant.draft ? 'Writing…' : 'Thinking…')}
        </AppText>
      </View>
    </>
  );

  return (
    <Backdrop>
      <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={-insets.bottom} style={styles.flex}>
        <View style={[styles.flex, { paddingTop: insets.top }]}>
          <StackHeader
            title="SchoolVault AI"
            subtitle={launch.screen !== 'SchoolVault' ? `From ${launch.screen}` : 'Your study assistant'}
            backIcon="close"
            ai={false}
            right={
              <View style={styles.headerActions}>
                {assistant.setup && assistant.items.length ? <IconButton icon="edit" label="New chat" onPress={newChat} size={36} /> : null}
                <IconButton icon="settings" label="AI settings" onPress={() => router.push('/ai-settings')} size={36} />
              </View>
            }
          />

          <ScrollView
            ref={scrollRef}
            style={styles.flex}
            contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="interactive"
            onContentSizeChange={() => {
              // New messages scroll into view, except while the key card or the welcome is showing.
              if (!showKey && !empty) scrollRef.current?.scrollToEnd({ animated: true });
            }}>
            {!assistant.loaded ? (
              <View style={styles.loader}>
                <GlowMark size={150} />
                <AppText variant="small" color={color.textMuted}>
                  Opening SchoolVault AI…
                </AppText>
              </View>
            ) : showKey ? (
              <AiKeyCard
                key={assistant.config.settings.provider}
                provider={assistant.config.settings.provider}
                choose={!assistant.setup}
                onClose={assistant.setup ? () => setKeyOpen(false) : undefined}
              />
            ) : empty ? (
              <Intro
                suggestions={suggestions}
                quick={VOICE_AVAILABLE ? [...quickActions(data), chipFor({ type: 'open', screen: 'voice_note' }, data)] : quickActions(data)}
                onAsk={submit}
                onRun={(chip) => runChip(null, chip, 'tap')}
                focus={focus}
                answering={answering}
              />
            ) : null}

            {rows.map((row) => {
              switch (row.kind) {
                case 'user':
                  return <UserBubble key={row.item.id} item={row.item} data={data} onOpen={(a) => openAttachment(a, true)} onOpenNotebook={openNotebook} />;
                case 'notice':
                  return <Notice key={row.item.id} item={row.item} onFix={fix} />;
                case 'reply':
                  return (
                    <ReplyBubble
                      key={row.reply.id}
                      reply={row.reply}
                      live={row.reply.id === liveReply ? live : null}
                      saved={row.reply.texts.some((t) => t.savedId && data.notebook.outputs.some((o) => o.id === t.savedId))}
                      busy={assistant.busy}
                      onSave={() => saveReply(row.reply)}
                      onUndo={assistant.undo}
                      onRun={(chip, id) => runChip(id ?? null, chip, 'tap')}
                    />
                  );
              }
            })}

            {assistant.busy && !liveReply ? <View style={styles.answer}>{live}</View> : null}

            {/* After the first answer, the starting questions not yet asked. */}
            {!assistant.busy && asked.length === 1 && last?.kind === 'reply' ? (
              <View style={styles.chips}>
                {suggestions
                  .filter((s) => s !== asked[0].text)
                  .map((s) => (
                    <Chip key={s} label={s} onPress={() => submit(s)} />
                  ))}
              </View>
            ) : null}

            {assistant.long ? (
              <View style={styles.longNote}>
                <Icon name="info" size={16} color={colors.textMuted} />
                <AppText variant="small" style={styles.flex}>
                  This chat is getting long, so answers are slower and use up your free limit sooner. A new chat starts fresh.
                </AppText>
              </View>
            ) : null}
          </ScrollView>

          {assistant.setup && !showKey ? (
            <View style={[styles.composer, { paddingBottom: Math.max(insets.bottom, Spacing.sm) }]}>
              {focus && launch.focus ? (
                <View style={styles.contextChip}>
                  <Icon name={focusSent ? 'checkCircle' : 'sparkles'} size={14} color={AI.fg} />
                  <AppText variant="small" numberOfLines={1} style={styles.flex}>
                    {focusSent ? 'Talking about ' : 'About '}
                    <AppText variant="smallStrong">{focus.label}</AppText>
                  </AppText>
                  {!focusSent ? (
                    <PressableScale onPress={() => setFocus(null)} accessibilityLabel="Don't include what's on screen" hitSlop={10}>
                      <Icon name="close" size={14} color={colors.textMuted} />
                    </PressableScale>
                  ) : null}
                </View>
              ) : null}

              {dictation.hint ? <DictationHint hint={dictation.hint} onClose={dictation.clearHint} /> : null}

              {tray === 'menu' ? (
                <View style={styles.tray}>
                  <AttachGrid options={ATTACH_OPTIONS} onPick={pickOption} disabled={!!adder.busy} />
                  <AppText variant="caption">
                    What you attach is kept in your Study Notebook to study again later. Gemini reads photos and writes out videos.
                  </AppText>
                </View>
              ) : tray === 'link' ? (
                <LinkTray value={link} onChange={setLink} onSubmit={submitLink} busy={adder.busy === 'Fetching the page…'} onBack={() => setTray('menu')} />
              ) : tray === 'saved' ? (
                <SavedTray data={data} find={find} onFind={setFind} attached={attached} onPick={attachSaved} onBack={() => setTray('menu')} />
              ) : null}

              {adder.busy && tray !== 'link' ? (
                <View style={styles.waitRow}>
                  <ThinkingIndicator size={22} showLabel={false} />
                  <AppText variant="small" numberOfLines={2} style={styles.flex}>
                    {adder.busy}
                  </AppText>
                </View>
              ) : null}
              {adder.status && (adder.status.tone === 'danger' || adder.status.settings) ? <AddStatus status={adder.status} /> : null}

              {attached.length ? (
                <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.attachRow}>
                  {attached.map((item) => (
                    <AttachmentChip
                      key={`${item.kind}:${item.id}`}
                      item={item}
                      data={data}
                      read={item.kind === 'source' ? reads.get(item.id) : undefined}
                      onPress={() => openAttachment(item, false)}
                      onRemove={() => removeAttachment(item)}
                    />
                  ))}
                </ScrollView>
              ) : null}
              {pendingReads.length ? (
                <View style={styles.waitRow}>
                  <ThinkingIndicator size={22} showLabel={false} />
                  <AppText variant="small" numberOfLines={2} style={styles.flex}>
                    {waitingText(pendingReads, data, reads)}
                  </AppText>
                </View>
              ) : null}

              {dictation.state === 'recording' ? (
                <RecordingBar
                  seconds={dictation.seconds}
                  level={dictation.level}
                  maxSeconds={MAX_MESSAGE_SECONDS}
                  label="Listening… tap ✓ when you're done"
                  onCancel={dictation.cancel}
                  onDone={dictation.finish}
                  doneLabel="Done: write out what I said"
                />
              ) : dictation.state === 'writing' ? (
                <View style={styles.writingRow}>
                  <ThinkingIndicator size={22} showLabel={false} />
                  <AppText variant="small" numberOfLines={2} style={styles.flex}>
                    {dictation.draft || 'Writing out what you said…'}
                  </AppText>
                  <IconButton icon="close" label="Stop writing it out" onPress={dictation.stopWriting} size={36} color={colors.textMuted} />
                </View>
              ) : (
                <View style={styles.inputRow}>
                  <IconButton
                    icon={tray === 'none' ? 'plus' : 'close'}
                    label={tray === 'none' ? 'Attach photos, videos, documents, a link or a saved notebook' : 'Close the attach options'}
                    onPress={() => {
                      haptic.select();
                      adder.setStatus(null);
                      setTray((t) => (t === 'none' ? 'menu' : 'none'));
                    }}
                    size={44}
                    color={tray === 'none' ? AI.fg : colors.textMuted}
                  />
                  <TextField
                    placeholder={attached.length ? 'Ask about what you attached…' : focus && !focusSent ? 'Ask about this…' : 'Ask, or tell me what to open…'}
                    value={input}
                    onChangeText={setInput}
                    multiline
                    style={styles.bareField}
                    inputStyle={styles.input}
                    accessibilityLabel="Message SchoolVault AI"
                  />
                  {assistant.busy ? (
                    <IconButton icon="stop" label="Stop" onPress={assistant.stop} size={44} color={colors.danger} />
                  ) : !input.trim() && !attached.length && dictation.available ? (
                    <IconButton icon="mic" label="Speak your question" onPress={dictation.start} size={44} color={AI.fg} />
                  ) : (
                    <IconButton
                      icon="arrowUp"
                      label={attached.length && waiting ? 'Send, once your attachments are read' : 'Send'}
                      onPress={() => submit(input)}
                      size={44}
                      color={colors.accent}
                      disabled={(!input.trim() && !attached.length) || (attached.length > 0 && waiting)}
                    />
                  )}
                </View>
              )}
            </View>
          ) : null}
        </View>
      </KeyboardAvoidingView>
    </Backdrop>
  );
}

/* ------------------------------------------------------------ speaking a question */

type Hint = { text: string; action?: { label: string; onPress: () => void } };

/**
 * Speaking a question: the microphone records it (up to two minutes), Gemini writes it out,
 * and the words go in the message box for the student to check and send.
 */
function useDictation(config: AiConfig, onWritten: (text: string) => void) {
  const [writing, setWriting] = useState(false);
  const [draft, setDraft] = useState('');
  const [hint, setHint] = useState<Hint | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const writtenRef = useRef(onWritten);
  useEffect(() => {
    writtenRef.current = onWritten;
  });

  // Leaving the chat stops a recording being written out.
  useEffect(() => () => abortRef.current?.abort(), []);

  const writeOut = async (clip: VoiceClip | null) => {
    const setup = geminiSetup(config);
    if (!clip || !setup) {
      deleteRecording(clip?.uri);
      if (!clip) setHint({ text: "The recording couldn't be saved. Try again." });
      return;
    }
    const controller = new AbortController();
    abortRef.current = controller;
    setWriting(true);
    setDraft('');
    const result = await transcribe(new File(clip.uri), 'message', setup, { signal: controller.signal, onText: setDraft });
    deleteRecording(clip.uri);
    if (abortRef.current === controller) abortRef.current = null;
    setWriting(false);
    setDraft('');
    if (controller.signal.aborted) return;
    if (result.ok) {
      haptic.success();
      writtenRef.current(result.text);
    } else {
      haptic.error();
      setHint({ text: result.text });
    }
  };

  const recorder = useVoiceRecorder({
    maxSeconds: MAX_MESSAGE_SECONDS,
    // Two minutes is the most a spoken question records: it's written out as it is.
    onLimit: (clip) => void writeOut(clip),
  });

  const start = async () => {
    setHint(null);
    if (!geminiSetup(config)) {
      setHint({
        text: 'Gemini writes out what you say. Add your free Gemini key in AI settings to speak to SchoolVault AI, even if Pollinations answers.',
        action: { label: 'AI settings', onPress: () => router.push('/ai-settings') },
      });
      return;
    }
    haptic.tap();
    const started = await recorder.start();
    if (started === 'recording' || started === 'cancelled') return;
    if (started === 'failed') setHint({ text: "The microphone couldn't start. Close other apps using it and try again." });
    else if (started === 'denied') setHint({ text: 'Allow the microphone to speak your questions. You can still type them.' });
    else
      setHint({
        text: "SchoolVault isn't allowed to use the microphone. Allow it in your phone's settings to speak your questions.",
        action: { label: 'Open settings', onPress: () => void Linking.openSettings() },
      });
  };

  const finish = async () => {
    const clip = await recorder.stop();
    await writeOut(clip);
  };

  return {
    available: VOICE_AVAILABLE,
    state: writing ? ('writing' as const) : recorder.phase === 'idle' ? ('idle' as const) : ('recording' as const),
    seconds: recorder.seconds,
    level: recorder.level,
    /** The words so far, as Gemini writes them out. */
    draft,
    hint,
    clearHint: () => setHint(null),
    start,
    finish,
    cancel: () => void recorder.cancel(),
    stopWriting: () => abortRef.current?.abort(),
  };
}

function DictationHint({ hint, onClose }: { hint: Hint; onClose: () => void }) {
  const styles = useStyles();
  const colors = useColors();
  return (
    <View style={styles.hint}>
      <Icon name="mic" size={14} color={colors.textMuted} />
      <AppText variant="small" style={styles.flex}>
        {hint.text}
      </AppText>
      {hint.action ? (
        <PressableScale onPress={hint.action.onPress} accessibilityRole="button" accessibilityLabel={hint.action.label} hitSlop={6} style={styles.smallButton}>
          <AppText variant="smallStrong">{hint.action.label}</AppText>
        </PressableScale>
      ) : null}
      <PressableScale onPress={onClose} accessibilityLabel="Close" hitSlop={10}>
        <Icon name="close" size={14} color={colors.textMuted} />
      </PressableScale>
    </View>
  );
}

/* ------------------------------------------------------------ the chat */

function Intro({
  suggestions,
  quick,
  onAsk,
  onRun,
  focus,
  answering,
}: {
  suggestions: string[];
  quick: AppChip[];
  onAsk: (text: string) => void;
  onRun: (chip: AppChip) => void;
  focus: FocusContent | null;
  answering: string | null;
}) {
  const { accents } = useTokens();
  const AI = accents[moduleAccent.ai];
  const styles = useStyles();
  return (
    <Reveal style={styles.intro}>
      <View style={styles.hello}>
        <GlowMark size={140} />
        <AppText variant="title" style={styles.center} accessibilityRole="header">
          How can I help you study?
        </AppText>
        <AppText variant="small" style={styles.center}>
          I can see {focus ? 'what you were looking at, ' : ''}your courses, timetable, calendar, CGPA, reading, notes, Study Notebook and practice scores. I explain
          step by step and quiz you. Tap + to attach photos of the board, lecture videos, documents, links or a saved notebook, and we&apos;ll study them together.
          Say &quot;take me to the library&quot; or &quot;start a 45-minute reading timer&quot; and I&apos;ll open it.
        </AppText>
        {answering ? (
          <PressableScale onPress={() => router.push('/ai-settings')} accessibilityLabel={`Answering with ${answering}. Change in AI settings.`} style={styles.model}>
            <Icon name="bolt" size={14} color={AI.fg} />
            <AppText variant="caption">Answering with {answering}. Tap to change.</AppText>
          </PressableScale>
        ) : null}
      </View>

      <View style={styles.quick}>
        <AppText variant="eyebrow">Jump straight in</AppText>
        <QuickGrid quick={quick} onRun={onRun} />
      </View>

      <View style={styles.quick}>
        <AppText variant="eyebrow">Or ask</AppText>
        <View style={styles.askGrid}>
          {suggestions.map((s) => (
            <PressableScale key={s} highlight onPress={() => onAsk(s)} accessibilityLabel={s} style={styles.askCard}>
              <Icon name="sparkles" size={16} color={AI.fg} />
              <AppText variant="label" numberOfLines={3}>
                {s}
              </AppText>
            </PressableScale>
          ))}
        </View>
      </View>
    </Reveal>
  );
}

/** One-tap app actions as a three-column grid: six to start, the rest behind "Show more". */
function QuickGrid({ quick, onRun }: { quick: AppChip[]; onRun: (chip: AppChip) => void }) {
  const { accents } = useTokens();
  const styles = useStyles();
  const level = useMotion();
  const [all, setAll] = useState(false);
  const shown = all ? quick : quick.slice(0, 6);
  const rows = Array.from({ length: Math.ceil(shown.length / 3) }, (_, r) => shown.slice(r * 3, r * 3 + 3));
  return (
    <View style={styles.quickGrid}>
      {rows.map((row, r) => (
        <Animated.View key={r} entering={r >= 2 ? enterAnimation(level, r - 2) : undefined} style={styles.quickRow}>
          {row.map((chip) => (
            <PressableScale
              key={chip.label}
              highlight
              onPress={() => onRun(chip)}
              accessibilityRole="button"
              accessibilityLabel={chip.label}
              style={styles.quickTile}>
              <View style={[styles.quickIcon, { backgroundColor: tint(chipAccent(chip.action), 0.2) }]}>
                <Icon name={chipIcon(chip.action)} size={18} color={accents[chipAccent(chip.action)].fg} />
              </View>
              <AppText variant="label" numberOfLines={3}>
                {chip.label}
              </AppText>
            </PressableScale>
          ))}
          {Array.from({ length: 3 - row.length }, (_, i) => (
            <View key={`gap-${i}`} style={styles.quickGap} />
          ))}
        </Animated.View>
      ))}
      {quick.length > 6 ? (
        <Button
          label={all ? 'Show less' : 'Show more'}
          iconRight={all ? 'chevronUp' : 'chevronDown'}
          variant="secondary"
          pill
          onPress={() => setAll((v) => !v)}
        />
      ) : null}
    </View>
  );
}

function UserBubble({
  item,
  data,
  onOpen,
  onOpenNotebook,
}: {
  item: ChatRows['user'];
  data: AppData;
  onOpen: (attachment: Attachment) => void;
  onOpenNotebook: (id: string) => void;
}) {
  const { accents, color } = useTokens();
  const NOTEBOOK = accents[moduleAccent.notebook];
  const styles = useStyles();
  const colors = useColors();
  const notebookId = item.notebookId;
  return (
    <View style={styles.userWrap}>
      {item.context || item.voice ? (
        <View style={styles.userMeta}>
          {item.voice ? <Icon name="mic" size={12} color={colors.textMuted} /> : null}
          <AppText variant="caption" numberOfLines={1} style={styles.userContext}>
            {[item.voice ? 'Spoken' : null, item.context].filter(Boolean).join(' · ')}
          </AppText>
        </View>
      ) : null}
      {item.attachments?.length ? (
        <View style={styles.sentAttachments}>
          {item.attachments.map((a) => (
            <AttachmentChip key={`${a.kind}:${a.id}`} item={a} data={data} onPress={() => onOpen(a)} />
          ))}
          {notebookId ? (
            <PressableScale
              onPress={() => onOpenNotebook(notebookId)}
              hitSlop={6}
              accessibilityRole="button"
              accessibilityLabel="Open what you attached in Notebook Mode"
              style={styles.modeLink}>
              <Icon name="book" size={12} color={NOTEBOOK.fg} />
              <AppText variant="caption" color={NOTEBOOK.fg}>
                Open in Notebook Mode
              </AppText>
            </PressableScale>
          ) : null}
        </View>
      ) : null}
      <View style={styles.user}>
        <AppText selectable color={color.white}>
          {item.text}
        </AppText>
      </View>
    </View>
  );
}

/* ------------------------------------------------------------ attachments */

/** "Gemini is reading your photo…" while attached sources are read. */
function waitingText(pending: Attachment[], data: AppData, reads: ReadonlyMap<string, ReadState>) {
  if (pending.length > 1) return `Gemini is reading ${pending.length} of your attachments. You can send once it's done.`;
  const source = data.notebook.sources.find((s) => s.id === pending[0]?.id);
  const read = pending[0] ? reads.get(pending[0].id) : undefined;
  if (!source || !read) return 'Gemini is reading your attachment…';
  return `${readingText(read, source.format)} You can send once it's done.`;
}

/** What an attached source is: "Photo", "Video · 3:24", "PDF". */
function sourceKind(source: { format: Parameters<typeof formatLabel>[0]; seconds?: number }) {
  const label = formatLabel(source.format);
  return source.format === 'video' && source.seconds ? `${label} · ${voiceClock(source.seconds)}` : label;
}

/** An attachment as a chip: its photo or icon, its name, and whether AI has read it yet. */
function AttachmentChip({ item, data, read, onPress, onRemove }: { item: Attachment; data: AppData; read?: ReadState; onPress: () => void; onRemove?: () => void }) {
  const { accents } = useTokens();
  const NOTEBOOK = accents[moduleAccent.notebook];
  const NOTES = accents.sky;
  const styles = useStyles();
  const colors = useColors();
  const source = item.kind === 'source' ? data.notebook.sources.find((s) => s.id === item.id) : undefined;
  const notebook = item.kind === 'notebook' ? data.notebook.notebooks.find((n) => n.id === item.id) : undefined;
  const note = item.kind === 'note' ? data.notes.find((n) => n.id === item.id) : undefined;
  const gone = !source && !notebook && !note;
  const title = source?.title ?? notebook?.title ?? (note ? noteTitle(note) : item.title);
  const reading = read?.phase === 'running';
  const problem = !!source && !reading && source.status !== 'ready';
  const detail = gone
    ? 'Removed'
    : source
      ? reading
        ? source.format === 'video'
          ? 'Writing it out…'
          : 'Reading…'
        : read?.phase === 'failed'
          ? "Couldn't read it: tap to try again"
          : source.status === 'ready'
            ? sourceKind(source)
            : source.format === 'video'
              ? 'Not written out yet'
              : 'Not read yet'
      : notebook
        ? `Notebook · ${contentsLine(data.notebook.sources.filter((s) => s.notebookId === notebook.id))}`
        : note?.audio
          ? 'Voice note'
          : 'Note';
  return (
    <View style={[styles.attachChip, (problem || gone) && styles.attachChipWarn]}>
      <PressableScale onPress={onPress} accessibilityLabel={`${title}. ${detail}. Open`} style={styles.attachOpen}>
        {source ? (
          <SourceThumb source={source} size={32} />
        ) : (
          <View style={styles.attachIcon}>
            <Icon name={item.kind === 'notebook' ? 'book' : note?.audio ? 'mic' : 'note'} size={16} color={item.kind === 'notebook' ? NOTEBOOK.fg : NOTES.fg} />
          </View>
        )}
        <View style={styles.attachText}>
          <AppText variant="smallStrong" numberOfLines={1}>
            {title}
          </AppText>
          <AppText variant="caption" numberOfLines={1} color={problem || gone ? colors.danger : undefined}>
            {detail}
          </AppText>
        </View>
        {reading ? <ThinkingIndicator size={22} showLabel={false} /> : null}
      </PressableScale>
      {onRemove ? (
        <PressableScale onPress={onRemove} hitSlop={8} accessibilityLabel={`Remove ${title}`}>
          <Icon name="close" size={14} color={colors.textMuted} />
        </PressableScale>
      ) : null}
    </View>
  );
}

function LinkTray({ value, onChange, onSubmit, busy, onBack }: { value: string; onChange: (text: string) => void; onSubmit: () => void; busy: boolean; onBack: () => void }) {
  const styles = useStyles();
  return (
    <View style={styles.tray}>
      <View style={styles.trayHead}>
        <IconButton icon="back" label="Back to the attach options" onPress={onBack} size={34} />
        <AppText variant="bodyStrong" style={styles.flex}>
          Attach a website link
        </AppText>
      </View>
      <TextField
        icon="globe"
        placeholder="Paste a link: an article, lecture page or Google Doc"
        value={value}
        onChangeText={onChange}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        returnKeyType="go"
        onSubmitEditing={onSubmit}
        autoFocus
        accessibilityLabel="Website link"
      />
      <PrimaryButton label="Attach link" icon="link" disabled={!value.trim()} loading={busy} onPress={onSubmit} />
      <AppText variant="caption">The page&apos;s text is read and kept in your Study Notebook. If it can&apos;t be read directly, the link goes to the r.jina.ai reader service.</AppText>
    </View>
  );
}

/** Attaching a saved notebook or note: its contents go with the message. */
function SavedTray({
  data,
  find,
  onFind,
  attached,
  onPick,
  onBack,
}: {
  data: AppData;
  find: string;
  onFind: (text: string) => void;
  attached: Attachment[];
  onPick: (item: Attachment) => void;
  onBack: () => void;
}) {
  const { accents } = useTokens();
  const NOTEBOOK = accents[moduleAccent.notebook];
  const NOTES = accents.sky;
  const styles = useStyles();
  const colors = useColors();
  const q = find.trim().toLowerCase();
  const books = notebooksByRecent(data.notebook).filter((n) => !q || n.title.toLowerCase().includes(q));
  const notes = [...data.notes]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .filter((n) => !q || noteTitle(n).toLowerCase().includes(q) || n.body.toLowerCase().includes(q))
    .slice(0, 40);
  const isOn = (kind: Attachment['kind'], id: string) => attached.some((a) => a.kind === kind && a.id === id);
  return (
    <View style={styles.tray}>
      <View style={styles.trayHead}>
        <IconButton icon="back" label="Back to the attach options" onPress={onBack} size={34} />
        <AppText variant="bodyStrong" style={styles.flex}>
          Attach a notebook or note
        </AppText>
      </View>
      {data.notebook.notebooks.length + data.notes.length > 5 ? (
        <TextField icon="search" placeholder="Find a notebook or note" value={find} onChangeText={onFind} returnKeyType="search" accessibilityLabel="Find a notebook or note" />
      ) : null}
      <ScrollView style={styles.savedList} keyboardShouldPersistTaps="handled" nestedScrollEnabled>
        {books.length ? (
          <AppText variant="caption" style={styles.savedHead}>
            Notebooks
          </AppText>
        ) : null}
        {books.map((n) => {
          const on = isOn('notebook', n.id);
          const contents = contentsLine(data.notebook.sources.filter((s) => s.notebookId === n.id));
          return (
            <PressableScale
              key={n.id}
              highlight
              disabled={on}
              onPress={() => onPick({ kind: 'notebook', id: n.id, title: n.title })}
              accessibilityLabel={`${n.title}. ${contents}. ${on ? 'Attached' : 'Attach'}`}
              style={styles.savedRow}>
              <View style={styles.attachIcon}>
                <Icon name="book" size={16} color={NOTEBOOK.fg} />
              </View>
              <View style={styles.flex}>
                <AppText variant="smallStrong" numberOfLines={1}>
                  {n.title}
                </AppText>
                <AppText variant="caption" numberOfLines={1}>
                  {contents}
                </AppText>
              </View>
              <Icon name={on ? 'checkCircle' : 'plus'} size={16} color={on ? colors.success : colors.accent} />
            </PressableScale>
          );
        })}
        {notes.length ? (
          <AppText variant="caption" style={styles.savedHead}>
            Notes
          </AppText>
        ) : null}
        {notes.map((n) => {
          const on = isOn('note', n.id);
          const title = noteTitle(n);
          return (
            <PressableScale
              key={n.id}
              highlight
              disabled={on}
              onPress={() => onPick({ kind: 'note', id: n.id, title })}
              accessibilityLabel={`${title}. ${on ? 'Attached' : 'Attach'}`}
              style={styles.savedRow}>
              <View style={styles.attachIcon}>
                <Icon name={n.audio ? 'mic' : 'note'} size={16} color={NOTES.fg} />
              </View>
              <View style={styles.flex}>
                <AppText variant="smallStrong" numberOfLines={1}>
                  {title}
                </AppText>
                <AppText variant="caption" numberOfLines={1}>
                  {notePreview(n, 80) || (n.audio ? 'Voice note' : 'Empty note')}
                </AppText>
              </View>
              <Icon name={on ? 'checkCircle' : 'plus'} size={16} color={on ? colors.success : colors.accent} />
            </PressableScale>
          );
        })}
        {!books.length && !notes.length ? (
          <AppText variant="small" style={styles.savedEmpty}>
            {q ? `Nothing matches "${find.trim()}".` : 'No notebooks or notes yet. Make a notebook in Study Notebook, or a note in Notes.'}
          </AppText>
        ) : null}
      </ScrollView>
    </View>
  );
}

function Notice({ item, onFix }: { item: ChatRows['notice']; onFix: (what: 'key' | 'settings') => void }) {
  const styles = useStyles();
  const colors = useColors();
  return (
    <View style={styles.noticeWrap}>
      <View style={styles.notice}>
        <Icon name={item.tone === 'danger' ? 'wrong' : 'info'} size={16} color={item.tone === 'danger' ? colors.danger : colors.textMuted} />
        <AppText variant="small" color={item.tone === 'danger' ? colors.danger : colors.textSecondary} style={styles.flex}>
          {item.text}
        </AppText>
      </View>
      {item.fix ? (
        <PressableScale onPress={() => item.fix && onFix(item.fix)} accessibilityLabel={item.fix === 'key' ? 'Check your key' : 'Open AI settings'} style={styles.smallButton}>
          <AppText variant="smallStrong">{item.fix === 'key' ? 'Check your key' : 'Open AI settings'}</AppText>
        </PressableScale>
      ) : null}
    </View>
  );
}

/**
 * One reply: the answer, the change cards (with Open and Undo) and the action chips, which do
 * what they say when tapped. `live`: the answer being written, shown at the end.
 */
function ReplyBubble({
  reply,
  live,
  saved,
  busy,
  onSave,
  onUndo,
  onRun,
}: {
  reply: Reply;
  live: ReactNode;
  saved: boolean;
  busy: boolean;
  onSave: () => void;
  onUndo: (id: string) => void;
  onRun: (chip: AppChip, id?: string) => void;
}) {
  const { accents } = useTokens();
  const NOTEBOOK = accents[moduleAccent.notebook];
  const styles = useStyles();
  const colors = useColors();
  const model = reply.texts[reply.texts.length - 1]?.model;
  return (
    <View style={styles.answer}>
      {reply.texts.map((text) => (
        <View key={text.id} style={styles.answerText}>
          <ChatText text={text.text} />
          {text.status ? (
            <AppText variant="small" color={colors.textMuted}>
              {text.status === 'cut' ? 'This answer was cut short. Ask me to continue.' : 'Stopped.'}
            </AppText>
          ) : null}
        </View>
      ))}
      {live}
      {reply.actions.map((item) => (
        <ActionCard key={item.id} action={item.action} busy={busy} onUndo={() => onUndo(item.id)} onOpen={item.action.open ? () => item.action.open && onRun(item.action.open) : undefined} />
      ))}
      {reply.chips.map((item) => (
        <ActionChip key={item.id} chip={item.chip} ran={item.ran} onPress={() => onRun(item.chip, item.id)} />
      ))}
      {!live && reply.texts.length ? (
        <View style={styles.answerFoot}>
          {model ? (
            <AppText variant="caption" numberOfLines={1} style={styles.flex}>
              {model}
            </AppText>
          ) : (
            <View style={styles.flex} />
          )}
          <PressableScale
            onPress={onSave}
            hitSlop={8}
            accessibilityLabel={saved ? 'Saved in your Study Notebook. Open it.' : 'Save this answer to your Study Notebook'}
            style={styles.saveButton}>
            <Icon name={saved ? 'bookmarkFill' : 'bookmark'} size={14} color={NOTEBOOK.fg} />
            <AppText variant="smallStrong" color={NOTEBOOK.fg}>
              {saved ? 'Saved' : 'Save'}
            </AppText>
          </PressableScale>
        </View>
      ) : null}
    </View>
  );
}

/** A tappable card that opens a screen or starts something: "Directions to Faculty of Science". */
function ActionChip({ chip, ran, onPress }: { chip: AppChip; ran?: boolean; onPress: () => void }) {
  const { accents, color } = useTokens();
  const styles = useStyles();
  const colors = useColors();
  // The card takes the colour of where it goes: the map green, the timer teal, practice amber.
  const accent = chipAccent(chip.action);
  const hue = accents[accent];
  return (
    <PressableScale
      scaleTo={0.97}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={ran ? `${chip.label}. Done. Tap to open again.` : chip.label}
      style={[styles.chip, { borderColor: alpha(hue.fg, ran ? 0.2 : 0.45) }, ran && styles.chipRan]}>
      <View style={[styles.chipIcon, { backgroundColor: ran ? tint(accent, 0.2) : hue.fg }]}>
        <Icon name={chipIcon(chip.action)} size={16} color={ran ? hue.fg : color.bg} />
      </View>
      <AppText variant="smallStrong" numberOfLines={2} style={styles.flex}>
        {chip.label}
      </AppText>
      <Icon name={ran ? 'checkCircle' : 'chevronRight'} size={16} color={ran ? colors.success : hue.fg} />
    </PressableScale>
  );
}

function ActionCard({ action, busy, onUndo, onOpen }: { action: AiAction; busy: boolean; onUndo: () => void; onOpen?: () => void }) {
  const styles = useStyles();
  const colors = useColors();
  return (
    <View style={[styles.action, action.undone && styles.actionUndone]}>
      <View style={styles.actionTop}>
        <IconBadge name={action.icon} size={34} tone={action.undone ? 'muted' : 'accent'} />
        <View style={styles.flex}>
          <AppText variant="smallStrong" style={action.undone ? styles.struck : null}>
            {action.title}
          </AppText>
          <AppText variant="small" numberOfLines={3}>
            {action.undone ? `Undone · ${action.detail}` : action.detail}
          </AppText>
        </View>
      </View>
      {!action.undone ? (
        <View style={styles.actionButtons}>
          {onOpen && action.open ? (
            <PressableScale onPress={onOpen} accessibilityLabel={action.open.label} hitSlop={6} style={styles.smallButton}>
              <AppText variant="smallStrong" color={colors.accent}>
                Open
              </AppText>
            </PressableScale>
          ) : null}
          <PressableScale onPress={onUndo} disabled={busy} accessibilityLabel={`Undo: ${action.title}`} hitSlop={6} style={[styles.smallButton, busy && styles.dim]}>
            <AppText variant="smallStrong">Undo</AppText>
          </PressableScale>
        </View>
      ) : null}
    </View>
  );
}

const useStyles = createStyles((c) => ({
  flex: { flex: 1 },
  dim: { opacity: 0.4 },
  content: {
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.sm,
    paddingBottom: Spacing.lg,
    gap: Spacing.md,
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
  },
  loader: { paddingVertical: Spacing.xxl, alignItems: 'center', gap: Spacing.md },
  headerActions: { flexDirection: 'row', gap: space.xs },
  intro: { gap: Spacing.xl },
  hello: { alignItems: 'center', gap: Spacing.sm, paddingTop: Spacing.sm },
  center: { textAlign: 'center' },
  askGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  quickGrid: { gap: Spacing.sm },
  quickRow: { flexDirection: 'row', gap: Spacing.sm },
  quickTile: {
    flex: 1,
    minHeight: 104,
    gap: Spacing.sm,
    padding: Spacing.md,
    borderRadius: Radius.lg,
    backgroundColor: c.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
  },
  quickIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.accentSoft,
  },
  quickGap: { flex: 1 },
  askCard: {
    width: '48.5%',
    flexGrow: 1,
    minHeight: 88,
    gap: Spacing.sm,
    padding: Spacing.md,
    borderRadius: Radius.lg,
    backgroundColor: c.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
  },
  quick: { gap: Spacing.sm },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  userWrap: { alignItems: 'flex-end', gap: space.xs, marginLeft: Spacing.xxl },
  userMeta: { flexDirection: 'row', alignItems: 'center', gap: space.xs, maxWidth: '100%' },
  userContext: { flexShrink: 1 },
  user: {
    backgroundColor: c.primary,
    borderRadius: Radius.lg,
    borderBottomRightRadius: Radius.sm,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
  },
  answer: {
    gap: Spacing.sm,
    backgroundColor: c.surface,
    borderRadius: Radius.lg,
    borderBottomLeftRadius: Radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
    padding: Spacing.md,
    marginRight: Spacing.lg,
  },
  answerText: { gap: Spacing.xs },
  working: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, paddingVertical: space.xs },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    minHeight: 48,
    paddingVertical: Spacing.sm,
    paddingLeft: Spacing.sm,
    paddingRight: Spacing.md,
    borderRadius: Radius.md,
    borderWidth: 1,
    borderColor: c.accentFill,
    backgroundColor: c.accentSoft,
  },
  chipRan: { backgroundColor: c.surfaceRaised, borderColor: c.border },
  chipIcon: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: c.accent },
  action: {
    gap: Spacing.sm,
    padding: Spacing.sm,
    borderRadius: Radius.md,
    borderWidth: 1,
    borderColor: c.accentFill,
    backgroundColor: c.surfaceRaised,
  },
  actionUndone: { borderColor: c.border, opacity: 0.75 },
  struck: { textDecorationLine: 'line-through' },
  actionTop: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  actionButtons: { flexDirection: 'row', justifyContent: 'flex-end', gap: Spacing.xs },
  smallButton: {
    paddingHorizontal: Spacing.md,
    paddingVertical: space.sm,
    borderRadius: Radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.borderStrong,
    backgroundColor: c.surfaceRaised,
  },
  notice: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.sm, paddingHorizontal: Spacing.xs },
  noticeWrap: { gap: Spacing.sm, alignItems: 'flex-start' },
  answerFoot: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  saveButton: { flexDirection: 'row', alignItems: 'center', gap: space.xs, paddingHorizontal: Spacing.sm, paddingVertical: space.xs, borderRadius: Radius.pill, backgroundColor: c.accentSoft },
  model: { flexDirection: 'row', alignItems: 'center', gap: Spacing.xs, paddingTop: Spacing.xs },
  longNote: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.sm, paddingHorizontal: Spacing.xs },
  composer: {
    paddingHorizontal: Spacing.md,
    paddingTop: Spacing.sm,
    gap: Spacing.sm,
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
  },
  contextChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    alignSelf: 'flex-start',
    maxWidth: '100%',
    paddingHorizontal: Spacing.md,
    paddingVertical: space.sm,
    borderRadius: Radius.pill,
    backgroundColor: c.accentSoft,
  },
  hint: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    borderRadius: Radius.md,
    backgroundColor: c.surfaceRaised,
  },
  writingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    minHeight: 48,
    paddingLeft: Spacing.md,
    paddingRight: space.xs,
    borderRadius: Radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.borderStrong,
    backgroundColor: c.surface,
  },
  // The message box floats as one rounded card: attach, the text, then send or the microphone.
  inputRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: space.xxs,
    padding: space.xs,
    borderRadius: 26,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.borderStrong,
  },
  bareField: { flex: 1, borderWidth: 0, backgroundColor: 'transparent', minHeight: 44, paddingHorizontal: space.xs },
  input: { maxHeight: 120, paddingVertical: (size.touch - t.body.lineHeight) / 2 },
  tray: {
    gap: Spacing.sm,
    padding: Spacing.sm,
    borderRadius: Radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.borderStrong,
    backgroundColor: c.surfaceRaised,
  },
  trayHead: { flexDirection: 'row', alignItems: 'center', gap: Spacing.xs },
  waitRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, paddingHorizontal: Spacing.xs },
  attachRow: { gap: Spacing.sm, paddingVertical: space.xxs },
  attachChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    maxWidth: 260,
    paddingVertical: space.sm,
    paddingLeft: space.sm,
    paddingRight: Spacing.sm,
    borderRadius: Radius.md,
    borderWidth: 1,
    borderColor: c.accentFill,
    backgroundColor: c.accentSoft,
  },
  attachChipWarn: { borderColor: c.border, backgroundColor: c.surfaceRaised },
  attachOpen: { flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  attachIcon: { width: 32, height: 32, borderRadius: Radius.md, alignItems: 'center', justifyContent: 'center', backgroundColor: c.surface },
  attachText: { flexShrink: 1, minWidth: 60 },
  savedList: { maxHeight: 260 },
  savedHead: { textTransform: 'uppercase', letterSpacing: 0.6, marginTop: Spacing.xs, marginBottom: space.xs },
  savedRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, paddingVertical: Spacing.sm, paddingHorizontal: space.xs, borderRadius: Radius.md },
  savedEmpty: { paddingVertical: Spacing.sm },
  sentAttachments: { alignItems: 'flex-end', gap: space.sm, maxWidth: '100%' },
  modeLink: { flexDirection: 'row', alignItems: 'center', gap: space.xs, paddingVertical: space.xxs },
}));
