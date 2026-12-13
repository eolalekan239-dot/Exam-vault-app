import { useState } from 'react';
import { View } from 'react-native';

import { AppText } from '@/components/text';
import { useWorkspace } from '@/hooks/use-workspace';
import { useExamvaultCourse, type ExamvaultQuestion } from '@/services/examvaultApi';
import { createStyles, useTokens } from '@/theme';
import { moduleAccent, space } from '@/theme/tokens';
import { StatusPill } from '@/ui/badges';
import { Button } from '@/ui/button';
import { Card } from '@/ui/card';
import { PressableScale } from '@/ui/pressable-scale';
import { SkeletonCard } from '@/ui/skeleton';

const ACCENT = moduleAccent.undergraduate;
const LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];
/** How many questions show before "Show all". */
const FIRST = 8;

/**
 * A course's departmental past questions, worked marking schemes and key points from the
 * examvault.com.ng backend, for the Undergraduate workspace. Shows nothing until the build has the
 * API's address and key; afterwards each course is kept on the phone, so it opens offline too.
 */
export function ExamvaultCourseSection({ courseCode, part }: { courseCode: string; part: 'questions' | 'keyPoints' }) {
  const { accents, color } = useTokens();
  const styles = useStyles();
  const { can } = useWorkspace();
  const sync = useExamvaultCourse(can('courses') ? courseCode : undefined);
  const [all, setAll] = useState(false);

  if (!sync.ready || !can('courses')) return null;
  if (sync.loading) {
    return (
      <View accessibilityLabel="Loading questions from examvault.com.ng" accessible>
        <SkeletonCard lines={3} />
      </View>
    );
  }

  const course = sync.course;
  const updated = course ? new Date(course.fetchedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : null;
  const head = (
    <View style={styles.head}>
      <StatusPill label="examvault.com.ng" accent={ACCENT} icon="sync" />
      <AppText variant="caption" color={color.textMuted} style={styles.flex} numberOfLines={1}>
        {sync.offline ? 'Saved copy · offline' : updated ? `Updated ${updated}` : ''}
      </AppText>
      <Button label="Refresh" icon="refresh" variant="ghost" compact loading={sync.refreshing} disabled={sync.refreshing} onPress={() => void sync.refresh()} />
    </View>
  );

  if (part === 'keyPoints') {
    if (!course?.keyPoints.length) return null;
    return (
      <Card style={styles.card}>
        {head}
        <AppText variant="bodyStrong">Key points from your department</AppText>
        {course.keyPoints.map((point, i) => (
          <View key={`${i}-${point.slice(0, 12)}`} style={styles.point}>
            <View style={[styles.dot, { backgroundColor: accents[ACCENT].fg }]} />
            <AppText variant="small" style={styles.flex}>
              {point}
            </AppText>
          </View>
        ))}
      </Card>
    );
  }

  const questions = course?.questions ?? [];
  if (!questions.length) {
    return (
      <Card style={styles.card}>
        {head}
        <AppText variant="small" color={color.textMuted}>
          {sync.offline ? "You're offline and this course hasn't been saved on the phone yet." : 'No departmental questions for this course yet.'}
        </AppText>
      </Card>
    );
  }
  const shown = all ? questions : questions.slice(0, FIRST);
  return (
    <View style={styles.list}>
      <Card style={styles.card}>
        {head}
        <AppText variant="bodyStrong">
          {questions.length} departmental {questions.length === 1 ? 'question' : 'questions'}
        </AppText>
        <AppText variant="small" color={color.textMuted}>
          With worked marking schemes. Try each one first, then check.
        </AppText>
      </Card>
      {shown.map((q, i) => (
        <QuestionCard key={q.id} q={q} number={i + 1} />
      ))}
      {questions.length > FIRST ? (
        <Button label={all ? 'Show fewer' : `Show all ${questions.length}`} iconRight={all ? 'chevronUp' : 'chevronDown'} variant="secondary" pill onPress={() => setAll((v) => !v)} />
      ) : null}
    </View>
  );
}

function QuestionCard({ q, number }: { q: ExamvaultQuestion; number: number }) {
  const { accents, color } = useTokens();
  const styles = useStyles();
  const [open, setOpen] = useState(false);
  const fg = accents[ACCENT].fg;
  const meta = [q.year ? String(q.year) : null, q.session, q.topic].filter(Boolean).join(' · ');
  const answerable = q.marking_scheme || (q.kind === 'mcq' && typeof q.answer === 'number');
  return (
    <Card style={styles.card}>
      <View style={styles.head}>
        <AppText variant="caption" color={color.textMuted} style={styles.flex} numberOfLines={1}>
          Question {number}
          {meta ? ` · ${meta}` : ''}
        </AppText>
        {q.marks ? <StatusPill label={`${q.marks} ${q.marks === 1 ? 'mark' : 'marks'}`} tone="neutral" /> : null}
      </View>
      <AppText variant="body">{q.question}</AppText>
      {q.options?.map((option, i) => {
        const right = open && q.answer === i;
        return (
          <AppText key={`${i}-${option.slice(0, 12)}`} variant={right ? 'smallStrong' : 'small'} color={right ? color.success : color.text}>
            {LETTERS[i] ?? i + 1}. {option}
            {right ? '  ✓' : ''}
          </AppText>
        );
      })}
      {answerable ? (
        <PressableScale onPress={() => setOpen((v) => !v)} hitSlop={10} accessibilityRole="button" accessibilityLabel={open ? 'Hide the answer' : 'Show the answer'}>
          <AppText variant="label" color={fg}>
            {open ? 'Hide' : q.marking_scheme ? 'Show the marking scheme' : 'Show the answer'}
          </AppText>
        </PressableScale>
      ) : null}
      {open && q.marking_scheme ? (
        <View style={[styles.scheme, { borderColor: fg }]}>
          <AppText variant="small">{q.marking_scheme}</AppText>
        </View>
      ) : null}
    </Card>
  );
}

const useStyles = createStyles(() => ({
  flex: { flex: 1 },
  list: { gap: space.md },
  card: { gap: space.sm },
  head: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  point: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  dot: { width: 6, height: 6, borderRadius: 3, marginTop: 7 },
  scheme: { borderLeftWidth: 2, paddingLeft: space.md, gap: space.xs },
}));
