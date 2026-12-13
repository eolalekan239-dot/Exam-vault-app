import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Platform, View } from 'react-native';

import { AddStatus, AttachGrid, type AttachOption } from '@/components/attach';
import { Icon } from '@/components/icon';
import { Reveal } from '@/components/motion';
import { OutputRow, SourceRow } from '@/components/notebook';
import { PressableScale } from '@/components/pressable-scale';
import { Screen, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { Card, EmptyState, GhostButton, PrimaryButton, IconButton, SectionHeader, TextField } from '@/components/ui';
import { Radius, Spacing } from '@/constants/theme';
import { useNotebookAdder, type PickFrom } from '@/hooks/use-notebook-adder';
import { useNow } from '@/hooks/use-now';
import { modelLabel, PROVIDERS } from '@/services/ai/providers';
import { activeSetup, geminiSetup, useAiConfig } from '@/services/ai/settings';
import { ACTION_INFO, type NotebookAction } from '@/services/notebook/actions';
import { cleanTitle, contentsLine, deleteNotebook, kindOfSource, sourcesIn, type SourceKind } from '@/services/notebook/notebooks';
import { clearRead, startRead, startRun, stopRead, useActiveRuns, useReads } from '@/services/notebook/runs';
import { useStore } from '@/store/app-store';
import type { Notebook, NotebookSource } from '@/store/types';
import { createStyles, useColors, useTokens } from '@/theme';
import { moduleAccent, space, tint } from '@/theme/tokens';
import { ThinkingIndicator } from '@/ui/glow-mark';
import { Shimmer } from '@/ui/skeleton';
import { confirmAction } from '@/utils/confirm';
import { haptic } from '@/utils/haptics';
import { timeAgo } from '@/utils/time';

const ADD_OPTIONS: AttachOption[] = ['photos', 'camera', 'video', 'record', 'file', 'link', 'text'];
const PICKERS: PickFrom[] = ['photos', 'camera', 'video', 'record', 'file'];
const TOOLS: Exclude<NotebookAction, 'ask'>[] = ['breakdown', 'keypoints', 'quiz'];

/** How Notebook Mode groups what's in a notebook. */
const GROUPS: { kind: SourceKind; title: string }[] = [
  { kind: 'photo', title: 'Photos' },
  { kind: 'video', title: 'Videos' },
  { kind: 'file', title: 'Documents' },
  { kind: 'link', title: 'Website links' },
  { kind: 'text', title: 'Text' },
];

const isPicker = (value: string | undefined): value is PickFrom => PICKERS.includes(value as PickFrom);

/**
 * Notebook Mode: one notebook's photos, videos, documents, links and text, with one-tap AI
 * study tools on them: a complete breakdown, exam key points, a practice quiz, and answers to
 * the student's questions taken only from the notebook. Opened from the Study Notebook, from a
 * notebook attached in SchoolVault AI's chat, or by asking SchoolVault AI to study a notebook.
 */
export default function NotebookModeScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data } = useStore();
  const notebook = data.notebook.notebooks.find((n) => n.id === id);
  if (!notebook) {
    return (
      <Screen header={<StackHeader title="Study Notebook" ai={false} />}>
        <EmptyState icon="book" title="This notebook isn't here" body="It may have been deleted." action="Open Study Notebook" onAction={() => router.replace('/notebook')} />
      </Screen>
    );
  }
  return <NotebookMode key={notebook.id} notebook={notebook} />;
}

function NotebookMode({ notebook }: { notebook: Notebook }) {
  const { accents, color } = useTokens();
  const NOTEBOOK = accents[moduleAccent.notebook];
  const AI = accents[moduleAccent.ai];
  const styles = useStyles();
  const colors = useColors();
  const { data, dispatch } = useStore();
  const config = useAiConfig();
  const setup = activeSetup(config);
  const reader = geminiSetup(config);
  const reads = useReads();
  const running = useActiveRuns().filter((r) => r.notebookId === notebook.id);
  const now = useNow().getTime();
  const adder = useNotebookAdder(() => notebook.id);
  const [form, setForm] = useState<'link' | 'text' | null>(null);
  const [link, setLink] = useState('');
  const [pasteTitle, setPasteTitle] = useState('');
  const [pasteText, setPasteText] = useState('');
  const [question, setQuestion] = useState('');
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(notebook.title);
  const [toolNote, setToolNote] = useState<string | null>(null);
  /** Groups the student folded away. */
  const [closed, setClosed] = useState<SourceKind[]>([]);

  // Opened to add something (SchoolVault AI's "Add photos to CHM 101", or the chat's attach
  // options): the link or text box opens, or the picker. `go` is new each time.
  const asked = useLocalSearchParams<{ add?: string; go?: string }>();
  const [seenGo, setSeenGo] = useState<string>();
  const [pickSoon, setPickSoon] = useState<PickFrom | null>(null);
  /** On the web a picker opens only from a tap on the page, so the tile asked for is marked instead. */
  const [marked, setMarked] = useState<AttachOption | null>(null);
  /** The box opened for a request: it takes the cursor. */
  const [askedForm, setAskedForm] = useState<'link' | 'text' | null>(null);
  if (asked.go !== seenGo) {
    setSeenGo(asked.go);
    if (asked.go && (asked.add === 'link' || asked.add === 'text')) {
      setForm(asked.add);
      setAskedForm(asked.add);
    } else if (asked.go && isPicker(asked.add)) {
      if (Platform.OS === 'web') setMarked(asked.add);
      else setPickSoon(asked.add);
    }
  }

  const book = data.notebook;
  const sources = sourcesIn(book, notebook.id);
  const ready = sources.filter((s) => s.status === 'ready');
  const ticked = ready.filter((s) => book.selected.includes(s.id));
  const using = ticked.length ? ticked : ready;
  const reading = sources.filter((s) => reads.get(s.id)?.phase === 'running');
  const outputs = book.outputs.filter((o) => o.notebookId === notebook.id);
  const allTicked = ready.length > 0 && ticked.length === ready.length;

  const pick = (from: PickFrom) => {
    setMarked(null);
    void adder.add(from).then((added) => {
      // With some sources ticked, new ones are ticked too, so the next study action uses them.
      const readable = added.filter((s) => s.status === 'ready').map((s) => s.id);
      if (readable.length && ticked.length) dispatch({ type: 'selectNotebookSources', ids: [...book.selected, ...readable] });
    });
  };

  // The picker opens once the screen has slid in.
  const pickRef = useRef(pick);
  useEffect(() => {
    pickRef.current = pick;
  });
  useEffect(() => {
    if (!pickSoon) return;
    const timer = setTimeout(() => {
      setPickSoon(null);
      pickRef.current(pickSoon);
    }, 450);
    return () => clearTimeout(timer);
  }, [pickSoon]);

  const choose = (option: AttachOption) => {
    if (option === 'link' || option === 'text') {
      setMarked(null);
      setForm((f) => (f === option ? null : option));
      return;
    }
    if (option !== 'saved') pick(option);
  };

  const submitLink = async () => {
    const added = await adder.addUrl(link);
    if (added) {
      setLink('');
      setForm(null);
    }
  };

  const submitText = async () => {
    const added = await adder.addText(pasteTitle, pasteText);
    if (added) {
      setPasteTitle('');
      setPasteText('');
      setForm(null);
    }
  };

  const tick = (source: NotebookSource) => {
    haptic.select();
    dispatch({ type: 'selectNotebookSources', ids: book.selected.includes(source.id) ? book.selected.filter((x) => x !== source.id) : [...book.selected, source.id] });
  };

  const tickAll = () => {
    haptic.select();
    const mine = new Set(ready.map((s) => s.id));
    dispatch({ type: 'selectNotebookSources', ids: allTicked ? book.selected.filter((x) => !mine.has(x)) : [...book.selected, ...mine] });
  };

  const run = (action: NotebookAction) => {
    if (!setup) {
      router.push('/ai-settings');
      return;
    }
    if (!using.length) {
      setToolNote(reading.length ? 'Gemini is still reading your sources. Try again when it has finished.' : 'Add something that can be read first.');
      return;
    }
    if (action === 'ask' && !question.trim()) {
      setToolNote('Type your question first.');
      return;
    }
    setToolNote(null);
    haptic.tap();
    const id = startRun({ action, sources: using, question: action === 'ask' ? question : undefined, setup, data: () => data, dispatch });
    if (action === 'ask') setQuestion('');
    router.push({ pathname: '/notebook/run', params: { run: id } });
  };

  const saveName = () => {
    const title = cleanTitle(name);
    if (title && title !== notebook.title) dispatch({ type: 'saveNotebook', notebook: { ...notebook, title } });
    setName(title || notebook.title);
    setRenaming(false);
  };

  const remove = async () => {
    const what = contentsLine(sources);
    const body = sources.length
      ? `Its ${what.toLowerCase()} are deleted from this phone. Write-ups made from it stay in your Study Notebook.`
      : 'It is empty, so nothing else is deleted.';
    if (!(await confirmAction(`Delete "${notebook.title}"?`, body, 'Delete'))) return;
    if (router.canGoBack()) router.back();
    else router.replace('/notebook');
    await deleteNotebook(book, notebook.id, dispatch);
  };

  const toolsOff = !setup || !using.length;
  const addCard = (
    <Card style={styles.card}>
      <View style={styles.row}>
        <Icon name="plus" size={16} color={NOTEBOOK.fg} />
        <AppText variant="bodyStrong" style={styles.flex}>
          {sources.length ? 'Add more' : 'Add to this notebook'}
        </AppText>
      </View>
      {!sources.length ? (
        <AppText variant="small">
          Photos of the board, slides or your notes, lecture videos, PDFs, Word and PowerPoint files, web pages and pasted text. Gemini reads photos and writes out
          videos, so you can study them all together.
        </AppText>
      ) : null}
      <AttachGrid options={ADD_OPTIONS} onPick={choose} active={form ?? marked} disabled={!!adder.busy} />
      {marked ? <AppText variant="caption">Tap {marked === 'file' ? 'Document' : marked === 'record' ? 'Record video' : marked[0].toUpperCase() + marked.slice(1)} to choose.</AppText> : null}
      {form === 'link' ? (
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
            autoFocus={askedForm === 'link'}
            accessibilityLabel="Website link"
          />
          <PrimaryButton label="Add link" icon="plus" disabled={!link.trim()} loading={adder.busy === 'Fetching the page…'} onPress={submitLink} />
          <AppText variant="caption">
            The page is fetched by this phone. If it can&apos;t be read that way, its link goes to the r.jina.ai reader service, which fetches the text. Google Docs,
            Sheets and Slides work when anyone with the link can open them.
          </AppText>
        </View>
      ) : null}
      {form === 'text' ? (
        <View style={styles.form}>
          <TextField placeholder="Title (optional)" value={pasteTitle} onChangeText={setPasteTitle} accessibilityLabel="Title" />
          <TextField
            placeholder="Paste or type your notes"
            value={pasteText}
            onChangeText={setPasteText}
            autoFocus={askedForm === 'text'}
            multiline
            inputStyle={styles.pasteInput}
            accessibilityLabel="Text to add"
          />
          <PrimaryButton label="Add text" icon="plus" disabled={!pasteText.trim()} onPress={submitText} />
        </View>
      ) : null}
      {adder.busy ? (
        <View style={styles.busy} accessibilityLiveRegion="polite">
          <AppText variant="small" color={color.textMuted}>
            {adder.busy}
          </AppText>
          <View style={styles.busyTrack}>
            <Shimmer strength={0.5} />
          </View>
        </View>
      ) : null}
      <AddStatus status={adder.status} />
    </Card>
  );

  return (
    <Screen
      header={
        <StackHeader
          title="Notebook Mode"
          ai={{ kind: 'notebook', id: notebook.id, ...(ticked.length ? { ids: ticked.map((s) => s.id) } : null) }}
          right={
            <View style={styles.headerActions}>
              <IconButton icon="edit" label="Rename this notebook" onPress={() => setRenaming((r) => !r)} size={36} />
              <IconButton icon="trash" label="Delete this notebook" onPress={remove} size={36} />
            </View>
          }
        />
      }>
      <Reveal>
        <View style={styles.docHead}>
          <AppText variant="title" accessibilityRole="header">
            {notebook.title}
          </AppText>
          <AppText variant="small" color={color.textMuted} tabular>
            {sources.length ? contentsLine(sources) : 'Empty'}
            {outputs.length ? ` · ${outputs.length} ${outputs.length === 1 ? 'write-up' : 'write-ups'}` : ''} · Updated {timeAgo(notebook.updatedAt, now)}
          </AppText>
        </View>
      </Reveal>

      {renaming ? (
        <Card style={styles.card}>
          <TextField
            icon="book"
            placeholder="Notebook name, like CHM 101 or Organic chemistry"
            value={name}
            onChangeText={setName}
            autoFocus
            returnKeyType="done"
            onSubmitEditing={saveName}
            maxLength={80}
            accessibilityLabel="Notebook name"
          />
          <View style={styles.buttons}>
            <GhostButton
              label="Cancel"
              onPress={() => {
                setName(notebook.title);
                setRenaming(false);
              }}
              style={styles.flex}
            />
            <PrimaryButton label="Save name" icon="check" disabled={!cleanTitle(name)} onPress={saveName} style={styles.flex} />
          </View>
        </Card>
      ) : null}

      {!sources.length ? <Reveal>{addCard}</Reveal> : null}

      <Reveal index={1}>
        <Card gradient accent={moduleAccent.notebook} style={styles.card}>
          <View style={styles.row}>
            <Icon name="sparkles" size={16} color={AI.fg} />
            <AppText variant="bodyStrong" style={styles.flex}>
              Study this notebook with AI
            </AppText>
          </View>
          {setup ? (
            <AppText variant="small">
              {using.length
                ? `${ticked.length ? `Using the ${ticked.length === 1 ? 'ticked source' : `${ticked.length} ticked sources`}` : `Using ${ready.length === 1 ? 'its one source' : `all ${ready.length} sources`}`} with ${modelLabel(setup.provider, setup.model)}.`
                : sources.length
                  ? reading.length
                    ? `Gemini is reading ${reading.length === 1 ? 'a source' : `${reading.length} sources`}. The tools work once it has finished.`
                    : 'Nothing here has been read yet. Read your photos and videos with AI below, or add a document or link.'
                  : 'Add photos, videos, documents or links above, then study them here with one tap.'}
            </AppText>
          ) : (
            <View style={styles.form}>
              <AppText variant="small">Turn on SchoolVault AI to use these: add a free Google Gemini key (or a Pollinations key) in AI settings.</AppText>
              <PrimaryButton label="Open AI settings" icon="settings" onPress={() => router.push('/ai-settings')} />
            </View>
          )}
          <View style={styles.tools}>
            {TOOLS.map((action) => (
              <PressableScale
                key={action}
                onPress={() => run(action)}
                disabled={toolsOff}
                accessibilityLabel={`${ACTION_INFO[action].label}. ${ACTION_INFO[action].blurb}`}
                accessibilityState={{ disabled: toolsOff }}
                style={[styles.tool, toolsOff && styles.toolOff]}>
                <View style={[styles.toolIcon, !toolsOff && { backgroundColor: tint(moduleAccent.notebook, 0.2) }, toolsOff && styles.toolIconOff]}>
                  <Icon name={ACTION_INFO[action].icon} size={18} color={toolsOff ? colors.textMuted : NOTEBOOK.fg} />
                </View>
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
            placeholder="Ask a question about this notebook"
            value={question}
            onChangeText={setQuestion}
            returnKeyType="send"
            onSubmitEditing={() => run('ask')}
            editable={!!setup}
            accessibilityLabel="Question about this notebook"
            right={
              question.trim() ? (
                <PressableScale onPress={() => run('ask')} accessibilityLabel="Ask" hitSlop={8}>
                  <Icon name="send" size={20} color={NOTEBOOK.fg} />
                </PressableScale>
              ) : null
            }
          />
          <AppText variant="caption">Answers come only from this notebook, with each point&apos;s source named. Everything is saved here to read offline.</AppText>
          {toolNote ? (
            <AppText variant="small" color={colors.danger}>
              {toolNote}
            </AppText>
          ) : null}
          {setup?.provider === 'gemini' ? <AppText variant="caption">{PROVIDERS.gemini.privacy}</AppText> : null}
        </Card>
      </Reveal>

      {running.length || outputs.length ? (
        <Reveal index={2}>
          <SectionHeader title="Made from this notebook" />
        </Reveal>
      ) : null}
      {running.map((r) => (
        <PressableScale
          key={r.id}
          highlight
          onPress={() => router.push({ pathname: '/notebook/run', params: { run: r.id } })}
          accessibilityLabel={`${ACTION_INFO[r.action].working} Open`}
          style={styles.running}>
          <ThinkingIndicator size={28} showLabel={false} label={ACTION_INFO[r.action].working} />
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

      {sources.length ? (
        <>
          <Reveal index={3}>
            <SectionHeader
              title={`In this notebook${ticked.length ? ` (${ticked.length} ticked)` : ''}`}
              action={ready.length > 1 ? (allTicked ? 'Untick all' : 'Tick all') : undefined}
              onAction={tickAll}
            />
          </Reveal>
          <AppText variant="caption">{contentsLine(sources)}. Tick sources to study only those. With none ticked, the tools use everything that has been read.</AppText>
          {GROUPS.map(({ kind, title }) => {
            const group = sources.filter((s) => kindOfSource(s) === kind);
            if (!group.length) return null;
            const open = !closed.includes(kind);
            return (
              <View key={kind} style={styles.group}>
                <PressableScale
                  onPress={() => {
                    haptic.select();
                    setClosed((list) => (open ? [...list, kind] : list.filter((k) => k !== kind)));
                  }}
                  accessibilityRole="button"
                  accessibilityState={{ expanded: open }}
                  accessibilityLabel={`${title}, ${group.length}`}
                  style={styles.groupHead}>
                  <Icon name={open ? 'chevronDown' : 'chevronRight'} size={16} color={color.textMuted} />
                  <AppText variant="label" style={styles.flex}>
                    {title}
                  </AppText>
                  <AppText variant="caption" color={color.textFaint} tabular>
                    {group.length}
                  </AppText>
                </PressableScale>
                {open ? group.map((source) => (
                  <SourceRow
                    key={source.id}
                    source={source}
                    ticked={book.selected.includes(source.id) && source.status === 'ready'}
                    onTick={() => tick(source)}
                    read={reads.get(source.id)}
                    canRead={!!reader}
                    onRead={() => {
                      clearRead(source.id);
                      if (reader) startRead(source, reader, dispatch);
                    }}
                    onStop={() => stopRead(source.id)}
                  />
                )) : null}
              </View>
            );
          })}
          <Reveal index={4}>{addCard}</Reveal>
        </>
      ) : null}
    </Screen>
  );
}

const useStyles = createStyles((c) => ({
  flex: { flex: 1 },
  card: { gap: Spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  form: { gap: Spacing.sm },
  buttons: { flexDirection: 'row', gap: Spacing.sm },
  headerActions: { flexDirection: 'row', gap: space.xs },
  pasteInput: { minHeight: 140, textAlignVertical: 'top' },
  tools: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  tool: {
    flexGrow: 1,
    flexBasis: '30%',
    minWidth: 100,
    gap: Spacing.xs,
    padding: Spacing.md,
    borderRadius: Radius.lg,
    borderWidth: 1,
    borderColor: c.borderStrong,
    backgroundColor: c.surface,
  },
  toolOff: { borderColor: c.border, opacity: 0.6 },
  toolIcon: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: c.accentSoft },
  toolIconOff: { backgroundColor: c.surfaceRaised },
  docHead: { gap: Spacing.xs },
  busy: { gap: Spacing.sm },
  busyTrack: { height: 4, borderRadius: 2, overflow: 'hidden', backgroundColor: c.surfaceRaised },
  running: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    padding: Spacing.md,
    borderRadius: Radius.lg,
    borderWidth: 1,
    borderColor: c.borderStrong,
    backgroundColor: c.surfaceRaised,
  },
  group: { gap: Spacing.sm },
  groupHead: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, minHeight: 44 },
}));
