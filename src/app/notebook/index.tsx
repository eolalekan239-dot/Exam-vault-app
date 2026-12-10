import { router } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, View } from 'react-native';

import { Icon } from '@/components/icon';
import { Reveal } from '@/components/motion';
import { NotebookCard, OutputRow } from '@/components/notebook';
import { PressableScale } from '@/components/pressable-scale';
import { Screen, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { Card, GhostButton, PrimaryButton, SectionHeader, TextField } from '@/components/ui';
import { Radius, Spacing } from '@/constants/theme';
import { useNow } from '@/hooks/use-now';
import { ACTION_INFO } from '@/services/notebook/actions';
import { cleanTitle, createNotebook, notebooksByRecent } from '@/services/notebook/notebooks';
import { useActiveRuns } from '@/services/notebook/runs';
import { useStore } from '@/store/app-store';
import { createStyles, useColors } from '@/theme';
import { haptic } from '@/utils/haptics';

/**
 * The Study Notebook: a notebook for each course or topic, holding the student's photos,
 * videos, documents, web pages and notes, read on the phone and kept offline. Opening one
 * goes into Notebook Mode, where AI studies it with them.
 */
export default function NotebookScreen() {
  const styles = useStyles();
  const colors = useColors();
  const { data, dispatch } = useStore();
  const running = useActiveRuns();
  const now = useNow().getTime();
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  const { sources, outputs } = data.notebook;
  const notebooks = notebooksByRecent(data.notebook);
  // Write-ups whose notebook is gone, and answers saved from SchoolVault AI's chat.
  const loose = outputs.filter((o) => !o.notebookId || !data.notebook.notebooks.some((n) => n.id === o.notebookId));

  const create = () => {
    const title = cleanTitle(name);
    if (!title) return;
    haptic.success();
    const notebook = createNotebook(title, dispatch);
    setName('');
    setNaming(false);
    router.push({ pathname: '/notebook/[id]', params: { id: notebook.id } });
  };

  return (
    <Screen
      header={
        <StackHeader
          title="Study Notebook"
          subtitle={`${notebooks.length} ${notebooks.length === 1 ? 'notebook' : 'notebooks'} · ${sources.length} ${sources.length === 1 ? 'source' : 'sources'}`}
        />
      }>
      <Reveal>
        <Card gradient style={styles.card}>
          <AppText variant="small">
            Keep a notebook for each course or topic: photos of the board, lecture videos, PDFs, slides, web pages and your notes. Open one to study it with AI: a
            complete breakdown, exam key points, a practice quiz, or answers from your own materials. Everything is kept on this phone to read offline.
          </AppText>
          {naming ? (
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
              <View style={styles.buttons}>
                <GhostButton
                  label="Cancel"
                  onPress={() => {
                    setName('');
                    setNaming(false);
                  }}
                  style={styles.flex}
                />
                <PrimaryButton label="Create" icon="check" disabled={!cleanTitle(name)} onPress={create} style={styles.flex} />
              </View>
            </View>
          ) : (
            <PrimaryButton label="New notebook" icon="plus" onPress={() => setNaming(true)} />
          )}
          <AppText variant="caption">You can also attach photos, videos, files and links in SchoolVault AI&apos;s chat: they&apos;re kept in a notebook too.</AppText>
        </Card>
      </Reveal>

      {running.length ? (
        <Reveal index={1}>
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
          <ActivityIndicator color={colors.accent} />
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

      <Reveal index={2}>
        <SectionHeader title="Your notebooks" />
      </Reveal>
      {notebooks.length ? (
        notebooks.map((notebook) => (
          <NotebookCard
            key={notebook.id}
            notebook={notebook}
            sources={sources.filter((s) => s.notebookId === notebook.id)}
            outputs={outputs.filter((o) => o.notebookId === notebook.id).length}
            now={now}
            onPress={() => router.push({ pathname: '/notebook/[id]', params: { id: notebook.id } })}
          />
        ))
      ) : (
        <Card style={styles.card}>
          <View style={styles.row}>
            <Icon name="book" size={18} color={colors.accent} />
            <AppText variant="bodyStrong" style={styles.flex}>
              No notebooks yet
            </AppText>
          </View>
          <AppText variant="small">
            Tap New notebook and add a PDF of your lecture notes, a photo of the board or a lecture video. Then tap Complete breakdown, Exam key points or Practice
            quiz.
          </AppText>
        </Card>
      )}

      {loose.length ? (
        <Reveal index={3}>
          <SectionHeader title="Saved from SchoolVault AI" />
        </Reveal>
      ) : null}
      {loose.map((output) => (
        <OutputRow key={output.id} output={output} now={now} />
      ))}
      {loose.length ? <AppText variant="caption">Tap Save under an answer in SchoolVault AI to keep it here for offline reading.</AppText> : null}
    </Screen>
  );
}

const useStyles = createStyles((c) => ({
  flex: { flex: 1 },
  card: { gap: Spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  form: { gap: Spacing.sm },
  buttons: { flexDirection: 'row', gap: Spacing.sm },
  running: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    padding: Spacing.md,
    borderRadius: Radius.lg,
    borderWidth: 1,
    borderColor: c.accentFill,
    backgroundColor: c.accentSoft,
  },
}));
