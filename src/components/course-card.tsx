import { router } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Extrapolation,
  interpolate,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
  type SharedValue,
} from 'react-native-reanimated';

import { Icon } from '@/components/icon';
import { AmbientRipples } from '@/components/motion';
import { PressableScale } from '@/components/pressable-scale';
import { AppText } from '@/components/text';
import { Badge } from '@/components/ui';
import { Radius, Spacing } from '@/constants/theme';
import { getTrack, levelLabel, type Course } from '@/data/catalog';
import { useStore } from '@/store/app-store';
import { haptic } from '@/utils/haptics';
import { createStyles, useColors, useGradients } from '@/theme';
import { space, type as t } from '@/theme/tokens';

const CARD_W = 232;
const GAP = 12;
const INTERVAL = CARD_W + GAP;

export function openCourse(course: Course) {
  router.push({ pathname: '/course/[id]', params: { id: course.id } });
}

/** Horizontal course cards that snap and gently scale as they reach the front. */
export function CourseCarousel({ courses }: { courses: Course[] }) {
  const styles = useStyles();
  const x = useSharedValue(0);
  const onScroll = useAnimatedScrollHandler((e) => {
    x.set(e.contentOffset.x);
  });
  return (
    <Animated.ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      onScroll={onScroll}
      scrollEventThrottle={16}
      snapToInterval={INTERVAL}
      decelerationRate="fast"
      contentContainerStyle={styles.carousel}
      style={styles.carouselOuter}>
      {courses.map((course, index) => (
        <CarouselCard key={course.id} course={course} index={index} x={x} />
      ))}
    </Animated.ScrollView>
  );
}

function CarouselCard({ course, index, x }: { course: Course; index: number; x: SharedValue<number> }) {
  const colors = useColors();
  const gradients = useGradients();
  const styles = useStyles();
  const { data } = useStore();
  const done = (data.quiz[course.id]?.attempts ?? 0) > 0;
  const style = useAnimatedStyle(() => ({
    transform: [
      {
        scale: interpolate(
          x.get(),
          [(index - 1) * INTERVAL, index * INTERVAL, (index + 1) * INTERVAL],
          [0.95, 1, 0.95],
          Extrapolation.CLAMP,
        ),
      },
    ],
  }));
  return (
    <Animated.View style={style}>
      <PressableScale
        onPress={() => {
          haptic.tap();
          openCourse(course);
        }}
        accessibilityLabel={`${course.code} ${course.title}`}
        style={styles.card}>
        <LinearGradient colors={gradients.card} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
        <AmbientRipples size={200} color={colors.textSecondary} />
        <View style={styles.cardTop}>
          <AppText variant="bodyStrong" numberOfLines={2} style={styles.cardTitle}>
            {course.title.toUpperCase()}
          </AppText>
          <Icon name="chevronRight" size={16} color={colors.textSecondary} />
        </View>
        <View style={styles.cardBottom}>
          <View style={{ flex: 1 }}>
            <AppText variant="caption">{course.code}</AppText>
            <AppText variant="small" numberOfLines={1}>
              {course.department}
            </AppText>
          </View>
          <View style={[styles.check, done && styles.checkDone]}>
            <Icon name="check" size={13} color={done ? colors.onAccent : colors.textMuted} />
          </View>
        </View>
      </PressableScale>
    </Animated.View>
  );
}

/** A course in a list: code stamp, title, where it sits, and what is available. */
export function CourseRow({ course }: { course: Course }) {
  const colors = useColors();
  const styles = useStyles();
  const track = getTrack(course.track);
  return (
    <PressableScale
      onPress={() => {
        haptic.tap();
        openCourse(course);
      }}
      accessibilityLabel={`${course.code} ${course.title}`}
      style={styles.row}>
      <View style={styles.stamp}>
        <AppText variant="caption" style={styles.stampText} numberOfLines={2}>
          {course.code}
        </AppText>
      </View>
      <View style={styles.rowText}>
        <AppText variant="bodyStrong" numberOfLines={1}>
          {course.title}
        </AppText>
        <AppText variant="small" numberOfLines={1}>
          {track?.short} · {levelLabel(course.level)} · {course.department}
        </AppText>
        <View style={styles.badges}>
          {course.free ? <Badge label="Free" tone="success" /> : null}
          {course.topics ? <Badge label="Key points" tone="muted" /> : null}
          {course.quiz ? <Badge label="Quiz" tone="muted" /> : null}
          {course.papers.length ? <Badge label={`${course.papers.length} papers`} tone="muted" /> : null}
        </View>
      </View>
      <Icon name="chevronRight" size={16} color={colors.textMuted} />
    </PressableScale>
  );
}

const useStyles = createStyles((c) => ({
  carouselOuter: { marginHorizontal: -Spacing.lg },
  carousel: { paddingHorizontal: Spacing.lg, gap: GAP },
  card: {
    width: CARD_W,
    height: 132,
    borderRadius: Radius.lg,
    padding: Spacing.lg,
    justifyContent: 'space-between',
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.borderStrong,
  },
  cardTop: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.sm },
  cardTitle: { flex: 1, letterSpacing: 0.4 },
  cardBottom: { flexDirection: 'row', alignItems: 'flex-end', gap: Spacing.sm },
  check: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.surfaceRaised,
    borderWidth: 1,
    borderColor: c.borderStrong,
  },
  checkDone: { backgroundColor: c.accentFill, borderColor: c.accentFill },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    padding: Spacing.md,
    backgroundColor: c.surface,
    borderRadius: Radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
  },
  stamp: {
    width: 64,
    minHeight: 48,
    borderRadius: Radius.sm,
    borderWidth: 1,
    borderColor: c.accentFill,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: space.xs,
  },
  stampText: { textAlign: 'center', fontSize: t.micro.fontSize, lineHeight: t.micro.lineHeight, letterSpacing: 0.6 },
  rowText: { flex: 1, gap: space.xxs },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: space.xxs },
}));
