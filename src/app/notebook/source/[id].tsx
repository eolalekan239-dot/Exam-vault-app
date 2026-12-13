import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useEffect, useState } from 'react';
import { Platform, View } from 'react-native';

import { AskAiInline } from '@/components/ai';
import { Icon } from '@/components/icon';
import { readingText, sourceIcon, sourceMeta, TextReader } from '@/components/notebook';
import { Screen, StackHeader } from '@/components/screen';
import { useShareSheet } from '@/components/share/share-sheet';
import { AppText } from '@/components/text';
import { Badge, Card, EmptyState, GhostButton, PrimaryButton, IconButton, TextField } from '@/components/ui';
import { Radius, Spacing } from '@/constants/theme';
import { activeSetup, geminiSetup, useAiConfig } from '@/services/ai/settings';
import { AI_HEADING, ownVideoNotes, removeSource, saveVideoNotes } from '@/services/notebook/add';
import { AUTO_READ_VIDEO, fileSize } from '@/services/notebook/notebooks';
import { clearRead, startRead, startRun, stopRead, useReads } from '@/services/notebook/runs';
import { loadText, originalOnPhone, originalUri } from '@/services/notebook/storage';
import { pickPdf } from '@/services/share/api';
import { linkPdfDraft } from '@/services/share/drafts';
import { INLINE_VIDEO } from '@/services/notebook/video';
import { useStore } from '@/store/app-store';
import type { NotebookSource } from '@/store/types';
import { createStyles, useColors, useTokens } from '@/theme';
import { confirmAction } from '@/utils/confirm';
import { haptic } from '@/utils/haptics';
import { openPortal } from '@/utils/portal';
import { moduleAccent, space } from '@/theme/tokens';
import { ThinkingIndicator } from '@/ui/glow-mark';
import { PageSkeleton } from '@/ui/skeleton';

/** One notebook source: its photo or video, its text to read offline, and what can be done with it. */
export default function NotebookSourceScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data } = useStore();
  const source = data.notebook.sources.find((s) => s.id === id);
  if (!source) {
    return (
      <Screen header={<StackHeader title="Study Notebook" ai={false} />}>
        <EmptyState icon="book" title="This source isn't here" body="It may have been removed." action="Open Study Notebook" onAction={() => router.replace('/notebook')} />
      </Screen>
    );
  }
  return <SourceReader key={source.id} source={source} />;
}

function SourceReader({ source }: { source: NotebookSource }) {
  const { accents } = useTokens();
  const styles = useStyles();
  const colors = useColors();
  const { data, dispatch } = useStore();
  const config = useAiConfig();
  const reads = useReads();
  const read = reads.get(source.id);
  const reader = geminiSetup(config);
  const setup = activeSetup(config);
  // undefined while loading; null when there's no text saved.
  const [loaded, setLoaded] = useState<{ chars: number; text: string | null } | undefined>(undefined);
  /** A video's notes as the student is typing them; null until its text has loaded. */
  const [notes, setNotes] = useState<string | null>(null);
  const [savingNotes, setSavingNotes] = useState(false);
  const ticked = data.notebook.selected.includes(source.id);
  const notebook = data.notebook.notebooks.find((n) => n.id === source.notebookId);
  const video = source.format === 'video';
  const media = source.hasOriginal && (video || source.format === 'image') ? originalUri(source.id, source.ext, source.mimeType) : null;

  useEffect(() => {
    let live = true;
    void loadText('source', source.id).then((text) => {
      if (live) setLoaded({ chars: source.chars, text });
    });
    return () => {
      live = false;
    };
  }, [source.id, source.chars]);

  const text = loaded?.chars === source.chars ? loaded.text : source.status === 'ready' ? undefined : null;
  if (video && notes === null && text !== undefined) setNotes(ownVideoNotes(text ?? ''));
  const ownNotes = text ? ownVideoNotes(text) : '';
  const writtenByAi = !!text?.includes(AI_HEADING);
  const reading = read?.phase === 'running';

  const shareSheet = useShareSheet();
  const [shareProblem, setShareProblem] = useState<string | null>(null);
  const pdf = source.format === 'pdf';
  /** Shares this PDF: a web PDF goes as its link; a kept file is uploaded; otherwise the student picks it again. */
  const share = async () => {
    setShareProblem(null);
    if (source.origin === 'link' && source.url?.startsWith('https://')) {
      shareSheet.open({ draft: linkPdfDraft({ url: source.url, title: source.title, name: source.fileName, bytes: source.bytes, pages: source.pages }) });
      return;
    }
    const name = source.fileName || `${source.title}.pdf`;
    const onPhone = originalOnPhone(source.id, source.ext);
    if (onPhone) {
      shareSheet.open({ pdf: { uri: onPhone.uri, name, bytes: source.bytes }, title: source.title, pages: source.pages });
      return;
    }
    // On the web the kept original is a page-lifetime URL: read it back as the file.
    const kept = Platform.OS === 'web' ? originalUri(source.id, source.ext, source.mimeType ?? 'application/pdf') : null;
    if (kept) {
      try {
        const webBlob = await (await fetch(kept)).blob();
        shareSheet.open({ pdf: { uri: kept, name, bytes: webBlob.size, webBlob }, title: source.title, pages: source.pages });
        return;
      } catch {
        // Gone with the page: pick it again below.
      }
    }
    const picked = await pickPdf();
    if (picked.ok) shareSheet.open({ pdf: picked.pdf, title: source.title, pages: source.pages });
    else if (picked.problem) setShareProblem(picked.problem);
  };

  const remove = async () => {
    const what = video ? 'The video and its text are' : source.format === 'image' ? 'The photo and its text are' : 'Its saved text is';
    if (!(await confirmAction(`Remove "${source.title}"?`, `${what} deleted from this phone. Write-ups made from it stay.`, 'Remove'))) return;
    await removeSource(source, dispatch);
    router.back();
  };

  const breakdown = () => {
    if (!setup) {
      router.push('/ai-settings');
      return;
    }
    const id = startRun({ action: 'breakdown', sources: [source], setup, data: () => data, dispatch });
    router.push({ pathname: '/notebook/run', params: { run: id } });
  };

  const toggleTick = () => {
    haptic.select();
    dispatch({ type: 'selectNotebookSources', ids: ticked ? data.notebook.selected.filter((x) => x !== source.id) : [...data.notebook.selected, source.id] });
  };

  const readWithAi = () => {
    if (!reader) return;
    clearRead(source.id);
    startRead(source, reader, dispatch);
  };

  const saveNotes = async () => {
    if (notes === null || savingNotes) return;
    setSavingNotes(true);
    await saveVideoNotes(source, notes, text ?? null, dispatch);
    setSavingNotes(false);
    haptic.success();
  };

  const notesChanged = notes !== null && notes.trim() !== ownNotes.trim();
  const bigVideo = (source.bytes ?? 0) > AUTO_READ_VIDEO;
  const webTooBig = Platform.OS === 'web' && (source.bytes ?? 0) > INLINE_VIDEO;

  const header = (
    <View style={styles.head}>
      {media && source.format === 'image' ? <PhotoPreview uri={media} title={source.title} /> : null}
      {media && video ? <VideoPreview uri={media} /> : null}
      <Card style={styles.card}>
        <View style={styles.row}>
          <Icon name={sourceIcon(source.format)} size={18} color={accents[moduleAccent.notebook].fg} />
          <AppText variant="small" style={styles.flex}>
            {sourceMeta(source)}
          </AppText>
        </View>
        {source.fileName && source.origin === 'file' ? <AppText variant="caption">{source.fileName}</AppText> : null}
        {shareProblem ? (
          <AppText variant="small" color={colors.danger} accessibilityLiveRegion="polite">
            {shareProblem}
          </AppText>
        ) : null}
        {notebook ? (
          <GhostButton label={`In ${notebook.title}`} icon="book" onPress={() => router.navigate({ pathname: '/notebook/[id]', params: { id: notebook.id } })} />
        ) : null}
        {source.url ? <GhostButton label={`Open ${hostOf(source.url)}`} icon="openExternal" onPress={() => openPortal(source.url as string, source.title)} /> : null}
        {source.note ? <AppText variant="caption">{source.note}</AppText> : null}
        {source.status === 'needs-ai' && !video ? (
          <View style={styles.form}>
            <AppText variant="small">{source.problem ?? 'AI can read this file.'}</AppText>
            {reading ? (
              <>
                <View style={styles.row}>
                  <ThinkingIndicator size={22} showLabel={false} label="Reading with AI" style={styles.inlineThinking} />
                  <AppText variant="small" style={styles.flex}>
                    {readingText(read, source.format)}
                  </AppText>
                </View>
                <GhostButton label="Stop" icon="stop" onPress={() => stopRead(source.id)} />
              </>
            ) : reader ? (
              <>
                {read?.failure ? (
                  <AppText variant="small" color={colors.danger}>
                    {read.failure.text}
                  </AppText>
                ) : null}
                <PrimaryButton label={read?.phase === 'failed' ? 'Try again' : 'Read it with AI'} icon="sparkles" onPress={readWithAi} />
                <AppText variant="caption">Only Google Gemini reads pictures and scanned pages, so this uses your Gemini key.</AppText>
              </>
            ) : (
              <PrimaryButton label="Add a Gemini key to read it" icon="key" onPress={() => router.push('/ai-settings')} />
            )}
          </View>
        ) : null}
        {source.status === 'ready' ? (
          <View style={styles.badges}>
            <Badge label={ticked ? 'Ticked for study tools' : 'Not ticked'} tone={ticked ? 'success' : 'muted'} />
            {source.readByAi ? <Badge label={video ? 'Written out by AI' : 'Read by AI'} tone="muted" /> : null}
          </View>
        ) : null}
        {source.status === 'ready' ? (
          <View style={styles.form}>
            <GhostButton label={ticked ? 'Untick it' : 'Tick it for study tools'} icon={ticked ? 'box' : 'boxChecked'} onPress={toggleTick} />
            <GhostButton label="Complete breakdown of this source" icon="layers" onPress={breakdown} />
            <AskAiInline label="Ask SchoolVault AI about this source" focus={{ kind: 'notebook_source', id: source.id }} />
          </View>
        ) : null}
      </Card>

      {video ? (
        <Card style={styles.card}>
          <View style={styles.row}>
            <Icon name="sparkles" size={16} color={accents[moduleAccent.ai].fg} />
            <AppText variant="bodyStrong" style={styles.flex}>
              {writtenByAi ? 'Written out by AI' : 'Write it out with AI'}
            </AppText>
          </View>
          {reading ? (
            <>
              <View style={styles.row}>
                <ThinkingIndicator size={22} showLabel={false} label="Writing it out with AI" style={styles.inlineThinking} />
                <AppText variant="small" style={styles.flex}>
                  {readingText(read, source.format)}
                </AppText>
              </View>
              <AppText variant="caption">You can leave this screen: the notes are saved here when they&apos;re done.</AppText>
              <GhostButton label="Stop" icon="stop" onPress={() => stopRead(source.id)} />
            </>
          ) : writtenByAi ? (
            <AppText variant="small">What&apos;s said and shown in the video is written out below your notes, with times, so you can study it like any other source.</AppText>
          ) : (
            <>
              <AppText variant="small">
                Gemini watches the video and writes out what&apos;s said and shown in it: the lecture, the board and the slides, with times.
              </AppText>
              {read?.failure ? (
                <AppText variant="small" color={colors.danger}>
                  {read.failure.text}
                </AppText>
              ) : null}
              {reader ? (
                <PrimaryButton label={read?.phase === 'failed' ? 'Try again' : 'Write it out with AI'} icon="sparkles" onPress={readWithAi} />
              ) : (
                <PrimaryButton label="Add a Gemini key to write it out" icon="key" onPress={() => router.push('/ai-settings')} />
              )}
              {webTooBig ? (
                <AppText variant="caption">In the browser, AI writes out videos up to 14 MB. Open SchoolVault on your phone for this one.</AppText>
              ) : bigVideo && source.bytes ? (
                <AppText variant="caption">This video is {fileSize(source.bytes)}. It&apos;s uploaded to Google from this phone, so use Wi-Fi if you can.</AppText>
              ) : (
                <AppText variant="caption">Only Google Gemini watches videos, so this uses your Gemini key.</AppText>
              )}
            </>
          )}
        </Card>
      ) : null}

      {video ? (
        <Card style={styles.card}>
          <View style={styles.row}>
            <Icon name="pencil" size={16} color={accents[moduleAccent.notebook].fg} />
            <AppText variant="bodyStrong" style={styles.flex}>
              Your notes or transcript
            </AppText>
          </View>
          <AppText variant="small">Type what you learnt, or paste the video&apos;s transcript. Your notes come first when you study this video.</AppText>
          <TextField
            placeholder="Notes on this video"
            value={notes ?? ''}
            onChangeText={setNotes}
            editable={notes !== null}
            multiline
            inputStyle={styles.notesInput}
            accessibilityLabel="Your notes on this video"
          />
          <PrimaryButton label={ownNotes && !notesChanged ? 'Notes saved' : 'Save notes'} icon="check" disabled={!notesChanged} loading={savingNotes} onPress={saveNotes} />
        </Card>
      ) : null}
    </View>
  );

  return (
    <Screen
      scroll={false}
      header={
        <StackHeader
          title={source.title}
          subtitle={notebook ? notebook.title : 'Study Notebook'}
          ai={source.status === 'ready' ? { kind: 'notebook_source', id: source.id } : false}
          right={
            <View style={styles.headerActions}>
              {pdf ? <IconButton icon="share" label="Share this PDF" onPress={() => void share()} size={36} /> : null}
              <IconButton icon="trash" label="Remove this source" onPress={remove} size={36} />
            </View>
          }
        />
      }>
      {source.status !== 'ready' ? (
        <TextReader text="" header={header} findable={false} />
      ) : text === undefined ? (
        <View style={styles.loading}>
          <PageSkeleton shape="text" label="Opening the source…" />
        </View>
      ) : text === null ? (
        <TextReader
          text=""
          findable={false}
          header={
            <>
              {header}
              <AppText variant="small">This source&apos;s text isn&apos;t on this phone any more. Remove it and add the file again.</AppText>
            </>
          }
        />
      ) : (
        <TextReader text={text} header={header} />
      )}
    </Screen>
  );
}

/** A photo at its own shape, up to a screen's height. */
function PhotoPreview({ uri, title }: { uri: string; title: string }) {
  const styles = useStyles();
  const [ratio, setRatio] = useState(4 / 3);
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  return (
    <Image
      source={{ uri }}
      contentFit="contain"
      transition={150}
      onLoad={(e) => {
        if (e.source.width && e.source.height) setRatio(Math.max(0.5, Math.min(2.5, e.source.width / e.source.height)));
      }}
      onError={() => setFailed(true)}
      style={[styles.photo, { aspectRatio: ratio }]}
      accessibilityLabel={`Photo: ${title}`}
    />
  );
}

/** A video with the phone's own controls and full screen. */
function VideoPreview({ uri }: { uri: string }) {
  const styles = useStyles();
  const player = useVideoPlayer(uri);
  return <VideoView player={player} nativeControls contentFit="contain" fullscreenOptions={{ enable: true }} style={styles.video} />;
}

function hostOf(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return 'the link';
  }
}

const useStyles = createStyles((c, _scheme, { color }) => ({
  flex: { flex: 1 },
  inlineThinking: { paddingVertical: 0 },
  head: { gap: Spacing.md },
  card: { gap: Spacing.md },
  form: { gap: Spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  loading: { flex: 1, paddingHorizontal: space.gutter, paddingTop: space.lg },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  photo: { width: '100%', maxHeight: 520, borderRadius: Radius.lg, backgroundColor: c.surfaceRaised },
  video: { width: '100%', aspectRatio: 16 / 9, borderRadius: Radius.lg, overflow: 'hidden', backgroundColor: color.black },
  notesInput: { minHeight: 120, textAlignVertical: 'top' },
}));
