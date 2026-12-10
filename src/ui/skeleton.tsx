import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useState } from 'react';
import { StyleSheet, View, type DimensionValue, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { cancelAnimation, useAnimatedStyle, useSharedValue } from 'react-native-reanimated';

import { useMotion } from '@/theme';
import { loop, timing } from '@/theme/motion';
import { alpha, color, radius, space } from '@/theme/tokens';

/**
 * A soft light band that sweeps across its parent every 1.2 s (the `shimmer` preset). Place it
 * inside a view with `overflow: 'hidden'`. Off when motion is reduced or lite: the shape alone
 * says "loading" then.
 */
export function Shimmer({ strength = 0.08 }: { strength?: number }) {
  const level = useMotion();
  const [width, setWidth] = useState(0);
  const progress = useSharedValue(0);
  const on = level === 'full' && width > 0;

  useEffect(() => {
    if (!on) return;
    progress.set(0);
    progress.set(loop(timing.shimmer));
    return () => cancelAnimation(progress);
  }, [on, progress]);

  const band = useAnimatedStyle(() => ({ transform: [{ translateX: (progress.get() * 2 - 1) * width }] }));

  if (level !== 'full') return null;
  return (
    <View pointerEvents="none" style={styles.clip} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      {on ? (
        <Animated.View style={[styles.band, { width }, band]}>
          <LinearGradient
            colors={[alpha(color.white, 0), alpha(color.white, strength), alpha(color.white, 0)]}
            start={{ x: 0, y: 0.5 }}
            end={{ x: 1, y: 0.5 }}
            style={StyleSheet.absoluteFill}
          />
        </Animated.View>
      ) : null}
    </View>
  );
}

/** A placeholder block in the shape of the content that is loading. */
export function Skeleton({
  width = '100%',
  height = 14,
  round,
  style,
}: {
  width?: DimensionValue;
  height?: number;
  /** Corner radius; defaults to a pill for short bars. */
  round?: number;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View
      aria-hidden
      style={[styles.block, { width, height, borderRadius: round ?? Math.min(height / 2, radius.sm) }, style]}>
      <Shimmer />
    </View>
  );
}

/** A list row placeholder: avatar or icon, a title line and a shorter line. */
export function SkeletonRow({ avatar = true, lines = 2 }: { avatar?: boolean; lines?: number }) {
  return (
    <View style={styles.row}>
      {avatar ? <Skeleton width={44} height={44} round={22} /> : null}
      <View style={styles.lines}>
        <Skeleton width="62%" height={14} />
        {lines > 1 ? <Skeleton width="38%" height={12} /> : null}
      </View>
    </View>
  );
}

/** A card placeholder: optional media area, then text lines. */
export function SkeletonCard({ media, lines = 3 }: { media?: boolean; lines?: number }) {
  return (
    <View style={styles.card} accessibilityLabel="Loading" accessibilityRole="progressbar">
      {media ? <Skeleton height={140} round={radius.sm} /> : null}
      <Skeleton width="70%" height={16} />
      {Array.from({ length: Math.max(0, lines - 1) }, (_, i) => (
        <Skeleton key={i} width={i === lines - 2 ? '45%' : '92%'} height={12} />
      ))}
    </View>
  );
}

/** A screenful of loading rows or cards, announced once to screen readers. */
export function SkeletonList({ count = 5, variant = 'row' }: { count?: number; variant?: 'row' | 'card' | 'media' }) {
  return (
    <View style={styles.list} accessible accessibilityLabel="Loading" accessibilityRole="progressbar">
      {Array.from({ length: count }, (_, i) =>
        variant === 'row' ? <SkeletonRow key={i} /> : <SkeletonCard key={i} media={variant === 'media'} />,
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  clip: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, overflow: 'hidden' },
  band: { position: 'absolute', top: 0, bottom: 0, left: 0 },
  block: { backgroundColor: alpha(color.white, 0.06), overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.sm },
  lines: { flex: 1, gap: space.sm },
  card: {
    gap: space.md,
    padding: space.lg,
    borderRadius: radius.card,
    backgroundColor: color.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: color.border,
  },
  list: { gap: space.md },
});
