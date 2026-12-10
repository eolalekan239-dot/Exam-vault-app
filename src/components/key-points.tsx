import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, withTiming } from 'react-native-reanimated';

import { Icon } from '@/components/icon';
import { expandLayout, revealEntering } from '@/components/motion';
import { AppText } from '@/components/text';
import { Motion, Radius, Spacing } from '@/constants/theme';
import type { KeyTopic } from '@/data/catalog';
import { createStyles, useColors, useMotion } from '@/theme';
import { haptic } from '@/utils/haptics';
import { space, type as t } from '@/theme/tokens';

/**
 * Course key points: one expandable topic per syllabus heading. Opening a topic pushes the
 * topics below it down smoothly, then its points fade in one after another.
 */
export function KeyPointsList({ topics }: { topics: KeyTopic[] }) {
  const styles = useStyles();
  const level = useMotion();
  const [open, setOpen] = useState<number | null>(0);
  return (
    <Animated.View layout={expandLayout(level)} style={styles.list}>
      {topics.map((topic, i) => (
        <Topic
          key={topic.topic + i}
          topic={topic}
          index={i}
          open={open === i}
          onToggle={() => {
            haptic.select();
            setOpen(open === i ? null : i);
          }}
        />
      ))}
    </Animated.View>
  );
}

function Topic({ topic, index, open, onToggle }: { topic: KeyTopic; index: number; open: boolean; onToggle: () => void }) {
  const colors = useColors();
  const styles = useStyles();
  const level = useMotion();
  const chevron = useAnimatedStyle(() => ({
    transform: [{ rotate: withTiming(open ? '90deg' : '0deg', { duration: Motion.base }) }],
  }));
  return (
    <Animated.View layout={expandLayout(level)} style={[styles.topic, open && styles.topicOpen]}>
      <Pressable
        onPress={onToggle}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`${topic.topic}, ${topic.points.length} key points`}
        style={styles.head}>
        <View style={styles.number}>
          <AppText variant="smallStrong" color={colors.accent}>
            {index + 1}
          </AppText>
        </View>
        <View style={styles.headText}>
          <AppText variant="bodyStrong">{topic.topic}</AppText>
          <AppText variant="small">{topic.points.length} key points</AppText>
        </View>
        <Animated.View style={chevron}>
          <Icon name="chevronRight" size={16} color={colors.textSecondary} />
        </Animated.View>
      </Pressable>
      {open ? (
        <View style={styles.points}>
          {topic.points.map((p, i) => (
            <Animated.View key={i} entering={revealEntering(level, i + 1)} style={styles.point}>
              <View style={styles.bullet} />
              <View style={styles.pointText}>
                <AppText variant="body">
                  {p.n ? <AppText variant="bodyStrong" color={colors.accent}>{`${p.n}: `}</AppText> : null}
                  {p.t}
                </AppText>
                {p.f?.map((f, j) => (
                  <View key={j} style={styles.formula}>
                    <AppText variant="mono">{f}</AppText>
                  </View>
                ))}
                {p.x?.map((note, j) => (
                  <AppText key={j} variant="small" style={styles.note}>
                    {note}
                  </AppText>
                ))}
              </View>
            </Animated.View>
          ))}
        </View>
      ) : null}
    </Animated.View>
  );
}

const BULLET = 5;

const useStyles = createStyles((c) => ({
  list: { gap: Spacing.sm },
  topic: {
    backgroundColor: c.surface,
    borderRadius: Radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
    overflow: 'hidden',
  },
  topicOpen: { borderColor: c.borderStrong },
  head: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md, padding: Spacing.md },
  number: {
    width: 30,
    height: 30,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.accentSoft,
  },
  headText: { flex: 1, gap: space.xxs },
  points: { paddingHorizontal: Spacing.md, paddingBottom: Spacing.md, gap: Spacing.md },
  point: { flexDirection: 'row', gap: Spacing.sm },
  bullet: { width: BULLET, height: BULLET, borderRadius: BULLET / 2, backgroundColor: c.accentFill, marginTop: (t.body.lineHeight - BULLET) / 2 },
  pointText: { flex: 1, gap: space.sm },
  formula: {
    alignSelf: 'flex-start',
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: 8,
    backgroundColor: c.surfaceRaised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.borderStrong,
  },
  note: { fontStyle: 'italic' },
}));
