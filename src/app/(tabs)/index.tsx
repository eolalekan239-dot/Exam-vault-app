import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';

import { openAssistant } from '@/components/ai';
import { VaultShield } from '@/components/brand';
import { CourseCarousel, CourseRow } from '@/components/course-card';
import { EdgeLightning } from '@/components/edge-lightning';
import { Icon } from '@/components/icon';
import { AmbientRipples, Reveal, TouchRippleCard } from '@/components/motion';
import { PressableScale } from '@/components/pressable-scale';
import { QuestionOfTheDay } from '@/components/question-of-day';
import { SchoolQuickActions } from '@/components/school';
import { AppHeader, Screen } from '@/components/screen';
import { Segmented } from '@/components/segmented';
import { AppText } from '@/components/text';
import { Card, ListRow, SectionHeader, Tile } from '@/components/ui';
import { Motion, Radius, Spacing } from '@/constants/theme';
import { getCourse, getTrack, QUIZ_COURSES, STATS, suggestedCourses, type Course } from '@/data/catalog';
import { getInstitution, type Institution } from '@/data/institutions';
import { useActiveSchool } from '@/hooks/use-active-school';
import { useNow } from '@/hooks/use-now';
import { useReadingTimer } from '@/hooks/use-reading-timer';
import { useStore } from '@/store/app-store';
import { KIND_LABEL, relativeDay, upcoming as upcomingEvents, ymd } from '@/utils/calendar';
import { clock } from '@/utils/cbtSession';
import { openPortal } from '@/utils/portal';
import type { SavedLinks } from '@/utils/portalResolver';
import { levelText } from '@/utils/profile';
import { readingTitle } from '@/utils/reading';
import { DAY_NAMES, formatTime, greeting, nextClass } from '@/utils/time';
import { CODE_PRICE_NAIRA, CODE_USES, Website } from '@/utils/website';
import { createStyles, SchemeProvider, useColors, useGradients } from '@/theme';

export default function HomeScreen() {
  const styles = useStyles();
  const { data } = useStore();
  const [segment, setSegment] = useState<'home' | 'questions'>('home');
  const firstName = data.profile.name.trim().split(/\s+/)[0];
  const school = getInstitution(data.profile.schoolId);
  const track = getTrack(data.profile.track);
  const incomplete = !data.profile.schoolId || !data.profile.track;

  const stage = data.profile.level ? levelText(data.profile.level) : track?.short;
  const subtitle = [school?.acronym, data.profile.department, stage].filter(Boolean).join(' · ') || `${greeting()}. Let's get you exam-ready.`;

  return (
    <Screen tab header={<AppHeader unread={incomplete} />}>
      <Reveal>
        <View style={styles.welcome}>
          <AppText variant="display">{firstName ? `Welcome, ${firstName}!` : 'Welcome!'}</AppText>
          <AppText variant="small">{subtitle}</AppText>
        </View>
      </Reveal>
      <Segmented
        options={[
          { value: 'home', label: 'Home' },
          { value: 'questions', label: 'Questions' },
        ]}
        value={segment}
        onChange={setSegment}
      />
      {segment === 'home' ? (
        <Animated.View key="home" entering={FadeIn.duration(Motion.base)} style={styles.section}>
          <Overview />
        </Animated.View>
      ) : (
        <Animated.View key="questions" entering={FadeIn.duration(Motion.base)} style={styles.section}>
          <QuestionsTab track={data.profile.track} />
        </Animated.View>
      )}
    </Screen>
  );
}

function Overview() {
  const colors = useColors();
  const gradients = useGradients();
  const styles = useStyles();
  const { data } = useStore();
  const recent = data.recentCourses.map((id) => getCourse(id)).filter((c): c is Course => !!c);
  const continueList = recent.length ? recent : suggestedCourses(data.profile.track, 8);
  const upcoming = nextClass(data.timetable);
  // Active School Mode: the shortcuts follow the school picked in School Hub.
  const school = useActiveSchool();

  return (
    <>
      <Reveal index={1}>
        {/* Brand card: navy in light and dark mode */}
        <SchemeProvider scheme="dark">
          <TouchRippleCard
            accessibilityLabel="Past questions"
            onPress={() => router.navigate('/questions')}
            style={styles.hero}>
            <LinearGradient colors={gradients.hero} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
            <AmbientRipples size={260} />
            <View style={styles.heroBadge}>
              <VaultShield size={30} />
            </View>
            <View style={styles.heroText}>
              <AppText variant="title">Past Questions</AppText>
              <AppText variant="small">{STATS.courses} courses · universities to WAEC · marking schemes included</AppText>
            </View>
          </TouchRippleCard>
        </SchemeProvider>
      </Reveal>

      <Reveal index={2}>
        <SectionHeader title={recent.length ? 'Continue studying' : 'Start with these'} action="See all" onAction={() => router.navigate('/questions')} />
      </Reveal>
      <Reveal index={3}>
        <CourseCarousel courses={continueList} />
      </Reveal>

      <ReadingPill />

      <Reveal index={4} style={styles.tileGrid}>
        <View style={styles.tiles}>
          <Tile icon="grid" label="CBT" onPress={() => router.push('/cbt')} style={styles.tile} />
          <Tile icon="clock" label="Timetable" onPress={() => router.push('/timetable')} style={styles.tile} />
          <Tile icon="chart" label="CGPA" onPress={() => router.push('/cgpa')} style={styles.tile} />
        </View>
        <View style={styles.tiles}>
          <Tile icon="calendar" label="Calendar" onPress={() => router.push('/calendar')} style={styles.tile} />
          <Tile icon="timer" label="Reading" onPress={() => router.push('/reading')} style={styles.tile} />
          <Tile icon="note" label="Notes" onPress={() => router.push('/notes')} style={styles.tile} />
        </View>
      </Reveal>

      <Reveal index={4}>
        {/* The one featured card on Home gets a quiet edge of lightning. */}
        <EdgeLightning intensity={0.4} speed={0.7}>
          <ListRow
            icon="sparkles"
            title="Ask SchoolVault AI"
            subtitle="It knows your courses, timetable, calendar, notes and Study Notebook. Ask it to explain, quiz you or plan your week."
            onPress={() => openAssistant({ screen: 'Home' })}
          />
        </EdgeLightning>
      </Reveal>
      <Reveal index={4}>
        <ListRow
          icon="book"
          title="Study Notebook"
          subtitle={
            data.notebook.sources.length
              ? `${data.notebook.sources.length} ${data.notebook.sources.length === 1 ? 'source' : 'sources'}: breakdowns, key points and quizzes from your own materials.`
              : 'Add PDFs, slides, photos of notes or web links, then get breakdowns, key points and quizzes.'
          }
          onPress={() => router.push('/notebook')}
        />
      </Reveal>

      <ComingUp />

      {school ? (
        <Reveal index={5}>
          <SchoolShortcuts school={school} saved={data.portalLinks} />
        </Reveal>
      ) : null}

      <Reveal index={6}>
        {upcoming ? (
          <Card>
            <View style={styles.classHead}>
              <AppText variant="caption">{upcoming.when === 'Now' ? 'In class now' : `Next class · ${upcoming.when}`}</AppText>
              <Icon name="clock" size={16} color={colors.accent} />
            </View>
            <AppText variant="heading">
              {upcoming.entry.code} {upcoming.entry.title}
            </AppText>
            <AppText variant="small">
              {DAY_NAMES[upcoming.entry.day]} · {formatTime(upcoming.entry.start)}–{formatTime(upcoming.entry.end)}
              {upcoming.entry.venue ? ` · ${upcoming.entry.venue}` : ''}
            </AppText>
          </Card>
        ) : (
          <ListRow
            icon="calendar"
            title="Add your timetable"
            subtitle="See your next lecture here and never miss a venue change."
            onPress={() => router.push('/timetable')}
          />
        )}
      </Reveal>

      <Reveal index={7} style={styles.list}>
        <ListRow
          icon="free"
          title="Free courses"
          subtitle={`${STATS.free} courses are free in full, so you can judge the quality first.`}
          onPress={() => router.navigate({ pathname: '/questions', params: { free: '1' } })}
        />
        <ListRow
          icon="lockOpen"
          title="Unlock papers"
          subtitle={`₦${CODE_PRICE_NAIRA} opens ${CODE_USES} papers, marking schemes included.`}
          onPress={() => openPortal(Website.plans, 'Unlock papers')}
        />
        <ListRow
          icon="graduation"
          title="PG & research"
          subtitle="Entrance prep, thesis templates, topic and citation helpers."
          onPress={() => router.push('/pg')}
        />
        {school ? (
          <ListRow
            icon="map"
            title={`${school.acronym || 'Campus'} campus map`}
            subtitle="Faculties, exam halls, the library and hostels, with walking directions."
            onPress={() => router.push('/campus')}
          />
        ) : null}
        {!school ? (
          <ListRow
            icon="school"
            title="My school portal"
            subtitle="Find your school, then open its login, course registration, results and news in one tap."
            onPress={() => router.navigate('/school-hub')}
          />
        ) : null}
      </Reveal>
    </>
  );
}

/** The reading session on the clock, if there is one. */
function ReadingPill() {
  const styles = useStyles();
  const colors = useColors();
  const { active, status } = useReadingTimer({ primary: false });
  if (!active || !status) return null;
  const running = !!active.runningSince;
  return (
    <PressableScale highlight onPress={() => router.push('/reading')} accessibilityLabel="Open the reading timer" style={styles.pill}>
      <Icon name="timer" size={18} color={colors.accent} />
      <View style={styles.flex}>
        <AppText variant="bodyStrong">
          {status.kind === 'break' ? 'Break' : readingTitle(active) || 'Reading'}
          {status.rounds > 1 ? ` · Round ${status.round} of ${status.rounds}` : ''}
        </AppText>
        <AppText variant="small">{running ? 'On the clock' : 'Paused'}</AppText>
      </View>
      <AppText variant="heading" color={colors.accent} style={styles.digits}>
        {clock(Math.ceil(status.remaining))}
      </AppText>
    </PressableScale>
  );
}

/** The next things on the student's calendar. */
function ComingUp() {
  const styles = useStyles();
  const colors = useColors();
  const { data } = useStore();
  const today = ymd(useNow());
  const next = upcomingEvents(data.calendar, today, 2);
  if (!next.length) return null;
  return (
    <Card style={styles.school}>
      <View style={styles.classHead}>
        <AppText variant="caption">Coming up</AppText>
        <PressableScale onPress={() => router.push('/calendar')} hitSlop={10} accessibilityLabel="Open the calendar">
          <AppText variant="smallStrong" color={colors.accent}>
            Calendar
          </AppText>
        </PressableScale>
      </View>
      {next.map((event) => (
        <PressableScale
          key={event.id}
          onPress={() => router.push({ pathname: '/calendar', params: { date: event.date } })}
          accessibilityLabel={`${event.title}, ${relativeDay(event.date, today)}`}
          style={styles.event}>
          <View style={styles.flex}>
            <AppText variant="bodyStrong" numberOfLines={1}>
              {event.title}
            </AppText>
            <AppText variant="small">
              {relativeDay(event.date, today)}
              {event.time ? ` · ${formatTime(event.time)}` : ''} · {KIND_LABEL[event.kind]}
            </AppText>
          </View>
          <Icon name="chevronRight" size={16} color={colors.textMuted} />
        </PressableScale>
      ))}
    </Card>
  );
}

/** The student's school portal, one tap per page, right on Home. */
function SchoolShortcuts({ school, saved }: { school: Institution; saved: SavedLinks }) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <Card style={styles.school}>
      <View style={styles.classHead}>
        <AppText variant="caption">{school.acronym} portal</AppText>
        <PressableScale onPress={() => router.navigate('/school-hub')} hitSlop={10} accessibilityLabel="Open School Hub">
          <AppText variant="smallStrong" color={colors.accent}>
            School Hub
          </AppText>
        </PressableScale>
      </View>
      <SchoolQuickActions school={school} saved={saved} />
    </Card>
  );
}

function QuestionsTab({ track }: { track?: string }) {
  const practice = (track ? QUIZ_COURSES.filter((c) => c.track === track) : QUIZ_COURSES).slice(0, 6);
  const list = practice.length ? practice : QUIZ_COURSES.slice(0, 6);
  return (
    <>
      <Reveal index={1}>
        <QuestionOfTheDay track={track} />
      </Reveal>
      <Reveal index={2}>
        <SectionHeader title="Practise by course" action="All courses" onAction={() => router.navigate('/questions')} />
      </Reveal>
      {list.map((course, i) => (
        <Reveal key={course.id} index={3 + i}>
          <CourseRow course={course} />
        </Reveal>
      ))}
    </>
  );
}

const useStyles = createStyles((c) => ({
  welcome: { gap: 4, marginTop: Spacing.sm },
  section: { gap: Spacing.lg },
  hero: {
    height: 176,
    borderRadius: Radius.xl,
    padding: Spacing.lg,
    justifyContent: 'space-between',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.borderStrong,
  },
  heroBadge: {
    width: 46,
    height: 46,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(10,20,38,0.55)',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.borderStrong,
  },
  heroText: { gap: 2 },
  tileGrid: { gap: Spacing.md },
  tiles: { flexDirection: 'row', gap: Spacing.md },
  tile: { flex: 1 },
  flex: { flex: 1 },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    padding: Spacing.lg,
    borderRadius: Radius.lg,
    backgroundColor: c.accentSoft,
    borderWidth: 1,
    borderColor: c.accentFill,
  },
  digits: { fontVariant: ['tabular-nums'] },
  event: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  classHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  list: { gap: Spacing.md },
  school: { gap: Spacing.md },
}));
