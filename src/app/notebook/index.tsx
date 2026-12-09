import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, View } from 'react-native';

import { Icon } from '@/components/icon';
import { Reveal } from '@/components/motion';
import { OutputRow, SourceRow } from '@/components/notebook';
import { PressableScale } from '@/components/pressable-scale';
import { Screen, StackHeader } from '@/components/screen';
import { StatusNote, type Status } from '@/components/storefront';
import { AppText } from '@/components/text';
import { Card, GoldButton, SectionHeader, TextField } from '@/components/ui';
import { Radius, Spacing } from '@/constants/theme';
import { useNow } from '@/hooks/use-now';
import { modelLabel, PROVIDERS } from '@/services/ai/providers';
import { activeSetup, geminiSetup, useAiConfig } from '@/services/ai/settings';
import { ACTION_INFO, type NotebookAction } from '@/services/notebook/actions';
import { addLink, addPastedText, addPickedFile, pickFiles } from '@/services/notebook/add';
import { clearRead, startRead, startRun, stopRead, useActiveRuns, useReads } from '@/services/notebook/runs';
import { useStore } from '@/store/app-store';
import type { NotebookSource } from '@/store/types';
import { createStyles, useColors } from '@/theme';
import { haptic } from '@/utils/haptics';

type AddMode = 'none' | 'link' | 'text';

const ACTIONS: Exclude<NotebookAction, 'ask'>[] = ['breakdown', 'keypoints', 'quiz'];

/**
 * The Study Notebook: the student's own files, web pages and pasted notes, read on the phone
 * and kept offline, with one-tap AI study actions on the sources they tick.
 */
export default function NotebookScreen() {
  const styles = useStyles();
  const colors = useColors();
  const { data, dispatch } = useStore();
  const config = useAiConfig();
  const setup = activeSetup(config);
  const reader = geminiSetup(config);
  const reads = useReads();
  const running = useActiveRuns();
  const now = useNow().getTime();
  const { sources, outputs, selected } = data.notebook;
  const [mode, setMode] = useState<AddMode>('none');
  const [link, setLink] = useState('');
  const [pasteTitle, setPasteTitle] = useState('');
  const [pasteText, setPasteText] = useState('');
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [status, setStatus] = useState<Status>(null);

  // Opened to add something, like ExamVault AI's "Add a web page to Study Notebook": the link or
  // text box opens, or the file picker. `go` is new each time, so an open notebook takes it too.
  const asked = useLocalSearchParams<{ add?: string; go?: string }>();
  const [seenGo, setSeenGo] = useState<string>();
  const [pickSoon, setPickSoon] = useState(false);
  /** The box opened for a request: it takes the cursor. */
  const [askedMode, setAskedMode] = useState<AddMode>('none');
  if (asked.go !== seenGo) {
    setSeenGo(asked.go);
    if (asked.go && (asked.add === 'link' || asked.add === 'text')) {
      setMode(asked.add);
      setAskedMode(asked.add);
    }
    // A browser only opens its file picker from a tap on the page, so there the button waits.
    if (asked.go && asked.add === 'file' && Platform.OS !== 'web') setPickSoon(true);
  }

  const ticked = sources.filter((s) => selected.includes(s.id) && s.status === 'ready');
  const readyCount = sources.filter((s) => s.status === 'ready').length;
  const allTicked = readyCount > 0 && ticked.length === readyCount;

  const tick = (source: NotebookSource) => {
    haptic.select();
    dispatch({ type: 'selectNotebookSources', ids: selected.includes(source.id) ? selected.filter((id) => id !== source.id) : [...selected, source.id] });
  };

  const tickAll = () => {
    haptic.select();
    dispatch({ type: 'selectNotebookSources', ids: allTicked ? [] : sources.filter((s) => s.status === 'ready').map((s) => s.id) });
  };

  /** New sources are ticked, so the next action uses them. */
  const finishAdding = (added: NotebookSource[], problems: string[]) => {
    const readable = added.filter((s) => s.status === 'ready').map((s) => s.id);
    if (readable.length) dispatch({ type: 'selectNotebookSources', ids: [...selected, ...readable] });
    const waiting = added.filter((s) => s.status === 'needs-ai');
    if (waiting.length && reader) waiting.forEach((s) => startRead(s, reader, dispatch));
    const names = added.length === 1 ? `"${added[0].title}"` : `${added.length} sources`;
    const parts: string[] = [];
    if (added.length) {
      parts.push(
        waiting.length && !reader
          ? `Added ${names}. ${waiting.length === 1 ? 'It needs' : 'Some need'} AI to read: add a free Gemini key in AI settings.`
          : waiting.length
            ? `Added ${names}. Gemini is reading ${waiting.length === 1 ? 'it' : `${waiting.length} of them`}.`
            : `Added ${names}.`,
      );
    }
    parts.push(...problems);
    if (parts.length) setStatus({ tone: problems.length && !added.length ? 'danger' : 'success', text: parts.join('\n') });
    if (added.length) haptic.success();
    else if (problems.length) haptic.error();
  };

  const addFiles = async () => {
    if (busy) return;
    setStatus(null);
    const files = await pickFiles(true);
    if (!files.length) return;
    const added: NotebookSource[] = [];
    const problems: string[] = [];
    let known = sources;
    for (const [i, file] of files.entries()) {
      const counter = files.length > 1 ? ` (${i + 1} of ${files.length})` : '';
      setBusy(`Reading ${file.name}${counter}…`);
      const outcome = await addPickedFile(file, {
        sources: known,
        dispatch,
        now: Date.now(),
        onProgress: (done, total) => setBusy(`Reading ${file.name}${counter}: page ${done} of ${total}…`),
      });
      if (outcome.ok) {
        added.push(outcome.source);
        known = [outcome.source, ...known];
      } else problems.push(`${outcome.name}: ${outcome.problem}`);
    }
    setBusy(null);
    finishAdding(added, problems);
  };

  // The file picker opens once the screen has slid in.
  const addFilesRef = useRef(addFiles);
  useEffect(() => {
    addFilesRef.current = addFiles;
  });
  useEffect(() => {
    if (!pickSoon) return;
    const timer = setTimeout(() => {
      setPickSoon(false);
      void addFilesRef.current();
    }, 450);
    return () => clearTimeout(timer);
  }, [pickSoon]);

  const submitLink = async () => {
    if (busy || !link.trim()) return;
    setStatus(null);
    setBusy('Fetching the page…');
    const outcome = await addLink(link, { sources, dispatch, now: Date.now() });
    setBusy(null);
    if (outcome.ok) {
      setLink('');
      setMode('none');
      finishAdding([outcome.source], []);
    } else finishAdding([], [outcome.problem]);
  };

  const submitText = async () => {
    if (busy) return;
    const outcome = await addPastedText({ title: pasteTitle, text: pasteText }, { dispatch, now: Date.now() });
    if (outcome.ok) {
      setPasteTitle('');
      setPasteText('');
      setMode('none');
      finishAdding([outcome.source], []);
    } else setStatus({ tone: 'danger', text: outcome.problem });
  };

  const run = (action: NotebookAction) => {
    if (!setup) {
      router.push('/ai-settings');
      return;
    }
    if (!ticked.length) {
      setStatus({ tone: 'danger', text: 'Tick at least one source first.' });
      return;
    }
    if (action === 'ask' && !question.trim()) {
      setStatus({ tone: 'danger', text: 'Type your question first.' });
      return;
    }
    haptic.tap();
    const id = startRun({ action, sources: ticked, question: action === 'ask' ? question : undefined, setup, data: () => data, dispatch });
    if (action === 'ask') setQuestion('');
    router.push({ pathname: '/notebook/run', params: { run: id } });
  };

  const toggleMode = (next: AddMode) => {
    haptic.select();
    setMode((m) => (m === next ? 'none' : next));
  };

  return (
    <Screen
      header={
        <StackHeader
          title="Study Notebook"
          subtitle={`${sources.length} ${sources.length === 1 ? 'source' : 'sources'} · ${outputs.length} saved`}
          ai={ticked.length ? { kind: 'notebook', ids: ticked.map((s) => s.id) } : undefined}
        />
      }>
      <Reveal>
        <Card gradient style={styles.card}>
          <AppText variant="small">
            Add your lecture notes, slides, handouts, textbooks and web pages. Their text is read and kept on this phone, so you can read them offline, then tick
            the ones to study with AI.
          </AppText>
          <View style={styles.addRow}>
            <AddButton icon="upload" label="Add files" onPress={addFiles} />
            <AddButton icon="link" label="Website link" selected={mode === 'link'} onPress={() => toggleMode('link')} />
            <AddButton icon="pencil" label="Paste text" selected={mode === 'text'} onPress={() => toggleMode('text')} />
          </View>
          <AppText variant="caption">PDF, Word, PowerPoint, Excel, text, Markdown, CSV, JSON, EPUB and pictures of your notes.</AppText>
          {mode === 'link' ? (
            <View style={styles.form}>
              <TextField
                icon="globe"
                placeholder="Paste a link: an article, lecture page or Google Doc"
                value={link}
                onChangeText={setLink}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                returnKeyType="go"
                onSubmitEditing={submitLink}
                autoFocus={askedMode === 'link'}
                accessibilityLabel="Website link"
              />
              <GoldButton label="Add link" icon="plus" disabled={!link.trim()} loading={busy === 'Fetching the page…'} onPress={submitLink} />
              <AppText variant="caption">
                The page is fetched by this phone. If it can&apos;t be read that way, its link goes to the r.jina.ai reader service, which fetches the text.
                Google Docs, Sheets and Slides work when anyone with the link can open them.
              </AppText>
            </View>
          ) : null}
          {mode === 'text' ? (
            <View style={styles.form}>
              <TextField placeholder="Title (optional)" value={pasteTitle} onChangeText={setPasteTitle} accessibilityLabel="Title" />
              <TextField
                placeholder="Paste or type your notes"
                value={pasteText}
                onChangeText={setPasteText}
                autoFocus={askedMode === 'text'}
                multiline
                inputStyle={styles.pasteInput}
                accessibilityLabel="Text to add"
              />
              <GoldButton label="Add text" icon="plus" disabled={!pasteText.trim()} onPress={submitText} />
            </View>
          ) : null}
          {busy ? (
            <View style={styles.row}>
              <ActivityIndicator color={colors.gold} />
              <AppText variant="small" style={styles.flex}>
                {busy}
              </AppText>
            </View>
          ) : null}
          <StatusNote status={status} />
        </Card>
      </Reveal>

      <Reveal index={1}>
        <SectionHeader title={`Your sources${sources.length ? ` (${ticked.length} ticked)` : ''}`} action={readyCount ? (allTicked ? 'Untick all' : 'Tick all') : undefined} onAction={tickAll} />
      </Reveal>
      {sources.length ? (
        sources.map((source) => (
          <SourceRow
            key={source.id}
            source={source}
            ticked={selected.includes(source.id) && source.status === 'ready'}
            onTick={() => tick(source)}
            read={reads.get(source.id)}
            canRead={!!reader}
            onRead={() => {
              clearRead(source.id);
              if (reader) startRead(source, reader, dispatch);
            }}
            onStop={() => stopRead(source.id)}
          />
        ))
      ) : (
        <Card style={styles.card}>
          <View style={styles.row}>
            <Icon name="book" size={18} color={colors.gold} />
            <AppText variant="bodyStrong" style={styles.flex}>
              Nothing here yet
            </AppText>
          </View>
          <AppText variant="small">
            Add a PDF of your lecture notes, a photo of the board, or a link to an article. Then tick it and tap Full topic breakdown, Exam key points or Practice
            quiz.
          </AppText>
        </Card>
      )}

      <Reveal index={2}>
        <SectionHeader title="Study with AI" />
      </Reveal>
      <Card style={styles.card}>
        {setup ? (
          <AppText variant="small">
            {ticked.length
              ? `Using ${ticked.length === 1 ? `"${ticked[0].title}"` : `${ticked.length} ticked sources`} with ${modelLabel(setup.provider, setup.model)}.`
              : 'Tick one or more sources above, then pick what to make.'}
          </AppText>
        ) : (
          <View style={styles.form}>
            <AppText variant="small">Turn on ExamVault AI to use these: add a free Google Gemini key (or a Pollinations key) in AI settings.</AppText>
            <GoldButton label="Open AI settings" icon="settings" onPress={() => router.push('/ai-settings')} />
          </View>
        )}
        <View style={styles.actions}>
          {ACTIONS.map((action) => (
            <PressableScale
              key={action}
              onPress={() => run(action)}
              disabled={!setup || !ticked.length}
              accessibilityLabel={`${ACTION_INFO[action].label}. ${ACTION_INFO[action].blurb}`}
              accessibilityState={{ disabled: !setup || !ticked.length }}
              style={[styles.action, (!setup || !ticked.length) && styles.actionOff]}>
              <Icon name={ACTION_INFO[action].icon} size={22} color={setup && ticked.length ? colors.gold : colors.textMuted} />
              <AppText variant="smallStrong" numberOfLines={2}>
                {ACTION_INFO[action].label}
              </AppText>
              <AppText variant="caption" numberOfLines={3}>
                {ACTION_INFO[action].blurb}
              </AppText>
            </PressableScale>
          ))}
        </View>
        <AppText variant="smallStrong">{ACTION_INFO.ask.label}</AppText>
        <TextField
          icon="sparkles"
          placeholder="Ask a question about the ticked sources"
          value={question}
          onChangeText={setQuestion}
          returnKeyType="send"
          onSubmitEditing={() => run('ask')}
          editable={!!setup}
          accessibilityLabel="Question about your sources"
          right={
            question.trim() ? (
              <PressableScale onPress={() => run('ask')} accessibilityLabel="Ask" hitSlop={8}>
                <Icon name="send" size={20} color={colors.gold} />
              </PressableScale>
            ) : null
          }
        />
        <AppText variant="caption">Answers come only from the sources you ticked, with each point&apos;s source named.</AppText>
        {setup?.provider === 'gemini' ? <AppText variant="caption">{PROVIDERS.gemini.privacy}</AppText> : null}
      </Card>

      {running.length || outputs.length ? (
        <Reveal index={3}>
          <SectionHeader title="Saved for offline reading" />
        </Reveal>
      ) : null}
      {running.map((r) => (
        <PressableScale
          key={r.id}
          highlight
          onPress={() => router.push({ pathname: '/notebook/run', params: { run: r.id } })}
          accessibilityLabel={`${ACTION_INFO[r.action].working} Open`}
          style={styles.running}>
          <ActivityIndicator color={colors.gold} />
          <View style={styles.flex}>
            <AppText variant="bodyStrong" numberOfLines={1}>
              {ACTION_INFO[r.action].working}
            </AppText>
            <AppText variant="small" numberOfLines={1}>
              {r.question ? `"${r.question}"` : r.sourceTitles.join(', ')}
            </AppText>
          </View>
          <Icon name="chevronRight" size={14} color={colors.textMuted} />
        </PressableScale>
      ))}
      {outputs.map((output) => (
        <OutputRow key={output.id} output={output} now={now} />
      ))}
      {outputs.length ? (
        <AppText variant="caption">Saved answers from ExamVault AI chats appear here too: tap Save under an answer.</AppText>
      ) : null}
    </Screen>
  );
}

function AddButton({ icon, label, onPress, selected }: { icon: 'upload' | 'link' | 'pencil'; label: string; onPress: () => void; selected?: boolean }) {
  const styles = useStyles();
  const colors = useColors();
  return (
    <PressableScale onPress={onPress} accessibilityLabel={label} accessibilityState={{ selected }} style={[styles.add, selected && styles.addOn]}>
      <Icon name={icon} size={22} color={colors.gold} />
      <AppText variant="smallStrong" numberOfLines={1}>
        {label}
      </AppText>
    </PressableScale>
  );
}

const useStyles = createStyles((c) => ({
  flex: { flex: 1 },
  card: { gap: Spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  form: { gap: Spacing.sm },
  pasteInput: { minHeight: 140, textAlignVertical: 'top' },
  addRow: { flexDirection: 'row', gap: Spacing.sm },
  add: {
    flex: 1,
    alignItems: 'center',
    gap: 6,
    paddingVertical: Spacing.md,
    paddingHorizontal: Spacing.xs,
    borderRadius: Radius.lg,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surface,
  },
  addOn: { borderColor: c.goldFill, backgroundColor: c.goldSoft },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  action: {
    flexGrow: 1,
    flexBasis: '30%',
    minWidth: 100,
    gap: 4,
    padding: Spacing.md,
    borderRadius: Radius.lg,
    borderWidth: 1,
    borderColor: c.goldFill,
    backgroundColor: c.goldSoft,
  },
  actionOff: { borderColor: c.border, backgroundColor: c.surface, opacity: 0.7 },
  running: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    padding: Spacing.md,
    borderRadius: Radius.lg,
    borderWidth: 1,
    borderColor: c.goldFill,
    backgroundColor: c.goldSoft,
  },
}));
