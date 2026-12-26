import * as Clipboard from 'expo-clipboard';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { AskAiInline } from '@/components/ai';
import { Icon } from '@/components/icon';
import { TextReader } from '@/components/notebook';
import { PressableScale } from '@/components/pressable-scale';
import { Screen, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { Badge, Card, EmptyState, GhostButton, PrimaryButton, IconButton } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useAppActions } from '@/hooks/use-app-actions';
import { useNow } from '@/hooks/use-now';
import { packPractice } from '@/services/ai/aiActionExecutor';
import { OUTPUT_KINDS } from '@/services/notebook/outputs';
import { deleteText, loadText } from '@/services/notebook/storage';
import { useStore } from '@/store/app-store';
import type { NotebookOutput } from '@/store/types';
import { createStyles, useColors, useTokens } from '@/theme';
import { confirmAction } from '@/utils/confirm';
import { haptic } from '@/utils/haptics';
import { timeAgo } from '@/utils/time';
import { PageSkeleton } from '@/ui/skeleton';
import { moduleAccent, space } from '@/theme/tokens';
import { shareOrCopy } from '@/utils/share-or-copy';

/** A saved write-up or AI answer, to read offline. */
export default function NotebookOutputScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data } = useStore();
  const output = data.notebook.outputs.find((o) => o.id === id);
  if (!output) {
    return (
      <Screen header={<StackHeader title="Study Notebook" ai={false} />}>
        <EmptyState icon="book" title="This isn't here" body="It may have been deleted." action="Open Study Notebook" onAction={() => router.replace('/notebook')} />
      </Screen>
    );
  }
  return <OutputReader key={output.id} output={output} />;
}

function OutputReader({ output }: { output: NotebookOutput }) {
  const { accents } = useTokens();
  const styles = useStyles();
  const colors = useColors();
  const { data, dispatch } = useStore();
  const doAction = useAppActions();
  const now = useNow().getTime();
  const [text, setText] = useState<string | null | undefined>(undefined);
  const [copied, setCopied] = useState(false);
  const kind = OUTPUT_KINDS[output.kind];
  const pack = output.packId ? data.packs.find((p) => p.id === output.packId) : undefined;
  const notebook = output.notebookId ? data.notebook.notebooks.find((n) => n.id === output.notebookId) : undefined;

  useEffect(() => {
    let live = true;
    void loadText('output', output.id).then((value) => {
      if (live) setText(value);
    });
    return () => {
      live = false;
    };
  }, [output.id]);

  const remove = async () => {
    if (!(await confirmAction(`Delete "${output.title}"?`, pack ? 'Its practice pack stays in your question packs.' : 'It is deleted from this phone.', 'Delete'))) return;
    await deleteText('output', output.id);
    dispatch({ type: 'removeNotebookOutput', id: output.id });
    router.back();
  };

  const copy = async () => {
    if (!text) return;
    await Clipboard.setStringAsync(text).catch(() => {});
    haptic.success();
    setCopied(true);
  };

  const practise = () => {
    if (pack) doAction(packPractice(pack));
  };

  const header = (
    <Card style={styles.card}>
      <View style={styles.badges}>
        <Badge label={kind.label} />
        {output.model ? <Badge label={output.model} tone="muted" /> : null}
        <Badge label={timeAgo(output.createdAt, now)} tone="muted" />
      </View>
      {output.question ? (
        <View style={styles.form}>
          <AppText variant="caption">Question</AppText>
          <AppText variant="bodyStrong">{output.question}</AppText>
        </View>
      ) : null}
      {output.sourceTitles.length ? (
        <View style={styles.form}>
          <AppText variant="caption">From</AppText>
          {output.sourceTitles.map((title, i) => {
            const sourceId = output.sourceIds[i];
            const exists = data.notebook.sources.some((s) => s.id === sourceId);
            return exists ? (
              <PressableScale
                key={`${sourceId}-${i}`}
                highlight
                onPress={() => router.push({ pathname: '/notebook/source/[id]', params: { id: sourceId } })}
                accessibilityLabel={`${title}. Open source`}
                style={styles.sourceLink}>
                <Icon name="book" size={14} color={accents[moduleAccent.notebook].fg} />
                <AppText variant="small" color={colors.text} style={styles.flex}>
                  {title}
                </AppText>
                <Icon name="chevronRight" size={12} color={colors.textMuted} />
              </PressableScale>
            ) : (
              <AppText key={`${sourceId}-${i}`} variant="small">
                {title} (removed)
              </AppText>
            );
          })}
        </View>
      ) : null}
      {notebook ? (
        <GhostButton label={`Open ${notebook.title} in Notebook Mode`} icon="book" onPress={() => router.navigate({ pathname: '/notebook/[id]', params: { id: notebook.id } })} />
      ) : null}
      {output.kind === 'quiz' ? (
        pack ? (
          <PrimaryButton label={`Practise the ${pack.count} questions`} icon="play" onPress={practise} />
        ) : (
          <AppText variant="small">The practice pack for these questions was deleted. They&apos;re still here to read.</AppText>
        )
      ) : null}
      <View style={styles.actionsRow}>
        <GhostButton label={copied ? 'Copied' : 'Copy'} icon={copied ? 'check' : 'copy'} onPress={copy} />
        <GhostButton label="Share" icon="share" onPress={() => {
            if (text) void shareOrCopy(`${output.title}\n\n${text}`);
          }} />
      </View>
      <AskAiInline label="Ask SchoolVault AI about this" focus={{ kind: 'notebook_output', id: output.id }} />
    </Card>
  );

  return (
    <Screen
      scroll={false}
      header={
        <StackHeader
          title={output.title}
          subtitle="Saved in your Study Notebook"
          ai={{ kind: 'notebook_output', id: output.id }}
          right={<IconButton icon="trash" label="Delete" onPress={remove} size={36} />}
        />
      }>
      {text === undefined ? (
        <View style={styles.loading}>
          <PageSkeleton shape="text" label="Opening what was saved…" />
        </View>
      ) : (
        <TextReader
          text={text ?? ''}
          header={
            text === null ? (
              <>
                {header}
                <AppText variant="small">The text of this write-up isn&apos;t on this phone any more.</AppText>
              </>
            ) : (
              header
            )
          }
        />
      )}
    </Screen>
  );
}

const useStyles = createStyles(() => ({
  flex: { flex: 1 },
  card: { gap: Spacing.md },
  form: { gap: Spacing.xs },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  actionsRow: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  sourceLink: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, paddingVertical: space.xs, borderRadius: 8 },
  loading: { flex: 1, paddingHorizontal: space.gutter, paddingTop: space.lg },
}));
