import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';

import { VaultShield } from '@/components/brand';
import { CourseCarousel, CourseRow } from '@/components/course-card';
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
import { useStore } from '@/store/app-store';
import { openPortal } from '@/utils/portal';
import type { SavedLinks } from '@/utils/portalResolver';
import { levelText } from '@/utils/profile';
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

  const subtitle =
    [school?.acronym, data.profile.department, data.profile.level ? levelText(data.profile.level) : track?.short]
      .filter(Boolean)
      .join(' · ') || `${greeting()}. Let's get you exam-ready.`;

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
  const school = getInstitution(data.profile.schoolId);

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

      <Reveal index={4} style={styles.tiles}>
        <Tile icon="quiz" label="Quiz" onPress={() => router.navigate('/questions')} />
        <Tile icon="calendar" label="Timetable" onPress={() => router.push('/timetable')} />
        <Tile icon="chart" label="CGPA" onPress={() => router.push('/cgpa')} />
      </Reveal>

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
              <Icon name="clock" size={16} color={colors.gold} />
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

/** The student's school portal, one tap per page, right on Home. */
function SchoolShortcuts({ school, saved }: { school: Institution; saved: SavedLinks }) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <Card style={styles.school}>
      <View style={styles.classHead}>
        <AppText variant="caption">{school.acronym} portal</AppText>
        <PressableScale onPress={() => router.navigate('/school-hub')} hitSlop={10} accessibilityLabel="Open School Hub">
          <AppText variant="smallStrong" color={colors.gold}>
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
  tiles: { flexDirection: 'row', gap: Spacing.md },
  classHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  list: { gap: Spacing.md },
  school: { gap: Spacing.md },
}));
