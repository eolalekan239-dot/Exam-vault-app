import { useState } from 'react';
import { View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';

import { Icon } from '@/components/icon';
import { expandLayout, Reveal, revealEntering, ScoreRing } from '@/components/motion';
import { PressableScale } from '@/components/pressable-scale';
import { Screen, StackHeader } from '@/components/screen';
import { Segmented } from '@/components/segmented';
import { AppText } from '@/components/text';
import { Badge, Card, Chip, EmptyState, GhostButton, PrimaryButton, SectionHeader, TextField } from '@/components/ui';
import { Motion, Radius, Spacing } from '@/constants/theme';
import { getInstitution } from '@/data/institutions';
import { activeSchoolIdOf } from '@/hooks/use-active-school';
import { makeId, useStore } from '@/store/app-store';
import type { CgpaCourse, GradeScale, Semester } from '@/store/types';
import { createStyles, useColors, useMotion } from '@/theme';
import { confirmAction } from '@/utils/confirm';
import {
  classOf,
  cumulative,
  formatGpa,
  gradePoint,
  gradeRange,
  gradesFor,
  requiredGpa,
  semesterTotals,
} from '@/utils/grades';
import { haptic } from '@/utils/haptics';
import { semesterLabel, syncPortal } from '@/utils/portalData';
import { space } from '@/theme/tokens';

const TARGETS: Record<GradeScale, { label: string; value: number }[]> = {
  5: [
    { label: 'First Class · 4.50', value: 4.5 },
    { label: '2:1 · 3.50', value: 3.5 },
    { label: '2:2 · 2.40', value: 2.4 },
  ],
  4: [
    { label: 'Distinction · 3.50', value: 3.5 },
    { label: 'Upper Credit · 3.00', value: 3 },
    { label: 'Lower Credit · 2.50', value: 2.5 },
  ],
};

function semesterName(n: number) {
  return `Year ${Math.ceil(n / 2)} · ${n % 2 === 1 ? 'First' : 'Second'} semester`;
}

export default function CgpaScreen() {
  const styles = useStyles();
  const colors = useColors();
  const level = useMotion();
  const { data, dispatch } = useStore();
  const { scale, semesters } = data.cgpa;
  const total = cumulative(scale, semesters);
  const [openId, setOpenId] = useState<string | null>(null);
  const school = getInstitution(activeSchoolIdOf(data));
  const snapshot = school ? data.portal[school.id] : undefined;
  const portalName = snapshot ? semesterLabel(snapshot) : '';
  const canImport = !!snapshot?.courses.length && !semesters.some((s) => s.name === portalName);

  return (
    <Screen header={<StackHeader title="CGPA calculator" />}>
      <Reveal style={styles.scale}>
        <Segmented
          options={[
            { value: '5', label: '5-point scale' },
            { value: '4', label: '4-point scale' },
          ]}
          value={String(scale) as '5' | '4'}
          onChange={(value) => dispatch({ type: 'cgpaScale', scale: Number(value) as GradeScale })}
        />
        <AppText variant="small">Universities and colleges of education grade on 5 points; polytechnics on 4.</AppText>
      </Reveal>

      <Reveal index={1}>
        <Card style={styles.summary}>
          <ScoreRing value={total.units ? total.cgpa / scale : 0} size={120}>
            <AppText variant="title">{formatGpa(total.cgpa)}</AppText>
            <AppText variant="small">of {scale}.00</AppText>
          </ScoreRing>
          <View style={styles.flex}>
            <AppText variant="caption">Cumulative</AppText>
            <AppText variant="heading">{total.units ? classOf(scale, total.cgpa) : 'No results yet'}</AppText>
            <AppText variant="small">
              {total.units} units · {semesters.length} {semesters.length === 1 ? 'semester' : 'semesters'}
            </AppText>
          </View>
        </Card>
      </Reveal>

      <Reveal index={2}>
        <SectionHeader title="Semesters" />
      </Reveal>
      {semesters.length ? (
        semesters.map((semester, i) => (
          <Animated.View key={semester.id} entering={revealEntering(level, 3 + i)} layout={expandLayout(level)}>
            <SemesterCard
              semester={semester}
              scale={scale}
              open={openId === semester.id}
              onToggle={() => setOpenId(openId === semester.id ? null : semester.id)}
            />
          </Animated.View>
        ))
      ) : (
        <Reveal index={3}>
          <EmptyState icon="chart" title="Add your first semester" body="Enter each course's units and grade. Everything stays on this phone." />
        </Reveal>
      )}

      <Animated.View layout={expandLayout(level)}>
        <GhostButton
          label="Add semester"
          icon="plus"
          onPress={() => {
            const name = semesterName(semesters.length + 1);
            dispatch({ type: 'addSemester', name });
            haptic.success();
          }}
        />
      </Animated.View>

      {school && (canImport || !snapshot) ? (
        <Animated.View layout={expandLayout(level)}>
          <Card>
            <View style={styles.semesterHead}>
              <Icon name="sync" size={20} color={colors.accent} />
              <View style={styles.flex}>
                <AppText variant="bodyStrong">{canImport ? `${snapshot?.courses.length} courses from your ${school.acronym} portal` : `Fill this in from your ${school.acronym} portal`}</AppText>
                <AppText variant="small">
                  {canImport
                    ? `Add ${portalName} with its courses and units, then set each grade when results are out.`
                    : 'Sync your registered courses, and their codes and units are added for you.'}
                </AppText>
              </View>
            </View>
            <GhostButton
              label={canImport ? 'Add portal courses' : 'Sync portal courses'}
              icon={canImport ? 'download' : 'sync'}
              onPress={() => {
                if (!canImport || !snapshot) return syncPortal(school.id);
                dispatch({
                  type: 'importSemester',
                  name: portalName,
                  courses: snapshot.courses.map((c) => ({ id: makeId(), code: c.code, units: c.units ?? 0, grade: '' })),
                });
                haptic.success();
              }}
            />
          </Card>
        </Animated.View>
      ) : null}

      <Animated.View layout={expandLayout(level)}>
        <TargetCard scale={scale} current={total} />
      </Animated.View>
    </Screen>
  );
}

function SemesterCard({
  semester,
  scale,
  open,
  onToggle,
}: {
  semester: Semester;
  scale: GradeScale;
  open: boolean;
  onToggle: () => void;
}) {
  const styles = useStyles();
  const colors = useColors();
  const level = useMotion();
  const { dispatch } = useStore();
  const totals = semesterTotals(scale, semester);
  const valid = gradesFor(scale);
  const [grading, setGrading] = useState<string | null>(null);
  const ungraded = semester.courses.filter((c) => !c.grade).length;

  return (
    <Card>
      <View style={styles.semesterHead}>
        <View style={styles.flex}>
          <AppText variant="bodyStrong">{semester.name}</AppText>
          <AppText variant="small">
            {totals.units} units · {semester.courses.length} {semester.courses.length === 1 ? 'course' : 'courses'}
          </AppText>
        </View>
        <Badge label={`GPA ${formatGpa(totals.gpa)}`} tone={totals.units ? 'accent' : 'muted'} />
        <PressableScale
          hitSlop={8}
          accessibilityLabel={`Delete ${semester.name}`}
          onPress={() =>
            confirmAction(`Delete ${semester.name}?`, 'Its courses and grades will be removed.').then((ok) => {
              if (ok) dispatch({ type: 'removeSemester', semesterId: semester.id });
            })
          }>
          <Icon name="trash" size={18} color={colors.textMuted} />
        </PressableScale>
      </View>

      {semester.courses.map((course) => (
        <Animated.View key={course.id} entering={FadeIn.duration(Motion.base)} layout={expandLayout(level)} style={styles.courseRow}>
          <AppText variant="bodyStrong" style={styles.code} numberOfLines={1}>
            {course.code}
          </AppText>
          <AppText variant="small" style={styles.units}>
            {course.units} {course.units === 1 ? 'unit' : 'units'}
          </AppText>
          <PressableScale
            onPress={() => setGrading(grading === course.id ? null : course.id)}
            accessibilityLabel={course.grade ? `${course.code} grade ${course.grade}. Change grade` : `Set a grade for ${course.code}`}
            hitSlop={6}
            style={[styles.gradePill, !course.grade ? styles.gradeEmpty : !valid.includes(course.grade) && styles.gradeInvalid]}>
            <AppText variant="smallStrong" color={!course.grade ? colors.textMuted : valid.includes(course.grade) ? colors.accent : colors.danger}>
              {course.grade || 'Grade'}
            </AppText>
          </PressableScale>
          <AppText variant="small" style={styles.points}>
            {course.grade ? `${course.units * gradePoint(scale, course.grade)} pts` : '—'}
          </AppText>
          <PressableScale
            hitSlop={8}
            accessibilityLabel={`Remove ${course.code}`}
            onPress={() => dispatch({ type: 'removeCgpaCourse', semesterId: semester.id, courseId: course.id })}>
            <Icon name="close" size={16} color={colors.textMuted} />
          </PressableScale>
        </Animated.View>
      ))}
      {grading && semester.courses.some((c) => c.id === grading) ? (
        <Animated.View entering={FadeIn.duration(Motion.base)} layout={expandLayout(level)} style={styles.gradePicker}>
          <AppText variant="smallStrong">Grade for {semester.courses.find((c) => c.id === grading)?.code}</AppText>
          <View style={styles.chips}>
            {valid.map((g) => (
              <Chip
                key={g}
                label={g}
                selected={semester.courses.find((c) => c.id === grading)?.grade === g}
                onPress={() => {
                  dispatch({ type: 'cgpaGrade', semesterId: semester.id, courseId: grading, grade: g });
                  setGrading(null);
                }}
              />
            ))}
          </View>
        </Animated.View>
      ) : null}
      {ungraded ? (
        <AppText variant="small">
          {ungraded} {ungraded === 1 ? 'course has' : 'courses have'} no grade yet and {ungraded === 1 ? "doesn't" : "don't"} count. Tap Grade to set one.
        </AppText>
      ) : null}
      {semester.courses.some((c) => c.grade && !valid.includes(c.grade)) ? (
        <AppText variant="small" color={colors.danger}>
          Grades in red aren&apos;t on the {scale}-point scale. Tap one to change it.
        </AppText>
      ) : null}

      {open ? (
        <Animated.View entering={revealEntering(level)} layout={expandLayout(level)}>
          <AddCourseForm
            scale={scale}
            count={semester.courses.length}
            onAdd={(course) => {
              dispatch({ type: 'addCgpaCourse', semesterId: semester.id, course });
              haptic.success();
            }}
            onClose={onToggle}
          />
        </Animated.View>
      ) : (
        <Animated.View layout={expandLayout(level)}>
          <PressableScale onPress={onToggle} accessibilityLabel={`Add a course to ${semester.name}`} style={styles.addRow}>
            <Icon name="plus" size={16} color={colors.accent} />
            <AppText variant="smallStrong" color={colors.accent}>
              Add course
            </AppText>
          </PressableScale>
        </Animated.View>
      )}
    </Card>
  );
}

function AddCourseForm({
  scale,
  count,
  onAdd,
  onClose,
}: {
  scale: GradeScale;
  count: number;
  onAdd: (course: CgpaCourse) => void;
  onClose: () => void;
}) {
  const styles = useStyles();
  const [code, setCode] = useState('');
  const [units, setUnits] = useState(3);
  const [grade, setGrade] = useState('A');
  const grades = gradesFor(scale);

  return (
    <View style={styles.form}>
      <TextField
        icon="syllabus"
        placeholder="Course code, e.g. MTH 101"
        value={code}
        onChangeText={setCode}
        autoCapitalize="characters"
        autoCorrect={false}
        maxLength={12}
        accessibilityLabel="Course code"
      />
      <AppText variant="smallStrong">Units</AppText>
      <View style={styles.chips}>
        {[1, 2, 3, 4, 5, 6].map((u) => (
          <Chip key={u} label={String(u)} selected={units === u} onPress={() => setUnits(u)} />
        ))}
      </View>
      <AppText variant="smallStrong">Grade</AppText>
      <View style={styles.chips}>
        {grades.map((g) => (
          <Chip key={g} label={g} selected={grade === g} onPress={() => setGrade(g)} />
        ))}
      </View>
      <AppText variant="small">
        {grade} = {gradePoint(scale, grade)} points · score {gradeRange(scale, grade)}
      </AppText>
      <View style={styles.formButtons}>
        <GhostButton label="Done" onPress={onClose} style={styles.flex} />
        <PrimaryButton
          label="Add"
          icon="plus"
          style={styles.flex}
          onPress={() => {
            onAdd({ id: makeId(), code: code.trim().toUpperCase() || `Course ${count + 1}`, units, grade });
            setCode('');
          }}
        />
      </View>
    </View>
  );
}

/** "What do I need?": the GPA needed over the coming units to reach a class of degree. */
function TargetCard({ scale, current }: { scale: GradeScale; current: { units: number; points: number; cgpa: number } }) {
  const styles = useStyles();
  const colors = useColors();
  const { data, dispatch } = useStore();
  const targets = TARGETS[scale];
  // Saved with the app's data, so the target follows the student (SchoolVault AI reads it too).
  const picked = data.targetCgpa ?? targets[0].value;
  const [remaining, setRemaining] = useState('');
  const target = targets.some((t) => t.value === picked) ? picked : targets[0].value;
  const units = Number.parseInt(remaining, 10);
  const needed = Number.isFinite(units) && units > 0 ? requiredGpa(current, target, units) : null;

  let message = 'Enter the units you still have to take.';
  let tone = colors.textSecondary;
  if (needed !== null) {
    if (needed <= 0) {
      message = `You stay at or above ${formatGpa(target)} whatever your next ${units} units bring.`;
      tone = colors.success;
    } else if (needed > scale) {
      message = `Out of reach in ${units} units: you'd need ${formatGpa(needed)}, above the ${scale}.00 maximum.`;
      tone = colors.danger;
    } else {
      message = `You need a GPA of ${formatGpa(needed)} over your next ${units} units.`;
      tone = colors.text;
    }
  }

  return (
    <Card>
      <AppText variant="caption">What do I need?</AppText>
      <View style={styles.chips}>
        {targets.map((t) => (
          <Chip key={t.value} label={t.label} selected={target === t.value} onPress={() => dispatch({ type: 'targetCgpa', value: t.value })} />
        ))}
      </View>
      <TextField
        icon="calendar"
        placeholder="Units left until graduation, e.g. 72"
        value={remaining}
        onChangeText={(text) => setRemaining(text.replace(/[^0-9]/g, '').slice(0, 3))}
        keyboardType="number-pad"
        accessibilityLabel="Units left"
      />
      <Animated.View key={message} entering={FadeIn.duration(Motion.base)} style={styles.result}>
        <AppText variant="bodyStrong" color={tone}>
          {message}
        </AppText>
      </Animated.View>
    </Card>
  );
}

const useStyles = createStyles((c) => ({
  flex: { flex: 1 },
  scale: { gap: Spacing.sm },
  summary: { flexDirection: 'row', alignItems: 'center', gap: Spacing.lg },
  semesterHead: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  courseRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    paddingVertical: Spacing.sm,
    borderTopWidth: 1,
    borderTopColor: c.border,
  },
  code: { flex: 1 },
  units: { width: 56 },
  gradePill: {
    minWidth: 34,
    paddingHorizontal: space.sm,
    paddingVertical: space.xxs,
    borderRadius: Radius.pill,
    backgroundColor: c.accentSoft,
    alignItems: 'center',
  },
  gradeInvalid: { backgroundColor: c.dangerSoft },
  gradeEmpty: { backgroundColor: c.surfaceRaised },
  gradePicker: { gap: Spacing.sm, paddingVertical: Spacing.sm },
  points: { width: 48, textAlign: 'right' },
  addRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.xs, paddingTop: Spacing.sm },
  form: {
    gap: Spacing.sm,
    marginTop: Spacing.sm,
    paddingTop: Spacing.md,
    borderTopWidth: 1,
    borderTopColor: c.border,
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  formButtons: { flexDirection: 'row', gap: Spacing.md, marginTop: Spacing.xs },
  result: { padding: Spacing.md, borderRadius: Radius.md, backgroundColor: c.surfaceRaised },
}));
