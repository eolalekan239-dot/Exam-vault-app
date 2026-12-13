import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { subjectShort } from '@/components/cbt';
import { Reveal } from '@/components/motion';
import { Screen, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { ListRow, SectionHeader, TextField } from '@/components/ui';
import { PREDEGREE_EXAMS, type PredegreeExam } from '@/data/directEntry';
import { useAiWriter } from '@/hooks/use-ai-writer';
import { DRILL_SCHEMA, DRILL_SYSTEM, drillPrompt, parseQuiz, saveDrill } from '@/services/aiDrills';
import { BANK_EXAM_LABEL, bankSubjects, downloadBankPack } from '@/services/questionBankRemote';
import { SUBJECTS } from '@/services/questionBank';
import { SocialError, toSocialError } from '@/services/social/client';
import { useStore } from '@/store/app-store';
import { createStyles, useTokens } from '@/theme';
import { moduleAccent, space } from '@/theme/tokens';
import { StatusPill } from '@/ui/badges';
import { Button } from '@/ui/button';
import { Card } from '@/ui/card';
import { Chip, ChipBar, ChipWrap } from '@/ui/chip';
import { SkeletonList } from '@/ui/skeleton';
import { StatusBanner } from '@/ui/status-banner';
import { haptic } from '@/utils/haptics';

const ACCENT = moduleAccent.admission;
const DRILL_SIZES = [10, 20];

type Bank = { exam: PredegreeExam; state: 'loading' } | { exam: PredegreeExam; state: 'ready'; subjects: { subject: string; count: number }[] } | { exam: PredegreeExam; state: 'error'; error: SocialError };

/**
 * IJMB, JUPEB, NCE and Pre-Degree practice: approved questions from SchoolVault's question bank
 * (downloaded once, then offline), and AI drills on any syllabus topic, labelled as AI-written.
 */
export default function PredegreePacksScreen() {
  const { color } = useTokens();
  const styles = useStyles();
  const { data, dispatch } = useStore();
  const [exam, setExam] = useState<PredegreeExam>('jupeb');
  const [bank, setBank] = useState<Bank>({ exam: 'jupeb', state: 'loading' });
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: 'danger' | 'success' | 'info'; text: string } | null>(null);
  const [subject, setSubject] = useState('biology');
  const [topic, setTopic] = useState('');
  const [size, setSize] = useState(10);
  const writer = useAiWriter();
  const label = BANK_EXAM_LABEL[exam];
  const info = PREDEGREE_EXAMS.find((e) => e.value === exam);

  useEffect(() => {
    let current = true;
    bankSubjects(exam)
      .then((subjects) => current && setBank({ exam, state: 'ready', subjects }))
      .catch((error) => current && setBank({ exam, state: 'error', error: toSocialError(error) }));
    return () => {
      current = false;
    };
  }, [exam]);

  const shown: Bank = bank.exam === exam ? bank : { exam, state: 'loading' };
  const saved = data.packs.filter((p) => p.examType === exam);

  const practise = (pack: { id: string; subjects: string[]; count: number }) =>
    router.push({ pathname: '/cbt/exam', params: { mode: 'practice', pack: pack.id, subjects: pack.subjects.join(','), count: String(pack.count) } });

  const download = async (subjectSlug: string) => {
    setBusy(subjectSlug);
    setMessage(null);
    try {
      const result = await downloadBankPack({ exam, subject: subjectSlug, count: 100 });
      if (!result.pack) {
        setMessage({ tone: 'info', text: 'No approved questions came back for that subject yet.' });
        return;
      }
      dispatch({ type: 'savePack', pack: result.pack });
      haptic.success();
      practise(result.pack);
    } catch (error) {
      setMessage({ tone: 'danger', text: toSocialError(error).message });
    } finally {
      setBusy(null);
    }
  };

  const drill = async () => {
    setMessage(null);
    const answer = await writer.write({
      system: DRILL_SYSTEM,
      prompt: drillPrompt({ exam: label, subject, topic, count: size }),
      json: DRILL_SCHEMA as unknown as Record<string, unknown>,
      maxOutputTokens: 12_000,
    });
    if (!answer) return;
    const quiz = parseQuiz(answer);
    const pack = quiz ? await saveDrill(quiz, subject, exam) : null;
    if (!pack) {
      setMessage({ tone: 'danger', text: "The questions didn't come back in a form the app can read. Try again." });
      writer.reset();
      return;
    }
    dispatch({ type: 'savePack', pack });
    writer.reset();
    haptic.success();
    practise(pack);
  };

  return (
    <Screen header={<StackHeader title="Pre-degree packs" subtitle="IJMB · JUPEB · NCE · Pre-Degree" />}>
      <ChipBar
        items={PREDEGREE_EXAMS.map((e) => ({ value: e.value, label: e.label }))}
        value={exam}
        onChange={setExam}
        accent={ACCENT}
        inset={0}
        accessibilityLabel="Programme"
      />
      <AppText variant="small" color={color.textMuted}>
        {info?.detail}
      </AppText>

      <Reveal>
        <SectionHeader title="From the question bank" />
      </Reveal>
      {shown.state === 'loading' ? <SkeletonList count={3} /> : null}
      {shown.state === 'error' ? (
        <StatusBanner
          tone={shown.error.kind === 'offline' ? 'warning' : 'info'}
          label={
            shown.error.kind === 'offline'
              ? "You're offline"
              : shown.error.kind === 'not_ready' || shown.error.kind === 'not_configured'
                ? 'The question bank is still being set up'
                : "The question bank didn't load"
          }
          detail={
            shown.error.kind === 'offline'
              ? 'Packs you saved before still work below.'
              : shown.error.kind === 'not_ready' || shown.error.kind === 'not_configured'
                ? 'AI drills below work now.'
                : shown.error.message
          }
        />
      ) : null}
      {shown.state === 'ready' && !shown.subjects.length ? (
        <Card style={styles.card}>
          <AppText variant="bodyStrong">No {label} questions approved yet</AppText>
          <AppText variant="small" color={color.textMuted}>
            Lecturers add questions from the Faculty Hub, and they appear here once SchoolVault checks them. Until then, use an AI drill below.
          </AppText>
        </Card>
      ) : null}
      {shown.state === 'ready'
        ? shown.subjects.map((s) => (
            <ListRow
              key={s.subject}
              icon="layers"
              accent={ACCENT}
              title={`${label} ${subjectShort(s.subject)}`}
              subtitle={busy === s.subject ? 'Downloading…' : `${s.count} approved questions · save and practise`}
              onPress={busy ? undefined : () => download(s.subject)}
            />
          ))
        : null}
      {message ? <StatusBanner tone={message.tone} label={message.text} /> : null}

      <Reveal>
        <SectionHeader title="AI syllabus drill" />
      </Reveal>
      <Card style={styles.card}>
        <View style={styles.head}>
          <AppText variant="bodyStrong">Practise any topic</AppText>
          <StatusPill label="Written by AI" tone="info" />
        </View>
        <AppText variant="small" color={color.textMuted}>
          SchoolVault AI writes original questions at {label} level, with worked answers. They are practice, not past questions.
        </AppText>
        <ChipWrap>
          {SUBJECTS.map((s) => (
            <Chip key={s.slug} label={s.short} selected={subject === s.slug} accent={ACCENT} onPress={() => setSubject(s.slug)} />
          ))}
        </ChipWrap>
        <TextField icon="target" placeholder="Topic (optional), e.g. Chemical equilibrium" value={topic} onChangeText={setTopic} accessibilityLabel="Topic" />
        <View style={styles.row}>
          {DRILL_SIZES.map((n) => (
            <Chip key={n} label={`${n} questions`} selected={size === n} accent={ACCENT} onPress={() => setSize(n)} />
          ))}
        </View>
        <Button
          label={writer.phase === 'running' ? 'Writing questions…' : `Write a ${label} ${subjectShort(subject)} drill`}
          icon="sparkles"
          loading={writer.phase === 'running'}
          onPress={drill}
        />
        {writer.phase === 'running' ? <Button label="Stop" icon="stop" variant="ghost" compact onPress={writer.stop} /> : null}
        {writer.phase === 'failed' ? (
          <StatusBanner
            tone="danger"
            label={writer.failure?.text ?? 'Something went wrong. Try again.'}
            detail={writer.failure?.fix ? 'Open AI settings' : undefined}
            onPress={writer.failure?.fix ? () => router.push('/ai-settings') : undefined}
          />
        ) : null}
      </Card>

      {saved.length ? (
        <>
          <Reveal>
            <SectionHeader title="Saved on this phone" />
          </Reveal>
          {saved.map((pack) => (
            <ListRow
              key={pack.id}
              icon={pack.source === 'written' ? 'sparkles' : 'layers'}
              accent={ACCENT}
              title={pack.title}
              subtitle={`${pack.count} questions · ${pack.source === 'written' ? 'AI drill' : 'question bank'}`}
              onPress={() => practise(pack)}
            />
          ))}
        </>
      ) : null}

      <ListRow icon="checklist" accent={ACCENT} title="Direct Entry checker" subtitle="Will your grades take you into 200 level?" onPress={() => router.push('/admission/direct-entry')} />
    </Screen>
  );
}

const useStyles = createStyles(() => ({
  card: { gap: space.md },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
}));
