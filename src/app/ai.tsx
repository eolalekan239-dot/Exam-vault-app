import { File } from 'expo-file-system';
import { router, useIsFocused } from 'expo-router';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Linking, ScrollView, StyleSheet, View, type ScrollViewInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ChatText } from '@/components/ai';
import { AiKeyCard } from '@/components/ai-setup';
import { Icon } from '@/components/icon';
import { Reveal, VaultLoader } from '@/components/motion';
import { PressableScale } from '@/components/pressable-scale';
import { Backdrop, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { Card, Chip, IconBadge, IconButton, TextField } from '@/components/ui';
import { RecordingBar } from '@/components/voice';
import { MaxContentWidth, Radius, Spacing } from '@/constants/theme';
import { useAppActions } from '@/hooks/use-app-actions';
import { useAssistant } from '@/hooks/use-assistant';
import { useVoiceRecorder, type VoiceClip } from '@/hooks/use-voice-recorder';
import { chipFor, chipIcon, quickActions } from '@/services/ai/aiActionExecutor';
import { describeFocus, suggestionsFor, type FocusContent } from '@/services/ai/context';
import { currentLaunch } from '@/services/ai/launch';
import { modelLabel } from '@/services/ai/providers';
import { geminiSetup, type AiConfig } from '@/services/ai/settings';
import { chatRows, type ChatRows, type Reply } from '@/services/ai/chat-rows';
import type { AiAction, AppChip } from '@/services/ai/types';
import { deleteRecording, MAX_MESSAGE_SECONDS, transcribe, VOICE_AVAILABLE } from '@/services/voice';
import { useStore } from '@/store/app-store';
import { createStyles, useColors } from '@/theme';
import { confirmAction } from '@/utils/confirm';
import { haptic } from '@/utils/haptics';

/** How long a reply stays on screen before the app opens what the student asked for. */
const RUN_DELAY = 450;

/**
 * ExamVault AI: a study assistant and agent that knows the screen it was opened from and the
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
  const styles = useStyles();
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { data } = useStore();
  const assistant = useAssistant();
  const doAction = useAppActions();
  const [launch] = useState(currentLaunch);
  const [snapshot] = useState(data);
  const [focus, setFocus] = useState<FocusContent | null>(null);
  const [focusState, setFocusState] = useState<'none' | 'loading' | 'ready'>(launch.focus ? 'loading' : 'none');
  const [focusSent, setFocusSent] = useState(false);
  const [input, setInput] = useState('');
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

  const submit = async (text: string) => {
    const question = text.trim();
    if (!question || assistant.busy) return;
    const withFocus = focus && !focusSent ? focus : null;
    const voice = spokenRef.current !== null && spokenRef.current === question;
    spokenRef.current = null;
    if (withFocus) setFocusSent(true);
    setInput('');
    const result = await assistant.send(question, launch.screen, withFocus, { voice });
    if (!result.sent) {
      if (withFocus) setFocusSent(false);
      if (result.fix === 'key') setKeyOpen(true);
      // The question goes back in the box, to send again or change.
      setInput((current) => current || question);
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
    if (!(await confirmAction('Start a new chat?', 'This chat will be cleared. Changes ExamVault AI made in the app and answers you saved stay.', 'New chat', false))) return;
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
      <View style={styles.working}>
        <ActivityIndicator size="small" color={colors.gold} />
        <AppText variant="small">{assistant.status ?? (assistant.draft ? 'Writing…' : 'Thinking…')}</AppText>
      </View>
    </>
  );

  return (
    <Backdrop>
      <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={-insets.bottom} style={styles.flex}>
        <View style={[styles.flex, { paddingTop: insets.top }]}>
          <StackHeader
            title="ExamVault AI"
            subtitle={launch.screen !== 'ExamVault' ? `From ${launch.screen}` : 'Your study assistant'}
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
              // New messages scroll into view, except while the key card is open at the top.
              if (!showKey) scrollRef.current?.scrollToEnd({ animated: true });
            }}>
            {!assistant.loaded ? (
              <View style={styles.loader}>
                <VaultLoader label="Opening ExamVault AI…" />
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
                  return <UserBubble key={row.item.id} item={row.item} />;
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
                  <Icon name={focusSent ? 'checkCircle' : 'sparkles'} size={14} color={colors.gold} />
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
                  <ActivityIndicator size="small" color={colors.gold} />
                  <AppText variant="small" numberOfLines={2} style={styles.flex}>
                    {dictation.draft || 'Writing out what you said…'}
                  </AppText>
                  <IconButton icon="close" label="Stop writing it out" onPress={dictation.stopWriting} size={36} color={colors.textMuted} />
                </View>
              ) : (
                <View style={styles.inputRow}>
                  <TextField
                    placeholder={focus && !focusSent ? 'Ask about this…' : 'Ask, or tell me what to open…'}
                    value={input}
                    onChangeText={setInput}
                    multiline
                    style={styles.flex}
                    inputStyle={styles.input}
                    accessibilityLabel="Message ExamVault AI"
                  />
                  {assistant.busy ? (
                    <IconButton icon="stop" label="Stop" onPress={assistant.stop} size={44} color={colors.danger} />
                  ) : !input.trim() && dictation.available ? (
                    <IconButton icon="mic" label="Speak your question" onPress={dictation.start} size={44} color={colors.gold} />
                  ) : (
                    <IconButton icon="arrowUp" label="Send" onPress={() => submit(input)} size={44} color={colors.gold} disabled={!input.trim()} />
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
        text: 'Gemini writes out what you say. Add your free Gemini key in AI settings to speak to ExamVault AI, even if Pollinations answers.',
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
        text: "ExamVault isn't allowed to use the microphone. Allow it in your phone's settings to speak your questions.",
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
  const styles = useStyles();
  const colors = useColors();
  return (
    <Reveal style={styles.intro}>
      <Card gradient>
        <View style={styles.introHead}>
          <IconBadge name="sparkles" />
          <View style={styles.flex}>
            <AppText variant="heading">Ask me, or tell me what to open</AppText>
            <AppText variant="small">
              I can see {focus ? 'what you were looking at, ' : ''}your courses, timetable, calendar, CGPA, reading, notes, Study Notebook and practice scores. I explain
              step by step and quiz you. Say &quot;take me to the library&quot; or &quot;start a 45-minute reading timer&quot; and I&apos;ll open it: the campus map,
              reading timer, CBT practice, Study Notebook, notes and reminders.
            </AppText>
          </View>
        </View>
        {answering ? (
          <PressableScale onPress={() => router.push('/ai-settings')} accessibilityLabel={`Answering with ${answering}. Change in AI settings.`} style={styles.model}>
            <Icon name="bolt" size={14} color={colors.gold} />
            <AppText variant="caption" style={styles.flex}>
              Answering with {answering}. Tap to change.
            </AppText>
          </PressableScale>
        ) : null}
      </Card>

      <View style={styles.quick}>
        <AppText variant="caption">Jump straight in</AppText>
        {quick.map((chip) => (
          <ActionChip key={chip.label} chip={chip} onPress={() => onRun(chip)} />
        ))}
      </View>

      <View style={styles.quick}>
        <AppText variant="caption">Or ask</AppText>
        <View style={styles.chips}>
          {suggestions.map((s) => (
            <Chip key={s} label={s} icon="sparkles" onPress={() => onAsk(s)} />
          ))}
        </View>
      </View>
    </Reveal>
  );
}

function UserBubble({ item }: { item: ChatRows['user'] }) {
  const styles = useStyles();
  const colors = useColors();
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
      <View style={styles.user}>
        <AppText selectable color={colors.text}>
          {item.text}
        </AppText>
      </View>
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
            <Icon name={saved ? 'bookmarkFill' : 'bookmark'} size={14} color={colors.gold} />
            <AppText variant="smallStrong" color={colors.gold}>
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
  const styles = useStyles();
  const colors = useColors();
  return (
    <PressableScale
      scaleTo={0.97}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={ran ? `${chip.label}. Done. Tap to open again.` : chip.label}
      style={[styles.chip, ran && styles.chipRan]}>
      <View style={[styles.chipIcon, ran && styles.chipIconRan]}>
        <Icon name={chipIcon(chip.action)} size={16} color={ran ? colors.gold : colors.onGold} />
      </View>
      <AppText variant="smallStrong" numberOfLines={2} style={styles.flex}>
        {chip.label}
      </AppText>
      <Icon name={ran ? 'checkCircle' : 'chevronRight'} size={16} color={ran ? colors.success : colors.gold} />
    </PressableScale>
  );
}

function ActionCard({ action, busy, onUndo, onOpen }: { action: AiAction; busy: boolean; onUndo: () => void; onOpen?: () => void }) {
  const styles = useStyles();
  const colors = useColors();
  return (
    <View style={[styles.action, action.undone && styles.actionUndone]}>
      <View style={styles.actionTop}>
        <IconBadge name={action.icon} size={34} tone={action.undone ? 'muted' : 'gold'} />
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
              <AppText variant="smallStrong" color={colors.gold}>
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
  loader: { paddingVertical: Spacing.xxl, alignItems: 'center' },
  headerActions: { flexDirection: 'row', gap: 4 },
  intro: { gap: Spacing.lg },
  introHead: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.md },
  quick: { gap: Spacing.sm },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  userWrap: { alignItems: 'flex-end', gap: 4, marginLeft: Spacing.xxl },
  userMeta: { flexDirection: 'row', alignItems: 'center', gap: 4, maxWidth: '100%' },
  userContext: { flexShrink: 1 },
  user: {
    backgroundColor: c.goldSoft,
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
  working: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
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
    borderColor: c.goldFill,
    backgroundColor: c.goldSoft,
  },
  chipRan: { backgroundColor: c.surfaceRaised, borderColor: c.border },
  chipIcon: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: c.gold },
  chipIconRan: { backgroundColor: c.goldSoft },
  action: {
    gap: Spacing.sm,
    padding: Spacing.sm,
    borderRadius: Radius.md,
    borderWidth: 1,
    borderColor: c.goldFill,
    backgroundColor: c.surfaceRaised,
  },
  actionUndone: { borderColor: c.border, opacity: 0.75 },
  struck: { textDecorationLine: 'line-through' },
  actionTop: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  actionButtons: { flexDirection: 'row', justifyContent: 'flex-end', gap: Spacing.xs },
  smallButton: {
    paddingHorizontal: Spacing.md,
    paddingVertical: 8,
    borderRadius: Radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.borderStrong,
    backgroundColor: c.surfaceRaised,
  },
  notice: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.sm, paddingHorizontal: Spacing.xs },
  noticeWrap: { gap: Spacing.sm, alignItems: 'flex-start' },
  answerFoot: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  saveButton: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: Spacing.sm, paddingVertical: 4, borderRadius: Radius.pill, backgroundColor: c.goldSoft },
  model: { flexDirection: 'row', alignItems: 'center', gap: Spacing.xs, paddingTop: Spacing.xs },
  longNote: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.sm, paddingHorizontal: Spacing.xs },
  composer: {
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.sm,
    gap: Spacing.sm,
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: c.border,
  },
  contextChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    alignSelf: 'flex-start',
    maxWidth: '100%',
    paddingHorizontal: Spacing.md,
    paddingVertical: 6,
    borderRadius: Radius.pill,
    backgroundColor: c.goldSoft,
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
    paddingRight: 4,
    borderRadius: Radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.borderStrong,
    backgroundColor: c.surface,
  },
  inputRow: { flexDirection: 'row', alignItems: 'flex-end', gap: Spacing.sm },
  input: { maxHeight: 120 },
}));
