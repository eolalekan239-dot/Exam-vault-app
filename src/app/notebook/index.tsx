import { router } from 'expo-router';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '@/components/icon';
import { Reveal } from '@/components/motion';
import { NotebookCard, OutputRow, SourceThumb } from '@/components/notebook';
import { Screen, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { SectionHeader, TextField } from '@/components/ui';
import { useNow } from '@/hooks/use-now';
import { ACTION_INFO } from '@/services/notebook/actions';
import { cleanTitle, contentsLine, createNotebook, notebooksByRecent } from '@/services/notebook/notebooks';
import { useActiveRuns } from '@/services/notebook/runs';
import { useStore } from '@/store/app-store';
import type { Notebook, NotebookSource } from '@/store/types';
import { createStyles, useTokens } from '@/theme';
import { moduleAccent, radius, size, space, tint } from '@/theme/tokens';
import { BottomSheet } from '@/ui/bottom-sheet';
import { Button, Fab } from '@/ui/button';
import { Card } from '@/ui/card';
import { Emblem } from '@/ui/emblems';
import { ThinkingIndicator } from '@/ui/glow-mark';
import { PressableScale } from '@/ui/pressable-scale';
import { SearchBar } from '@/ui/search-bar';
import { haptic } from '@/utils/haptics';
import { timeAgo } from '@/utils/time';

/**
 * The Study Notebook: a notebook for each course or topic, holding the student's photos,
 * videos, documents, web pages and notes, read on the phone and kept offline. Opening one
 * goes into Notebook Mode, where AI studies it with them.
 */
export default function NotebookScreen() {
  const { color } = useTokens();
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const { data, dispatch } = useStore();
  const running = useActiveRuns();
  const now = useNow().getTime();
  const [query, setQuery] = useState('');
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  const { sources, outputs } = data.notebook;
  const notebooks = notebooksByRecent(data.notebook);
  // Write-ups whose notebook is gone, and answers saved from SchoolVault AI's chat.
  const loose = outputs.filter((o) => !o.notebookId || !data.notebook.notebooks.some((n) => n.id === o.notebookId));

  const q = query.trim().toLowerCase();
  const shown = q
    ? notebooks.filter((n) => n.title.toLowerCase().includes(q) || sources.some((s) => s.notebookId === n.id && s.title.toLowerCase().includes(q)))
    : notebooks;
  const sourcesOf = (id: string) => sources.filter((s) => s.notebookId === id);
  const open = (id: string) => router.push({ pathname: '/notebook/[id]', params: { id } });

  const closeNaming = () => {
    setName('');
    setNaming(false);
  };
  const create = () => {
    const title = cleanTitle(name);
    if (!title) return;
    haptic.success();
    const notebook = createNotebook(title, dispatch);
    closeNaming();
    open(notebook.id);
  };

  return (
    <>
      <Screen
        header={
          <StackHeader
            title="Study Notebook"
            subtitle={`${notebooks.length} ${notebooks.length === 1 ? 'notebook' : 'notebooks'} · ${sources.length} ${sources.length === 1 ? 'source' : 'sources'}`}
          />
        }
        contentStyle={{ paddingBottom: insets.bottom + size.fab + space.xxl * 2 }}>
        <Reveal>
          <SearchBar value={query} onChangeText={setQuery} placeholder="Search notebooks and sources" accessibilityLabel="Search notebooks and sources" />
        </Reveal>

        {!q && notebooks.length ? (
          <>
            <Reveal index={1}>
              <SectionHeader title="Recent" />
            </Reveal>
            <Reveal index={2}>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.bleed} contentContainerStyle={styles.shelf}>
                {notebooks.slice(0, 6).map((notebook) => (
                  <NotebookPreview key={notebook.id} notebook={notebook} sources={sourcesOf(notebook.id)} now={now} onPress={() => open(notebook.id)} />
                ))}
              </ScrollView>
            </Reveal>
          </>
        ) : null}

        {running.length ? (
          <Reveal index={3}>
            <SectionHeader title="Working on it" />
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
              <AppText variant="small" color={color.textMuted} numberOfLines={1}>
                {r.question ? `"${r.question}"` : r.sourceTitles.join(', ')}
              </AppText>
            </View>
            <Icon name="chevronRight" size={16} color={color.textFaint} />
          </PressableScale>
        ))}

        <Reveal index={4}>
          <SectionHeader title={q ? `${shown.length} ${shown.length === 1 ? 'match' : 'matches'}` : 'All notebooks'} />
        </Reveal>
        {shown.length ? (
          shown.map((notebook) => (
            <NotebookCard
              key={notebook.id}
              notebook={notebook}
              sources={sourcesOf(notebook.id)}
              outputs={outputs.filter((o) => o.notebookId === notebook.id).length}
              now={now}
              onPress={() => open(notebook.id)}
            />
          ))
        ) : q ? (
          <AppText variant="small" color={color.textMuted}>
            No notebook or source matches &quot;{query.trim()}&quot;.
          </AppText>
        ) : (
          <Card variant="hero" accent={moduleAccent.notebook} style={styles.empty}>
            <View style={styles.emptyTop}>
              <AppText variant="headline" style={styles.flex}>
                Start your first notebook
              </AppText>
              <Emblem name="book" accent={moduleAccent.notebook} size={72} float />
            </View>
            <AppText variant="small" color={color.textMuted}>
              Keep one for each course or topic: photos of the board, lecture videos, PDFs, slides, web pages and notes. Then tap Complete breakdown, Exam key points
              or Practice quiz. Everything stays on this phone to read offline.
            </AppText>
            <Button label="New notebook" icon="plus" onPress={() => setNaming(true)} />
          </Card>
        )}

        {loose.length ? (
          <Reveal index={5}>
            <SectionHeader title="Saved from SchoolVault AI" />
          </Reveal>
        ) : null}
        {loose.map((output) => (
          <OutputRow key={output.id} output={output} now={now} />
        ))}
        <AppText variant="caption" color={color.textFaint}>
          Photos, videos, files and links you attach in SchoolVault AI&apos;s chat are kept in a notebook too. Tap Save under an answer to keep it here.
        </AppText>
      </Screen>

      <Fab label="New notebook" onPress={() => setNaming(true)} style={[styles.fab, { bottom: insets.bottom + space.lg }]} />

      <BottomSheet visible={naming} onClose={closeNaming} title="New notebook" subtitle="One for each course or topic.">
        <View style={styles.form}>
          <TextField
            icon="book"
            placeholder="Name it, like CHM 101 or Organic chemistry"
            value={name}
            onChangeText={setName}
            autoFocus
            returnKeyType="done"
            onSubmitEditing={create}
            maxLength={80}
            accessibilityLabel="Notebook name"
          />
          <Button label="Create" icon="check" disabled={!cleanTitle(name)} onPress={create} />
        </View>
      </BottomSheet>
    </>
  );
}

/** A notebook as a small page: its first photos or source icons, then its name and when it changed. */
function NotebookPreview({ notebook, sources, now, onPress }: { notebook: Notebook; sources: NotebookSource[]; now: number; onPress: () => void }) {
  const { accents, color } = useTokens();
  const styles = useStyles();
  const first = sources.slice(0, 3);
  return (
    <PressableScale highlight onPress={onPress} accessibilityLabel={`${notebook.title}. ${contentsLine(sources)}. Open`} style={styles.preview}>
      <View style={styles.page}>
        {first.length ? (
          <View style={styles.thumbs}>
            {first.map((source) => (
              <SourceThumb key={source.id} source={source} size={40} />
            ))}
          </View>
        ) : (
          <Icon name="notebook" size={28} color={accents[moduleAccent.notebook].fg} />
        )}
      </View>
      <View style={styles.previewText}>
        <AppText variant="label" numberOfLines={2}>
          {notebook.title}
        </AppText>
        <AppText variant="caption" color={color.textMuted} numberOfLines={1}>
          {timeAgo(notebook.updatedAt, now)}
        </AppText>
      </View>
    </PressableScale>
  );
}

const useStyles = createStyles((_c, _scheme, { color }) => ({
  flex: { flex: 1 },
  bleed: { marginHorizontal: -space.gutter },
  shelf: { paddingHorizontal: space.gutter, gap: space.md },
  preview: {
    width: 152,
    borderRadius: radius.card,
    backgroundColor: color.card,
    borderWidth: 1,
    borderColor: color.border,
    overflow: 'hidden',
  },
  page: {
    height: 96,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: tint(moduleAccent.notebook, 0.1),
    borderBottomWidth: 1,
    borderBottomColor: color.border,
  },
  thumbs: { flexDirection: 'row', gap: space.xs },
  previewText: { gap: space.xxs, padding: space.md, minHeight: 72 },
  running: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    padding: space.md,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: color.borderStrong,
    backgroundColor: color.cardHigh,
  },
  empty: { gap: space.md },
  emptyTop: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  form: { gap: space.md },
  fab: { position: 'absolute', right: space.gutter },
}));
