import { router, useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';

import { ChatText, openAssistant } from '@/components/ai';
import { EdgeLightning } from '@/components/edge-lightning';
import { Icon } from '@/components/icon';
import { charCount } from '@/components/notebook';
import { Screen, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { Badge, Card, EmptyState, GhostButton, PrimaryButton } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useAppActions } from '@/hooks/use-app-actions';
import { packPractice } from '@/services/ai/aiActionExecutor';
import { activeSetup, useAiConfig } from '@/services/ai/settings';
import { ACTION_INFO } from '@/services/notebook/actions';
import { startRun, stopRun, useRun } from '@/services/notebook/runs';
import { useStore } from '@/store/app-store';
import { createStyles, useColors } from '@/theme';
import { ThinkingIndicator } from '@/ui/glow-mark';

/** A study action as it runs: the write-up streams in, then it's saved in the notebook. */
export default function NotebookRunScreen() {
  const styles = useStyles();
  const colors = useColors();
  const { run: runId } = useLocalSearchParams<{ run?: string }>();
  const run = useRun(runId);
  const { data, dispatch } = useStore();
  const config = useAiConfig();
  const doAction = useAppActions();

  if (!run) {
    return (
      <Screen header={<StackHeader title="Study Notebook" backIcon="close" ai={false} />}>
        <EmptyState
          icon="book"
          title="This has finished"
          body="Everything that was written is saved in your Study Notebook."
          action="Open Study Notebook"
          onAction={() => router.replace('/notebook')}
        />
      </Screen>
    );
  }

  const info = ACTION_INFO[run.action];
  const from = run.sourceTitles.length === 1 ? run.sourceTitles[0] : `${run.sourceTitles.length} sources`;
  const notebook = run.notebookId ? data.notebook.notebooks.find((n) => n.id === run.notebookId) : undefined;

  const back = () => {
    if (router.canGoBack()) router.back();
    else if (notebook) router.replace({ pathname: '/notebook/[id]', params: { id: notebook.id } });
    else router.replace('/notebook');
  };

  const retry = () => {
    const setup = activeSetup(config);
    if (!setup) {
      router.push('/ai-settings');
      return;
    }
    const sources = data.notebook.sources.filter((s) => run.sourceIds.includes(s.id));
    const id = startRun({ action: run.action, sources, question: run.question, setup, data: () => data, dispatch });
    router.setParams({ run: id });
  };

  const practise = () => {
    const pack = data.packs.find((p) => p.id === run.packId);
    if (pack) doAction(packPractice(pack));
  };

  return (
    <Screen header={<StackHeader title={info.label} subtitle={notebook ? `${notebook.title} · ${from}` : `From ${from}`} backIcon="close" ai={false} />}>
      {run.question ? (
        <Card style={styles.card}>
          <AppText variant="caption">Your question</AppText>
          <AppText variant="bodyStrong">{run.question}</AppText>
        </Card>
      ) : null}
      {run.notice ? (
        <View style={styles.note}>
          <Icon name="info" size={14} color={colors.textMuted} />
          <AppText variant="small" style={styles.flex}>
            {run.notice}
          </AppText>
        </View>
      ) : null}
      {run.cut ? (
        <View style={styles.note}>
          <Icon name="info" size={14} color={colors.textMuted} />
          <AppText variant="small" style={styles.flex}>
            {run.action === 'ask'
              ? 'Your sources are long, so the passages that best match your question were used.'
              : 'Your sources are long, so passages spread through each one were used. For more detail, tick fewer sources at a time.'}
          </AppText>
        </View>
      ) : null}

      {run.phase === 'running' ? (
        <EdgeLightning intensity={0.6} contentStyle={styles.card}>
          <View style={styles.row}>
            <ThinkingIndicator size={26} showLabel={false} label={info.working} style={styles.inlineThinking} />
            <AppText variant="bodyStrong" style={styles.flex}>
              {info.working}
            </AppText>
          </View>
          {run.action === 'quiz' ? (
            <AppText variant="small">{run.written ? `Written so far: ${charCount(run.written)}.` : 'Reading your sources first.'}</AppText>
          ) : null}
          <AppText variant="caption">You can leave this screen: it will be saved in your Study Notebook when it&apos;s done.</AppText>
          <GhostButton label="Stop" icon="stop" tone="danger" onPress={() => stopRun(run.id)} />
        </EdgeLightning>
      ) : null}

      {run.phase === 'failed' && run.failure ? (
        <Card style={styles.card}>
          <View style={styles.row}>
            <Icon name="info" size={18} color={colors.danger} />
            <AppText variant="bodyStrong" style={styles.flex}>
              {run.failure.text}
            </AppText>
          </View>
          {run.failure.fix ? (
            <PrimaryButton label={run.failure.fix === 'key' ? 'Check your key' : 'Open AI settings'} icon="settings" onPress={() => router.push('/ai-settings')} />
          ) : null}
          <GhostButton label="Try again" icon="retry" onPress={retry} />
        </Card>
      ) : null}

      {run.action === 'quiz' && run.phase === 'done' ? (
        <Card gradient style={styles.card}>
          <View style={styles.row}>
            <Icon name="checkCircle" size={20} color={colors.success} />
            <AppText variant="heading" style={styles.flex}>
              {run.questions} questions ready
            </AppText>
          </View>
          <AppText variant="small">
            They&apos;re saved as a practice pack for the CBT engine, and the questions with their answers are saved in your Study Notebook to read offline.
          </AppText>
          <PrimaryButton label="Practise now" icon="play" onPress={practise} />
          {run.outputId ? (
            <GhostButton
              label="See the answers"
              icon="checklist"
              onPress={() => router.replace({ pathname: '/notebook/output/[id]', params: { id: run.outputId as string } })}
            />
          ) : null}
        </Card>
      ) : null}

      {run.action !== 'quiz' && run.text ? (
        <Card style={styles.card}>
          <ChatText text={run.text} />
          {run.phase === 'done' ? (
            <View style={styles.badges}>
              <Badge label="Saved for offline reading" tone="success" />
              {run.model ? <Badge label={run.model} tone="muted" /> : null}
            </View>
          ) : null}
          {run.short ? <AppText variant="caption">This stopped at the length limit. Tick fewer sources to get the rest.</AppText> : null}
        </Card>
      ) : null}

      {run.phase === 'done' && run.outputId ? (
        <View style={styles.form}>
          <GhostButton
            label="Ask SchoolVault AI about this"
            icon="sparkles"
            onPress={() => openAssistant({ screen: 'Study Notebook', focus: { kind: 'notebook_output', id: run.outputId as string } })}
          />
          <GhostButton label={notebook ? `Back to ${notebook.title}` : 'Back to Study Notebook'} icon="book" onPress={back} />
        </View>
      ) : null}
    </Screen>
  );
}

const useStyles = createStyles(() => ({
  flex: { flex: 1 },
  inlineThinking: { paddingVertical: 0 },
  card: { gap: Spacing.md },
  form: { gap: Spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  note: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.xs },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
}));
