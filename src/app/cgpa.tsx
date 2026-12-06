import { useState } from 'react';
import { View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';

import { Icon } from '@/components/icon';
import { expandLayout, Reveal, revealEntering, ScoreRing } from '@/components/motion';
import { PressableScale } from '@/components/pressable-scale';
import { Screen, StackHeader } from '@/components/screen';
import { Segmented } from '@/components/segmented';
import { AppText } from '@/components/text';
import { Badge, Card, Chip, EmptyState, GhostButton, GoldButton, SectionHeader, TextField } from '@/components/ui';
import { Motion, Radius, Spacing } from '@/constants/theme';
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
  const level = useMotion();
  const { data, dispatch } = useStore();
  const { scale, semesters } = data.cgpa;
  const total = cumulative(scale, semesters);
  const [openId, setOpenId] = useState<string | null>(null);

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

  return (
    <Card>
      <View style={styles.semesterHead}>
        <View style={styles.flex}>
          <AppText variant="bodyStrong">{semester.name}</AppText>
          <AppText variant="small">
            {totals.units} units · {semester.courses.length} {semester.courses.length === 1 ? 'course' : 'courses'}
          </AppText>
        </View>
        <Badge label={`GPA ${formatGpa(totals.gpa)}`} tone={totals.units ? 'gold' : 'muted'} />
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
          <View style={[styles.gradePill, !valid.includes(course.grade) && styles.gradeInvalid]}>
            <AppText variant="smallStrong" color={valid.includes(course.grade) ? colors.gold : colors.danger}>
              {course.grade}
            </AppText>
          </View>
          <AppText variant="small" style={styles.points}>
            {course.units * gradePoint(scale, course.grade)} pts
          </AppText>
          <PressableScale
            hitSlop={8}
            accessibilityLabel={`Remove ${course.code}`}
            onPress={() => dispatch({ type: 'removeCgpaCourse', semesterId: semester.id, courseId: course.id })}>
            <Icon name="close" size={16} color={colors.textMuted} />
          </PressableScale>
        </Animated.View>
      ))}
      {semester.courses.some((c) => !valid.includes(c.grade)) ? (
        <AppText variant="small" color={colors.danger}>
          Grades in red aren&apos;t on the {scale}-point scale. Remove and add them again.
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
            <Icon name="plus" size={16} color={colors.gold} />
            <AppText variant="smallStrong" color={colors.gold}>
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
        <GoldButton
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
  const targets = TARGETS[scale];
  const [picked, setPicked] = useState(targets[0].value);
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
          <Chip key={t.value} label={t.label} selected={target === t.value} onPress={() => setPicked(t.value)} />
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
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: Radius.pill,
    backgroundColor: c.goldSoft,
    alignItems: 'center',
  },
  gradeInvalid: { backgroundColor: c.dangerSoft },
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
