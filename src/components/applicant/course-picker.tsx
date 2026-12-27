/**
 * The Subject, Course & Stream Picker, in the Subject combination screen's style: searchable course
 * cards that show each course's UTME subjects, the chosen course with its subjects and the swaps it
 * allows, and the WAEC / NECO class with its subjects. The Course & subjects screen
 * (/admission/subjects) puts them together; the other Admission screens show the saved choice in a
 * row that opens it (MyCourseRow, MyChoiceRow), or pick a course in place (CoursePickRow).
 */
import { router } from 'expo-router';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';

import { Icon } from '@/components/icon';
import { AppText } from '@/components/text';
import { Badge, IconButton, ListRow, TextField } from '@/components/ui';
import { createStyles, useTokens } from '@/theme';
import { moduleAccent, quietSurface, radius, size, softShadow, space, type AccentName } from '@/theme/tokens';
import { BottomSheet } from '@/ui/bottom-sheet';
import { Button } from '@/ui/button';
import { Card } from '@/ui/card';
import { Chip, ChipWrap } from '@/ui/chip';
import { useOnCard } from '@/ui/on-card';
import { PressableScale } from '@/ui/pressable-scale';
import { SegmentedPills } from '@/ui/segmented-pills';
import { StatusBanner } from '@/ui/status-banner';
import {
  acceptedSubjects,
  courseById,
  JAMB_COURSES,
  MAX_SSCE,
  namesList,
  OTHER_COURSE,
  ssceSubjectsOf,
  STREAM_PRESETS,
  STREAM_SUBJECTS,
  streamLabel,
  STREAMS,
  subjectLabel,
  swapIn,
  utmeSubjectsOf,
  type AdmissionChoice,
  type Stream,
} from '@/utils/admissionChoice';
import { haptic } from '@/utils/haptics';
import { STORE_BUILD } from '@/utils/storeBuild';
import { checkCombination, describeRule, UTME_SUBJECTS, type CourseRule } from '@/utils/utme';

const ACCENT = moduleAccent.admission;

/** What a course usually needs, in words. */
export function courseNeeds(rule: CourseRule) {
  return rule.id === OTHER_COURSE.id ? 'Use of English and any three subjects' : describeRule(rule);
}

// ---------- course cards ----------

/**
 * A search field and one card per course, each showing the UTME subjects it usually needs. With
 * three `subjects`, each card also says whether they fit. "Another course" is always last.
 */
export function CourseCards({ selectedId, subjects, onPick }: { selectedId: string | null; subjects?: string[]; onPick: (rule: CourseRule) => void }) {
  const { color } = useTokens();
  const styles = useStyles();
  const [query, setQuery] = useState('');
  const words = query.trim().toLowerCase();
  const listed = JAMB_COURSES.filter((c) => c.id === OTHER_COURSE.id || !words || `${c.name} ${c.field}`.toLowerCase().includes(words));
  const three = (subjects?.length ?? 0) === 3;
  return (
    <View style={styles.list}>
      <TextField icon="search" placeholder="Search courses, e.g. Law or Nursing" value={query} onChangeText={setQuery} autoCorrect={false} accessibilityLabel="Search courses" />
      {listed.length === 1 ? (
        <AppText variant="small" color={color.textMuted}>
          No course on the list matches “{query.trim()}”. Pick Another course and choose any three subjects, then check them in the JAMB brochure.
        </AppText>
      ) : null}
      {listed.map((c) => {
        const selected = c.id === selectedId;
        const ok = three && c.id !== OTHER_COURSE.id && checkCombination(c, subjects ?? []).ok;
        return (
          <PressableScale
            key={c.id}
            highlight
            onPress={() => onPick(c)}
            accessibilityRole="radio"
            accessibilityState={{ selected, checked: selected }}
            accessibilityLabel={`${c.name}. ${courseNeeds(c)}`}
            style={[styles.course, selected && styles.courseSelected]}>
            <View style={styles.row}>
              <AppText variant="bodyStrong" style={styles.flex}>
                {c.name}
              </AppText>
              {selected ? <Badge label="Your course" /> : three && c.id !== OTHER_COURSE.id ? <Badge label={ok ? 'Fits' : 'Check'} tone={ok ? 'success' : 'muted'} /> : null}
            </View>
            <AppText variant="small">{courseNeeds(c)}</AppText>
          </PressableScale>
        );
      })}
    </View>
  );
}

/** The course cards in a sheet, for choosing a course without leaving the screen. */
export function CourseSheet({
  visible,
  onClose,
  selectedId,
  subjects,
  onPick,
  subtitle = 'The course decides which UTME subjects fit.',
}: {
  visible: boolean;
  onClose: () => void;
  selectedId: string | null;
  subjects?: string[];
  onPick: (rule: CourseRule) => void;
  subtitle?: string;
}) {
  const styles = useStyles();
  return (
    <BottomSheet visible={visible} onClose={onClose} title="Your course" subtitle={subtitle} snapPoints={[0.85]}>
      {/* A list longer than the sheet: it scrolls, so the last courses can be reached on a phone. */}
      <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} contentContainerStyle={styles.sheetList}>
        <CourseCards
          selectedId={selectedId}
          subjects={subjects}
          onPick={(rule) => {
            onPick(rule);
            onClose();
          }}
        />
      </ScrollView>
    </BottomSheet>
  );
}

/**
 * A course, picked in the course sheet, for this screen only. As a row, or `inline` as a field
 * inside a form card (with `onClear` to take the course off).
 */
export function CoursePickRow({
  courseId,
  onPick,
  onClear,
  subjects,
  placeholder = 'Choose a course',
  hint = 'The course decides which subjects fit',
  accent = ACCENT,
  inline = false,
}: {
  courseId: string | null;
  onPick: (rule: CourseRule) => void;
  onClear?: () => void;
  subjects?: string[];
  placeholder?: string;
  hint?: string;
  accent?: AccentName;
  inline?: boolean;
}) {
  const { color, scheme } = useTokens();
  const styles = useStyles();
  const onCard = useOnCard();
  const [open, setOpen] = useState(false);
  const rule = courseById(courseId);
  return (
    <>
      {inline ? (
        <View style={styles.row}>
          <PressableScale
            onPress={() => setOpen(true)}
            accessibilityRole="button"
            accessibilityLabel={rule ? `Course: ${rule.name}. Change it` : placeholder}
            style={[styles.select, quietSurface(color, scheme, onCard)]}>
            <Icon name="school" size={18} color={color.textMuted} />
            <View style={styles.flex}>
              <AppText variant="body" color={rule ? color.text : color.textFaint}>
                {rule ? rule.name : placeholder}
              </AppText>
              {rule ? (
                <AppText variant="caption" color={color.textMuted}>
                  {courseNeeds(rule)}
                </AppText>
              ) : null}
            </View>
            <Icon name="chevronDown" size={16} color={color.textMuted} />
          </PressableScale>
          {rule && onClear ? <IconButton icon="close" label="No course" size={36} onPress={onClear} /> : null}
        </View>
      ) : (
        <ListRow icon="school" accent={accent} title={rule ? rule.name : placeholder} subtitle={rule ? courseNeeds(rule) : hint} onPress={() => setOpen(true)} />
      )}
      <CourseSheet visible={open} onClose={() => setOpen(false)} selectedId={courseId} subjects={subjects} onPick={onPick} />
    </>
  );
}

// ---------- the chosen course and its subjects ----------

/**
 * The chosen course, what it usually needs, its three UTME subjects and the swaps it allows: tap a
 * subject to take it out, or another the course accepts to swap it in.
 */
export function CourseSubjects({
  rule,
  subjects,
  suggested = [],
  onChange,
  onChangeCourse,
}: {
  rule: CourseRule;
  subjects: string[];
  suggested?: string[];
  onChange: (subjects: string[]) => void;
  onChangeCourse: () => void;
}) {
  const { accents, color } = useTokens();
  const styles = useStyles();
  const other = rule.id === OTHER_COURSE.id;
  const check = !other || subjects.length === 3 ? checkCombination(rule, subjects) : null;
  const accepted = other ? UTME_SUBJECTS.map((s) => s.slug) : acceptedSubjects(rule);
  const swaps = accepted.filter((s) => !subjects.includes(s));
  const picked = suggested.filter((s) => subjects.includes(s));

  const tap = (slug: string) => {
    if (subjects.includes(slug)) onChange(subjects.filter((s) => s !== slug));
    else {
      const next = swapIn(rule, subjects, slug);
      if (next === subjects || next.join() === subjects.join()) haptic.error();
      else onChange(next);
    }
  };

  return (
    <Card variant="hero" accent={ACCENT} style={styles.card}>
      <View style={styles.row}>
        <AppText variant="heading" style={styles.flex}>
          {rule.name}
        </AppText>
        <PressableScale onPress={onChangeCourse} hitSlop={8} accessibilityRole="button" accessibilityLabel="Choose another course">
          <AppText variant="smallStrong" color={accents[ACCENT].fg}>
            Change
          </AppText>
        </PressableScale>
      </View>
      <AppText variant="small">{other ? 'Any three subjects besides Use of English.' : `Usually needs: ${describeRule(rule)}.`}</AppText>
      <AppText variant="caption" color={color.textMuted}>
        Your UTME subjects ({subjects.length}/3 besides Use of English)
      </AppText>
      <ChipWrap>
        <Chip label="Use of English" icon="lock" selected accent={ACCENT} onPress={() => haptic.error()} />
        {subjects.map((s) => (
          <Chip key={s} label={subjectLabel(s)} icon="check" selected accent={ACCENT} onPress={() => tap(s)} />
        ))}
      </ChipWrap>
      {swaps.length ? (
        <>
          <AppText variant="caption" color={color.textMuted}>
            {other ? 'Add a subject' : `Other subjects ${rule.name} accepts: tap one to swap it in`}
          </AppText>
          <ChipWrap>
            {swaps.map((s) => (
              <Chip key={s} label={subjectLabel(s)} accent={ACCENT} onPress={() => tap(s)} />
            ))}
          </ChipWrap>
        </>
      ) : (
        <AppText variant="caption" color={color.textMuted}>
          {rule.name} takes these three, so there&apos;s nothing to swap.
        </AppText>
      )}
      {picked.length ? (
        <AppText variant="caption" color={color.textMuted}>
          {namesList(picked)} {picked.length === 1 ? 'is a common pick' : 'are common picks'} to start with: swap {picked.length === 1 ? 'it' : 'them'} for the subjects
          you&apos;ll sit.
        </AppText>
      ) : null}
      {check?.ok ? (
        <View style={styles.row}>
          <Icon name="checkCircle" size={18} color={color.success} />
          <AppText variant="bodyStrong" color={color.success} style={styles.flex}>
            {other ? 'Three subjects chosen. Check them in the JAMB brochure.' : `Your subjects fit ${rule.name}.`}
          </AppText>
        </View>
      ) : (
        (check?.problems ?? (subjects.length < 3 ? ['Pick three subjects besides Use of English.'] : [])).map((problem) => (
          <View key={problem} style={styles.row}>
            <Icon name="wrong" size={16} color={color.danger} />
            <AppText variant="body" style={styles.flex}>
              {problem}
            </AppText>
          </View>
        ))
      )}
    </Card>
  );
}

// ---------- WAEC and NECO class ----------

/** The class pills and, once a class is chosen, its subjects: the usual ones to start, then the student's own. */
export function ClassSubjects({ choice, onStream, onToggle, onReset, note }: { choice: AdmissionChoice; onStream: (stream: Stream) => void; onToggle: (slug: string) => void; onReset: () => void; note?: string | null }) {
  const { color } = useTokens();
  const styles = useStyles();
  const stream = choice.stream;
  const subjects = ssceSubjectsOf(choice);
  const preset = stream ? STREAM_PRESETS[stream] : [];
  const offered = stream ? [...preset, ...STREAM_SUBJECTS[stream].filter((s) => !preset.includes(s))] : [];
  const usual = preset.length === subjects.length && preset.every((s) => subjects.includes(s));
  const main = preset.filter((s) => !['english', 'mathematics', 'civic-education'].includes(s));
  return (
    <View style={styles.list}>
      <SegmentedPills options={STREAMS.map((s) => ({ value: s.value, label: s.label }))} value={stream} onChange={onStream} stretch accessibilityLabel="WAEC and NECO class" />
      {stream ? (
        <>
          <AppText variant="caption" color={color.textMuted}>
            Your subjects ({subjects.length} of up to {MAX_SSCE})
          </AppText>
          <ChipWrap>
            {offered.map((s) => (
              <Chip key={s} label={subjectLabel(s, 'ssce')} icon={subjects.includes(s) ? 'check' : undefined} selected={subjects.includes(s)} accent={ACCENT} onPress={() => onToggle(s)} />
            ))}
          </ChipWrap>
          <AppText variant="caption" color={color.textMuted}>
            {streamLabel(stream)} usually means {namesList(main, 'ssce')}, with English Language, Mathematics and Civic Education. Add your
            other subjects, such as a religion or a language.
          </AppText>
          {!usual ? <Button label={`Back to the usual ${streamLabel(stream)} subjects`} icon="refresh" variant="ghost" compact onPress={onReset} /> : null}
        </>
      ) : (
        <AppText variant="small" color={color.textMuted}>
          Choose your class to fill in its usual subjects. You can add or remove any of them.
        </AppText>
      )}
      {note ? <StatusBanner tone="info" label={note} /> : null}
    </View>
  );
}

// ---------- rows that show the saved choice ----------

/** Opens the Course & subjects screen, at the course or at the class. */
export function openCoursePicker(focus: 'course' | 'class' = 'course') {
  router.push({ pathname: '/admission/subjects', params: { focus } });
}

/** The saved course and its UTME subjects, as a row that opens the Course & subjects screen. */
export function MyCourseRow({ choice, hint = 'Pick it once and your UTME subjects are filled in for you' }: { choice: AdmissionChoice; hint?: string }) {
  const rule = courseById(choice.courseId);
  const subjects = utmeSubjectsOf(choice);
  return (
    <ListRow
      icon="school"
      accent={ACCENT}
      title={rule ? rule.name : 'Choose your course'}
      subtitle={rule ? `Use of English, ${subjects.length ? namesList(subjects) : 'and three subjects to pick'}` : hint}
      onPress={() => openCoursePicker('course')}
      accessibilityLabel={rule ? `Your course: ${rule.name}. Change it` : 'Choose your course'}
    />
  );
}

/** The saved class and its subjects, as a row that opens the Course & subjects screen at the class. */
export function MyClassRow({ choice }: { choice: AdmissionChoice }) {
  const subjects = ssceSubjectsOf(choice);
  return (
    <ListRow
      icon="layers"
      accent={ACCENT}
      title={choice.stream ? `Your ${streamLabel(choice.stream)} subjects` : 'Choose your class'}
      subtitle={choice.stream ? namesList(subjects, 'ssce') : 'Science, Arts or Commercial: its usual subjects are filled in'}
      onPress={() => openCoursePicker('class')}
    />
  );
}

/** The saved course in one line with a Change link, for use inside a card. */
export function CourseLine({ choice, accent = ACCENT, prompt = 'Choose your course: its subjects are picked for you' }: { choice: AdmissionChoice; accent?: AccentName; prompt?: string }) {
  const { accents } = useTokens();
  const styles = useStyles();
  const rule = courseById(choice.courseId);
  return (
    <PressableScale
      onPress={() => openCoursePicker('course')}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel={rule ? `Your course: ${rule.name}. Change it` : 'Choose your course'}
      style={styles.row}>
      <Icon name="school" size={16} color={accents[accent].fg} />
      <AppText variant="small" style={styles.flex}>
        {rule ? (
          <>
            For <AppText variant="smallStrong">{rule.name}</AppText>
          </>
        ) : (
          prompt
        )}
      </AppText>
      <AppText variant="smallStrong" color={accents[accent].fg}>
        {rule ? 'Change' : 'Choose'}
      </AppText>
    </PressableScale>
  );
}

/** Both at once, for the Admission hub: the course and the class, or a prompt to choose them. */
export function MyChoiceRow({ choice }: { choice: AdmissionChoice }) {
  const rule = courseById(choice.courseId);
  const parts = [rule?.name, choice.stream ? `${streamLabel(choice.stream)} class` : null].filter(Boolean);
  const utme = utmeSubjectsOf(choice);
  return (
    <ListRow
      icon="school"
      accent={ACCENT}
      title={parts.length ? parts.join(' · ') : 'Choose your course & subjects'}
      subtitle={rule && utme.length ? `UTME: Use of English, ${namesList(utme)}` : choice.stream ? namesList(ssceSubjectsOf(choice), 'ssce') : `Practice, the UTME mock, ${STORE_BUILD ? '' : 'packages '}and calculators fill in your subjects from it`}
      onPress={() => openCoursePicker(rule || !choice.stream ? 'course' : 'class')}
    />
  );
}

const useStyles = createStyles((c, scheme) => ({
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  card: { gap: space.md },
  list: { gap: space.sm },
  sheetList: { gap: space.sm, paddingBottom: space.lg },
  course: {
    gap: space.xs,
    padding: space.md,
    borderRadius: radius.card,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: 'transparent',
    ...softShadow(scheme),
  },
  courseSelected: { borderColor: c.accentFill },
  select: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.md + space.xxs,
    paddingVertical: space.sm,
    minHeight: size.input,
    borderRadius: radius.input,
  },
}));
