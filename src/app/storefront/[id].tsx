import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { AskAiInline } from '@/components/ai';
import { CopyButton } from '@/components/copy-button';
import { Reveal } from '@/components/motion';
import { Screen, StackHeader } from '@/components/screen';
import { byLine, StatusNote, StoreBody, type Status } from '@/components/storefront';
import { AppText } from '@/components/text';
import { Badge, Card, EmptyState, GhostButton, PrimaryButton, IconBadge, IconButton } from '@/components/ui';
import { Radius, Spacing } from '@/constants/theme';
import { getInstitution } from '@/data/institutions';
import { useSaveNote } from '@/hooks/use-save-note';
import { loadQuestions, subjectName, type BankQuestion } from '@/services/questionBank';
import { shareJsonFile } from '@/services/sharing';
import { useStore } from '@/store/app-store';
import type { PackMeta, StoreItem } from '@/store/types';
import { createStyles, useColors } from '@/theme';
import { confirmAction } from '@/utils/confirm';
import { questionsToText } from '@/utils/question-text';
import { itemText, kindInfo, storeFile } from '@/utils/storefront';
import { timeAgo } from '@/utils/time';
import { space } from '@/theme/tokens';

const ADDED: Record<string, string> = {
  new: 'Added to your storefront. It works offline now.',
  updated: 'Updated to the newer copy from its author.',
  published: 'Published. Share it with your classmates: it goes as a small file they open in SchoolVault.',
};

/** One storefront page: read it, practise its questions, save it to notes or pass it on. */
export default function StoreItemScreen() {
  const { id, added } = useLocalSearchParams<{ id: string; added?: string }>();
  const { data, ready } = useStore();
  const item = data.storefront.find((i) => i.id === id);
  if (!ready) return <Screen header={<StackHeader title="Course storefront" />}>{null}</Screen>;
  if (!item) {
    return (
      <Screen header={<StackHeader title="Course storefront" />}>
        <EmptyState icon="store" title="This page isn't here" body="It may have been deleted." action="Course storefront" onAction={() => router.replace('/storefront')} />
      </Screen>
    );
  }
  return <Viewer key={item.id} item={item} added={added} />;
}

function Viewer({ item, added }: { item: StoreItem; added?: string }) {
  const styles = useStyles();
  const colors = useColors();
  const { data, dispatch } = useStore();
  const notes = useSaveNote();
  const [status, setStatus] = useState<Status>(added && ADDED[added] ? { tone: 'success', text: ADDED[added] } : null);
  const info = kindInfo(item.kind);
  const pack = item.packId ? data.packs.find((p) => p.id === item.packId) : undefined;
  const school = getInstitution(item.schoolId);
  const own = !item.imported;

  const share = async () => {
    const questions = item.kind === 'pack' && item.packId ? await loadQuestions(item.packId) : undefined;
    if (item.kind === 'pack' && !questions?.length) {
      setStatus({ tone: 'danger', text: "This pack's questions aren't on this phone any more." });
      return;
    }
    const outcome = await shareJsonFile(`SchoolVault ${item.title}`, storeFile(item, questions), `Share ${item.title}`);
    if (outcome === 'downloaded') {
      setStatus({ tone: 'success', text: 'Downloaded. Send the file to your classmates: they open it in Course storefront, Import a file.' });
    } else if (outcome !== 'shared') {
      setStatus({ tone: 'danger', text: "Sharing isn't available on this device." });
    }
  };

  const saveToNotes = async () => {
    let text = itemText(item);
    if (item.kind === 'pack' && item.packId) {
      const questions = await loadQuestions(item.packId);
      if (questions.length) text = `${text}\n\n${questionsToText(questions)}`;
    }
    notes.save(item.title, text, { courseCode: item.courseCode });
  };

  const remove = async () => {
    const ok = await confirmAction(
      own ? 'Delete this page?' : 'Remove this page?',
      item.kind === 'pack' ? 'Its questions stay in CBT practice, under Question packs.' : 'It will be removed from this phone.',
      own ? 'Delete' : 'Remove',
    );
    if (!ok) return;
    dispatch({ type: 'deleteStoreItem', id: item.id });
    if (router.canGoBack()) router.back();
    else router.replace('/storefront');
  };

  const ShareButton = item.kind === 'pack' ? GhostButton : PrimaryButton;

  return (
    <Screen
      header={
        <StackHeader
          title={info.one}
          subtitle={item.courseCode}
          ai={{ kind: 'storefront', id: item.id }}
          right={
            <View style={styles.actions}>
              {own ? (
                <IconButton icon="edit" label="Edit" onPress={() => router.push({ pathname: '/storefront/edit', params: { id: item.id } })} size={36} />
              ) : null}
              <IconButton icon="share" label="Share as a file" onPress={share} size={36} />
            </View>
          }
        />
      }>
      <StatusNote status={status} />

      <Reveal style={styles.head}>
        <View style={styles.badges}>
          <Badge label={info.one} />
          {item.courseCode ? <Badge label={item.courseCode} tone="muted" /> : null}
          {item.authorRole === 'lecturer' ? <Badge label="Lecturer" tone="success" /> : null}
        </View>
        <AppText variant="title" selectable>
          {item.title}
        </AppText>
        <AppText variant="small">
          {byLine(item)}
          {school ? ` · ${school.acronym || school.name}` : ''} · {timeAgo(item.createdAt)}
        </AppText>
        {item.description ? (
          <AppText color={colors.textSecondary} selectable>
            {item.description}
          </AppText>
        ) : null}
      </Reveal>

      <Reveal index={1}>
        {item.kind === 'pack' ? (
          <PackCard pack={pack} />
        ) : (
          <Card>
            <StoreBody body={item.body} />
          </Card>
        )}
      </Reveal>

      <Reveal index={2} style={styles.buttons}>
        <AskAiInline label={item.kind === 'pack' ? 'Go through it with SchoolVault AI' : 'Study it with SchoolVault AI'} focus={{ kind: 'storefront', id: item.id }} />
        <ShareButton label="Share with classmates" icon="share" onPress={share} />
        <View style={styles.row}>
          <GhostButton label="Save to my notes" icon="note" onPress={saveToNotes} style={styles.flex} />
          {item.kind !== 'pack' ? <CopyButton text={() => itemText(item)} /> : null}
        </View>
        <GhostButton label={own ? 'Delete' : 'Remove from this phone'} icon="trash" tone="danger" onPress={remove} />
      </Reveal>
    </Screen>
  );
}

/** A shared question pack: how many questions, a first look, and practice in the CBT engine. */
function PackCard({ pack }: { pack?: PackMeta }) {
  const styles = useStyles();
  const colors = useColors();
  const [preview, setPreview] = useState<BankQuestion[]>([]);
  const packId = pack?.id;

  useEffect(() => {
    if (!packId) return;
    let current = true;
    loadQuestions(packId).then((questions) => {
      if (current) setPreview(questions.slice(0, 3));
    });
    return () => {
      current = false;
    };
  }, [packId]);

  if (!pack) {
    return (
      <Card>
        <AppText variant="small">This pack&apos;s questions aren&apos;t on this phone any more.</AppText>
      </Card>
    );
  }
  return (
    <Card>
      <View style={styles.row}>
        <IconBadge name="quiz" />
        <View style={styles.flex}>
          <AppText variant="heading">
            {pack.count} {pack.count === 1 ? 'question' : 'questions'}
          </AppText>
          <AppText variant="small">{pack.subjects.map(subjectName).join(', ')}</AppText>
        </View>
      </View>
      {preview.map((question, i) => (
        <View key={question.id} style={styles.preview}>
          <AppText variant="smallStrong" color={colors.accent}>
            {i + 1}.
          </AppText>
          <AppText variant="small" color={colors.text} numberOfLines={3} style={styles.flex}>
            {question.q}
          </AppText>
        </View>
      ))}
      <PrimaryButton
        label="Practise these questions"
        icon="play"
        onPress={() => router.push({ pathname: '/cbt/exam', params: { mode: 'practice', pack: pack.id, subjects: pack.subjects.join(','), count: '40' } })}
      />
    </Card>
  );
}

const useStyles = createStyles((c) => ({
  flex: { flex: 1 },
  actions: { flexDirection: 'row', gap: space.xs },
  head: { gap: Spacing.sm },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  buttons: { gap: Spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  preview: {
    flexDirection: 'row',
    gap: Spacing.sm,
    padding: Spacing.sm,
    borderRadius: Radius.md,
    backgroundColor: c.surfaceRaised,
  },
}));
