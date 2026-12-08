import { router, type Href } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, ScrollView, StyleSheet, View, type ScrollViewInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ChatText } from '@/components/ai';
import { Icon } from '@/components/icon';
import { Reveal, VaultLoader } from '@/components/motion';
import { PressableScale } from '@/components/pressable-scale';
import { Backdrop, StackHeader } from '@/components/screen';
import { StatusNote, type Status } from '@/components/storefront';
import { AppText } from '@/components/text';
import { Card, Chip, GhostButton, GoldButton, IconBadge, IconButton, TextField } from '@/components/ui';
import { MaxContentWidth, Radius, Spacing } from '@/constants/theme';
import { useAssistant } from '@/hooks/use-assistant';
import { describeFocus, suggestionsFor, type FocusContent } from '@/services/ai/context';
import { maskKey } from '@/services/ai/key';
import { currentLaunch } from '@/services/ai/launch';
import { linkTarget } from '@/services/ai/links';
import type { AiAction, AiLink, ChatItem } from '@/services/ai/types';
import { useStore } from '@/store/app-store';
import { createStyles, useColors } from '@/theme';
import { confirmAction } from '@/utils/confirm';
import { openPortal } from '@/utils/portal';

const CONSOLE_KEYS_URL = 'https://platform.claude.com/settings/keys';

/**
 * ExamVault AI: a study assistant and agent that knows the screen it was opened from and
 * the student's data on the phone, tutors, and makes changes in the app when asked.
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
  const [launch] = useState(currentLaunch);
  const [snapshot] = useState(data);
  const [focus, setFocus] = useState<FocusContent | null>(null);
  const [focusState, setFocusState] = useState<'none' | 'loading' | 'ready'>(launch.focus ? 'loading' : 'none');
  const [focusSent, setFocusSent] = useState(false);
  const [input, setInput] = useState('');
  const [keyOpen, setKeyOpen] = useState(false);
  const scrollRef = useRef<ScrollViewInstance>(null);
  const autoAsked = useRef(false);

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

  const submit = async (text: string) => {
    const question = text.trim();
    if (!question || assistant.busy) return;
    const withFocus = focus && !focusSent ? focus : null;
    if (withFocus) setFocusSent(true);
    setInput('');
    const result = await assistant.send(question, launch.screen, withFocus);
    if (!result.sent) {
      if (withFocus) setFocusSent(false);
      if (result.keyProblem) setKeyOpen(true);
      // The question goes back in the box, to send again or change.
      setInput((current) => current || question);
    }
  };

  // A button like "Explain this question" opens the assistant with its question: ask it at once.
  const prompt = launch.prompt;
  const canAsk = assistant.loaded && !!assistant.apiKey && focusState !== 'loading' && !assistant.busy;
  useEffect(() => {
    if (!prompt || !canAsk) return;
    const timer = setTimeout(() => {
      if (autoAsked.current) return;
      autoAsked.current = true;
      submit(prompt);
    }, 0);
    return () => clearTimeout(timer);
  });

  const showKey = assistant.loaded && (!assistant.apiKey || keyOpen);
  const empty = !assistant.items.length && !assistant.busy;
  const suggestions = suggestionsFor(launch.focus, launch.screen);

  // The key card sits above the chat: scroll up to it when it opens.
  useEffect(() => {
    if (showKey) scrollRef.current?.scrollTo({ y: 0, animated: true });
  }, [showKey]);

  const openLink = (link: AiLink) => {
    const target = linkTarget(link, data);
    if (target.kind === 'web') openPortal(target.url, target.title);
    else if (target.kind === 'route') router.push({ pathname: target.pathname, params: target.params } as Href);
    else assistant.notice(target.reason);
  };

  const newChat = async () => {
    if (!(await confirmAction('Start a new chat?', 'This chat will be cleared. Changes ExamVault AI made in the app stay.', 'New chat', false))) return;
    assistant.newChat();
    setFocusSent(false);
  };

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
              assistant.apiKey ? (
                <View style={styles.headerActions}>
                  {assistant.items.length ? <IconButton icon="edit" label="New chat" onPress={newChat} size={36} /> : null}
                  <IconButton icon="key" label="Claude API key" onPress={() => setKeyOpen((open) => !open)} size={36} />
                </View>
              ) : null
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
              <KeyCard
                current={assistant.apiKey}
                onSave={async (value) => {
                  const result = await assistant.saveKey(value);
                  if (!result.error) setKeyOpen(false);
                  return result;
                }}
                onRemove={async () => {
                  if (await confirmAction('Remove your key?', 'ExamVault AI stops working on this phone until you add a key again.', 'Remove')) {
                    await assistant.removeKey();
                  }
                }}
                onClose={assistant.apiKey ? () => setKeyOpen(false) : undefined}
              />
            ) : empty ? (
              <Intro suggestions={suggestions} onAsk={submit} focus={focus} />
            ) : null}

            {assistant.items.map((item) => (
              <ChatRow key={item.id} item={item} onUndo={() => assistant.undo(item.id)} onOpen={openLink} busy={assistant.busy} />
            ))}

            {assistant.busy ? (
              <View style={styles.answer}>
                {assistant.draft ? <ChatText text={assistant.draft} /> : null}
                <View style={styles.working}>
                  <ActivityIndicator size="small" color={colors.gold} />
                  <AppText variant="small">{assistant.status ?? (assistant.draft ? 'Writing…' : 'Thinking…')}</AppText>
                </View>
              </View>
            ) : null}

            {/* After the first answer, the starting questions not yet asked. */}
            {!assistant.busy && assistant.items.length === 2 && assistant.items[1].type === 'assistant' ? (
              <View style={styles.chips}>
                {suggestions
                  .filter((s) => !assistant.items.some((i) => i.type === 'user' && i.text === s))
                  .map((s) => (
                    <Chip key={s} label={s} onPress={() => submit(s)} />
                  ))}
              </View>
            ) : null}

            {assistant.long ? (
              <View style={styles.longNote}>
                <Icon name="info" size={16} color={colors.textMuted} />
                <AppText variant="small" style={styles.flex}>
                  This chat is getting long, so answers are slower and use more credit. A new chat starts fresh.
                </AppText>
              </View>
            ) : null}
          </ScrollView>

          {assistant.apiKey && !showKey ? (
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
              <View style={styles.inputRow}>
                <TextField
                  placeholder={focus && !focusSent ? 'Ask about this…' : 'Ask ExamVault AI…'}
                  value={input}
                  onChangeText={setInput}
                  multiline
                  style={styles.flex}
                  inputStyle={styles.input}
                  accessibilityLabel="Message ExamVault AI"
                />
                {assistant.busy ? (
                  <IconButton icon="stop" label="Stop" onPress={assistant.stop} size={44} color={colors.danger} />
                ) : (
                  <IconButton icon="arrowUp" label="Send" onPress={() => submit(input)} size={44} color={colors.gold} disabled={!input.trim()} />
                )}
              </View>
            </View>
          ) : null}
        </View>
      </KeyboardAvoidingView>
    </Backdrop>
  );
}

function Intro({ suggestions, onAsk, focus }: { suggestions: string[]; onAsk: (text: string) => void; focus: FocusContent | null }) {
  const styles = useStyles();
  return (
    <Reveal style={styles.intro}>
      <Card gradient>
        <View style={styles.introHead}>
          <IconBadge name="sparkles" />
          <View style={styles.flex}>
            <AppText variant="heading">Ask me anything you&apos;re studying</AppText>
            <AppText variant="small">
              I can see {focus ? 'what you were looking at, ' : ''}your courses, timetable, calendar, CGPA, reading, notes and practice scores. I explain step by step, quiz
              you, and add things for you: notes, exam dates, classes, results and practice questions.
            </AppText>
          </View>
        </View>
      </Card>
      <View style={styles.chips}>
        {suggestions.map((s) => (
          <Chip key={s} label={s} icon="sparkles" onPress={() => onAsk(s)} />
        ))}
      </View>
    </Reveal>
  );
}

function ChatRow({ item, onUndo, onOpen, busy }: { item: ChatItem; onUndo: () => void; onOpen: (link: AiLink) => void; busy: boolean }) {
  const styles = useStyles();
  const colors = useColors();
  switch (item.type) {
    case 'user':
      return (
        <View style={styles.userWrap}>
          {item.context ? (
            <AppText variant="caption" style={styles.userContext} numberOfLines={1}>
              {item.context}
            </AppText>
          ) : null}
          <View style={styles.user}>
            <AppText selectable color={colors.text}>
              {item.text}
            </AppText>
          </View>
        </View>
      );
    case 'assistant':
      return (
        <View style={styles.answer}>
          <ChatText text={item.text} />
          {item.status ? (
            <AppText variant="small" color={colors.textMuted}>
              {item.status === 'cut' ? 'This answer was cut short. Ask me to continue.' : 'Stopped.'}
            </AppText>
          ) : null}
        </View>
      );
    case 'action':
      return <ActionCard action={item.action} onUndo={onUndo} onOpen={onOpen} busy={busy} />;
    case 'link':
      return <GoldButton label={item.link.label} icon="arrowRight" onPress={() => onOpen(item.link)} style={styles.linkButton} />;
    case 'notice':
      return (
        <View style={styles.notice}>
          <Icon name={item.tone === 'danger' ? 'wrong' : 'info'} size={16} color={item.tone === 'danger' ? colors.danger : colors.textMuted} />
          <AppText variant="small" color={item.tone === 'danger' ? colors.danger : colors.textSecondary} style={styles.flex}>
            {item.text}
          </AppText>
        </View>
      );
  }
}

function ActionCard({ action, onUndo, onOpen, busy }: { action: AiAction; onUndo: () => void; onOpen: (link: AiLink) => void; busy: boolean }) {
  const styles = useStyles();
  const colors = useColors();
  return (
    <View style={[styles.action, action.undone && styles.actionUndone]}>
      <IconBadge name={action.icon} size={34} tone={action.undone ? 'muted' : 'gold'} />
      <View style={styles.flex}>
        <AppText variant="smallStrong" style={action.undone ? styles.struck : null}>
          {action.title}
        </AppText>
        <AppText variant="small" numberOfLines={2}>
          {action.undone ? `Undone · ${action.detail}` : action.detail}
        </AppText>
      </View>
      {!action.undone ? (
        <View style={styles.actionButtons}>
          {action.open ? (
            <PressableScale onPress={() => action.open && onOpen(action.open)} accessibilityLabel={action.open.label} hitSlop={6} style={styles.smallButton}>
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

function KeyCard({
  current,
  onSave,
  onRemove,
  onClose,
}: {
  current: string | null;
  onSave: (value: string) => Promise<{ error?: string; note?: string }>;
  onRemove: () => void;
  onClose?: () => void;
}) {
  const styles = useStyles();
  const [value, setValue] = useState('');
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<Status>(null);

  const save = async () => {
    setSaving(true);
    setStatus(null);
    const result = await onSave(value);
    setSaving(false);
    if (result.error) setStatus({ tone: 'danger', text: result.error });
    else {
      setValue('');
      if (result.note) setStatus({ tone: 'success', text: result.note });
    }
  };

  return (
    <Reveal>
      <Card gradient style={styles.keyCard}>
        <View style={styles.introHead}>
          <IconBadge name="sparkles" />
          <View style={styles.flex}>
            <AppText variant="heading">{current ? 'Your Claude API key' : 'Turn on ExamVault AI'}</AppText>
            <AppText variant="small">
              ExamVault AI runs on Claude by Anthropic, with your own Claude API key. The key stays in this phone&apos;s secure storage and goes only to
              Anthropic. Each question uses a little of the credit on your Anthropic account.
            </AppText>
          </View>
        </View>
        {current ? (
          <AppText variant="small">
            Key in use: <AppText variant="smallStrong">{maskKey(current)}</AppText>
          </AppText>
        ) : null}
        <TextField
          icon="key"
          placeholder={current ? 'Paste a new key' : 'Paste your key (sk-ant-…)'}
          value={value}
          onChangeText={setValue}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          accessibilityLabel="Claude API key"
          onSubmitEditing={save}
        />
        <StatusNote status={status} />
        <GoldButton label={saving ? 'Checking the key…' : 'Save key'} icon="check" loading={saving} disabled={!value.trim()} onPress={save} />
        <GhostButton label="Get a key in the Claude Console" icon="openExternal" onPress={() => openPortal(CONSOLE_KEYS_URL, 'Claude Console')} />
        {current ? <GhostButton label="Remove my key" icon="trash" tone="danger" onPress={onRemove} /> : null}
        {onClose ? <GhostButton label="Back to the chat" onPress={onClose} /> : null}
      </Card>
    </Reveal>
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
  intro: { gap: Spacing.md },
  introHead: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.md },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  userWrap: { alignItems: 'flex-end', gap: 4, marginLeft: Spacing.xxl },
  userContext: { maxWidth: '100%' },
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
  working: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  action: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    padding: Spacing.md,
    borderRadius: Radius.lg,
    borderWidth: 1,
    borderColor: c.goldFill,
    backgroundColor: c.surface,
  },
  actionUndone: { borderColor: c.border, opacity: 0.75 },
  struck: { textDecorationLine: 'line-through' },
  actionButtons: { flexDirection: 'row', gap: Spacing.xs },
  smallButton: {
    paddingHorizontal: Spacing.md,
    paddingVertical: 8,
    borderRadius: Radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.borderStrong,
    backgroundColor: c.surfaceRaised,
  },
  linkButton: { alignSelf: 'flex-start' },
  notice: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.sm, paddingHorizontal: Spacing.xs },
  longNote: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.sm, paddingHorizontal: Spacing.xs },
  keyCard: { gap: Spacing.md },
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
  inputRow: { flexDirection: 'row', alignItems: 'flex-end', gap: Spacing.sm },
  input: { maxHeight: 120 },
}));
