/**
 * Animated pieces used across the app.
 *
 * Content arrives the way a clean dashboard loads: sections fade up into place one after
 * another, top to bottom (`Reveal`), and expanding sections push what is below them down
 * smoothly (`expandLayout`). Every animation is 150–300 ms, apart from slow ambient loops.
 *
 * Motion adapts to the phone (see `useMotion`):
 * - full: everything below.
 * - lite (low-memory phones, or chosen in Settings): short fades, no looping or touch ripples.
 * - reduced (the phone's Reduce Motion setting): fades only, nothing moves.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { Platform, StyleSheet, View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  Easing,
  FadeIn,
  FadeInDown,
  FadeInRight,
  FadeOutLeft,
  interpolate,
  LinearTransition,
  useAnimatedProps,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle } from 'react-native-svg';

import { PressableScale } from '@/components/pressable-scale';
import { Motion } from '@/constants/theme';
import { createStyles, useColors, useMotion, type MotionLevel } from '@/theme';
import { haptic } from '@/utils/haptics';

/** Ease-out cubic as a bezier curve, so web layout animations can use it as CSS too. */
const EASE_OUT = Easing.bezier(0.215, 0.61, 0.355, 1);

/** The entering animation for the n-th item of a screen, for the current motion level. */
export function revealEntering(level: MotionLevel, index = 0) {
  if (level === 'reduced') return FadeIn.duration(Motion.fast);
  if (level === 'lite') return FadeIn.duration(Motion.base).delay(Math.min(index, 4) * 30);
  const rise = FadeInDown.duration(Motion.slow).delay(Math.min(index, 8) * Motion.stagger).easing(EASE_OUT);
  // On web, custom start values turn into a custom keyframe that Reanimated pins with absolute
  // positioning when it ends, so the web keeps the built-in 25px rise.
  return Platform.OS === 'web' ? rise : rise.withInitialValues({ opacity: 0, transform: [{ translateY: 14 }] });
}

/** Moving on to the next step (quiz question, onboarding page): it slides in from the right. */
export function stepEntering(level: MotionLevel) {
  if (level === 'full') return FadeInRight.duration(Motion.slow).easing(EASE_OUT);
  return FadeIn.duration(level === 'lite' ? Motion.base : Motion.fast);
}

/** The step being left slides out to the left; lighter levels simply swap it. */
export function stepExiting(level: MotionLevel) {
  return level === 'full' ? FadeOutLeft.duration(Motion.fast) : undefined;
}

/** Layout animation for items that move when something above them opens or closes. */
export function expandLayout(level: MotionLevel) {
  return level === 'full' ? LinearTransition.duration(Motion.base).easing(EASE_OUT) : undefined;
}

/** How far `Reveal` rises into place, at full motion. */
const REVEAL_RISE = 14;

/**
 * Fades an item up into place, staggered by its index (top to bottom).
 *
 * A plain animated style, not a Reanimated entering animation. An entering animation can leave a
 * view where it started when something above it changes height while it plays (on Android, Home's
 * school card stayed over the "Show more" button with a gap under it). A style only offsets the
 * view from wherever the layout puts it, so it always follows the layout.
 */
export function Reveal({ index = 0, children, style }: { index?: number; children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const level = useMotion();
  // Fixed when the item arrives: it plays once, the same way `revealEntering` did.
  const [plan] = useState(() =>
    level === 'reduced'
      ? { delay: 0, duration: Motion.fast, rise: 0 }
      : level === 'lite'
        ? { delay: Math.min(index, 4) * 30, duration: Motion.base, rise: 0 }
        : { delay: Math.min(index, 8) * Motion.stagger, duration: Motion.slow, rise: REVEAL_RISE },
  );
  const progress = useSharedValue(0);
  useEffect(() => {
    progress.set(withDelay(plan.delay, withTiming(1, { duration: plan.duration, easing: EASE_OUT })));
  }, [plan, progress]);
  const shown = useAnimatedStyle(() => ({
    opacity: progress.get(),
    transform: [{ translateY: plan.rise * (1 - progress.get()) }],
  }));
  return <Animated.View style={[style, shown]}>{children}</Animated.View>;
}

/**
 * Fades in once when it arrives, without moving: a section swapped for another (Home and
 * Questions). A style rather than an entering animation, for the same reason as `Reveal`.
 */
export function FadeInView({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const level = useMotion();
  const [duration] = useState(() => (level === 'reduced' ? Motion.fast : Motion.base));
  const progress = useSharedValue(0);
  useEffect(() => {
    progress.set(withTiming(1, { duration }));
  }, [duration, progress]);
  const shown = useAnimatedStyle(() => ({ opacity: progress.get() }));
  return <Animated.View style={[style, shown]}>{children}</Animated.View>;
}

/** Accent progress bar that eases to its new value. */
export function ProgressBar({
  value,
  height = 6,
  style,
  color,
}: {
  value: number;
  height?: number;
  style?: StyleProp<ViewStyle>;
  color?: string;
}) {
  const styles = useStyles();
  const [width, setWidth] = useState(0);
  const progress = useSharedValue(0);
  useEffect(() => {
    progress.set(withTiming(Math.max(0, Math.min(1, value)), { duration: Motion.slow, easing: Easing.out(Easing.cubic) }));
  }, [value, progress]);
  const fill = useAnimatedStyle(() => ({ width: progress.get() * width }));
  return (
    <View
      onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}
      style={[styles.track, { height, borderRadius: height / 2 }, style]}
      accessibilityRole="progressbar"
      accessibilityValue={{ min: 0, max: 100, now: Math.round(value * 100) }}>
      <Animated.View style={[styles.fill, { borderRadius: height / 2 }, color ? { backgroundColor: color } : null, fill]} />
    </View>
  );
}

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

/** Circular score ring that fills when it appears. */
export function ScoreRing({
  value,
  size = 132,
  stroke = 10,
  children,
}: {
  value: number;
  size?: number;
  stroke?: number;
  children?: ReactNode;
}) {
  const colors = useColors();
  const level = useMotion();
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const progress = useSharedValue(0);
  useEffect(() => {
    const target = Math.max(0, Math.min(1, value));
    const duration = level === 'full' ? 700 : Motion.slow;
    progress.set(withDelay(120, withTiming(target, { duration, easing: Easing.out(Easing.cubic) })));
  }, [value, progress, level]);
  const animatedProps = useAnimatedProps(() => ({ strokeDashoffset: circumference * (1 - progress.get()) }));
  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width={size} height={size} style={StyleSheet.absoluteFill}>
        <Circle cx={size / 2} cy={size / 2} r={radius} stroke={colors.surfaceRaised} strokeWidth={stroke} fill="none" />
        <AnimatedCircle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          stroke={colors.accentFill}
          strokeWidth={stroke}
          fill="none"
          strokeLinecap="round"
          strokeDasharray={`${circumference} ${circumference}`}
          animatedProps={animatedProps}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </Svg>
      {children}
    </View>
  );
}

/**
 * Slow concentric rings, like the ripples on the mockup's hero card.
 * Lite and reduced motion show the rings standing still.
 */
export function AmbientRipples({ color, size = 220, centered }: { color?: string; size?: number; centered?: boolean }) {
  const colors = useColors();
  const styles = useStyles();
  const level = useMotion();
  const ring = color ?? colors.accentLight;
  return (
    <View
      pointerEvents="none"
      style={[styles.ripples, centered && styles.ripplesCentered, { width: size, height: size, marginLeft: -size / 2, marginTop: -size / 2 }]}>
      {level === 'full'
        ? [0, 1, 2].map((i) => <Ring key={i} delay={i * 1100} color={ring} size={size} />)
        : [0.45, 0.75].map((scale) => (
            <View
              key={scale}
              style={[
                StyleSheet.absoluteFill,
                styles.ring,
                { borderRadius: size / 2, borderColor: ring, opacity: 0.16, transform: [{ scale }, { scaleY: 0.55 }] },
              ]}
            />
          ))}
    </View>
  );
}

function Ring({ delay, color, size }: { delay: number; color: string; size: number }) {
  const styles = useStyles();
  const t = useSharedValue(0);
  useEffect(() => {
    t.set(withDelay(delay, withRepeat(withTiming(1, { duration: 3300, easing: Easing.out(Easing.quad) }), -1, false)));
  }, [delay, t]);
  const style = useAnimatedStyle(() => ({
    opacity: interpolate(t.get(), [0, 0.15, 1], [0, 0.32, 0]),
    transform: [{ scale: interpolate(t.get(), [0, 1], [0.25, 1]) }, { scaleY: 0.55 }],
  }));
  return <Animated.View style={[StyleSheet.absoluteFill, styles.ring, { borderRadius: size / 2, borderColor: color }, style]} />;
}

/**
 * Card that shows a soft accent ripple where it is touched, on top of the press-scale effect.
 * The ripple is skipped on lite and reduced motion.
 */
export function TouchRippleCard({
  children,
  onPress,
  style,
  accessibilityLabel,
}: {
  children: ReactNode;
  onPress: () => void;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel: string;
}) {
  const styles = useStyles();
  const level = useMotion();
  const [origin, setOrigin] = useState({ x: 0, y: 0 });
  const ripple = useSharedValue(0);
  const rippleStyle = useAnimatedStyle(() => ({
    opacity: interpolate(ripple.get(), [0, 0.2, 1], [0, 0.42, 0]),
    transform: [{ scale: interpolate(ripple.get(), [0, 1], [0.1, 1]) }],
  }));
  const SIZE = 280;
  return (
    <PressableScale
      accessibilityLabel={accessibilityLabel}
      scaleTo={0.98}
      onPressIn={(e) => {
        if (level !== 'full') return;
        setOrigin({ x: e.nativeEvent.locationX, y: e.nativeEvent.locationY });
        ripple.set(0);
        ripple.set(withTiming(1, { duration: 520, easing: Easing.out(Easing.quad) }));
      }}
      onPress={() => {
        haptic.tap();
        onPress();
      }}
      style={[styles.touchCard, style]}>
      {children}
      {level === 'full' ? (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.touchRipple,
            { width: SIZE, height: SIZE, borderRadius: SIZE / 2, left: origin.x - SIZE / 2, top: origin.y - SIZE / 2 },
            rippleStyle,
          ]}
        />
      ) : null}
    </PressableScale>
  );
}

/** A quick "pop" for toggles such as like and bookmark. */
export function usePop() {
  const scale = useSharedValue(1);
  const style = useAnimatedStyle(() => ({ transform: [{ scale: scale.get() }] }));
  const pop = () => {
    scale.set(withSequence(withTiming(1.28, { duration: 110 }), withSpring(1, Motion.spring)));
  };
  return { style, pop };
}

/** Short horizontal shake for a wrong answer. */
export function useShake() {
  const x = useSharedValue(0);
  const style = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }] }));
  const shake = () => {
    x.set(
      withSequence(
        withTiming(-7, { duration: 50 }),
        withTiming(7, { duration: 50 }),
        withTiming(-4, { duration: 50 }),
        withTiming(0, { duration: 50 }),
      ),
    );
  };
  return { style, shake };
}

const useStyles = createStyles((c) => ({
  track: { backgroundColor: c.surfaceRaised, overflow: 'hidden', width: '100%' },
  fill: { height: '100%', backgroundColor: c.accentFill },
  ripples: { position: 'absolute', left: '72%', top: '40%' },
  ripplesCentered: { left: '50%', top: '50%' },
  ring: { borderWidth: 1.5 },
  touchCard: { overflow: 'hidden' },
  touchRipple: { position: 'absolute', backgroundColor: c.accentLight },
}));
