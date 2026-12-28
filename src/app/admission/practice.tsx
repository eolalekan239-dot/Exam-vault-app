import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { Switch, View } from 'react-native';

import { DrillAccess, DrillProblemBanner, MistakeVaultBadge } from '@/components/applicant/access';
import { MyClassRow, MyCourseRow } from '@/components/applicant/course-picker';
import { subjectShort } from '@/components/cbt';
import { Reveal } from '@/components/motion';
import { Screen, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { IconButton, ListRow, SectionHeader } from '@/components/ui';
import { openUnlock } from '@/components/unlock-feature-modal';
import { useStartDrill } from '@/hooks/use-start-drill';
import { useAdmissionChoice } from '@/services/admissionChoice';
import { bankSubjects, verifiedPapers } from '@/services/applicant/bank';
import { EXAM_LABEL, EXAM_SHORT, type ApplicantExam } from '@/services/applicant/exams';
import { deleteOfflinePack, listOfflinePacks, OfflineLocked, openOfflinePack, type OfflinePack } from '@/services/applicant/offline';
import { startDrill } from '@/services/applicant/session';
import { useEntitlements } from '@/services/entitlements';
import { subjectName, SUBJECTS } from '@/services/questionBank';
import { createStyles, useColors, useTokens } from '@/theme';
import { moduleAccent, space } from '@/theme/tokens';
import { Button } from '@/ui/button';
import { Card } from '@/ui/card';
import { Chip, ChipBar, ChipWrap } from '@/ui/chip';
import { SegmentedPills } from '@/ui/segmented-pills';
import { StatusBanner } from '@/ui/status-banner';
import { courseById, namesList, practiceSubjects, ssceSubjectsOf, streamLabel, STREAMS, utmeSubjectsOf, withStream } from '@/utils/admissionChoice';
import { confirmAction } from '@/utils/confirm';
import { haptic } from '@/utils/haptics';
import { STORE_BUILD } from '@/utils/storeBuild';

const ACCENT = moduleAccent.admission;
const EXAMS: ApplicantExam[] = ['JAMB', 'WAEC', 'NECO', 'POST_UTME'];
const COUNTS = [10, 20, 40, 60, 100];
const MAX_SUBJECTS = 4;
/** The UTME: Use of English (60 questions) and three subjects (40 each), 180 questions in 2 hours. */
const UTME_MINUTES = 120;

type Mode = 'practice' | 'timed';

const inBank = (slug: string) => SUBJECTS.some((s) => s.slug === slug);

/**
 * JAMB (UTME), WAEC, NECO and Post-UTME past questions from SchoolVault's question bank, read
 * through the server, which checks what the student holds and copies a paper from ALOC the first
 * time anyone needs it.
 *   - Without a package for the subject: one free 10-question drill a day.
 *   - An exam package: sets of up to 100 from the subjects and years it covers, with solutions.
 *   - The Complete package (or an older pass): several subjects, timed, and the UTME mock.
 *   - Older passes also keep their encrypted offline packs.
 * The student's course (JAMB, Post-UTME) or class (WAEC, NECO), from Course & subjects, fills in
 * the subjects; any other subject is still a tap away.
 */
export default function ExamPracticeScreen() {
  const { color } = useTokens();
  const colors = useColors();
  const styles = useStyles();
  const passes = useEntitlements();
  const { free, access, busy, problem, setProblem, start } = useStartDrill();

  const [exam, setExam] = useState<ApplicantExam>('JAMB');
  const [subjects, setSubjects] = useState<string[]>(['english']);
  const [year, setYear] = useState<string>('any');
  const [count, setCount] = useState(20);
  const [mode, setMode] = useState<Mode>('practice');
  const [mock, setMock] = useState(false);
  const [knownYears, setKnownYears] = useState<{ exam: ApplicantExam; bySubject: Record<string, number[]> } | null>(null);
  const [offline, setOffline] = useState<OfflinePack[]>([]);
  const [opening, setOpening] = useState<string | null>(null);
  const [showOthers, setShowOthers] = useState(false);
  const { choice, loaded: choiceLoaded, update: updateChoice } = useAdmissionChoice();

  const subject = subjects[0];
  const single = subjects.length === 1 && !mock;
  /** A package or an older pass pays for this subject's sets. */
  const covered = access.covers(exam, subject);
  /** Several subjects at once, timed: the Complete package or an older pass. */
  const cbt = access.has('cbt', exam);
  const mockOpen = access.has('utme_mock', 'JAMB');
  const owned = access.subjects(exam);
  const mine = access.years(exam, subject);
  const freeDone = !covered && free.doneFor(exam, subject);

  // The course (JAMB, Post-UTME) or the class (WAEC, NECO) picks the subjects.
  const usesCourse = exam === 'JAMB' || exam === 'POST_UTME';
  const usesClass = exam === 'WAEC' || exam === 'NECO';
  const course = usesCourse ? courseById(choice.courseId) : undefined;
  const forYou = (usesCourse && course) || (usesClass && choice.stream) ? practiceSubjects(choice, exam, inBank) : [];
  const noQuestions = (usesCourse && course ? ['english', ...utmeSubjectsOf(choice)] : usesClass ? ssceSubjectsOf(choice) : []).filter((s) => !inBank(s));
  const others = SUBJECTS.filter((s) => !forYou.includes(s.slug));
  /** A subject outside the course's or class's is picked, so the other subjects stay open. */
  const outside = subjects.some((s) => !forYou.includes(s));
  const othersShown = !forYou.length || showOthers || outside;
  const fillKey = forYou.length ? `${exam}:${forYou.join(',')}:${cbt ? 'cbt' : 'one'}:${owned === 'any' ? 'any' : owned.join(',')}` : '';
  // Filled in once for each course, class, exam or package change (while rendering, as React
  // advises for state that follows other state): picks made by hand after that stay.
  const [filled, setFilled] = useState('');
  if (choiceLoaded && fillKey && filled !== fillKey) {
    setFilled(fillKey);
    setYear('any');
    setProblem(null);
    const own = (slug: string) => owned === 'any' || owned.includes(slug);
    if (cbt) {
      // Several subjects at once are read from the student's own packages only.
      const usable = forYou.filter(own).slice(0, MAX_SUBJECTS);
      if (usable.length) setSubjects(usable);
    } else {
      // One subject: the picked one if it's still on the list, else the first the student's packages cover.
      const paid = owned === 'any' ? [] : forYou.filter((s) => owned.includes(s));
      const current = subjects[0];
      if (!(forYou.includes(current) && (owned === 'any' || !paid.length || owned.includes(current)))) setSubjects([paid[0] ?? forYou[0]]);
      else if (subjects.length > 1) setSubjects([current]);
    }
  }

  // The years with checked past papers: verified papers and the bank's checked questions.
  useEffect(() => {
    if (!free.signedIn) return;
    let current = true;
    (async () => {
      const bySubject: Record<string, Set<number>> = {};
      const add = (slug: string, year: number) => (bySubject[slug] ??= new Set()).add(year);
      for (const paper of await verifiedPapers(exam).catch(() => [])) add(paper.subject, paper.year);
      for (const row of await bankSubjects(exam).catch(() => [])) for (const y of row.years) add(row.subject, y);
      if (current) setKnownYears({ exam, bySubject: Object.fromEntries(Object.entries(bySubject).map(([k, v]) => [k, [...v].filter((y) => y >= 1978).sort((a, b) => b - a)])) });
    })();
    return () => {
      current = false;
    };
  }, [exam, free.signedIn]);

  // The year chips: a package's own years, or every checked year with an older pass.
  const years = mine === 'any' ? (knownYears?.exam === exam ? (knownYears.bySubject[subject] ?? []) : []) : mine;

  useFocusEffect(
    useCallback(() => {
      listOfflinePacks(passes.uid).then(setOffline);
    }, [passes.uid]),
  );

  const chooseExam = (next: ApplicantExam) => {
    setExam(next);
    setYear('any');
    if (next !== 'JAMB') setMock(false);
    if (!access.has('cbt', next)) {
      setSubjects((current) => current.slice(0, 1));
      setMode('practice');
    }
  };

  const ownsSubject = (slug: string) => owned === 'any' || owned.includes(slug);

  const toggleSubject = (slug: string) => {
    setYear('any');
    setProblem(null);
    if (!cbt) {
      setSubjects([slug]);
      return;
    }
    if (!subjects.includes(slug) && subjects.length >= 1 && !ownsSubject(slug)) {
      // Several subjects at once are read from the student's own packages only.
      if (subjects.length === 1 && !mock) {
        setSubjects([slug]);
        return;
      }
      haptic.error();
      setProblem({ text: `Your packages don't cover ${EXAM_LABEL[exam]} ${subjectName(slug)}.`, unlock: STORE_BUILD ? undefined : 'solutions' });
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
    if (!mockOpen) {
      openUnlock('cbt');
      return;
    }
    const next = !mock;
    setMock(next);
    // The course's English + three when the student has one, else the subjects already picked.
    const fromCourse = usesCourse ? forYou.filter((s) => s === 'english' || ownsSubject(s)) : [];
    if (next)
      setSubjects((current) =>
        (fromCourse.length === MAX_SUBJECTS ? fromCourse : ['english', ...current.filter((s) => s !== 'english' && ownsSubject(s))]).slice(0, MAX_SUBJECTS),
      );
  };

  const chooseMode = (next: Mode) => {
    if (next === 'timed' && !cbt) {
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
        mock: true,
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
      parts: subjects.map((s) => ({ subject: s, count: covered ? count : 10, year: covered ? chosenYear : undefined })),
      timed: cbt && mode === 'timed',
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
        unlock: locked && (locked.reason === 'no_pass' || locked.reason === 'expired') && !STORE_BUILD ? 'offline' : undefined,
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

  const subjectChip = (slug: string) => {
    const info = SUBJECTS.find((s) => s.slug === slug);
    return (
      <Chip
        key={slug}
        label={info?.short ?? slug}
        icon={owned !== 'any' && owned.includes(slug) ? 'check' : undefined}
        selected={subjects.includes(slug)}
        accent={ACCENT}
        onPress={() => toggleSubject(slug)}
      />
    );
  };

  const startLabel = busy
    ? busy
    : mock
      ? 'Start the UTME mock · 180 questions'
      : covered
        ? `Start ${subjects.length > 1 ? `${count * subjects.length} questions` : `${count} ${subjectShort(subject)} questions`}${mode === 'timed' && cbt ? ' · timed' : ''}`
        : freeDone
          ? STORE_BUILD
            ? "Today's free drill is done"
            : 'See question packages'
          : `Start today's free drill · ${subjectShort(subject)}`;

  return (
    <Screen header={<StackHeader title="Exam practice" subtitle="JAMB, WAEC, NECO, Post-UTME" />}>
      <Reveal>
        <Card variant="hero" accent={ACCENT} style={styles.card}>
          <AppText variant="eyebrow" color={color.textMuted}>
            Real past questions
          </AppText>
          <AppText variant="title">Practise real papers</AppText>
          <AppText variant="small" color={color.textMuted}>
            Pick the exam, then your course or class: your subjects are filled in. Past papers are checked and kept in SchoolVault&apos;s question bank,
            so they open quickly.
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

      {usesCourse ? (
        <>
          <SectionHeader title="Your course" />
          <MyCourseRow choice={choice} hint="Pick it once: Use of English and your three UTME subjects are filled in" />
          {exam === 'POST_UTME' ? (
            <AppText variant="caption" color={color.textMuted}>
              Most Post-UTME tests cover your UTME subjects. Check your school&apos;s screening brief.
            </AppText>
          ) : null}
        </>
      ) : null}
      {usesClass ? (
        <>
          <SectionHeader title="Your class" />
          <SegmentedPills
            options={STREAMS.map((s) => ({ value: s.value, label: s.label }))}
            value={choice.stream}
            onChange={(stream) => updateChoice((current) => withStream(current, stream))}
            stretch
            accessibilityLabel={`${EXAM_LABEL[exam]} class`}
          />
          {choice.stream ? (
            <MyClassRow choice={choice} />
          ) : (
            <AppText variant="caption" color={color.textMuted}>
              Choose Science, Arts or Commercial: its usual subjects are filled in.
            </AppText>
          )}
        </>
      ) : null}

      <SectionHeader title={cbt ? `Subjects · up to ${MAX_SUBJECTS}` : 'Subject'} />
      {forYou.length ? (
        <>
          <AppText variant="caption" color={color.textMuted}>
            {course ? `For ${course.name}` : choice.stream ? `For your ${streamLabel(choice.stream)} class` : ''}
          </AppText>
          <ChipWrap>{forYou.map((slug) => subjectChip(slug))}</ChipWrap>
          {noQuestions.length ? (
            <AppText variant="caption" color={color.textMuted}>
              {namesList(noQuestions, usesClass ? 'ssce' : 'utme')} {noQuestions.length === 1 ? 'has' : 'have'} no practice questions here yet.
            </AppText>
          ) : null}
          {others.length && !outside ? (
            <Chip
              label={`Other subjects · ${others.length}`}
              icon={showOthers ? 'chevronDown' : 'chevronRight'}
              selected={showOthers}
              accent={ACCENT}
              onPress={() => setShowOthers(!showOthers)}
              style={styles.self}
            />
          ) : null}
          {othersShown ? <ChipWrap>{others.map((s) => subjectChip(s.slug))}</ChipWrap> : null}
        </>
      ) : (
        <ChipWrap>{SUBJECTS.map((s) => subjectChip(s.slug))}</ChipWrap>
      )}
      {owned !== 'any' && owned.length ? (
        <AppText variant="caption" color={color.textMuted}>
          ✓ Your packages cover these subjects. Other subjects use today&apos;s free drill.
        </AppText>
      ) : null}
      {!cbt ? (
        <AppText variant="caption" color={color.textMuted}>
          With the Complete Applicant Package, mix up to four subjects in one timed set.
        </AppText>
      ) : null}
      {exam === 'JAMB' ? (
        // A row with a switch: as a chip, the whole description ran off the right edge of the screen.
        <ListRow
          icon={mockOpen ? 'timer' : 'lock'}
          accent={ACCENT}
          title="UTME mock"
          subtitle={`English + 3 subjects · 180 questions in 2 hours${mockOpen ? '' : ' · Complete package'}`}
          onPress={toggleMock}
          accessibilityLabel={mockOpen ? `UTME mock, ${mock ? 'on' : 'off'}` : 'UTME mock, with the Complete Applicant Package'}
          right={
            mockOpen ? (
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

      {single && covered ? (
        <>
          <SectionHeader title="Year" />
          <ChipBar
            items={[{ value: 'any', label: mine === 'any' ? 'Any year' : 'All my years' }, ...years.map((y) => ({ value: String(y), label: String(y) }))]}
            value={year}
            onChange={setYear}
            accent={ACCENT}
            inset={0}
            accessibilityLabel="Year"
          />
          {mine !== 'any' ? (
            <AppText variant="caption" color={color.textMuted}>
              The years your packages cover for {subjectName(subject)}.
            </AppText>
          ) : null}
        </>
      ) : null}
      {single && !covered ? (
        <AppText variant="caption" color={color.textMuted}>
          Today&apos;s free drill picks 10 questions from {subjectName(subject)}&apos;s checked past papers.
        </AppText>
      ) : null}

      {!mock ? (
        <>
          <SectionHeader title={subjects.length > 1 ? 'Questions per subject' : 'Questions'} />
          {covered ? (
            <View style={styles.row}>
              {COUNTS.map((n) => (
                <Chip key={n} label={String(n)} selected={count === n} accent={ACCENT} onPress={() => setCount(n)} />
              ))}
            </View>
          ) : (
            <View style={styles.row}>
              <Chip label="10 · free drill" selected accent={ACCENT} onPress={() => {}} />
              {COUNTS.filter((n) => n > 10).map((n) => (
                <Chip key={n} label={String(n)} icon="lock" accent={ACCENT} onPress={() => openUnlock('solutions')} />
              ))}
            </View>
          )}
          <SectionHeader title="Mode" />
          <ChipBar
            items={[
              { value: 'practice', label: 'Practice · answers as you go' },
              { value: 'timed', label: cbt ? 'Timed · answers at the end' : 'Timed · Complete package' },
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
        icon={freeDone && !mock ? 'lockOpen' : 'play'}
        loading={!!busy}
        disabled={!!busy || (freeDone && !mock && STORE_BUILD)}
        onPress={freeDone && !mock ? () => openUnlock('cbt') : begin}
      />
      <DrillProblemBanner problem={problem} />

      {offline.length ? (
        <>
          <SectionHeader title="Saved for offline" />
          <AppText variant="caption" color={color.textMuted}>
            Encrypted on this phone for your account. They open while your older pass lasts.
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
      {!STORE_BUILD ? (
        <ListRow icon="ticket" accent={ACCENT} title="Question packages" subtitle="Choose your exams, subjects and years" onPress={() => router.push('/billing')} />
      ) : (
        <ListRow icon="ticket" accent={ACCENT} title="My packages" subtitle="What your packages cover" onPress={() => router.push('/billing')} />
      )}
      <ListRow icon="layers" accent={ACCENT} title="IJMB, JUPEB, NCE & Pre-Degree" subtitle="Pre-degree packs and AI practice drills" onPress={() => router.push('/admission/packs')} />
      <ListRow icon="target" accent={ACCENT} title="Mistake Vault" subtitle="Questions you got wrong, ready for a timed retake" onPress={() => router.push('/admission/mistakes')} />
      <ListRow icon="calculator" accent={ACCENT} title="Direct Entry & aggregate points" subtitle="IJMB, JUPEB, NCE, ND and A-Level grades, UTME + Post-UTME" onPress={() => router.push('/admission/points')} />
      <ListRow icon="timer" accent={moduleAccent.cbt} title="UTME simulator (starter pack)" subtitle="The free UTME practice that comes with the app" onPress={() => router.push('/cbt')} />
      {!free.configured ? <StatusBanner tone="info" label="Past questions need a SchoolVault account, which isn't set up in this version yet." /> : null}
    </Screen>
  );
}

const useStyles = createStyles(() => ({
  card: { gap: space.md },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  self: { alignSelf: 'flex-start' },
}));
