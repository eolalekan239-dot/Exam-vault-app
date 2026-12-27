import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { Reveal } from '@/components/motion';
import { Screen, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { EmptyState, SectionHeader } from '@/components/ui';
import { newPaper, paperName, papersStore, totalMarks } from '@/services/examPapers';
import { myBankQuestions, type BankRow } from '@/services/questionBankRemote';
import { SocialError } from '@/services/social/client';
import { useSaved } from '@/services/workspaceStore';
import { useSocial } from '@/store/social-store';
import { createStyles, useTokens } from '@/theme';
import { moduleAccent, radius, softShadow, space, tint } from '@/theme/tokens';
import { StatusPill } from '@/ui/badges';
import { Button } from '@/ui/button';
import { Card } from '@/ui/card';
import { PressableScale } from '@/ui/pressable-scale';
import { SkeletonList } from '@/ui/skeleton';
import { StatusBanner } from '@/ui/status-banner';

const ACCENT = moduleAccent.faculty;

const STATUS = {
  pending: { label: 'Waiting for review', tone: 'warning' },
  approved: { label: 'In the bank', tone: 'success' },
  rejected: { label: 'Not accepted', tone: 'danger' },
} as const;

type Sent = { state: 'idle' } | { state: 'loading' } | { state: 'done'; rows: BankRow[] } | { state: 'error'; text: string };

/**
 * The CBT Exam & Marking Scheme Authoring Tool's list: the lecturer's papers on this phone, a new
 * paper, and the questions they've sent to SchoolVault's question bank with their review status.
 */
export default function PapersScreen() {
  const { accents, color } = useTokens();
  const styles = useStyles();
  const social = useSocial();
  const [papers, setPapers, loaded] = useSaved(papersStore);
  const [sent, setSent] = useState<Sent>({ state: 'idle' });
  const signedIn = social.configured && !!social.userId;

  useEffect(() => {
    if (!signedIn || !social.userId) return;
    let live = true;
    const userId = social.userId;
    // The list shows a skeleton while the bank answers.
    queueMicrotask(() => live && setSent({ state: 'loading' }));
    myBankQuestions(userId)
      .then((rows) => live && setSent({ state: 'done', rows }))
      .catch((error: unknown) => live && setSent({ state: 'error', text: error instanceof SocialError ? error.message : "Your sent questions couldn't be loaded." }));
    return () => {
      live = false;
    };
  }, [signedIn, social.userId]);

  const create = () => {
    const paper = newPaper();
    setPapers((list) => [paper, ...list]);
    router.push({ pathname: '/faculty/paper/[id]', params: { id: paper.id } });
  };

  const rows = sent.state === 'done' ? sent.rows : [];
  const counts = { pending: 0, approved: 0, rejected: 0 };
  for (const row of rows) counts[row.status] += 1;

  return (
    <Screen header={<StackHeader title="Exam papers" subtitle="Questions · marking schemes · PDF" />}>
      <Reveal>
        <Card variant="hero" accent={ACCENT} style={styles.card}>
          <AppText variant="headline">Set a paper with its marking scheme</AppText>
          <AppText variant="small" color={color.textMuted}>
            Write objective and theory questions (or let AI draft some), then export the question paper and the marking scheme as PDFs. Approved questions can
            go into the undergraduate question bank.
          </AppText>
          <Button label="New exam paper" icon="plus" onPress={create} />
        </Card>
      </Reveal>

      <Reveal index={1}>
        <SectionHeader title="Your papers" />
      </Reveal>
      {!loaded ? <SkeletonList count={2} /> : null}
      {loaded && !papers.length ? <EmptyState icon="paper" title="No papers yet" body="Your exam papers are saved on this phone." /> : null}
      {papers.map((paper) => (
        <PressableScale
          key={paper.id}
          onPress={() => router.push({ pathname: '/faculty/paper/[id]', params: { id: paper.id } })}
          accessibilityRole="button"
          accessibilityLabel={`${paperName(paper)}, ${paper.questions.length} questions`}
          style={styles.paper}>
          <View style={[styles.mark, { backgroundColor: tint(ACCENT) }]}>
            <AppText variant="label" color={accents[ACCENT].fg} tabular>
              {paper.questions.length}
            </AppText>
          </View>
          <View style={styles.flex}>
            <AppText variant="bodyStrong">
              {paperName(paper)}
            </AppText>
            <AppText variant="caption" color={color.textMuted} tabular>
              {[paper.session, `${paper.questions.length} questions`, `${totalMarks(paper)} marks`].filter(Boolean).join(' · ')}
            </AppText>
          </View>
        </PressableScale>
      ))}

      <Reveal index={2}>
        <SectionHeader title="Sent to the question bank" />
      </Reveal>
      {!social.configured ? (
        <StatusBanner tone="info" label="The question bank isn't connected" detail="This copy of the app has no Supabase project, so papers stay on this phone." />
      ) : !social.userId ? (
        <StatusBanner
          tone="info"
          icon="login"
          label="Sign in to send questions to the bank"
          detail="Open Campus Social sign-in"
          onPress={() => router.push('/social/account')}
        />
      ) : sent.state === 'loading' ? (
        <SkeletonList count={2} />
      ) : sent.state === 'error' ? (
        <StatusBanner tone="warning" label={sent.text} />
      ) : rows.length ? (
        <Card style={styles.card}>
          <View style={styles.pills}>
            {(Object.keys(STATUS) as (keyof typeof STATUS)[]).map((key) => (
              <StatusPill key={key} label={`${counts[key]} ${STATUS[key].label.toLowerCase()}`} tone={STATUS[key].tone} />
            ))}
          </View>
          {rows.slice(0, 20).map((row) => (
            <View key={row.id} style={styles.row}>
              <View style={styles.sent}>
                <AppText variant="small" style={styles.flex}>
                  {row.course_code ? `${row.course_code} · ` : ''}
                  {row.question}
                </AppText>
                <StatusPill label={STATUS[row.status].label} tone={STATUS[row.status].tone} />
              </View>
              {row.status === 'rejected' && row.review_note ? (
                <AppText variant="caption" color={color.textMuted}>
                  Reviewer’s note: {row.review_note}
                </AppText>
              ) : null}
            </View>
          ))}
        </Card>
      ) : (
        <AppText variant="small" color={color.textMuted}>
          Nothing sent yet. Open a paper and choose &quot;Send to the question bank&quot;.
        </AppText>
      )}
    </Screen>
  );
}

const useStyles = createStyles((_c, scheme, { color }) => ({
  flex: { flex: 1 },
  card: { gap: space.md },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  row: { gap: space.xxs },
  sent: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  paper: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    padding: space.md,
    borderRadius: radius.button,
    backgroundColor: color.card,
    ...softShadow(scheme),
  },
  mark: { width: 40, height: 40, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center' },
}));
