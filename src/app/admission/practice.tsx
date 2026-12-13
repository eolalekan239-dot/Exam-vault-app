import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { subjectShort } from '@/components/cbt';
import { Reveal } from '@/components/motion';
import { Screen, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { ListRow, SectionHeader, TextField } from '@/components/ui';
import { appAlocKey, ALOC_EXAM_LABEL, ALOC_EXAMS, downloadAlocPack, getAlocKey, SUBJECTS, type AlocExam } from '@/services/questionBank';
import { useStore } from '@/store/app-store';
import { createStyles, useTokens } from '@/theme';
import { moduleAccent, space } from '@/theme/tokens';
import { Button } from '@/ui/button';
import { Card } from '@/ui/card';
import { Chip, ChipBar, ChipWrap } from '@/ui/chip';
import { StatusBanner } from '@/ui/status-banner';
import { haptic } from '@/utils/haptics';

const ACCENT = moduleAccent.admission;
const COUNTS = [15, 30, 45];
const EXAM_ORDER: AlocExam[] = ['waec', 'neco', 'post_utme', 'jamb'];

type Status = { kind: 'idle' } | { kind: 'busy' } | { kind: 'error'; text: string; noKey?: boolean } | { kind: 'done'; text: string };

/**
 * WAEC, NECO, Post-UTME and UTME past questions from ALOC, downloaded by subject (and year if
 * wanted), saved on the phone, and opened straight into practice with the worked answers.
 */
export default function ExamPracticeScreen() {
  const { color } = useTokens();
  const styles = useStyles();
  const { data, dispatch } = useStore();
  const [exam, setExam] = useState<AlocExam>('waec');
  const [subject, setSubject] = useState('english');
  const [year, setYear] = useState('');
  const [count, setCount] = useState(30);
  const [status, setStatus] = useState<Status>({ kind: 'idle' });

  const saved = data.packs.filter((p) => p.source === 'aloc' && p.examType && (ALOC_EXAMS as readonly string[]).includes(p.examType));
  const yearNumber = Number(year);
  const yearOk = !year || (Number.isInteger(yearNumber) && yearNumber >= 1978 && yearNumber <= new Date().getFullYear());

  const start = async () => {
    if (!yearOk) return;
    setStatus({ kind: 'busy' });
    const result = await downloadAlocPack({ subject, exam, year: year ? yearNumber : undefined, count });
    if (!result.pack) {
      setStatus({ kind: 'error', text: result.error ?? 'Nothing came back. Try another year or subject.', noKey: result.noKey });
      return;
    }
    dispatch({ type: 'savePack', pack: result.pack });
    haptic.success();
    setStatus({
      kind: 'done',
      text: `${result.questions} questions saved on this phone${result.creditsRemaining !== undefined ? ` · ${result.creditsRemaining} ALOC credits left` : ''}.`,
    });
    router.push({ pathname: '/cbt/exam', params: { mode: 'practice', pack: result.pack.id, subjects: result.pack.subjects.join(','), count: String(result.questions) } });
  };

  const noKeyAnywhere = status.kind === 'error' && status.noKey;

  return (
    <Screen header={<StackHeader title="Exam practice" subtitle="WAEC · NECO · Post-UTME · UTME" />}>
      <Reveal>
        <Card variant="hero" accent={ACCENT} style={styles.card}>
          <AppText variant="eyebrow" color={color.textMuted}>
            Past questions from ALOC
          </AppText>
          <AppText variant="title">Practise real papers</AppText>
          <AppText variant="small" color={color.textMuted}>
            Pick the exam and subject. The questions are saved on your phone, so you can practise them again offline, with the answer checked as you go.
          </AppText>
        </Card>
      </Reveal>

      <Reveal index={1}>
        <SectionHeader title="Exam" />
      </Reveal>
      <ChipBar
        items={EXAM_ORDER.map((value) => ({ value, label: ALOC_EXAM_LABEL[value] }))}
        value={exam}
        onChange={setExam}
        accent={ACCENT}
        inset={0}
        accessibilityLabel="Exam"
      />

      <Reveal index={2}>
        <SectionHeader title="Subject" />
      </Reveal>
      <ChipWrap>
        {SUBJECTS.map((s) => (
          <Chip key={s.slug} label={s.short} selected={subject === s.slug} accent={ACCENT} onPress={() => setSubject(s.slug)} />
        ))}
      </ChipWrap>

      <Reveal index={3}>
        <Card style={styles.card}>
          <AppText variant="bodyStrong">Year and length</AppText>
          <TextField
            icon="calendar"
            placeholder="Any year (or type one, e.g. 2018)"
            value={year}
            onChangeText={(text) => setYear(text.replace(/[^0-9]/g, '').slice(0, 4))}
            keyboardType="number-pad"
            accessibilityLabel="Year"
          />
          {!yearOk ? (
            <AppText variant="caption" color={color.warning}>
              Type a year between 1978 and this year, or leave it empty.
            </AppText>
          ) : null}
          <View style={styles.row}>
            {COUNTS.map((n) => (
              <Chip key={n} label={`${n} questions`} selected={count === n} accent={ACCENT} onPress={() => setCount(n)} />
            ))}
          </View>
          <Button
            label={status.kind === 'busy' ? 'Downloading…' : `Start ${ALOC_EXAM_LABEL[exam]} ${subjectShort(subject)}`}
            icon="play"
            loading={status.kind === 'busy'}
            disabled={!yearOk}
            onPress={start}
          />
        </Card>
      </Reveal>

      {status.kind === 'error' ? (
        <StatusBanner
          tone={noKeyAnywhere ? 'info' : 'danger'}
          label={noKeyAnywhere ? 'ALOC downloads need a key' : status.text}
          detail={noKeyAnywhere ? 'Add your own free ALOC key in Question packs' : undefined}
          onPress={noKeyAnywhere ? () => router.push('/cbt/packs') : undefined}
        />
      ) : null}
      {status.kind === 'done' ? <StatusBanner tone="success" label={status.text} /> : null}

      <KeyNote />

      {saved.length ? (
        <>
          <Reveal index={4}>
            <SectionHeader title="Saved on this phone" action="All packs" onAction={() => router.push('/cbt/packs')} />
          </Reveal>
          {saved.slice(0, 8).map((pack) => (
            <ListRow
              key={pack.id}
              icon="layers"
              accent={ACCENT}
              title={pack.title}
              subtitle={`${pack.count} questions · practise offline`}
              onPress={() =>
                router.push({ pathname: '/cbt/exam', params: { mode: 'practice', pack: pack.id, subjects: pack.subjects.join(','), count: String(pack.count) } })
              }
            />
          ))}
        </>
      ) : null}

      <ListRow icon="timer" accent={moduleAccent.cbt} title="UTME simulator" subtitle="English and three subjects, 180 questions in 2 hours" onPress={() => router.push('/cbt')} />
    </Screen>
  );
}

/** Whether downloads use the app's ALOC key or the student's own, said once. */
function KeyNote() {
  const { color } = useTokens();
  const [own, setOwn] = useState<boolean | null>(null);
  useEffect(() => {
    let current = true;
    getAlocKey().then((key) => {
      if (current) setOwn(!!key);
    });
    return () => {
      current = false;
    };
  }, []);
  const shared = !!appAlocKey();
  if (own === null || own || shared) return null;
  return (
    <AppText variant="caption" color={color.textMuted}>
      This version of SchoolVault has no shared ALOC key yet. You can add your own free key in Question packs.
    </AppText>
  );
}

const useStyles = createStyles(() => ({
  card: { gap: space.md },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
}));
