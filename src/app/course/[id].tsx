import { LinearGradient } from 'expo-linear-gradient';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AskAiInline } from '@/components/ai';
import { ExamvaultCourseSection } from '@/components/examvault-sync';
import { Icon } from '@/components/icon';
import { KeyPointsList } from '@/components/key-points';
import { AmbientRipples, Reveal, usePop } from '@/components/motion';
import { Screen, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { Badge, EmptyState, GhostButton, PrimaryButton, IconButton, ListRow, Tile } from '@/components/ui';
import { Motion, Radius, Spacing } from '@/constants/theme';
import { getCourse, getKeyPoints, getTrack, levelLabel, semesterLabel } from '@/data/catalog';
import { useStore } from '@/store/app-store';
import { openPortal } from '@/utils/portal';
import { CODE_PRICE_NAIRA, CODE_USES, PARTNER_HIDDEN_NOTE, SHOW_PARTNER_WEBSITE, Website } from '@/utils/website';
import { createStyles, SchemeProvider, useColors, useGradients } from '@/theme';
import { size, space } from '@/theme/tokens';

type Section = 'syllabus' | 'questions' | 'solutions';

export default function CourseScreen() {
  const colors = useColors();
  const styles = useStyles();
  const { id } = useLocalSearchParams<{ id: string }>();
  const course = getCourse(id);
  const { data, dispatch } = useStore();
  const insets = useSafeAreaInsets();
  const [section, setSection] = useState<Section>(course?.topics ? 'syllabus' : 'questions');
  const bookmark = usePop();

  useEffect(() => {
    if (course) dispatch({ type: 'visit', courseId: course.id });
  }, [course, dispatch]);

  if (!course) {
    return (
      <Screen header={<StackHeader title="Course" />}>
        <EmptyState icon="questions" title="Course not found" body="It may have been renamed on SchoolVault." />
      </Screen>
    );
  }

  const track = getTrack(course.track);
  const topics = getKeyPoints(course.id);
  const saved = data.savedCourses.includes(course.id);
  const stat = data.quiz[course.id];
  const meta = [course.department, levelLabel(course.level), semesterLabel(course.semester)].filter(Boolean).join(' · ');
  const openOnSite = () => openPortal(Website.course(course.slug), course.code);
  const schemes = SHOW_PARTNER_WEBSITE ? course.papers.filter((p) => p.scheme) : [];

  return (
    <View style={styles.flex}>
      <Screen
        header={
          <StackHeader
            title={course.code}
            subtitle={track?.short}
            ai={{ kind: 'course', id: course.id }}
            right={
              <Animated.View style={bookmark.style}>
                <IconButton
                  icon={saved ? 'bookmarkFill' : 'bookmark'}
                  label={saved ? 'Remove from My Vault' : 'Save to My Vault'}
                  color={saved ? colors.accent : colors.text}
                  size={38}
                  onPress={() => {
                    bookmark.pop();
                    dispatch({ type: 'toggleSaved', courseId: course.id });
                  }}
                />
              </Animated.View>
            }
          />
        }
        contentStyle={{ paddingBottom: size.dockClearance + insets.bottom }}>
        <Reveal>
          {/* Brand card: navy in light and dark mode */}
          <SchemeProvider scheme="dark">
            <CourseHero
              title={course.title}
              meta={meta}
              detail={`${course.faculty} · ${track?.curriculum}`}
              free={!!course.free}
              best={stat ? `Best ${stat.best}/${stat.total}` : null}
            />
          </SchemeProvider>
        </Reveal>

        <Reveal index={1} style={styles.tiles}>
          <Tile icon="syllabus" label="Syllabus" selected={section === 'syllabus'} onPress={() => setSection('syllabus')} />
          <Tile icon="paper" label="Questions" selected={section === 'questions'} onPress={() => setSection('questions')} />
          <Tile icon="solutions" label="Solutions" selected={section === 'solutions'} onPress={() => setSection('solutions')} />
        </Reveal>

        <Animated.View key={section} entering={FadeIn.duration(Motion.base)} style={styles.section}>
          {section === 'syllabus' ? (
            topics.length ? (
              <>
                <AppText variant="small">
                  Key points from the {track?.curriculum ?? 'official'} syllabus. Free for everyone.
                </AppText>
                <KeyPointsList topics={topics} />
                <ExamvaultCourseSection courseCode={course.code} part="keyPoints" />
                <AskAiInline label="Study this course with SchoolVault AI" focus={{ kind: 'course', id: course.id }} />
              </>
            ) : (
              <>
                <EmptyState
                  icon="syllabus"
                  title="Key points coming soon"
                  body="SchoolVault hasn't published key points for this course yet."
                  action={SHOW_PARTNER_WEBSITE ? 'Open course on SchoolVault' : undefined}
                  onAction={openOnSite}
                />
                <ExamvaultCourseSection courseCode={course.code} part="keyPoints" />
              </>
            )
          ) : null}

          {section === 'questions' ? (
            <>
              <AppText variant="small">
                {!SHOW_PARTNER_WEBSITE
                  ? PARTNER_HIDDEN_NOTE
                  : course.free
                    ? 'This course is free: open any paper with a free SchoolVault account.'
                    : `Papers open in SchoolVault's secure reader. ₦${CODE_PRICE_NAIRA} opens ${CODE_USES} papers.`}
              </AppText>
              {!SHOW_PARTNER_WEBSITE ? null : course.papers.length ? (
                course.papers.map((paper, i) => (
                  <Reveal key={paper.label} index={i}>
                    <ListRow
                      icon="paper"
                      title={capitalise(paper.label)}
                      subtitle={paper.scheme ? 'Question paper and marking scheme' : 'Question paper'}
                      onPress={openOnSite}
                      right={<Icon name={course.free ? 'lockOpen' : 'lock'} size={16} color={course.free ? colors.success : colors.accent} />}
                    />
                  </Reveal>
                ))
              ) : (
                <EmptyState
                  icon="paper"
                  title="No papers yet"
                  body="SchoolVault adds papers as they are uploaded. Check the course page for the latest."
                  action="Open course on SchoolVault"
                  onAction={openOnSite}
                />
              )}
              <ExamvaultCourseSection courseCode={course.code} part="questions" />
            </>
          ) : null}

          {section === 'solutions' ? (
            <>
              {SHOW_PARTNER_WEBSITE ? (
                <AppText variant="small">
                  Every SchoolVault paper comes with a worked marking scheme, checked before it is published.
                </AppText>
              ) : null}
              {schemes.map((paper, i) => (
                <Reveal key={paper.label} index={i}>
                  <ListRow
                    icon="solutions"
                    title={`${capitalise(paper.label)} marking scheme`}
                    subtitle="Step-by-step worked solutions"
                    onPress={openOnSite}
                    right={<Icon name={course.free ? 'lockOpen' : 'lock'} size={16} color={course.free ? colors.success : colors.accent} />}
                  />
                </Reveal>
              ))}
              {course.quiz ? (
                <ListRow
                  icon="quiz"
                  title="Worked solutions in Quiz Mode"
                  subtitle={`${course.quiz} practice questions, each with its full working.`}
                  onPress={() => router.push({ pathname: '/quiz/[id]', params: { id: course.id } })}
                />
              ) : null}
              {!schemes.length && !course.quiz ? (
                <EmptyState
                  icon="solutions"
                  title="No solutions yet"
                  action={SHOW_PARTNER_WEBSITE ? 'Open course on SchoolVault' : undefined}
                  onAction={openOnSite}
                />
              ) : null}
            </>
          ) : null}
        </Animated.View>
      </Screen>

      {course.quiz || SHOW_PARTNER_WEBSITE ? (
        <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, Spacing.lg) }]}>
          {course.quiz ? (
            <PrimaryButton
              label={`Start Quiz Mode · ${course.quiz} questions`}
              icon="quiz"
              onPress={() => router.push({ pathname: '/quiz/[id]', params: { id: course.id } })}
            />
          ) : (
            <GhostButton label="Open course on SchoolVault" icon="globe" onPress={openOnSite} />
          )}
        </View>
      ) : null}
    </View>
  );
}

/** Rendered inside a dark SchemeProvider, so its styles and gradient are the dark ones. */
function CourseHero({ title, meta, detail, free, best }: { title: string; meta: string; detail: string; free: boolean; best: string | null }) {
  const gradients = useGradients();
  const styles = useStyles();
  return (
    <View style={styles.hero}>
      <LinearGradient colors={gradients.hero} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
      <AmbientRipples size={240} />
      <View style={styles.badges}>
        {SHOW_PARTNER_WEBSITE ? free ? <Badge label="Free course" tone="success" /> : <Badge label="Key points free" /> : null}
        {best ? <Badge label={best} tone="muted" /> : null}
      </View>
      <AppText variant="title">{title}</AppText>
      <AppText variant="small">{meta}</AppText>
      <AppText variant="small" style={styles.heroMuted}>
        {detail}
      </AppText>
    </View>
  );
}

function capitalise(text: string) {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const useStyles = createStyles((c) => ({
  heroMuted: { opacity: 0.7 },
  flex: { flex: 1, backgroundColor: c.background },
  hero: {
    borderRadius: Radius.xl,
    padding: Spacing.lg,
    gap: space.sm,
    overflow: 'hidden',
    // The gradient is partly see-through: the navy page colour under it keeps the card navy
    // on a light page too (it is always drawn with the dark styles).
    backgroundColor: c.background,
  },
  badges: { flexDirection: 'row', gap: Spacing.sm, marginBottom: space.xs },
  tiles: { flexDirection: 'row', gap: Spacing.md },
  section: { gap: Spacing.md },
  footer: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.md,
    backgroundColor: c.bar,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: c.border,
  },
}));
