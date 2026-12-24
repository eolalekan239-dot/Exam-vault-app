import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { DrillAccess, DrillProblemBanner, MistakeVaultBadge } from '@/components/applicant/access';
import { subjectShort } from '@/components/cbt';
import { Reveal } from '@/components/motion';
import { Screen, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { ListRow, SectionHeader, TextField } from '@/components/ui';
import { openUnlock } from '@/components/unlock-feature-modal';
import { PREDEGREE_EXAMS, type PredegreeExam } from '@/data/directEntry';
import { useAiWriter } from '@/hooks/use-ai-writer';
import { TopUpError, useStartDrill, type DrillPart } from '@/hooks/use-start-drill';
import { bankSubjects, keepAiQuestions, type BankSubject, type DrillQuestion } from '@/services/applicant/bank';
import { AI_BATCH, AI_DRILL_SCHEMA, AI_DRILL_SYSTEM, aiDrillPrompt, parseDrill } from '@/services/applicant/drills';
import { EXAM_LABEL, EXAM_OF_PREDEGREE } from '@/services/applicant/exams';
import { subjectName, SUBJECTS } from '@/services/questionBank';
import { createStyles, useTokens } from '@/theme';
import { moduleAccent, space } from '@/theme/tokens';
import { StatusPill } from '@/ui/badges';
import { Button } from '@/ui/button';
import { Card } from '@/ui/card';
import { Chip, ChipBar, ChipWrap } from '@/ui/chip';
import { StatusBanner } from '@/ui/status-banner';
import { STORE_BUILD } from '@/utils/storeBuild';

const ACCENT = moduleAccent.admission;
const COUNTS = [10, 20, 40];

type Mode = 'practice' | 'timed';

/**
 * IJMB, JUPEB, NCE and Pre-Degree practice. Questions come from SchoolVault's shared bank (past
 * questions, lecturers' approved questions, and AI practice questions other students drilled);
 * when it is short, SchoolVault AI writes the rest, clearly labelled as an AI Practice Drill, and
 * they join the bank for the next student.
 */
export default function PredegreePacksScreen() {
  const { color } = useTokens();
  const styles = useStyles();
  const writer = useAiWriter();
  const { free, access, busy, problem, setProblem, start } = useStartDrill();

  const [which, setWhich] = useState<PredegreeExam>('jupeb');
  const [subject, setSubject] = useState('biology');
  const [topic, setTopic] = useState('');
  const [count, setCount] = useState(10);
  const [mode, setMode] = useState<Mode>('practice');
  const [bank, setBank] = useState<{ exam: PredegreeExam; subjects: BankSubject[] } | null>(null);

  const exam = EXAM_OF_PREDEGREE[which];
  const label = EXAM_LABEL[exam];
  const info = PREDEGREE_EXAMS.find((e) => e.value === which);
  /** Paid pre-degree sets come with an older pass (packages don't cover IJMB, JUPEB, NCE or Pre-Degree yet). */
  const paid = access.covers(exam, subject);
  const cbt = access.has('cbt', exam);
  const freeDone = !paid && free.doneFor(exam, subject);

  useEffect(() => {
    if (!free.signedIn) return;
    let current = true;
    bankSubjects(exam)
      .then((subjects) => current && setBank({ exam: which, subjects }))
      .catch(() => current && setBank({ exam: which, subjects: [] }));
    return () => {
      current = false;
    };
  }, [exam, which, free.signedIn]);

  const counts = bank?.exam === which ? bank.subjects : [];
  const inBank = (slug: string) => counts.find((s) => s.subject === slug)?.questions ?? 0;

  /** What the bank doesn't have yet: SchoolVault AI writes it, a batch at a time, and the bank keeps it. */
  const topUp = async (part: DrillPart, need: number): Promise<DrillQuestion[]> => {
    if (!writer.ready) {
      throw new TopUpError(
        `The bank doesn't have enough ${label} ${subjectName(part.subject)} questions yet. Set up SchoolVault AI (a free Gemini key, or Pollinations) to write an AI Practice Drill.`,
        'key',
      );
    }
    const written: DrillQuestion[] = [];
    let attempts = 0;
    while (written.length < need && attempts < Math.ceil(need / AI_BATCH) + 1) {
      attempts += 1;
      const text = await writer.write({
        system: AI_DRILL_SYSTEM,
        prompt: aiDrillPrompt({ exam, subject: part.subject, topic: part.topic, count: Math.min(AI_BATCH, need - written.length) }),
        json: AI_DRILL_SCHEMA as unknown as Record<string, unknown>,
        maxOutputTokens: 8_000,
      });
      if (!text) break;
      const questions = parseDrill(text, part.subject, part.topic);
      if (questions.length) written.push(...(await keepAiQuestions(exam, questions)));
    }
    if (!written.length) throw new TopUpError("SchoolVault AI couldn't write the questions just now. Try again, or try another topic.");
    writer.reset();
    return written;
  };

  const chooseMode = (next: Mode) => {
    if (next === 'timed' && !cbt) {
      openUnlock('cbt');
      return;
    }
    setMode(next);
  };

  const begin = () => {
    writer.reset();
    const t = topic.trim();
    void start({
      exam,
      title: `${label} ${subjectShort(subject)}${t ? ` · ${t.slice(0, 30)}` : ''}`,
      parts: [{ subject, count: paid ? count : 10, topic: t || undefined }],
      timed: cbt && mode === 'timed',
      topUp,
      canTopUp: writer.ready,
    });
  };

  const running = writer.phase === 'running';

  return (
    <Screen header={<StackHeader title="Pre-degree packs" subtitle="IJMB · JUPEB · NCE · Pre-Degree" />}>
      <ChipBar
        items={PREDEGREE_EXAMS.map((e) => ({ value: e.value, label: e.label }))}
        value={which}
        onChange={(next) => {
          setWhich(next);
          setProblem(null);
        }}
        accent={ACCENT}
        inset={0}
        accessibilityLabel="Programme"
      />
      <AppText variant="small" color={color.textMuted}>
        {info?.detail}
      </AppText>
      <DrillAccess free={free} />
      <MistakeVaultBadge />

      <Reveal>
        <SectionHeader title="Subject" />
      </Reveal>
      <ChipWrap>
        {SUBJECTS.map((s) => (
          <Chip
            key={s.slug}
            label={s.short}
            count={inBank(s.slug) || undefined}
            selected={subject === s.slug}
            accent={ACCENT}
            onPress={() => {
              setSubject(s.slug);
              setProblem(null);
            }}
          />
        ))}
      </ChipWrap>
      <AppText variant="caption" color={color.textMuted}>
        {inBank(subject)
          ? `${inBank(subject)} ${label} ${subjectName(subject)} questions in the bank so far.`
          : `No ${label} ${subjectName(subject)} questions in the bank yet: SchoolVault AI writes your first set.`}
      </AppText>

      <TextField
        icon="target"
        placeholder="Topic (optional), e.g. Chemical equilibrium"
        value={topic}
        onChangeText={setTopic}
        maxLength={80}
        accessibilityLabel="Topic"
      />

      <SectionHeader title="Questions" />
      <View style={styles.row}>
        {paid
          ? COUNTS.map((n) => <Chip key={n} label={String(n)} selected={count === n} accent={ACCENT} onPress={() => setCount(n)} />)
          : [
              <Chip key="free" label="10 · free drill" selected accent={ACCENT} onPress={() => {}} />,
              ...COUNTS.filter((n) => n > 10).map((n) => <Chip key={n} label={String(n)} icon="lock" accent={ACCENT} onPress={() => openUnlock('cbt')} />),
            ]}
      </View>
      <ChipBar
        items={[
          { value: 'practice', label: 'Practice · answers as you go' },
          { value: 'timed', label: cbt ? 'Timed · answers at the end' : 'Timed · with a pass' },
        ]}
        value={mode}
        onChange={chooseMode}
        accent={ACCENT}
        inset={0}
        accessibilityLabel="Mode"
      />

      <Button
        label={
          busy ??
          (freeDone ? (STORE_BUILD ? "Today's free drill is done" : 'Unlock unlimited CBT') : `Start ${label} ${subjectShort(subject)}${paid ? ` · ${count}` : ' · free drill'}`)
        }
        icon={freeDone ? 'lockOpen' : 'play'}
        loading={!!busy}
        disabled={!!busy || (freeDone && STORE_BUILD)}
        onPress={freeDone ? () => openUnlock('cbt') : begin}
      />
      {running ? <Button label="Stop SchoolVault AI" icon="stop" variant="ghost" compact onPress={writer.stop} /> : null}
      {writer.phase === 'failed' && writer.failure ? (
        <StatusBanner
          tone="danger"
          label={writer.failure.text}
          detail={writer.failure.fix ? 'Open AI settings' : undefined}
          onPress={writer.failure.fix ? () => router.push('/ai-settings') : undefined}
        />
      ) : (
        <DrillProblemBanner problem={problem} onAi={() => router.push('/ai-settings')} />
      )}

      <Card style={styles.card}>
        <View style={styles.head}>
          <AppText variant="bodyStrong" style={styles.flex}>
            How sets are made
          </AppText>
          <StatusPill label="AI Practice Drill" tone="info" icon="sparkles" />
        </View>
        <AppText variant="small" color={color.textMuted}>
          Each set comes from SchoolVault&apos;s question bank first: past questions, questions lecturers add, and practice questions other students drilled. When the bank
          is short, SchoolVault AI writes the rest at {label} level. Those are labelled AI Practice Drill: original practice, not past questions.
        </AppText>
      </Card>

      <ListRow icon="calculator" accent={ACCENT} title="Direct Entry & Foundation points" subtitle="Turn IJMB, JUPEB, NCE, ND or A-Level grades into points" onPress={() => router.push('/admission/points')} />
      <ListRow icon="checklist" accent={ACCENT} title="Direct Entry checker" subtitle="Will your grades take you into 200 level?" onPress={() => router.push('/admission/direct-entry')} />
    </Screen>
  );
}

const useStyles = createStyles(() => ({
  flex: { flex: 1 },
  card: { gap: space.sm },
  head: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
}));
