import { router } from 'expo-router';
import { View } from 'react-native';

import { CourseRow } from '@/components/course-card';
import { Icon } from '@/components/icon';
import { ProgressBar, Reveal } from '@/components/motion';
import { PortalCoursesCard } from '@/components/portal-courses';
import { PressableScale } from '@/components/pressable-scale';
import { AppHeader, Screen } from '@/components/screen';
import { AppText } from '@/components/text';
import { Card, EmptyState, IconBadge, ListRow, SectionHeader, Tile } from '@/components/ui';
import { Radius, Spacing } from '@/constants/theme';
import { getCourse, type Course } from '@/data/catalog';
import { useNow } from '@/hooks/use-now';
import { useWorkspace } from '@/hooks/use-workspace';
import { WORKSPACE_INFO } from '@/services/roles';
import { useStore } from '@/store/app-store';
import { createStyles, useColors } from '@/theme';
import { streak, ymd } from '@/utils/calendar';
import { classOf, cumulative, formatGpa } from '@/utils/grades';
import { openPortal } from '@/utils/portal';
import { readingDays } from '@/utils/reading';
import { timeAgo } from '@/utils/time';
import { Website } from '@/utils/website';
import { space } from '@/theme/tokens';

export default function VaultScreen() {
  const styles = useStyles();
  const colors = useColors();
  const { data } = useStore();
  const { workspace, can } = useWorkspace();
  // Courses, quizzes and the CGPA belong to the Undergraduate workspace (and to everyone before one is picked).
  const courses = can('courses');
  const cgpaOn = can('cgpa');
  const today = ymd(useNow());
  const hub = workspace && workspace !== 'undergraduate' ? WORKSPACE_INFO[workspace] : null;

  const saved = data.savedCourses.map((id) => getCourse(id)).filter((c): c is Course => !!c);
  const history = Object.entries(data.quiz)
    .map(([id, stat]) => ({ course: getCourse(id), stat }))
    .filter((h): h is { course: Course; stat: (typeof data.quiz)[string] } => !!h.course)
    .sort((a, b) => b.stat.at - a.stat.at);
  const attempts = history.reduce((sum, h) => sum + h.stat.attempts, 0);
  const average = history.length
    ? Math.round((history.reduce((sum, h) => sum + h.stat.best / Math.max(1, h.stat.total), 0) / history.length) * 100)
    : 0;
  const { cgpa, units } = cumulative(data.cgpa.scale, data.cgpa.semesters);

  return (
    <Screen tab header={<AppHeader />}>
      <Reveal>
        <View style={styles.title}>
          <AppText variant="display">My Vault</AppText>
          <AppText variant="small">{courses ? 'Your progress, saved courses and study tools.' : 'Your progress, notes and study tools.'}</AppText>
        </View>
      </Reveal>

      {courses ? (
        <Reveal index={1} style={styles.stats}>
          <Stat icon="quiz" value={String(attempts)} label="Quizzes" />
          <Stat icon="trophy" value={history.length ? `${average}%` : '–'} label="Avg score" />
          <Stat icon="bookmarkFill" value={String(saved.length)} label="Saved" />
        </Reveal>
      ) : (
        <Reveal index={1} style={styles.stats}>
          <Stat icon="flame" value={String(streak(readingDays(data.reading.sessions), today))} label="Day streak" />
          <Stat icon="note" value={String(data.notes.length)} label="Notes" />
          <Stat icon="quiz" value={String(data.cbt.attempts.length)} label="CBT tests" />
        </Reveal>
      )}

      <Reveal index={2} style={styles.tileGrid}>
        <View style={styles.tiles}>
          {cgpaOn ? (
            <Tile icon="chart" label="CGPA" onPress={() => router.push('/cgpa')} style={styles.flex} />
          ) : hub ? (
            <Tile icon={hub.icon} label={hub.tab.label} onPress={() => router.navigate('/questions')} style={styles.flex} />
          ) : null}
          <Tile icon="clock" label="Timetable" onPress={() => router.push('/timetable')} style={styles.flex} />
          <Tile icon="people" label="My pages" onPress={() => router.navigate({ pathname: '/feed', params: { tab: 'pages' } })} style={styles.flex} />
        </View>
        <View style={styles.tiles}>
          <Tile icon="calendar" label="Calendar" onPress={() => router.push('/calendar')} style={styles.flex} />
          <Tile icon="timer" label="Reading" onPress={() => router.push('/reading')} style={styles.flex} />
          <Tile icon="note" label="Notes" onPress={() => router.push('/notes')} style={styles.flex} />
        </View>
      </Reveal>

      {cgpaOn ? (
        <Reveal index={3}>
          <PressableScale highlight onPress={() => router.push('/cgpa')} accessibilityLabel="Open CGPA calculator" style={styles.cgpa}>
            <IconBadge name="chart" size={48} />
            <View style={styles.flex}>
              <AppText variant="caption">CGPA</AppText>
              {units ? (
                <>
                  <AppText variant="title">
                    {formatGpa(cgpa)} <AppText variant="small">/ {data.cgpa.scale}.00</AppText>
                  </AppText>
                  <AppText variant="small">
                    {classOf(data.cgpa.scale, cgpa)} · {units} units
                  </AppText>
                </>
              ) : (
                <AppText variant="small">Add your results to see your CGPA and what you need for your target class.</AppText>
              )}
            </View>
            <Icon name="chevronRight" size={16} color={colors.textMuted} />
          </PressableScale>
        </Reveal>
      ) : null}

      {can('studentPortal') ? (
        <Reveal index={4}>
          <PortalCoursesCard />
        </Reveal>
      ) : null}

      <Reveal index={4} style={styles.group}>
        <SectionHeader title="Study tools" />
        {hub ? <ListRow icon={hub.icon} accent={hub.accent} title={hub.hub} subtitle={hub.blurb} onPress={() => router.navigate('/questions')} /> : null}
        {can('entryExams') || courses ? (
          <ListRow
            icon="grid"
            title={can('entryExams') ? 'CBT practice and UTME simulator' : 'CBT practice'}
            subtitle={data.cbt.attempts.length ? `${data.cbt.attempts.length} ${data.cbt.attempts.length === 1 ? 'attempt' : 'attempts'} so far` : 'Timed exams, calculator, solutions'}
            onPress={() => router.push('/cbt')}
          />
        ) : null}
        {courses ? (
          <ListRow
            icon="store"
            title="Course storefront"
            subtitle="Course pages, lecture notes, study guides and question packs from your class"
            onPress={() => router.push('/storefront')}
          />
        ) : null}
        {workspace === null ? (
          <ListRow icon="graduation" title="PG & research" subtitle="Entrance prep, thesis templates, topics and citations" onPress={() => router.push('/pg')} />
        ) : null}
        <ListRow icon="notebook" title="Study Notebook" subtitle="Study your files, photos and links with SchoolVault AI" onPress={() => router.push('/notebook')} />
        <ListRow icon="map" title="Campus map" subtitle="Faculties, exam halls, library and hostels, with walking directions" onPress={() => router.push('/campus')} />
        <ListRow icon="bell" title="Notifications" subtitle="Study reminders and school news alerts" onPress={() => router.push('/notifications')} />
      </Reveal>

      {courses ? (
        <>
          <Reveal index={4}>
            <SectionHeader title="Saved courses" action={saved.length ? 'Find more' : undefined} onAction={() => router.navigate('/questions')} />
          </Reveal>
          {saved.length ? (
            saved.map((course, i) => (
              <Reveal key={course.id} index={5 + i}>
                <CourseRow course={course} />
              </Reveal>
            ))
          ) : (
            <Reveal index={5}>
              <EmptyState
                icon="bookmark"
                title="Nothing saved yet"
                body="Tap the bookmark on a course to keep it here."
                action="Browse past questions"
                onAction={() => router.navigate('/questions')}
              />
            </Reveal>
          )}

          <Reveal index={6 + saved.length}>
            <SectionHeader title="Quiz history" />
          </Reveal>
          {history.length ? (
            history.slice(0, 8).map(({ course, stat }, i) => (
              <Reveal key={course.id} index={7 + saved.length + i}>
                <PressableScale
                  highlight
                  onPress={() => router.push({ pathname: '/quiz/[id]', params: { id: course.id } })}
                  accessibilityLabel={`Practise ${course.code} again`}
                  style={styles.historyRow}>
                  <View style={styles.historyHead}>
                    <AppText variant="bodyStrong" numberOfLines={1} style={styles.flex}>
                      {course.code} · {course.title}
                    </AppText>
                    <AppText variant="smallStrong">
                      {stat.best}/{stat.total}
                    </AppText>
                  </View>
                  <ProgressBar value={stat.best / Math.max(1, stat.total)} />
                  <AppText variant="small">
                    Best {Math.round((stat.best / Math.max(1, stat.total)) * 100)}% · {stat.attempts}{' '}
                    {stat.attempts === 1 ? 'attempt' : 'attempts'} · {timeAgo(stat.at)}
                  </AppText>
                </PressableScale>
              </Reveal>
            ))
          ) : (
            <Reveal index={7 + saved.length}>
              <Card>
                <AppText variant="small">
                  Your quiz scores appear here. Open any course with Quiz Mode and test yourself.
                </AppText>
              </Card>
            </Reveal>
          )}
        </>
      ) : null}

      <Reveal index={9 + saved.length + Math.min(history.length, 8)} style={styles.list}>
        <SectionHeader title="Your SchoolVault account" />
        {can('websiteAccess') ? (
          <ListRow icon="key" title="My access" subtitle="Unlocked papers and payments on the website" onPress={() => openPortal(Website.myAccess, 'My access')} />
        ) : null}
        <ListRow icon="settings" title="Profile and settings" subtitle="School, appearance, animations and data saver" onPress={() => router.push('/settings')} />
      </Reveal>
    </Screen>
  );
}

function Stat({ icon, value, label }: { icon: 'quiz' | 'trophy' | 'bookmarkFill' | 'flame' | 'note'; value: string; label: string }) {
  const styles = useStyles();
  const colors = useColors();
  return (
    <View style={styles.stat}>
      <Icon name={icon} size={16} color={colors.accent} />
      <AppText variant="title" numberOfLines={1}>
        {value}
      </AppText>
      <AppText variant="small" color={colors.textMuted} numberOfLines={1}>
        {label}
      </AppText>
    </View>
  );
}

const useStyles = createStyles((c) => ({
  flex: { flex: 1 },
  title: { gap: space.xs, marginTop: Spacing.sm },
  stats: { flexDirection: 'row', gap: Spacing.md },
  stat: {
    flex: 1,
    gap: space.xxs,
    padding: Spacing.md,
    borderRadius: Radius.md,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.border,
  },
  tileGrid: { gap: Spacing.md },
  tiles: { flexDirection: 'row', gap: Spacing.md },
  group: { gap: Spacing.md },
  cgpa: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    padding: Spacing.lg,
    borderRadius: Radius.lg,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.border,
  },
  historyRow: {
    gap: Spacing.sm,
    padding: Spacing.md,
    borderRadius: Radius.lg,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.border,
  },
  historyHead: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  list: { gap: Spacing.md },
}));
