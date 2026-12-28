import { router, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { View, type ScrollViewInstance } from 'react-native';

import { Icon } from '@/components/icon';
import { Reveal } from '@/components/motion';
import { PressableScale } from '@/components/pressable-scale';
import { Screen, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { Badge, Card, Chip, GhostButton, PrimaryButton, SectionHeader, TextField } from '@/components/ui';
import { Radius, Spacing } from '@/constants/theme';
import { useAdmissionChoice } from '@/services/admissionChoice';
import { SUBJECTS } from '@/services/questionBank';
import { createStyles, useColors, useTokens } from '@/theme';
import { utmeSubjectsOf } from '@/utils/admissionChoice';
import { haptic } from '@/utils/haptics';
import { checkCombination, COURSES, coursesFor, describeRule, UTME_SUBJECTS } from '@/utils/utme';
import { moduleAccent, softShadow, space } from '@/theme/tokens';

/**
 * Whether three UTME subjects fit a course, and which courses they fit. With nothing passed in it
 * starts from the student's saved course and subjects, and can save a new pick as theirs.
 */
export default function CombinationScreen() {
  const { accents } = useTokens();
  const CBT = accents[moduleAccent.cbt];
  const styles = useStyles();
  const colors = useColors();
  const params = useLocalSearchParams<{ subjects?: string; course?: string }>();
  const [picked, setPicked] = useState<string[]>(() =>
    (params.subjects ?? '')
      .split(',')
      .filter((s) => UTME_SUBJECTS.some((x) => x.slug === s))
      .slice(0, 3),
  );
  const [courseId, setCourseId] = useState<string | undefined>(params.course);
  const [query, setQuery] = useState('');
  const scrollRef = useRef<ScrollViewInstance>(null);
  const { choice, loaded, update } = useAdmissionChoice();
  // With nothing passed in, it starts from the saved course and subjects once they have loaded.
  const [started, setStarted] = useState(Boolean(params.subjects || params.course));
  if (loaded && !started) {
    setStarted(true);
    if (choice.courseId && COURSES.some((c) => c.id === choice.courseId)) setCourseId(choice.courseId);
    const saved = utmeSubjectsOf(choice);
    if (saved.length) setPicked(saved);
  }

  const course = COURSES.find((c) => c.id === courseId);
  const check = course ? checkCombination(course, picked) : null;
  const fits = picked.length === 3 ? coursesFor(picked) : [];
  const q = query.trim().toLowerCase();
  const courses = q ? COURSES.filter((c) => `${c.name} ${c.field}`.toLowerCase().includes(q)) : COURSES;
  const inBank = picked.filter((s) => SUBJECTS.some((x) => x.slug === s));

  const isSaved = Boolean(course) && choice.courseId === course?.id && choice.utme.length === picked.length && picked.every((s) => choice.utme.includes(s));
  const save = () => {
    if (!course) return;
    haptic.success();
    update((current) => ({ ...current, courseId: course.id, utme: picked }));
  };

  const toggle = (slug: string) => {
    if (picked.includes(slug)) setPicked(picked.filter((s) => s !== slug));
    else if (picked.length < 3) setPicked([...picked, slug]);
    else haptic.error();
  };

  return (
    <Screen ref={scrollRef} header={<StackHeader title="Subject combination" subtitle="UTME subjects for your course" />}>
      <Reveal>
        <Card style={styles.card}>
          <AppText variant="caption" color={colors.textMuted}>
            Your UTME subjects ({picked.length}/3 besides Use of English)
          </AppText>
          <View style={styles.wrap}>
            <Chip label="Use of English" icon="lock" selected onPress={() => haptic.error()} />
            {UTME_SUBJECTS.map((s) => (
              <Chip key={s.slug} label={s.name} selected={picked.includes(s.slug)} onPress={() => toggle(s.slug)} />
            ))}
          </View>
        </Card>
      </Reveal>

      {course ? (
        <Reveal index={1}>
          <Card gradient accent={moduleAccent.cbt} style={styles.card}>
            <View style={styles.row}>
              <AppText variant="heading" style={styles.flex}>
                {course.name}
              </AppText>
              <PressableScale onPress={() => setCourseId(undefined)} hitSlop={8} accessibilityLabel="Choose another course">
                <AppText variant="smallStrong" color={CBT.fg}>
                  Change
                </AppText>
              </PressableScale>
            </View>
            <AppText variant="small">Usually needs: {describeRule(course)}.</AppText>
            {check?.ok ? (
              <View style={styles.row}>
                <Icon name="checkCircle" size={18} color={colors.success} />
                <AppText variant="bodyStrong" color={colors.success} style={styles.flex}>
                  Your subjects fit {course.name}.
                </AppText>
              </View>
            ) : (
              check?.problems.map((problem) => (
                <View key={problem} style={styles.row}>
                  <Icon name="wrong" size={16} color={colors.danger} />
                  <AppText variant="body" style={styles.flex}>
                    {problem}
                  </AppText>
                </View>
              ))
            )}
            {isSaved ? (
              <View style={styles.row}>
                <Icon name="check" size={16} color={CBT.fg} />
                <AppText variant="small" style={styles.flex}>
                  Saved as your course: practice, the UTME simulator and the calculators use it.
                </AppText>
              </View>
            ) : (
              <GhostButton label="Save as my course & subjects" icon="bookmark" onPress={save} />
            )}
          </Card>
        </Reveal>
      ) : null}

      {picked.length === 3 ? (
        <Reveal index={2}>
          <Card style={styles.card}>
            <AppText variant="caption" color={colors.textMuted}>
              Courses these subjects usually fit
            </AppText>
            {fits.length ? (
              <View style={styles.wrap}>
                {fits.map((c) => (
                  <Chip key={c.id} label={c.name} selected={courseId === c.id} onPress={() => setCourseId(c.id)} />
                ))}
              </View>
            ) : (
              <AppText variant="small">None of the courses listed here. Check the courses you want in the JAMB brochure.</AppText>
            )}
            {inBank.length === 3 ? (
              <PrimaryButton
                label="Practise these in the UTME simulator"
                icon="timer"
                onPress={() => router.push({ pathname: '/cbt/exam', params: { mode: 'exam', subjects: ['english', ...picked].join(',') } })}
              />
            ) : null}
          </Card>
        </Reveal>
      ) : null}

      <SectionHeader title={course ? 'Other courses' : 'Choose a course'} />
      <TextField icon="search" placeholder="Search courses" value={query} onChangeText={setQuery} autoCorrect={false} accessibilityLabel="Search courses" />
      {courses.map((c) => {
        const ok = picked.length === 3 && checkCombination(c, picked).ok;
        return (
          <PressableScale
            key={c.id}
            highlight
            onPress={() => {
              setCourseId(c.id);
              // The verdict shows at the top.
              scrollRef.current?.scrollTo({ y: 0, animated: true });
            }}
            accessibilityLabel={`${c.name}. ${describeRule(c)}`}
            style={[styles.course, courseId === c.id && styles.courseSelected]}>
            <View style={styles.row}>
              <AppText variant="bodyStrong" style={styles.flex}>
                {c.name}
              </AppText>
              {picked.length === 3 ? <Badge label={ok ? 'Fits' : 'Check'} tone={ok ? 'success' : 'muted'} /> : null}
            </View>
            <AppText variant="small">{describeRule(c)}</AppText>
          </PressableScale>
        );
      })}

      <View style={styles.note}>
        <Icon name="info" size={14} color={colors.textMuted} />
        <AppText variant="small" color={colors.textMuted} style={styles.flex}>
          These are the subjects most universities ask for. Some schools differ for the same course, so confirm your school&apos;s entry
          requirements in the JAMB e-brochure before you register.
        </AppText>
      </View>
      <GhostButton label="Back to CBT practice" onPress={() => (router.canGoBack() ? router.back() : router.replace('/cbt'))} />
    </Screen>
  );
}

const useStyles = createStyles((c, scheme) => ({
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  card: { gap: Spacing.md },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  course: {
    gap: space.xs,
    padding: Spacing.md,
    borderRadius: Radius.lg,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: 'transparent',
    ...softShadow(scheme),
  },
  courseSelected: { borderColor: c.accentFill },
  note: { flexDirection: 'row', gap: space.sm, alignItems: 'flex-start' },
}));
