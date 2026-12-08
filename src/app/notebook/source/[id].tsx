import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';

import { AskAiInline } from '@/components/ai';
import { Icon } from '@/components/icon';
import { charCount, sourceIcon, sourceMeta, TextReader } from '@/components/notebook';
import { Screen, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { Badge, Card, EmptyState, GhostButton, GoldButton, IconButton } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { activeSetup, geminiSetup, useAiConfig } from '@/services/ai/settings';
import { removeSource } from '@/services/notebook/add';
import { clearRead, startRead, startRun, stopRead, useReads } from '@/services/notebook/runs';
import { loadText } from '@/services/notebook/storage';
import { useStore } from '@/store/app-store';
import type { NotebookSource } from '@/store/types';
import { createStyles, useColors } from '@/theme';
import { confirmAction } from '@/utils/confirm';
import { haptic } from '@/utils/haptics';
import { openPortal } from '@/utils/portal';

/** One notebook source: its text to read offline, and what can be done with it. */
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
  const ticked = data.notebook.selected.includes(source.id);

  useEffect(() => {
    let live = true;
    void loadText('source', source.id).then((text) => {
      if (live) setLoaded({ chars: source.chars, text });
    });
    return () => {
      live = false;
    };
  }, [source.id, source.chars]);

  const text = loaded?.chars === source.chars ? loaded.text : undefined;

  const remove = async () => {
    if (!(await confirmAction(`Remove "${source.title}"?`, 'Its saved text is deleted from this phone. Write-ups made from it stay.', 'Remove'))) return;
    await removeSource(source.id, dispatch);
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

  const header = (
    <Card style={styles.card}>
      <View style={styles.row}>
        <Icon name={sourceIcon(source.format)} size={18} color={colors.gold} />
        <AppText variant="small" style={styles.flex}>
          {sourceMeta(source)}
        </AppText>
      </View>
      {source.fileName && source.origin === 'file' ? <AppText variant="caption">{source.fileName}</AppText> : null}
      {source.url ? (
        <GhostButton label={`Open ${hostOf(source.url)}`} icon="openExternal" onPress={() => openPortal(source.url as string, source.title)} />
      ) : null}
      {source.note ? <AppText variant="caption">{source.note}</AppText> : null}
      {source.status === 'needs-ai' ? (
        <View style={styles.form}>
          <AppText variant="small">{source.problem ?? 'AI can read this file.'}</AppText>
          {read?.phase === 'running' ? (
            <>
              <View style={styles.row}>
                <ActivityIndicator color={colors.gold} />
                <AppText variant="small" style={styles.flex}>
                  {read.chars ? `Gemini is reading it: ${charCount(read.chars)} so far…` : 'Gemini is reading it…'}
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
              <GoldButton
                label={read?.phase === 'failed' ? 'Try again' : 'Read it with AI'}
                icon="sparkles"
                onPress={() => {
                  clearRead(source.id);
                  startRead(source, reader, dispatch);
                }}
              />
              <AppText variant="caption">Only Google Gemini reads pictures and scanned pages, so this uses your Gemini key.</AppText>
            </>
          ) : (
            <GoldButton label="Add a Gemini key to read it" icon="key" onPress={() => router.push('/ai-settings')} />
          )}
        </View>
      ) : null}
      {source.status === 'ready' ? (
        <View style={styles.badges}>
          <Badge label={ticked ? 'Ticked for study actions' : 'Not ticked'} tone={ticked ? 'success' : 'muted'} />
          {source.readByAi ? <Badge label="Read by AI" tone="muted" /> : null}
        </View>
      ) : null}
      {source.status === 'ready' ? (
        <View style={styles.form}>
          <GhostButton label={ticked ? 'Untick it' : 'Tick it for study actions'} icon={ticked ? 'box' : 'boxChecked'} onPress={toggleTick} />
          <GhostButton label="Full topic breakdown of this source" icon="layers" onPress={breakdown} />
          <AskAiInline label="Ask ExamVault AI about this source" focus={{ kind: 'notebook_source', id: source.id }} />
        </View>
      ) : null}
    </Card>
  );

  return (
    <Screen
      scroll={false}
      header={
        <StackHeader
          title={source.title}
          subtitle="Study Notebook"
          ai={source.status === 'ready' ? { kind: 'notebook_source', id: source.id } : false}
          right={<IconButton icon="trash" label="Remove this source" onPress={remove} size={36} />}
        />
      }>
      {source.status !== 'ready' ? (
        <TextReader text="" header={header} findable={false} />
      ) : text === undefined ? (
        <View style={styles.loading}>
          <ActivityIndicator color={colors.gold} />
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

function hostOf(url: string) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return 'the link';
  }
}

const useStyles = createStyles(() => ({
  flex: { flex: 1 },
  card: { gap: Spacing.md },
  form: { gap: Spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center' },
}));
