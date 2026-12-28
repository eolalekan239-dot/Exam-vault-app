import { router, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { View, type ScrollViewInstance } from 'react-native';

import { ClassSubjects, CourseCards, CourseSubjects } from '@/components/applicant/course-picker';
import { Icon } from '@/components/icon';
import { Reveal } from '@/components/motion';
import { Screen, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { SectionHeader } from '@/components/ui';
import { useAdmissionChoice } from '@/services/admissionChoice';
import { createStyles, useTokens } from '@/theme';
import { moduleAccent, space } from '@/theme/tokens';
import { Button } from '@/ui/button';
import { Card } from '@/ui/card';
import { courseById, EMPTY_CHOICE, STREAM_PRESETS, toggleSsce, withCourse, withStream, type Stream } from '@/utils/admissionChoice';
import { confirmAction } from '@/utils/confirm';
import { STORE_BUILD } from '@/utils/storeBuild';

const ACCENT = moduleAccent.admission;

/**
 * Course & subjects: the course the student is applying for, with its UTME subjects and the swaps
 * it allows, and their WAEC / NECO class with its subjects. Saved on the phone and used by Exam
 * practice, the UTME mock and simulator, packages, the Direct Entry checker and the calculators.
 */
export default function CourseAndSubjectsScreen() {
  const { color } = useTokens();
  const styles = useStyles();
  const params = useLocalSearchParams<{ focus?: string }>();
  const { choice, loaded, update } = useAdmissionChoice();
  const [suggested, setSuggested] = useState<string[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const scrollRef = useRef<ScrollViewInstance>(null);
  // Where the course section and its course list start, to scroll to them.
  const courseAt = useRef(0);
  const listAt = useRef(0);
  const rule = courseById(choice.courseId);
  const classFirst = params.focus === 'class';

  const pickCourse = (id: string) => {
    const result = withCourse(choice, id);
    setSuggested(result.suggested);
    update(() => result.choice);
    // The course and its subjects show at the top of the section.
    scrollRef.current?.scrollTo({ y: Math.max(0, courseAt.current - space.md), animated: true });
  };
  const changeSubjects = (utme: string[]) => {
    setSuggested((current) => current.filter((s) => utme.includes(s)));
    update((current) => ({ ...current, utme }));
  };
  const chooseStream = (stream: Stream) => {
    setNote(null);
    update((current) => withStream(current, stream));
  };
  const toggle = (slug: string) => {
    const result = toggleSsce(choice, slug);
    setNote(result.note ?? null);
    if (!result.note) update(() => result.choice);
  };
  const reset = () => {
    setNote(null);
    if (choice.stream) update((current) => ({ ...current, ssce: STREAM_PRESETS[current.stream ?? 'science'] }));
  };
  const clear = async () => {
    if (!(await confirmAction('Clear your course and subjects?', 'Exam practice and the other Admission screens go back to asking for subjects.', 'Clear'))) return;
    setSuggested([]);
    setNote(null);
    update(() => ({ ...EMPTY_CHOICE }));
  };
  const done = () => (router.canGoBack() ? router.back() : router.replace('/admission'));

  if (!loaded) return <Screen header={<StackHeader title="Course & subjects" />}>{null}</Screen>;

  const course = (
    <View style={styles.section} key="course" onLayout={(e) => (courseAt.current = e.nativeEvent.layout.y)}>
      <SectionHeader title="UTME & Post-UTME: your course" />
      {rule ? (
        <CourseSubjects
          rule={rule}
          subjects={choice.utme}
          suggested={suggested}
          onChange={changeSubjects}
          onChangeCourse={() => scrollRef.current?.scrollTo({ y: courseAt.current + listAt.current - space.md, animated: true })}
        />
      ) : null}
      <View style={styles.section} onLayout={(e) => (listAt.current = e.nativeEvent.layout.y)}>
        <AppText variant="small" color={color.textMuted}>
          {rule ? 'Or choose another course:' : 'Choose the course you want to study. Its usual UTME subjects are filled in, and you can swap any the course allows.'}
        </AppText>
        <CourseCards selectedId={choice.courseId} subjects={choice.utme} onPick={(c) => pickCourse(c.id)} />
      </View>
    </View>
  );
  const klass = (
    <View style={styles.section} key="class">
      <SectionHeader title="WAEC & NECO: your class" />
      <Card style={styles.card}>
        <ClassSubjects choice={choice} onStream={chooseStream} onToggle={toggle} onReset={reset} note={note} />
      </Card>
    </View>
  );

  return (
    <Screen ref={scrollRef} header={<StackHeader title="Course & subjects" subtitle="UTME · Post-UTME · WAEC · NECO" />}>
      <Reveal>
        <Card variant="hero" accent={ACCENT} style={styles.card}>
          <AppText variant="eyebrow" color={color.textMuted}>
            Pick once, used everywhere
          </AppText>
          <AppText variant="title">Your course and subjects</AppText>
          <AppText variant="small" color={color.textMuted}>
            Exam practice, the UTME mock and simulator, {STORE_BUILD ? '' : 'packages, '}the Direct Entry checker and the calculators fill in your
            subjects from here. It&apos;s saved on this phone.
          </AppText>
        </Card>
      </Reveal>

      {classFirst ? [klass, course] : [course, klass]}

      <View style={styles.note}>
        <Icon name="info" size={14} color={color.textMuted} />
        <AppText variant="small" color={color.textMuted} style={styles.flex}>
          These are the subjects most schools ask for. Some differ for the same course, so confirm yours in the JAMB e-brochure. Post-UTME tests
          usually cover your UTME subjects, but check your school&apos;s screening brief.
        </AppText>
      </View>
      <Button label="Done" icon="check" onPress={done} />
      {choice.courseId || choice.stream ? <Button label="Clear my course and subjects" icon="trash" variant="ghost" onPress={() => void clear()} /> : null}
    </Screen>
  );
}

const useStyles = createStyles(() => ({
  flex: { flex: 1 },
  card: { gap: space.md },
  section: { gap: space.md },
  note: { flexDirection: 'row', gap: space.sm, alignItems: 'flex-start' },
}));
