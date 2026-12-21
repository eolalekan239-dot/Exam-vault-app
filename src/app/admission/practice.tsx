import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Switch, View } from 'react-native';

import { AlocKeySheet, DrillAccess, DrillProblemBanner, MistakeVaultBadge } from '@/components/applicant/access';
import { subjectShort } from '@/components/cbt';
import { Reveal } from '@/components/motion';
import { Screen, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { IconButton, ListRow, SectionHeader } from '@/components/ui';
import { openUnlock } from '@/components/unlock-feature-modal';
import { useStartDrill } from '@/hooks/use-start-drill';
import { alocYears } from '@/services/applicant/aloc';
import { bankSubjects } from '@/services/applicant/bank';
import { ALOC_EXAM_OF, EXAM_LABEL, EXAM_SHORT, type ApplicantExam } from '@/services/applicant/exams';
import { deleteOfflinePack, listOfflinePacks, OfflineLocked, openOfflinePack, type OfflinePack } from '@/services/applicant/offline';
import { startDrill } from '@/services/applicant/session';
import { useEntitlements } from '@/services/entitlements';
import { alocKeyToUse, subjectName, SUBJECTS } from '@/services/questionBank';
import { createStyles, useColors, useTokens } from '@/theme';
import { moduleAccent, space } from '@/theme/tokens';
import { Button } from '@/ui/button';
import { Card } from '@/ui/card';
import { Chip, ChipBar, ChipWrap } from '@/ui/chip';
import { StatusBanner } from '@/ui/status-banner';
import { confirmAction } from '@/utils/confirm';
import { haptic } from '@/utils/haptics';

const ACCENT = moduleAccent.admission;
const EXAMS: ApplicantExam[] = ['JAMB', 'WAEC', 'NECO', 'POST_UTME'];
const COUNTS = [10, 20, 40, 60];
const MAX_SUBJECTS = 4;
/** The UTME: Use of English (60 questions) and three subjects (40 each), 180 questions in 2 hours. */
const UTME_MINUTES = 120;

type Mode = 'practice' | 'timed';

/**
 * JAMB (UTME), WAEC, NECO and Post-UTME past questions. Sets come from SchoolVault's shared bank
 * first; what it doesn't have yet comes from ALOC and is added to the bank for the next student.
 * Without a pass: one free 10-question drill a day. With the Exam & CBT Pack: any length, up to
 * four subjects, timed, the UTME mock, and packs saved encrypted for offline practice.
 */
export default function ExamPracticeScreen() {
  const { color } = useTokens();
  const colors = useColors();
  const styles = useStyles();
  const passes = useEntitlements();
  const { free, busy, problem, setProblem, start } = useStartDrill();
  const paid = free.paid;

  const [exam, setExam] = useState<ApplicantExam>('JAMB');
  const [subjects, setSubjects] = useState<string[]>(['english']);
  const [year, setYear] = useState<string>('any');
  const [count, setCount] = useState(20);
  const [mode, setMode] = useState<Mode>('practice');
  const [mock, setMock] = useState(false);
  const [years, setYears] = useState<number[]>([]);
  const [keySheet, setKeySheet] = useState(false);
  const [offline, setOffline] = useState<OfflinePack[]>([]);
  const [opening, setOpening] = useState<string | null>(null);

  const subject = subjects[0];
  const single = subjects.length === 1 && !mock;

  // The years there are questions for: ALOC's list (free to ask, kept a week) and the bank's.
  useEffect(() => {
    if (!single) return;
    let current = true;
    (async () => {
      const found = new Set<number>();
      const access = await alocKeyToUse();
      const alocExam = ALOC_EXAM_OF[exam];
      if (access && alocExam) for (const y of await alocYears(subject, alocExam, access.key).catch(() => [])) found.add(y);
      if (free.signedIn) {
        const bank = await bankSubjects(exam).catch(() => []);
        for (const y of bank.find((b) => b.subject === subject)?.years ?? []) found.add(y);
      }
      if (current) setYears([...found].filter((y) => y >= 1978).sort((a, b) => b - a));
    })();
    return () => {
      current = false;
    };
  }, [exam, subject, single, free.signedIn]);

  useFocusEffect(
    useCallback(() => {
      listOfflinePacks(passes.uid).then(setOffline);
    }, [passes.uid]),
  );

  const chooseExam = (next: ApplicantExam) => {
    setExam(next);
    setYear('any');
    setYears([]);
    if (next !== 'JAMB') setMock(false);
  };

  const toggleSubject = (slug: string) => {
    setYear('any');
    setYears([]);
    if (!paid) {
      setSubjects([slug]);
      return;
    }
    setSubjects((current) => {
      if (current.includes(slug)) return current.length > 1 ? current.filter((s) => s !== slug) : current;
      if (current.length >= MAX_SUBJECTS) {
        haptic.error();
        return current;
      }
      return [...current, slug];
    });
  };

  const toggleMock = () => {
    if (!paid) {
      openUnlock('cbt');
      return;
    }
    const next = !mock;
    setMock(next);
    if (next) setSubjects((current) => ['english', ...current.filter((s) => s !== 'english')].slice(0, MAX_SUBJECTS));
  };

  const chooseMode = (next: Mode) => {
    if (next === 'timed' && !paid) {
      openUnlock('cbt');
      return;
    }
    setMode(next);
  };

  const begin = () => {
    const chosenYear = single && year !== 'any' ? Number(year) : undefined;
    if (mock) {
      const others = subjects.filter((s) => s !== 'english').slice(0, 3);
      if (others.length < 3) {
        setProblem({ text: 'Pick three subjects to go with Use of English for the UTME mock.' });
        return;
      }
      void start({
        exam: 'JAMB',
        title: `UTME mock · ENG ${others.map(subjectShort).join(' ')}`,
        parts: [{ subject: 'english', count: 60 }, ...others.map((s) => ({ subject: s, count: 40 }))],
        timed: true,
        minutes: UTME_MINUTES,
      });
      return;
    }
    const title =
      subjects.length === 1
        ? `${subjectName(subject)} · ${EXAM_SHORT[exam]}${chosenYear ? ` ${chosenYear}` : ''}`
        : `${subjects.map(subjectShort).join(' · ')} · ${EXAM_SHORT[exam]}`;
    void start({
      exam,
      title,
      parts: subjects.map((s) => ({ subject: s, count, year: chosenYear })),
      timed: paid && mode === 'timed',
    });
  };

  const openPack = async (pack: OfflinePack) => {
    if (!passes.uid) return;
    setOpening(pack.id);
    setProblem(null);
    try {
      const items = await openOfflinePack(passes.uid, pack.id);
      const id = startDrill({ kind: 'offline', title: pack.title, exam: pack.exam, items, solutionsShown: items.length, timed: false });
      router.push({ pathname: '/admission/drill', params: { id } });
    } catch (error) {
      const locked = error instanceof OfflineLocked ? error : null;
      setProblem({
        text: locked?.message ?? "That pack couldn't be opened. Try again.",
        unlock: locked && (locked.reason === 'no_pass' || locked.reason === 'expired') ? 'offline' : undefined,
      });
    } finally {
      setOpening(null);
    }
  };

  const removePack = async (pack: OfflinePack) => {
    if (!passes.uid || !(await confirmAction(`Remove “${pack.title}”?`, 'It is deleted from this phone. You can download the set again while your pass lasts.', 'Remove'))) return;
    await deleteOfflinePack(passes.uid, pack.id);
    setOffline(await listOfflinePacks(passes.uid));
  };

  const startLabel = busy
    ? busy
    : mock
      ? 'Start the UTME mock · 180 questions'
      : paid
        ? `Start ${subjects.length > 1 ? `${count * subjects.length} questions` : `${count} ${subjectShort(subject)} questions`}${mode === 'timed' ? ' · timed' : ''}`
        : free.left === 0
          ? 'Unlock unlimited CBT'
          : `Start today's free drill · ${subjectShort(subject)}`;

  return (
    <Screen
      header={
        <StackHeader
          title="Exam practice"
          subtitle="JAMB, WAEC, NECO, Post-UTME"
          right={<IconButton icon="key" label="Your own ALOC key" size={40} onPress={() => setKeySheet(true)} />}
        />
      }>
      <Reveal>
        <Card variant="hero" accent={ACCENT} style={styles.card}>
          <AppText variant="eyebrow" color={color.textMuted}>
            Real past questions
          </AppText>
          <AppText variant="title">Practise real papers</AppText>
          <AppText variant="small" color={color.textMuted}>
            Pick the exam and subject. Every set anyone fetches is kept in SchoolVault&apos;s shared bank, so popular papers open instantly.
          </AppText>
        </Card>
      </Reveal>
      <DrillAccess free={free} />
      <MistakeVaultBadge />

      <SectionHeader title="Exam" />
      {/* A wrap, not a scrolling row: with four exams, Post-UTME was cut off at the screen's edge. */}
      <ChipWrap>
        {EXAMS.map((value) => (
          <Chip key={value} label={EXAM_LABEL[value]} selected={exam === value} accent={ACCENT} onPress={() => chooseExam(value)} />
        ))}
      </ChipWrap>

      <SectionHeader title={paid ? `Subjects · up to ${MAX_SUBJECTS}` : 'Subject'} />
      <ChipWrap>
        {SUBJECTS.map((s) => (
          <Chip key={s.slug} label={s.short} selected={subjects.includes(s.slug)} accent={ACCENT} onPress={() => toggleSubject(s.slug)} />
        ))}
      </ChipWrap>
      {!paid ? (
        <AppText variant="caption" color={color.textMuted}>
          With a pass, mix up to four subjects in one timed set.
        </AppText>
      ) : null}
      {exam === 'JAMB' ? (
        // A row with a switch: as a chip, the whole description ran off the right edge of the screen.
        <ListRow
          icon={paid ? 'timer' : 'lock'}
          accent={ACCENT}
          title="UTME mock"
          subtitle={`English + 3 subjects · 180 questions in 2 hours${paid ? '' : ' · with a pass'}`}
          onPress={toggleMock}
          accessibilityLabel={paid ? `UTME mock, ${mock ? 'on' : 'off'}` : 'UTME mock, with a pass'}
          right={
            paid ? (
              <Switch
                value={mock}
                onValueChange={toggleMock}
                trackColor={{ true: colors.accentFill, false: colors.surfaceRaised }}
                thumbColor={color.white}
                accessibilityLabel="UTME mock"
              />
            ) : undefined
          }
        />
      ) : null}

      {single ? (
        <>
          <SectionHeader title="Year" />
          <ChipBar
            items={[{ value: 'any', label: 'Any year' }, ...years.map((y) => ({ value: String(y), label: String(y) }))]}
            value={year}
            onChange={setYear}
            accent={ACCENT}
            inset={0}
            accessibilityLabel="Year"
          />
        </>
      ) : null}

      {!mock ? (
        <>
          <SectionHeader title={subjects.length > 1 ? 'Questions per subject' : 'Questions'} />
          {paid ? (
            <View style={styles.row}>
              {COUNTS.map((n) => (
                <Chip key={n} label={String(n)} selected={count === n} accent={ACCENT} onPress={() => setCount(n)} />
              ))}
            </View>
          ) : (
            <View style={styles.row}>
              <Chip label="10 · free drill" selected accent={ACCENT} onPress={() => {}} />
              {COUNTS.filter((n) => n > 10).map((n) => (
                <Chip key={n} label={String(n)} icon="lock" accent={ACCENT} onPress={() => openUnlock('cbt')} />
              ))}
            </View>
          )}
          <SectionHeader title="Mode" />
          <ChipBar
            items={[
              { value: 'practice', label: 'Practice · answers as you go' },
              { value: 'timed', label: paid ? 'Timed · answers at the end' : 'Timed · with a pass' },
            ]}
            value={mode}
            onChange={chooseMode}
            accent={ACCENT}
            inset={0}
            accessibilityLabel="Mode"
          />
        </>
      ) : null}

      <Button
        label={startLabel}
        icon={!paid && free.left === 0 ? 'lockOpen' : 'play'}
        loading={!!busy}
        disabled={!!busy}
        onPress={!paid && free.left === 0 ? () => openUnlock('cbt') : begin}
      />
      <DrillProblemBanner problem={problem} onKey={() => setKeySheet(true)} />

      {offline.length ? (
        <>
          <SectionHeader title="Saved for offline" />
          <AppText variant="caption" color={color.textMuted}>
            Encrypted on this phone for your account. They open while your pass lasts.
          </AppText>
          {offline.map((pack) => (
            <ListRow
              key={pack.id}
              icon="layers"
              accent={ACCENT}
              title={pack.title}
              subtitle={opening === pack.id ? 'Opening…' : `${pack.count} questions · ${EXAM_SHORT[pack.exam]}`}
              onPress={opening ? undefined : () => void openPack(pack)}
              right={<IconButton icon="trash" label={`Remove ${pack.title}`} size={34} onPress={() => void removePack(pack)} />}
            />
          ))}
        </>
      ) : null}

      <SectionHeader title="More practice" />
      <ListRow icon="layers" accent={ACCENT} title="IJMB, JUPEB, NCE & Pre-Degree" subtitle="Pre-degree packs and AI practice drills" onPress={() => router.push('/admission/packs')} />
      <ListRow icon="target" accent={ACCENT} title="Mistake Vault" subtitle="Questions you got wrong, ready for a timed retake" onPress={() => router.push('/admission/mistakes')} />
      <ListRow icon="calculator" accent={ACCENT} title="Direct Entry & aggregate points" subtitle="IJMB, JUPEB, NCE, ND and A-Level grades, UTME + Post-UTME" onPress={() => router.push('/admission/points')} />
      <ListRow icon="timer" accent={moduleAccent.cbt} title="UTME simulator (starter pack)" subtitle="The free UTME practice that comes with the app" onPress={() => router.push('/cbt')} />
      {!free.configured ? <StatusBanner tone="info" label="Past questions need a SchoolVault account, which isn't set up in this version yet." /> : null}

      <AlocKeySheet visible={keySheet} onClose={() => setKeySheet(false)} />
    </Screen>
  );
}

const useStyles = createStyles(() => ({
  card: { gap: space.md },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
}));
