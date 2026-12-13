import { router, useFocusEffect, type Href } from 'expo-router';
import { useCallback, useState } from 'react';
import { ScrollView, useWindowDimensions, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { openAssistant } from '@/components/ai';
import { CourseCarousel, CourseRow } from '@/components/course-card';
import { EdgeLightning } from '@/components/edge-lightning';
import { Icon, type IconName } from '@/components/icon';
import { openArticle } from '@/components/news';
import { Reveal } from '@/components/motion';
import { QuestionOfTheDay } from '@/components/question-of-day';
import { SchoolQuickActions } from '@/components/school';
import { HubHero, ShortcutRows } from '@/components/workspace/hub';
import { useWorkspace } from '@/hooks/use-workspace';
import { canUse, portalPagesFor, schoolWord, WORKSPACE_INFO } from '@/services/roles';
import { AppHeader, Screen } from '@/components/screen';
import { AppText } from '@/components/text';
import { ListRow, SectionHeader, Tile } from '@/components/ui';
import { getCourse, getTrack, QUIZ_COURSES, STATS, suggestedCourses, type Course } from '@/data/catalog';
import { getInstitution, type Institution } from '@/data/institutions';
import { useActiveSchool } from '@/hooks/use-active-school';
import { useNow } from '@/hooks/use-now';
import { useReadingTimer } from '@/hooks/use-reading-timer';
import { readNewsCache, type NewsItem } from '@/services/newsSync';
import { useStore } from '@/store/app-store';
import type { Workspace } from '@/store/types';
import { createStyles, useMotion, useTokens } from '@/theme';
import { enterAnimation, fadeIn } from '@/theme/motion';
import { categoryAccent, moduleAccent, radius, size, space, type AccentName } from '@/theme/tokens';
import { Button } from '@/ui/button';
import { Card, PromoCard } from '@/ui/card';
import { Chip } from '@/ui/chip';
import { Emblem, Monogram, type EmblemName } from '@/ui/emblems';
import { GlowMark } from '@/ui/glow-mark';
import { PressableScale } from '@/ui/pressable-scale';
import { SegmentedPills } from '@/ui/segmented-pills';
import { StatusBanner } from '@/ui/status-banner';
import { KIND_CATEGORY, KIND_LABEL, relativeDay, streak, upcoming as upcomingEvents, ymd } from '@/utils/calendar';
import { clock } from '@/utils/cbtSession';
import { openPortal } from '@/utils/portal';
import type { SavedLinks } from '@/utils/portalResolver';
import { levelText } from '@/utils/profile';
import { minutesOn, readingDays, readingTitle } from '@/utils/reading';
import { DAY_NAMES, formatTime, greeting, nextClass } from '@/utils/time';
import { CODE_PRICE_NAIRA, CODE_USES, Website } from '@/utils/website';

export default function HomeScreen() {
  const { color } = useTokens();
  const styles = useStyles();
  const level = useMotion();
  const { data } = useStore();
  const { workspace, can } = useWorkspace();
  const [picked, setSegment] = useState<'home' | 'questions'>('home');
  // The Questions segment (SchoolVault's course questions) is the Undergraduate workspace's.
  const questions = can('courses');
  const segment = questions ? picked : 'home';
  const firstName = data.profile.name.trim().split(/\s+/)[0];
  const school = getInstitution(data.profile.schoolId);
  const track = getTrack(data.profile.track);
  const incomplete = !data.profile.schoolId || !data.profile.track;

  const stage = data.profile.level ? levelText(data.profile.level) : track?.short;
  const subtitle = [school?.acronym, data.profile.department, stage].filter(Boolean).join(' · ') || WELCOME_LINE[workspace ?? 'undergraduate'];

  return (
    <Screen tab header={<AppHeader unread={incomplete} />}>
      <Reveal>
        <View style={styles.welcome}>
          <AppText variant="eyebrow" color={color.accent}>
            {greeting()}
          </AppText>
          <AppText variant="display">{firstName ? `Welcome, ${firstName}` : 'Welcome'}</AppText>
          <AppText variant="small" color={color.textMuted}>
            {subtitle}
          </AppText>
        </View>
      </Reveal>
      {questions ? (
        <SegmentedPills
          options={[
            { value: 'home', label: 'Home' },
            { value: 'questions', label: 'Questions' },
          ]}
          value={segment}
          onChange={setSegment}
          stretch
          accessibilityLabel="Show"
        />
      ) : null}
      {segment === 'home' ? (
        <Animated.View key="home" entering={fadeIn(level)} style={styles.section}>
          <Overview />
        </Animated.View>
      ) : (
        <Animated.View key="questions" entering={fadeIn(level)} style={styles.section}>
          <QuestionsTab track={data.profile.track} />
        </Animated.View>
      )}
    </Screen>
  );
}

/** The welcome line when the profile has no school or level yet. */
const WELCOME_LINE: Record<Workspace, string> = {
  applicant: "Let's get you admitted.",
  undergraduate: "Let's get you exam-ready.",
  postgraduate: 'Your research, one step at a time.',
  lecturer: 'Your teaching and research tools in one place.',
};

/** What the timetable prompt says in each workspace. */
const TIMETABLE_LINE: Record<Workspace, string> = {
  applicant: 'Plan your UTME and Post-UTME reading, with reminders before each session.',
  undergraduate: 'See your next lecture here and never miss a venue change.',
  postgraduate: 'Your classes, seminars and supervisor meetings, with reminders.',
  lecturer: 'Your lectures, office hours and venues, with reminders.',
};

/** What the School Hub prompt says when no school is picked yet. */
const SCHOOL_LINE: Record<Workspace, string> = {
  applicant: 'Find your target school, then open its admission portal, Post-UTME forms and news in one tap.',
  undergraduate: 'Find your school, then open its login, course registration, results and news in one tap.',
  postgraduate: 'Find your school, then open its postgraduate school portal, results and news in one tap.',
  lecturer: 'Find where you teach, then open its staff portal and news in one tap.',
};

function Overview() {
  const { accents, color } = useTokens();
  const styles = useStyles();
  const { data } = useStore();
  const { workspace, can } = useWorkspace();
  const courses = can('courses');
  const recent = data.recentCourses.map((id) => getCourse(id)).filter((c): c is Course => !!c);
  const continueList = recent.length ? recent : suggestedCourses(data.profile.track, 8);
  const upcoming = nextClass(data.timetable);
  // Active School Mode: the shortcuts follow the school picked in School Hub.
  const school = useActiveSchool();

  return (
    <>
      <Reveal index={1}>
        <AskBox workspace={workspace} />
      </Reveal>

      <ReadingBanner />

      <Reveal index={2}>
        <SectionHeader title="For you" />
      </Reveal>
      <Reveal index={3}>
        <ForYou school={school} workspace={workspace} />
      </Reveal>

      {courses ? (
        <Reveal index={4}>
          <Card
            variant="hero"
            onPress={() => router.navigate('/questions')}
            accessibilityLabel={`Past questions: ${STATS.courses} courses`}
            style={styles.hero}>
            <View style={styles.heroTop}>
              <View style={styles.heroText}>
                <AppText variant="eyebrow" color={accents[moduleAccent.exams].fg}>
                  Past questions
                </AppText>
                <AppText variant="title">
                  <AppText variant="title" tabular>
                    {STATS.courses}
                  </AppText>{' '}
                  courses, universities to WAEC
                </AppText>
                <AppText variant="small" color={color.textMuted}>
                  Marking schemes included
                </AppText>
              </View>
              <Emblem name="papers" accent={moduleAccent.exams} size={76} float />
            </View>
            <View style={styles.heroCta}>
              <AppText variant="label" color={color.bg}>
                Browse papers
              </AppText>
              <Icon name="arrowRight" size={16} color={color.bg} />
            </View>
          </Card>
        </Reveal>
      ) : workspace ? (
        <HubHero workspace={workspace}>
          <View style={styles.hubActions}>
            <Button label={`Open ${WORKSPACE_INFO[workspace].hub}`} icon="arrowRight" compact onPress={() => router.navigate('/questions')} />
          </View>
        </HubHero>
      ) : null}

      {courses ? (
        <>
          <Reveal index={5}>
            <SectionHeader title={recent.length ? 'Continue studying' : 'Start with these'} action="See all" onAction={() => router.navigate('/questions')} />
          </Reveal>
          <Reveal index={6}>
            <CourseCarousel courses={continueList} />
          </Reveal>
        </>
      ) : workspace ? (
        <ShortcutRows workspace={workspace} school={school} title="Jump back in" />
      ) : null}

      <Reveal index={7}>
        <SectionHeader title="Study tools" />
      </Reveal>
      <Reveal index={7}>
        <ToolGrid school={school} workspace={workspace} />
      </Reveal>

      <ComingUp />

      {school ? (
        <Reveal index={8}>
          <SchoolShortcuts school={school} saved={data.portalLinks} />
        </Reveal>
      ) : null}

      <Reveal index={8}>
        {upcoming ? (
          <Card style={styles.block}>
            <View style={styles.blockHead}>
              <AppText variant="caption" color={color.textMuted}>
                {upcoming.when === 'Now' ? 'In class now' : `Next class · ${upcoming.when}`}
              </AppText>
              <Icon name="clock" size={16} color={accents[moduleAccent.lectures].fg} />
            </View>
            <AppText variant="headline">
              {upcoming.entry.code} {upcoming.entry.title}
            </AppText>
            <AppText variant="small" color={color.textMuted} tabular>
              {DAY_NAMES[upcoming.entry.day]} · {formatTime(upcoming.entry.start)}–{formatTime(upcoming.entry.end)}
              {upcoming.entry.venue ? ` · ${upcoming.entry.venue}` : ''}
            </AppText>
          </Card>
        ) : (
          <ListRow
            icon="calendar"
            accent={moduleAccent.timetable}
            title="Add your timetable"
            subtitle={TIMETABLE_LINE[workspace ?? 'undergraduate']}
            onPress={() => router.push('/timetable')}
          />
        )}
      </Reveal>

      <Reveal index={8} style={styles.list}>
        {courses ? (
          <ListRow
            icon="free"
            accent="green"
            title="Free courses"
            subtitle={`${STATS.free} courses are free in full, so you can judge the quality first.`}
            onPress={() => router.navigate({ pathname: '/questions', params: { free: '1' } })}
          />
        ) : null}
        {!school ? (
          <ListRow
            icon="school"
            accent={moduleAccent.portal}
            title={workspace === 'applicant' ? 'My target school' : 'My school portal'}
            subtitle={SCHOOL_LINE[workspace ?? 'undergraduate']}
            onPress={() => router.navigate('/school-hub')}
          />
        ) : null}
      </Reveal>
    </>
  );
}

type Ask = { label: string; icon: IconName; prompt: string };

/** Three one-tap asks for each workspace; the undergraduate ones also show before a workspace is picked. */
const ASK_SHORTCUTS: Record<Workspace, Ask[]> = {
  applicant: [
    { label: 'Explain a topic', icon: 'lightbulb', prompt: 'Explain a topic from one of my UTME subjects step by step, at JAMB level. Ask me which subject and topic first.' },
    { label: 'Quiz me', icon: 'quiz', prompt: 'Quiz me with 5 UTME-style questions, one at a time. Ask me which subject first.' },
    { label: 'Plan my prep', icon: 'calendar', prompt: 'Plan my UTME and Post-UTME preparation week by week around my timetable and calendar.' },
  ],
  undergraduate: [
    { label: 'Explain a topic', icon: 'lightbulb', prompt: 'Explain a topic from one of my courses step by step. Ask me which one first.' },
    { label: 'Quiz me', icon: 'quiz', prompt: 'Quiz me with 5 exam-style questions on one of my courses, one at a time.' },
    { label: 'Plan my week', icon: 'calendar', prompt: 'Plan my study week around my timetable and what is coming up on my calendar.' },
  ],
  postgraduate: [
    { label: 'Sharpen my topic', icon: 'target', prompt: 'Help me sharpen my research topic into a clear problem, aim and objectives. Ask me about my field first.' },
    { label: 'Defence question', icon: 'quiz', prompt: 'Ask me one tough question a defence panel might ask about my study, then give feedback on my answer.' },
    { label: 'Plan my week', icon: 'calendar', prompt: 'Plan my research week around my timetable, my supervisor meetings and what is coming up on my calendar.' },
  ],
  lecturer: [
    { label: 'Learning outcomes', icon: 'syllabus', prompt: 'Help me write measurable learning outcomes for one of my courses. Ask me the course first.' },
    { label: 'Set questions', icon: 'paper', prompt: 'Set 5 multiple-choice questions with a marking scheme for a topic I teach. Ask me the course and topic first.' },
    { label: 'Plan my week', icon: 'calendar', prompt: 'Plan my week around my lectures, office hours, supervision and what is coming up on my calendar.' },
  ],
};

/** What the assistant says it knows, by workspace. */
const ASK_LINE: Record<Workspace, string> = {
  applicant: 'SchoolVault AI knows your subjects, target school, timetable and Study Notebook.',
  undergraduate: 'SchoolVault AI knows your courses, timetable, notes and Study Notebook.',
  postgraduate: 'SchoolVault AI knows your research tools, timetable, notes and Study Notebook.',
  lecturer: 'SchoolVault AI knows your faculty tools, timetable, notes and Study Notebook.',
};

/** The AI entry point: the glowing mark, a box that opens the chat, and three one-tap asks. */
function AskBox({ workspace }: { workspace: Workspace | null }) {
  const { accents, color } = useTokens();
  const styles = useStyles();
  const asks = ASK_SHORTCUTS[workspace ?? 'undergraduate'];
  return (
    <EdgeLightning intensity={0.35} speed={0.7} radius={radius.card}>
      <Card variant="raised" style={styles.ask}>
        <View style={styles.askHead}>
          <GlowMark size={56} />
          <View style={styles.flex}>
            <AppText variant="headline" accessibilityRole="header">
              {workspace === 'lecturer' ? 'How can I help today?' : 'How can I help you study?'}
            </AppText>
            <AppText variant="small" color={color.textMuted}>
              {ASK_LINE[workspace ?? 'undergraduate']}
            </AppText>
          </View>
        </View>
        <PressableScale highlight onPress={() => openAssistant({ screen: 'Home' })} accessibilityLabel="Ask SchoolVault AI" style={styles.askField}>
          <Icon name="sparkles" size={18} color={accents[moduleAccent.ai].fg} />
          <AppText variant="body" color={color.textFaint} numberOfLines={1} style={styles.flex}>
            Ask about a topic, a paper or your week…
          </AppText>
          <View style={styles.askSend}>
            <Icon name="arrowUp" size={18} color={color.white} />
          </View>
        </PressableScale>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.askChips}>
          {asks.map((item) => (
            <Chip key={item.label} label={item.label} icon={item.icon} accent={moduleAccent.ai} onPress={() => openAssistant({ screen: 'Home', prompt: item.prompt })} />
          ))}
        </ScrollView>
      </Card>
    </EdgeLightning>
  );
}

/** The reading session on the clock, if there is one. */
function ReadingBanner() {
  const { accents } = useTokens();
  const { active, status } = useReadingTimer({ primary: false });
  if (!active || !status) return null;
  const running = !!active.runningSince;
  // Teal while the clock runs (study), amber when paused.
  const hue: AccentName = running ? moduleAccent.study : 'amber';
  return (
    <StatusBanner
      accent={hue}
      icon="timer"
      label={`${status.kind === 'break' ? 'Break' : readingTitle(active) || 'Reading'}${status.rounds > 1 ? ` · Round ${status.round} of ${status.rounds}` : ''}`}
      detail={running ? 'On the clock' : 'Paused'}
      onPress={() => router.push('/reading')}
      trailing={
        <AppText variant="headline" color={accents[hue].fg} tabular>
          {clock(Math.ceil(status.remaining))}
        </AppText>
      }
    />
  );
}

/** "For you" callouts: the reading streak, the newest school story not yet read, and the paper pack. */
function ForYou({ school, workspace }: { school: Institution | undefined; workspace: Workspace | null }) {
  const styles = useStyles();
  const promo = workspace && workspace !== 'undergraduate' ? WORKSPACE_PROMO[workspace] : null;
  const { width } = useWindowDimensions();
  const { data } = useStore();
  const today = ymd(useNow());
  const story = useUnreadStory(school);

  const { sessions, dailyGoal } = data.reading;
  const days = streak(readingDays(sessions), today);
  const left = Math.max(0, Math.round(dailyGoal - minutesOn(sessions, today)));
  // Cards fill most of the row so the next one peeks in from the edge.
  const cardWidth = Math.min(width - space.gutter * 2 - space.xxl, 420);

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      snapToInterval={cardWidth + space.md}
      decelerationRate="fast"
      contentContainerStyle={styles.shelf}
      style={styles.bleed}>
      <PromoCard
        eyebrow="Reading"
        accent={moduleAccent.study}
        emblem="book"
        title={days > 0 ? `${days}-day reading streak` : 'Start a reading streak'}
        body={
          days === 0
            ? `Read for ${dailyGoal} minutes today, then keep it up each day.`
            : left > 0
              ? `${left} min to go for today's goal. Keep it going.`
              : "Today's goal is done. See you tomorrow."
        }
        action={left > 0 ? 'Start reading' : 'See my week'}
        onAction={() => router.push('/reading')}
        style={[styles.promo, { width: cardWidth }]}
      />
      {school && story ? (
        <PromoCard
          eyebrow={`${school.acronym || 'Campus'} news`}
          accent={moduleAccent.promos}
          emblem="board"
          title={story.title}
          body={story.date ? relativeDay(ymd(new Date(story.date)), today) : undefined}
          action="Read"
          onAction={() => openArticle(school.id, story.id)}
          style={[styles.promo, { width: cardWidth }]}
        />
      ) : null}
      {promo ? (
        <PromoCard
          eyebrow={promo.eyebrow}
          accent={WORKSPACE_INFO[workspace as Workspace].accent}
          emblem={promo.emblem}
          title={promo.title}
          body={promo.body}
          action={promo.action}
          onAction={() => router.push(promo.href)}
          style={[styles.promo, { width: cardWidth }]}
        />
      ) : (
        <PromoCard
          eyebrow="Exam pack"
          accent={moduleAccent.exams}
          emblem="key"
          title="Unlock a paper pack"
          body={`₦${CODE_PRICE_NAIRA} opens ${CODE_USES} papers, marking schemes included.`}
          action="See plans"
          onAction={() => openPortal(Website.plans, 'Unlock papers')}
          style={[styles.promo, { width: cardWidth }]}
        />
      )}
    </ScrollView>
  );
}

/** Each workspace's own "For you" card, in place of the undergraduate paper pack. */
const WORKSPACE_PROMO: Record<Exclude<Workspace, 'undergraduate'>, { eyebrow: string; emblem: EmblemName; title: string; body: string; action: string; href: Href }> = {
  applicant: {
    eyebrow: 'UTME',
    emblem: 'checklist',
    title: 'Sit a full UTME simulation',
    body: 'Use of English and three subjects: 180 questions in 2 hours, marked out of 400.',
    action: 'Start practising',
    href: '/cbt',
  },
  postgraduate: {
    eyebrow: 'Funding',
    emblem: 'award',
    title: 'Scholarships and fellowships',
    body: 'PTDF, TETFund, Chevening, Commonwealth, DAAD and research internships, with official links.',
    action: 'See what to apply for',
    href: '/pg/funding',
  },
  lecturer: {
    eyebrow: 'Promotion',
    emblem: 'document',
    title: 'Track your promotion points',
    body: 'Publications, co-authorship splits and APER scores, rank by rank to Professor.',
    action: 'Open the calculator',
    href: '/faculty/promotion',
  },
};

/** The newest story saved on the phone for this school that the student hasn't opened. Reads only what's saved. */
function useUnreadStory(school: Institution | undefined) {
  const [found, setFound] = useState<{ schoolId: string; item: NewsItem | null } | null>(null);
  useFocusEffect(
    useCallback(() => {
      if (!school) return;
      let current = true;
      readNewsCache(school.id).then((cache) => {
        if (!current) return;
        const item = cache?.items.find((i) => !cache.read.includes(i.id)) ?? null;
        setFound({ schoolId: school.id, item });
      });
      return () => {
        current = false;
      };
    }, [school]),
  );
  return school && found?.schoolId === school.id ? found.item : null;
}

type Tool = { icon: IconName; label: string; accent: AccentName; go: () => void };

/** The study tools as a three-column grid: six to start, the rest behind "Show more". */
function ToolGrid({ school, workspace }: { school: Institution | undefined; workspace: Workspace | null }) {
  const styles = useStyles();
  const level = useMotion();
  const [more, setMore] = useState(false);
  const hub = workspace && workspace !== 'undergraduate' ? WORKSPACE_INFO[workspace] : null;
  const all: (Tool | false)[] = [
    !!hub && { icon: hub.icon, label: hub.tab.label, accent: hub.accent, go: () => router.navigate('/questions') },
    (canUse(workspace, 'courses') || canUse(workspace, 'entryExams')) && { icon: 'grid', label: 'CBT', accent: moduleAccent.cbt, go: () => router.push('/cbt') },
    { icon: 'clock', label: 'Timetable', accent: moduleAccent.timetable, go: () => router.push('/timetable') },
    canUse(workspace, 'cgpa') && { icon: 'chart', label: 'CGPA', accent: 'indigo', go: () => router.push('/cgpa') },
    { icon: 'calendar', label: 'Calendar', accent: moduleAccent.deadlines, go: () => router.push('/calendar') },
    { icon: 'timer', label: 'Reading', accent: moduleAccent.study, go: () => router.push('/reading') },
    { icon: 'note', label: 'Notes', accent: 'sky', go: () => router.push('/notes') },
    { icon: 'notebook', label: 'Notebook', accent: moduleAccent.notebook, go: () => router.push('/notebook') },
    workspace === null && { icon: 'graduation', label: 'PG & research', accent: moduleAccent.research, go: () => router.push('/pg') },
    school
      ? { icon: 'map', label: 'Campus map', accent: moduleAccent.map, go: () => router.push('/campus') }
      : { icon: 'school', label: 'School Hub', accent: moduleAccent.directory, go: () => router.navigate('/school-hub') },
  ];
  const list = all.filter((tool): tool is Tool => !!tool);
  const tools = list.slice(0, 6);
  const extra = list.slice(6);
  const rows = (list: Tool[]) =>
    Array.from({ length: Math.ceil(list.length / 3) }, (_, r) => list.slice(r * 3, r * 3 + 3));

  return (
    <View style={styles.grid}>
      {rows(tools).map((row, r) => (
        <View key={r} style={styles.tiles}>
          {row.map((tool) => (
            <Tile key={tool.label} icon={tool.icon} accent={tool.accent} label={tool.label} onPress={tool.go} style={styles.tile} />
          ))}
        </View>
      ))}
      {more
        ? rows(extra).map((row, r) => (
            <Animated.View key={`more-${r}`} entering={enterAnimation(level, r)} style={styles.tiles}>
              {row.map((tool) => (
                <Tile key={tool.label} icon={tool.icon} accent={tool.accent} label={tool.label} onPress={tool.go} style={styles.tile} />
              ))}
            </Animated.View>
          ))
        : null}
      {extra.length ? (
        <Button
          label={more ? 'Show less' : 'Show more'}
          iconRight={more ? 'chevronUp' : 'chevronDown'}
          variant="secondary"
          pill
          onPress={() => setMore((v) => !v)}
        />
      ) : null}
    </View>
  );
}

/** The next things on the student's calendar. */
function ComingUp() {
  const { accents, color } = useTokens();
  const styles = useStyles();
  const { data } = useStore();
  const today = ymd(useNow());
  const next = upcomingEvents(data.calendar, today, 2);
  if (!next.length) return null;
  return (
    <Card style={styles.block}>
      <View style={styles.blockHead}>
        <AppText variant="caption" color={color.textMuted}>
          Coming up
        </AppText>
        <PressableScale onPress={() => router.push('/calendar')} hitSlop={12} accessibilityLabel="Open the calendar">
          <AppText variant="label" color={color.accent}>
            Calendar
          </AppText>
        </PressableScale>
      </View>
      {next.map((event) => (
        <PressableScale
          key={event.id}
          highlight
          onPress={() => router.push({ pathname: '/calendar', params: { date: event.date } })}
          accessibilityLabel={`${event.title}, ${relativeDay(event.date, today)}`}
          style={styles.event}>
          <View style={[styles.eventDot, { backgroundColor: accents[categoryAccent[KIND_CATEGORY[event.kind]]].fg }]} />
          <View style={styles.flex}>
            <AppText variant="bodyStrong" numberOfLines={1}>
              {event.title}
            </AppText>
            <AppText variant="small" color={color.textMuted} tabular>
              {relativeDay(event.date, today)}
              {event.time ? ` · ${formatTime(event.time)}` : ''} · {KIND_LABEL[event.kind]}
            </AppText>
          </View>
          <Icon name="chevronRight" size={16} color={color.textFaint} />
        </PressableScale>
      ))}
    </Card>
  );
}

/** The student's school portal, one tap per page, right on Home. */
function SchoolShortcuts({ school, saved }: { school: Institution; saved: SavedLinks }) {
  const { accents, color } = useTokens();
  const styles = useStyles();
  const { workspace } = useWorkspace();
  const portalPages = portalPagesFor(workspace);
  return (
    <Card style={styles.block}>
      <View style={styles.schoolBar}>
        <Monogram text={school.acronym || school.name} size={40} />
        <View style={styles.flex}>
          <AppText variant="eyebrow" color={accents[moduleAccent.portal].fg}>
            {schoolWord(workspace)}
          </AppText>
          <AppText variant="bodyStrong" numberOfLines={1}>
            {school.name}
          </AppText>
        </View>
        <PressableScale onPress={() => router.navigate('/school-hub')} hitSlop={12} accessibilityLabel="Open School Hub">
          <AppText variant="label" color={color.accent}>
            School Hub
          </AppText>
        </PressableScale>
      </View>
      <SchoolQuickActions school={school} saved={saved} accent={moduleAccent.portal} actions={portalPages} />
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

const useStyles = createStyles((_c, _scheme, { color }) => ({
  welcome: { gap: space.xs, marginTop: space.sm },
  section: { gap: space.lg },
  flex: { flex: 1 },

  ask: { gap: space.md },
  askHead: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  askField: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: size.input,
    paddingLeft: space.lg,
    paddingRight: space.xs + space.xxs,
    borderRadius: radius.input,
    backgroundColor: color.surface,
    borderWidth: 1,
    borderColor: color.borderStrong,
  },
  askSend: {
    width: 40,
    height: 40,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.primary,
  },
  askChips: { gap: space.sm },

  // The promo shelf runs edge to edge; the screen's gutter becomes its inner padding.
  bleed: { marginHorizontal: -space.gutter },
  shelf: { paddingHorizontal: space.gutter, gap: space.md },
  promo: { minHeight: 156 },

  hero: { gap: space.lg, minHeight: 188 },
  heroTop: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  heroText: { flex: 1, gap: space.xs },
  heroCta: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs + space.xxs,
    minHeight: size.buttonSmall,
    paddingHorizontal: space.lg,
    borderRadius: radius.pill,
    backgroundColor: color.text,
  },

  grid: { gap: space.md },
  tiles: { flexDirection: 'row', gap: space.md },
  tile: { flex: 1 },

  block: { gap: space.md },
  blockHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  schoolBar: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  event: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: size.touch },
  eventDot: { width: 8, height: 8, borderRadius: radius.pill },
  list: { gap: space.md },
  hubActions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
}));
