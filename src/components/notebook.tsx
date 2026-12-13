import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useDeferredValue, useState, type ReactElement } from 'react';
import { FlatList, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { TextBlock } from '@/components/ai';
import { Icon, type IconName } from '@/components/icon';
import { PressableScale } from '@/components/pressable-scale';
import { AppText } from '@/components/text';
import { GhostButton, TextField } from '@/components/ui';
import { MaxContentWidth, Radius, Spacing } from '@/constants/theme';
import { formatLabel } from '@/services/notebook/actions';
import { contentsLine, fileSize, kindOfSource } from '@/services/notebook/notebooks';
import { OUTPUT_KINDS } from '@/services/notebook/outputs';
import type { ReadState } from '@/services/notebook/runs';
import { originalUri } from '@/services/notebook/storage';
import type { Notebook, NotebookFormat, NotebookOutput, NotebookSource } from '@/store/types';
import { createStyles, useColors, useTokens } from '@/theme';
import { bodyBlocks } from '@/utils/storefront';
import { timeAgo, voiceClock } from '@/utils/time';
import { type as t, moduleAccent, softShadow, space } from '@/theme/tokens';
import { ThinkingIndicator } from '@/ui/glow-mark';

const FORMAT_ICON: Partial<Record<NotebookFormat, IconName>> = {
  pdf: 'paper',
  docx: 'note',
  rtf: 'note',
  odf: 'note',
  pptx: 'layers',
  xlsx: 'grid',
  csv: 'grid',
  epub: 'book',
  image: 'image',
  video: 'video',
  link: 'globe',
  html: 'globe',
  text: 'pencil',
  json: 'attachment',
};

export function sourceIcon(format: NotebookFormat): IconName {
  return FORMAT_ICON[format] ?? 'attachment';
}

/** "12k characters" */
export function charCount(chars: number) {
  if (chars < 1000) return `${chars} characters`;
  if (chars < 1_000_000) return `${Math.round(chars / 1000)}k characters`;
  return `${(chars / 1_000_000).toFixed(1)}M characters`;
}

/** "PDF · 12 pages · 34k characters", "Video · 3:24 · 45 MB" */
export function sourceMeta(source: NotebookSource) {
  const parts = [source.origin === 'link' && source.format !== 'link' ? `${formatLabel(source.format)} from a link` : formatLabel(source.format)];
  if (source.pages) parts.push(`${source.pages} ${source.format === 'pptx' ? (source.pages === 1 ? 'slide' : 'slides') : source.pages === 1 ? 'page' : 'pages'}`);
  if (source.format === 'video') {
    if (source.seconds) parts.push(voiceClock(source.seconds));
    if (source.bytes) parts.push(fileSize(source.bytes));
  }
  if (source.status === 'ready') parts.push(charCount(source.chars));
  return parts.join(' · ');
}

/** What AI reading a source is doing now: a video's upload and Google getting it ready come first. */
export function readingText(read: ReadState, format: NotebookFormat) {
  if (format === 'video') {
    if (read.step === 'uploading') return `Uploading the video to Gemini${read.progress ? `: ${Math.round(read.progress * 100)}%` : ''}…`;
    if (read.step === 'processing') return 'Google is getting the video ready…';
    return read.chars ? `Gemini is writing it out: ${charCount(read.chars)} so far…` : 'Gemini is watching the video…';
  }
  return read.chars ? `Gemini is reading it: ${charCount(read.chars)} so far…` : 'Gemini is reading it…';
}

/** A source's picture: a photo's own thumbnail, or its kind's icon (with a video's length). */
/** The tick column and thumbnail on a source row; the row's actions line up after them. */
const TICK_COLUMN = 30;
const THUMB = 44;

export function SourceThumb({ source, size = THUMB }: { source: NotebookSource; size?: number }) {
  const { accents } = useTokens();
  const NOTEBOOK = accents[moduleAccent.notebook];
  const styles = useStyles();
  const colors = useColors();
  const [failed, setFailed] = useState(false);
  const uri = source.format === 'image' && source.hasOriginal && !failed ? originalUri(source.id, source.ext, source.mimeType) : null;
  const box = { width: size, height: size };
  if (uri) {
    return (
      <Image
        source={{ uri }}
        recyclingKey={source.id}
        contentFit="cover"
        transition={120}
        onError={() => setFailed(true)}
        style={[styles.thumb, box]}
        accessibilityIgnoresInvertColors
      />
    );
  }
  return (
    <View style={[styles.thumb, styles.thumbIcon, box]}>
      <Icon name={sourceIcon(source.format)} size={Math.round(size * 0.42)} color={NOTEBOOK.fg} />
      {source.format === 'video' && source.seconds ? (
        <View style={styles.thumbTime}>
          <AppText variant="caption" color={colors.onAccent} style={styles.thumbTimeText}>
            {voiceClock(source.seconds)}
          </AppText>
        </View>
      ) : null}
    </View>
  );
}

/** A source in the notebook list: its tick box, what it is, and reading it with AI when it needs that. */
export function SourceRow({
  source,
  ticked,
  onTick,
  read,
  canRead,
  onRead,
  onStop,
}: {
  source: NotebookSource;
  ticked: boolean;
  onTick: () => void;
  read?: ReadState;
  /** A Gemini key is set, so AI can read pictures and scanned pages. */
  canRead: boolean;
  onRead: () => void;
  onStop: () => void;
}) {
  const { accents } = useTokens();
  const NOTEBOOK = accents[moduleAccent.notebook];
  const styles = useStyles();
  const colors = useColors();
  const ready = source.status === 'ready';
  const reading = read?.phase === 'running';
  return (
    <View style={[styles.source, ticked && styles.sourceTicked]}>
      <PressableScale
        onPress={onTick}
        disabled={!ready}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: ticked, disabled: !ready }}
        accessibilityLabel={`Use ${source.title} for study actions`}
        hitSlop={8}
        style={styles.tick}>
        <Icon name={ticked ? 'boxChecked' : 'box'} size={22} color={ready ? (ticked ? NOTEBOOK.fg : colors.textMuted) : colors.border} />
      </PressableScale>
      <PressableScale
        highlight
        onPress={() => router.push({ pathname: '/notebook/source/[id]', params: { id: source.id } })}
        accessibilityLabel={`${source.title}. ${sourceMeta(source)}. Open`}
        style={styles.sourceOpen}>
        <SourceThumb source={source} />
        <View style={styles.sourceBody}>
          <View style={styles.row}>
            <AppText variant="bodyStrong" numberOfLines={2} style={styles.flex}>
              {source.title}
            </AppText>
            <Icon name="chevronRight" size={14} color={colors.textMuted} />
          </View>
          <AppText variant="small" numberOfLines={1}>
            {sourceMeta(source)}
          </AppText>
          {source.status === 'needs-ai' && !reading && read?.phase !== 'failed' ? (
            <AppText variant="small" color={colors.textSecondary}>
              {source.problem ?? 'AI can read this file.'}
            </AppText>
          ) : null}
          {reading ? (
            <View style={styles.row}>
              <ThinkingIndicator size={22} showLabel={false} label="Reading with AI" style={styles.inlineThinking} />
              <AppText variant="small" style={styles.flex}>
                {readingText(read, source.format)}
              </AppText>
            </View>
          ) : null}
          {read?.phase === 'failed' && read.failure ? (
            <AppText variant="small" color={colors.danger}>
              {read.failure.text}
            </AppText>
          ) : null}
        </View>
      </PressableScale>
      {source.status === 'needs-ai' ? (
        <View style={styles.readAction}>
          {reading ? (
            <GhostButton label="Stop" icon="stop" onPress={onStop} />
          ) : (
            <GhostButton
              label={canRead ? (read?.phase === 'failed' ? 'Try again' : source.format === 'video' ? 'Write it out with AI' : 'Read with AI') : 'Add a Gemini key to read it'}
              icon={canRead ? 'sparkles' : 'key'}
              onPress={canRead ? onRead : () => router.push('/ai-settings')}
            />
          )}
        </View>
      ) : null}
    </View>
  );
}

/** A notebook in the Study Notebook's list: what's in it, and when something was last added. */
export function NotebookCard({ notebook, sources, outputs, now, onPress }: { notebook: Notebook; sources: NotebookSource[]; outputs: number; now: number; onPress: () => void }) {
  const { accents } = useTokens();
  const NOTEBOOK = accents[moduleAccent.notebook];
  const styles = useStyles();
  const colors = useColors();
  const photos = sources.filter((s) => kindOfSource(s) === 'photo' && s.hasOriginal).slice(0, 3);
  const contents = contentsLine(sources);
  const made = outputs ? ` · ${outputs} ${outputs === 1 ? 'write-up' : 'write-ups'}` : '';
  return (
    <PressableScale highlight onPress={onPress} accessibilityLabel={`${notebook.title}. ${contents}${made}. Open in Notebook Mode`} style={styles.notebook}>
      <View style={styles.notebookIcon}>
        <Icon name="book" size={20} color={NOTEBOOK.fg} />
      </View>
      <View style={styles.flex}>
        <AppText variant="bodyStrong" numberOfLines={2}>
          {notebook.title}
        </AppText>
        <AppText variant="small" numberOfLines={2}>
          {contents}
          {made}
        </AppText>
        <AppText variant="caption">Updated {timeAgo(notebook.updatedAt, now)}</AppText>
      </View>
      {photos.length ? (
        <View style={styles.notebookPhotos}>
          {photos.map((p) => (
            <SourceThumb key={p.id} source={p} size={30} />
          ))}
        </View>
      ) : null}
      <Icon name="chevronRight" size={14} color={colors.textMuted} />
    </PressableScale>
  );
}

/** A saved write-up or AI answer in the notebook list. */
export function OutputRow({ output, now }: { output: NotebookOutput; now: number }) {
  const { accents } = useTokens();
  const NOTEBOOK = accents[moduleAccent.notebook];
  const styles = useStyles();
  const colors = useColors();
  const kind = OUTPUT_KINDS[output.kind];
  const from = output.sourceTitles.length ? ` · from ${output.sourceTitles.length === 1 ? output.sourceTitles[0] : `${output.sourceTitles.length} sources`}` : '';
  return (
    <PressableScale
      highlight
      onPress={() => router.push({ pathname: '/notebook/output/[id]', params: { id: output.id } })}
      accessibilityLabel={`${output.title}. ${kind.label}. Open`}
      style={styles.output}>
      <View style={styles.outputIcon}>
        <Icon name={kind.icon} size={18} color={NOTEBOOK.fg} />
      </View>
      <View style={styles.flex}>
        <AppText variant="bodyStrong" numberOfLines={2}>
          {output.title}
        </AppText>
        <AppText variant="small" numberOfLines={1}>
          {kind.label}
          {from} · {timeAgo(output.createdAt, now)}
        </AppText>
      </View>
      <Icon name="chevronRight" size={14} color={colors.textMuted} />
    </PressableScale>
  );
}

/**
 * A long text laid out in blocks, drawn only as it scrolls into view (a textbook can be
 * thousands of blocks), with a find box that shows just the blocks that mention a word.
 */
export function TextReader({ text, header, footer, findable = true }: { text: string; header?: ReactElement; footer?: ReactElement; findable?: boolean }) {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const [query, setQuery] = useState('');
  const find = useDeferredValue(query.trim().toLowerCase());
  const blocks = bodyBlocks(text, '\n');
  const shown = find.length > 1 ? blocks.filter((b) => b.text.toLowerCase().includes(find)) : blocks;
  return (
    <FlatList
      data={shown}
      keyExtractor={(_, i) => String(i)}
      renderItem={({ item, index }) => (
        <View style={styles.block}>
          <TextBlock block={item} first={index === 0} />
        </View>
      )}
      initialNumToRender={24}
      maxToRenderPerBatch={24}
      windowSize={9}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      contentContainerStyle={[styles.reader, { paddingBottom: insets.bottom + Spacing.xl }]}
      ListHeaderComponent={
        <View style={styles.readerHead}>
          {header}
          {findable && blocks.length > 12 ? (
            <TextField icon="search" placeholder="Find in this text" value={query} onChangeText={setQuery} returnKeyType="search" accessibilityLabel="Find in this text" />
          ) : null}
          {find.length > 1 ? (
            <AppText variant="small">{shown.length ? `${shown.length} ${shown.length === 1 ? 'part mentions' : 'parts mention'} "${query.trim()}".` : `Nothing here mentions "${query.trim()}".`}</AppText>
          ) : null}
        </View>
      }
      ListFooterComponent={footer}
    />
  );
}

const useStyles = createStyles((c, scheme) => ({
  reader: { width: '100%', maxWidth: MaxContentWidth, alignSelf: 'center', paddingHorizontal: Spacing.lg, paddingTop: Spacing.sm },
  readerHead: { gap: Spacing.md, marginBottom: Spacing.md },
  block: { marginBottom: Spacing.sm },
  flex: { flex: 1 },
  inlineThinking: { paddingVertical: 0 },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  source: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'flex-start',
    gap: Spacing.sm,
    padding: Spacing.md,
    borderRadius: Radius.lg,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: 'transparent',
    ...softShadow(scheme),
  },
  sourceTicked: { borderColor: c.accentFill, backgroundColor: c.accentSoft },
  tick: { paddingTop: space.md },
  sourceOpen: { flex: 1, flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.md, borderRadius: Radius.md },
  sourceBody: { flex: 1, gap: space.xs },
  thumb: { borderRadius: Radius.md, overflow: 'hidden', backgroundColor: c.surfaceRaised },
  thumbIcon: { alignItems: 'center', justifyContent: 'center', backgroundColor: c.accentSoft },
  thumbTime: { position: 'absolute', bottom: 2, right: 2, paddingHorizontal: space.xxs, borderRadius: 4, backgroundColor: c.accent },
  thumbTimeText: { ...t.badge, fontWeight: '600' },
  notebook: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    padding: Spacing.md,
    borderRadius: Radius.lg,
    backgroundColor: c.surface,
    ...softShadow(scheme),
  },
  notebookIcon: { width: 40, height: 40, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: c.accentSoft },
  notebookPhotos: { flexDirection: 'row', gap: space.xs },
  readAction: { width: '100%', paddingLeft: TICK_COLUMN + THUMB + Spacing.md },
  output: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    padding: Spacing.md,
    borderRadius: Radius.lg,
    backgroundColor: c.surface,
    ...softShadow(scheme),
  },
  outputIcon: { width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: c.accentSoft },
}));
