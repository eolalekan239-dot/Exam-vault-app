import { useEffect } from 'react';
import { View } from 'react-native';

import { courseNeeds, MyCourseRow } from '@/components/applicant/course-picker';
import { Icon } from '@/components/icon';
import { Reveal } from '@/components/motion';
import { Screen, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { ListRow, SectionHeader } from '@/components/ui';
import {
  checkDirectEntry,
  DE_LINKS,
  DE_ROUTES,
  DIPLOMA_GRADES,
  GRADE_POINTS,
  isSubjectRoute,
  labelOf,
  SUBJECT_GRADES,
  type DeInput,
  type DeRoute,
  type SubjectGrade,
} from '@/data/directEntry';
import { useSaveNote } from '@/hooks/use-save-note';
import { useAdmissionChoice } from '@/services/admissionChoice';
import { savedStore, useSaved } from '@/services/workspaceStore';
import { createStyles, useTokens } from '@/theme';
import { moduleAccent, space } from '@/theme/tokens';
import { StatusPill } from '@/ui/badges';
import { Button } from '@/ui/button';
import { Card } from '@/ui/card';
import { Checklist } from '@/ui/checklist';
import { Chip, ChipBar, ChipWrap } from '@/ui/chip';
import { StatusBanner } from '@/ui/status-banner';
import { aLevelSubjects, courseById, namesList, olevelSubjects, subjectLabel, withCourse } from '@/utils/admissionChoice';
import { openPortal } from '@/utils/portal';

const ACCENT = moduleAccent.admission;

/** courseId: the course picked here before Course & subjects; moved there on first open. */
type Saved = Omit<DeInput, 'grades'> & { grades: (SubjectGrade | null)[]; courseId?: string };

const START: Saved = {
  route: 'alevel',
  olevelFive: false,
  twoSittings: false,
  olevelRelevant: false,
  grades: [null, null, null],
  relevant: false,
};

const store = savedStore<Saved>('direct-entry', START, (raw) => (raw && typeof raw === 'object' ? { ...START, ...(raw as Partial<Saved>) } : null));

/**
 * Direct Entry into 200 level: checks O'Level credits, A-Level, IJMB or JUPEB passes (with
 * points) or an ND, HND, NCE or degree grade against the general minimum, and shows the subjects
 * a course usually needs. The course comes from Course & subjects and labels the grade rows with the
 * A-Level subjects it usually needs. Each university can ask for more, so it always points to the brochure.
 */
export default function DirectEntryScreen() {
  const { accents, color } = useTokens();
  const styles = useStyles();
  const notes = useSaveNote();
  const [value, setValue, loaded] = useSaved(store);
  const { choice, loaded: choiceLoaded, update } = useAdmissionChoice();

  // A course picked here before moves to Course & subjects, unless one is already chosen there.
  useEffect(() => {
    if (!loaded || !choiceLoaded || !value.courseId) return;
    const old = value.courseId;
    if (!choice.courseId && courseById(old)) update((current) => withCourse(current, old).choice);
    setValue((v) => ({ ...v, courseId: undefined }));
    // Once, when both have loaded.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, choiceLoaded]);

  const set = (patch: Partial<Saved>) => setValue((v) => ({ ...v, ...patch }));
  const subjects = isSubjectRoute(value.route);
  const graded = value.grades.filter((g): g is SubjectGrade => !!g);
  const result = checkDirectEntry({ ...value, grades: graded });
  const course = courseById(choice.courseId);
  /** The A-Level subjects the course usually needs, as labels for the grade rows. */
  const usual = aLevelSubjects(choice);
  const olevel = olevelSubjects(choice);
  const started = subjects ? graded.length > 0 : !!value.diplomaGrade;

  const summary = () =>
    [
      `Direct Entry check (${labelOf(value.route)})`,
      course ? `Course: ${course.name} (${courseNeeds(course)})` : '',
      result.points !== undefined ? `Points: ${result.points} from ${graded.length} subjects` : value.diplomaGrade ? `Grade: ${value.diplomaGrade}` : '',
      ...result.good.map((g) => `✓ ${g}`),
      ...result.problems.map((p) => `✗ ${p}`),
      ...result.notes.map((n) => `• ${n}`),
      'General minimum only. Check the JAMB brochure and your university for your course.',
    ]
      .filter(Boolean)
      .join('\n');

  if (!loaded) return <Screen header={<StackHeader title="Direct Entry" />}>{null}</Screen>;

  return (
    <Screen header={<StackHeader title="Direct Entry checker" subtitle="A-Level · IJMB · JUPEB · NCE · ND · HND" />}>
      <Reveal>
        <Card variant="hero" accent={ACCENT} style={styles.card}>
          <AppText variant="title">Can you go straight to 200 level?</AppText>
          <AppText variant="small" color={color.textMuted}>
            Answer a few questions to check the general Direct Entry minimum. Your university and course can ask for more, so check its brochure before you
            register.
          </AppText>
        </Card>
      </Reveal>

      <Reveal index={1}>
        <SectionHeader title="What you have" />
      </Reveal>
      <ChipBar
        items={DE_ROUTES.map((r) => ({ value: r.value, label: r.label }))}
        value={value.route}
        onChange={(route: DeRoute) => set({ route, diplomaGrade: undefined })}
        accent={ACCENT}
        inset={0}
        accessibilityLabel="Qualification"
      />
      <AppText variant="caption" color={color.textMuted}>
        {DE_ROUTES.find((r) => r.value === value.route)?.detail}
      </AppText>

      <Card style={styles.card}>
        {subjects ? (
          <>
            <AppText variant="bodyStrong">Your {labelOf(value.route)} grades</AppText>
            {course && usual.length ? (
              <AppText variant="caption" color={color.textMuted}>
                Labelled with the subjects {course.name} usually needs. Grade the subjects you passed, in any order.
              </AppText>
            ) : null}
            {value.grades.map((grade, i) => (
              <View key={i} style={styles.gradeRow}>
                <AppText variant="small" color={color.textMuted} style={styles.gradeLabel}>
                  {usual[i] ? subjectLabel(usual[i]) : `Subject ${i + 1}`}
                </AppText>
                <View style={styles.grades}>
                  {SUBJECT_GRADES.map((g) => (
                    <Chip
                      key={g}
                      label={g}
                      selected={grade === g}
                      accent={ACCENT}
                      onPress={() => set({ grades: value.grades.map((old, j) => (j === i ? (old === g ? null : g) : old)) })}
                    />
                  ))}
                </View>
              </View>
            ))}
            <View style={styles.row}>
              {value.grades.length < 4 ? (
                <Button label="Add a subject" icon="plus" variant="secondary" compact onPress={() => set({ grades: [...value.grades, null] })} />
              ) : null}
              {value.grades.length > 2 ? (
                <Button label="Remove one" icon="close" variant="ghost" compact onPress={() => set({ grades: value.grades.slice(0, -1) })} />
              ) : null}
            </View>
            <AppText variant="caption" color={color.textMuted}>
              Points: A {GRADE_POINTS.A}, B {GRADE_POINTS.B}, C {GRADE_POINTS.C}, D {GRADE_POINTS.D}, E {GRADE_POINTS.E}, F 0.
            </AppText>
          </>
        ) : (
          <>
            <AppText variant="bodyStrong">Your {value.route === 'degree' ? 'degree class' : `${labelOf(value.route)} grade`}</AppText>
            <ChipWrap>
              {DIPLOMA_GRADES[value.route as 'nd' | 'hnd' | 'nce' | 'degree'].map((g) => (
                <Chip key={g.label} label={g.label} selected={value.diplomaGrade === g.label} accent={ACCENT} onPress={() => set({ diplomaGrade: g.label })} />
              ))}
            </ChipWrap>
          </>
        )}
      </Card>

      <Card style={styles.card}>
        <AppText variant="bodyStrong">Your O&apos;Level and subjects</AppText>
        <Checklist
          items={[
            { id: 'olevelFive', label: "Five O'Level credits, English Language and Mathematics included", done: value.olevelFive },
            { id: 'twoSittings', label: 'In not more than two sittings', done: value.twoSittings },
            { id: 'olevelRelevant', label: "My O'Level credits include the course's subjects", done: value.olevelRelevant },
            {
              id: 'relevant',
              label: subjects ? `My ${labelOf(value.route)} subjects suit the course` : `My ${value.route === 'degree' ? 'degree' : labelOf(value.route)} is in a related field`,
              done: value.relevant,
            },
          ]}
          onToggle={(id, done) => set({ [id]: done } as Partial<Saved>)}
        />
        {course && olevel.length ? (
          <AppText variant="caption" color={color.textMuted}>
            For {course.name}, these are usually {namesList(olevel, 'ssce')}.
          </AppText>
        ) : null}
      </Card>

      {started ? (
        <Reveal>
          <Card style={styles.card}>
            <View style={styles.resultHead}>
              <AppText variant="headline">{result.ok ? 'You meet the general minimum' : 'Not yet'}</AppText>
              {result.points !== undefined ? <StatusPill label={`${result.points} points`} accent={ACCENT} /> : null}
            </View>
            {result.good.map((g) => (
              <Line key={g} icon="checkCircle" tint={color.success} text={g} />
            ))}
            {result.problems.map((p) => (
              <Line key={p} icon="wrong" tint={color.warning} text={p} />
            ))}
            {result.notes.map((n) => (
              <Line key={n} icon="info" tint={accents[ACCENT].fg} text={n} />
            ))}
            <Button label="Save as a note" icon="note" variant="secondary" compact onPress={() => notes.save('Direct Entry check', summary())} />
          </Card>
        </Reveal>
      ) : (
        <StatusBanner tone="info" label={subjects ? 'Pick your grades to see where you stand' : 'Pick your grade to see where you stand'} />
      )}

      <Reveal>
        <SectionHeader title="Subjects your course needs" />
      </Reveal>
      <MyCourseRow choice={choice} hint="Choose it to see the subjects it usually needs" />
      {course ? (
        <Card style={styles.card}>
          <AppText variant="bodyStrong">{course.name}</AppText>
          <AppText variant="small">{courseNeeds(course)}</AppText>
          <AppText variant="caption" color={color.textMuted}>
            These are the UTME subjects for the course. Direct Entry candidates usually need their A-Level, IJMB or JUPEB passes in related subjects;
            the JAMB brochure gives each university&apos;s exact rule.
          </AppText>
        </Card>
      ) : null}

      <Reveal>
        <SectionHeader title="Official sites" />
      </Reveal>
      {DE_LINKS.map((link) => (
        <ListRow key={link.url} icon="openExternal" accent={moduleAccent.directory} title={link.label} subtitle={link.detail} onPress={() => openPortal(link.url, link.label)} />
      ))}
    </Screen>
  );
}

function Line({ icon, tint, text }: { icon: 'checkCircle' | 'wrong' | 'info'; tint: string; text: string }) {
  const styles = useStyles();
  return (
    <View style={styles.line}>
      <Icon name={icon} size={16} color={tint} />
      <AppText variant="small" style={styles.flex}>
        {text}
      </AppText>
    </View>
  );
}

const useStyles = createStyles(() => ({
  flex: { flex: 1 },
  card: { gap: space.md },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  gradeRow: { gap: space.xs },
  gradeLabel: { minWidth: 72 },
  grades: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  resultHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm, flexWrap: 'wrap' },
  line: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
}));
