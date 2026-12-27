import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';

import { CourseLine } from '@/components/applicant/course-picker';
import { subjectShort } from '@/components/cbt';
import { Icon } from '@/components/icon';
import { Reveal } from '@/components/motion';
import { Screen, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { Card, Chip, GhostButton, PrimaryButton, ListRow, SectionHeader, Tile } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useQuestionBank } from '@/hooks/use-question-bank';
import { useWorkspace } from '@/hooks/use-workspace';
import { useAdmissionChoice } from '@/services/admissionChoice';
import { examPlan, subjectName, SUBJECTS } from '@/services/questionBank';
import { useStore } from '@/store/app-store';
import { createStyles, useColors, useTokens } from '@/theme';
import { clock, duration, paceMinutes } from '@/utils/cbtSession';
import { haptic } from '@/utils/haptics';
import { openPortal } from '@/utils/portal';
import { timeAgo } from '@/utils/time';
import { courseById, namesList, utmeSubjectsOf } from '@/utils/admissionChoice';
import { SHOW_PARTNER_WEBSITE, Website } from '@/utils/website';
import { PageSkeleton } from '@/ui/skeleton';
import { moduleAccent, space } from '@/theme/tokens';

const COUNTS = [10, 20, 40, 0];

/**
 * CBT practice: the UTME simulator, practice by subject and topic, tools and history. The simulator,
 * the aggregate calculator and the subject checker are for applicants (and everyone before a
 * workspace is picked).
 */
export default function CbtHubScreen() {
  const { accents } = useTokens();
  const CBT = accents[moduleAccent.cbt];
  const styles = useStyles();
  const colors = useColors();
  const { data } = useStore();
  const bank = useQuestionBank();
  const entry = useWorkspace().can('entryExams');
  const params = useLocalSearchParams<{ subjects?: string }>();
  const [electives, setElectives] = useState<string[]>(() =>
    (params.subjects ?? '')
      .split(',')
      .filter((s) => s && s !== 'english' && SUBJECTS.some((x) => x.slug === s))
      .slice(0, 3),
  );
  // With no subjects passed in, the student's course fills in the three, again whenever it changes.
  const { choice, loaded: choiceLoaded } = useAdmissionChoice();
  const course = courseById(choice.courseId);
  const courseThree = course ? utmeSubjectsOf(choice) : [];
  const simulated = courseThree.filter((s) => SUBJECTS.some((x) => x.slug === s));
  const missing = courseThree.filter((s) => !simulated.includes(s));
  const courseKey = course ? `${course.id}:${simulated.join(',')}` : '';
  const [lastKey, setLastKey] = useState<string | null>(null);
  if (choiceLoaded && lastKey !== courseKey) {
    setLastKey(courseKey);
    // Subjects passed in (from the subject checker) are kept the first time.
    if (!(lastKey === null && params.subjects) && simulated.length) setElectives(simulated);
  }
  const [subject, setSubject] = useState<string>();
  const [topic, setTopic] = useState<string>();
  const [count, setCount] = useState(20);
  const [timed, setTimed] = useState(false);

  const toggleElective = (slug: string) => {
    if (electives.includes(slug)) setElectives(electives.filter((s) => s !== slug));
    else if (electives.length < 3) setElectives([...electives, slug]);
    else haptic.error();
  };
  const plan = electives.length === 3 ? examPlan(bank.counts, ['english', ...electives]) : null;

  const topics = subject
    ? Object.entries(
        bank.items
          .filter((i) => i.question.subject === subject && i.question.topic)
          .reduce<Record<string, number>>((acc, i) => ({ ...acc, [i.question.topic!]: (acc[i.question.topic!] ?? 0) + 1 }), {}),
      ).sort((a, b) => b[1] - a[1])
    : [];
  const pool = subject ? bank.items.filter((i) => i.question.subject === subject && (!topic || i.question.topic === topic)).length : 0;
  const practiceCount = count ? Math.min(count, pool) : pool;

  const attempts = data.cbt.attempts.slice(0, 6);
  const bookmarks = data.cbt.bookmarks.length;

  return (
    <Screen header={<StackHeader title="CBT practice" subtitle="Works offline" />}>
      {entry ? (
        <Reveal>
          <Card gradient accent={moduleAccent.cbt} style={styles.card}>
            <View style={styles.row}>
              <Icon name="timer" size={20} color={CBT.fg} />
              <AppText variant="title" style={styles.flex}>
                UTME simulator
              </AppText>
            </View>
            <AppText variant="small">Use of English and three subjects, timed at the UTME&apos;s pace, with a calculator and a question grid.</AppText>
            <CourseLine choice={choice} accent={moduleAccent.cbt} prompt="Choose your course and its three subjects are picked for you" />
            {missing.length ? (
              <AppText variant="caption" color={colors.textMuted}>
                {namesList(missing)} {missing.length === 1 ? 'has' : 'have'} no questions in the simulator yet: pick another subject to practise with.
              </AppText>
            ) : null}
            <AppText variant="caption" color={colors.textMuted}>
              Your three subjects {electives.length ? `(${electives.length}/3)` : ''}
            </AppText>
            <View style={styles.wrap}>
              {SUBJECTS.filter((s) => s.slug !== 'english').map((s) => (
                <Chip key={s.slug} label={s.name} count={bank.counts[s.slug] ?? 0} selected={electives.includes(s.slug)} onPress={() => toggleElective(s.slug)} />
              ))}
            </View>
            {plan ? (
              <>
                <AppText variant="small">
                  {plan.total} questions · {duration(plan.minutes)} ·{' '}
                  {['english', ...electives].map((s) => `${subjectShort(s)} ${plan.counts[s]}`).join(', ')}
                </AppText>
                <PrimaryButton
                  label="Start simulator"
                  icon="play"
                  disabled={plan.total === 0}
                  onPress={() => router.push({ pathname: '/cbt/exam', params: { mode: 'exam', subjects: ['english', ...electives].join(',') } })}
                />
                <GhostButton
                  label="Check these subjects for your course"
                  icon="checklist"
                  onPress={() => router.push({ pathname: '/cbt/combination', params: { subjects: electives.join(',') } })}
                />
              </>
            ) : (
              <AppText variant="small" color={colors.textMuted}>
                Pick three subjects to set up your exam.
              </AppText>
            )}
          </Card>
        </Reveal>
      ) : null}

      <Reveal index={1}>
        <Card style={styles.card}>
          <View style={styles.row}>
            <Icon name="quiz" size={20} color={CBT.fg} />
            <AppText variant="heading" style={styles.flex}>
              Practise a subject
            </AppText>
          </View>
          <AppText variant="small">Each answer is checked straight away, with the worked solution.</AppText>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
            {SUBJECTS.map((s) => (
              <Chip
                key={s.slug}
                label={s.name}
                count={bank.counts[s.slug] ?? 0}
                selected={subject === s.slug}
                onPress={() => {
                  setSubject(subject === s.slug ? undefined : s.slug);
                  setTopic(undefined);
                }}
              />
            ))}
          </ScrollView>
          {subject ? (
            <>
              {topics.length ? (
                <>
                  <AppText variant="caption" color={colors.textMuted}>
                    Topic
                  </AppText>
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
                    <Chip label="All topics" selected={!topic} onPress={() => setTopic(undefined)} />
                    {topics.map(([name, n]) => (
                      <Chip key={name} label={name} count={n} selected={topic === name} onPress={() => setTopic(topic === name ? undefined : name)} />
                    ))}
                  </ScrollView>
                </>
              ) : null}
              <AppText variant="caption" color={colors.textMuted}>
                Questions
              </AppText>
              <View style={styles.wrap}>
                {COUNTS.map((n) => (
                  <Chip key={n} label={n ? String(n) : 'All'} selected={count === n} onPress={() => setCount(n)} />
                ))}
                <Chip label="Timed" icon="clock" selected={timed} onPress={() => setTimed(!timed)} />
              </View>
              {pool ? (
                <PrimaryButton
                  label={`Start ${practiceCount} ${practiceCount === 1 ? 'question' : 'questions'}${timed ? ` · ${duration(paceMinutes(practiceCount))}` : ''}`}
                  icon="play"
                  onPress={() =>
                    router.push({
                      pathname: '/cbt/exam',
                      params: { mode: 'practice', subjects: subject, count: String(count), timed: timed ? '1' : '0', ...(topic ? { topic } : {}) },
                    })
                  }
                />
              ) : (
                <AppText variant="small" color={colors.textMuted}>
                  No {subjectName(subject)} questions on this phone yet. Add a pack below.
                </AppText>
              )}
            </>
          ) : null}
        </Card>
      </Reveal>

      <Reveal index={2} style={styles.tiles}>
        <Tile icon="search" accent={moduleAccent.cbt} label="Search" onPress={() => router.push('/cbt/search')} style={styles.tile} />
        {entry ? <Tile icon="calculator" accent={moduleAccent.cbt} label="Aggregate" onPress={() => router.push('/cbt/aggregate')} style={styles.tile} /> : null}
        {entry ? <Tile icon="checklist" accent={moduleAccent.cbt} label="Subjects" onPress={() => router.push('/cbt/combination')} style={styles.tile} /> : null}
        <Tile icon="layers" accent={moduleAccent.cbt} label="Packs" onPress={() => router.push('/cbt/packs')} style={styles.tile} />
      </Reveal>

      <Reveal index={3} style={styles.list}>
        <ListRow
          accent={moduleAccent.cbt}
          icon="bookmarkFill"
          title="Bookmarked questions"
          subtitle={bookmarks ? `${bookmarks} saved · practise them again` : 'Bookmark questions in a review or search to keep them here'}
          onPress={
            bookmarks ? () => router.push({ pathname: '/cbt/exam', params: { mode: 'practice', bookmarks: '1' } }) : () => router.push('/cbt/search')
          }
        />
        <ListRow
          accent={moduleAccent.cbt}
          icon="layers"
          title={`${bank.items.length} questions on this phone`}
          subtitle={`${data.packs.length + 1} ${data.packs.length ? 'packs' : 'pack'} · add real past questions from ALOC, a link or a file`}
          onPress={() => router.push('/cbt/packs')}
        />
      </Reveal>

      <Reveal index={4}>
        <SectionHeader title="Your results" />
      </Reveal>
      {bank.loading ? (
        <PageSkeleton label="Opening your question bank…" />
      ) : attempts.length ? (
        attempts.map((attempt, i) => {
          const correct = attempt.subjects.reduce((sum, s) => sum + s.correct, 0);
          const total = attempt.subjects.reduce((sum, s) => sum + s.total, 0);
          return (
            <Reveal key={attempt.id} index={5 + i}>
              <Card style={styles.attempt}>
                <View style={styles.row}>
                  <AppText variant="bodyStrong" style={styles.flex}>
                    {attempt.title}
                  </AppText>
                  <AppText variant="smallStrong">
                    {correct}/{total}
                  </AppText>
                </View>
                <AppText variant="small">
                  {attempt.subjects.map((s) => `${subjectShort(s.subject)} ${s.correct}/${s.total}`).join(' · ')}
                </AppText>
                <AppText variant="small" color={colors.textMuted}>
                  {timeAgo(attempt.at)} · {clock(attempt.seconds)} used
                </AppText>
              </Card>
            </Reveal>
          );
        })
      ) : (
        <Card>
          <AppText variant="small">{entry ? 'Your simulator and practice scores appear here.' : 'Your practice scores appear here.'}</AppText>
        </Card>
      )}

      <Card>
        <View style={styles.row}>
          <Icon name="info" size={16} color={colors.textMuted} />
          <AppText variant="smallStrong" style={styles.flex}>
            About these questions
          </AppText>
        </View>
        <AppText variant="small">
          {entry
            ? 'The starter pack has original practice questions written for SchoolVault in the UTME style. They are not real JAMB papers. Add real past questions from ALOC with your own free key, or import a pack your lecturer or classmate shared.'
            : 'The starter pack has original practice questions written for SchoolVault. Import a pack your lecturer or classmate shared, from a link or a file.'}
        </AppText>
        {SHOW_PARTNER_WEBSITE ? (
          <GhostButton label="Full past papers on SchoolVault" icon="questions" onPress={() => openPortal(Website.browse, 'SchoolVault')} />
        ) : null}
      </Card>
    </Screen>
  );
}

const useStyles = createStyles(() => ({
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  card: { gap: Spacing.md },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  chips: { gap: Spacing.sm },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.md },
  tile: { flexBasis: '45%', flexGrow: 1 },
  list: { gap: Spacing.md },
  attempt: { gap: space.xs },
}));
