/**
 * Motion presets. Every animation in the app picks one of these, so the whole app moves the
 * same way. They run on the UI thread (Reanimated worklets).
 *
 * Reduced motion (the phone's setting, read through `useMotion()`): entrances become plain
 * fades and springs become 150 ms timings. `lite` (low-memory phones) keeps the presets but
 * drops loops and scroll-linked effects.
 */
import {
  FadeIn,
  FadeInDown,
  FadeOut,
  SlideInDown,
  SlideOutDown,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
  Easing,
  type WithSpringConfig,
} from 'react-native-reanimated';

import type { MotionLevel } from '@/theme';
import { duration, floatRange, glowRange, pressScale, spring } from '@/theme/tokens';

export const springs = spring satisfies Record<string, WithSpringConfig>;

export const PRESS_SCALE = pressScale;

export const timing = duration;

export { glowRange };

/** Spring to `value`, or a 150 ms timing when motion is reduced. Worklet-safe. */
export function springTo(value: number, preset: keyof typeof springs, reduced: boolean) {
  'worklet';
  return reduced ? withTiming(value, { duration: timing.reduced }) : withSpring(value, springs[preset]);
}

/** List and card entrance: fade in and rise, staggered for the first eight items. */
export function enterAnimation(level: MotionLevel, index = 0) {
  if (level === 'reduced') return FadeIn.duration(timing.reduced);
  const delay = Math.min(index, timing.staggerCap) * timing.stagger;
  return FadeInDown.duration(timing.enter).delay(delay);
}

/** A plain fade, for overlays and swaps. */
export function fadeIn(level: MotionLevel) {
  return FadeIn.duration(level === 'reduced' ? timing.reduced : timing.base);
}

export function fadeOut(level: MotionLevel) {
  return FadeOut.duration(level === 'reduced' ? timing.reduced : timing.fast);
}

/** The glow's breathing loop between `glowRange.min` and `glowRange.max`. Worklet-safe. */
/**
 * A panel floating over a full-screen view (the map's place window) rises from the bottom edge on
 * a gentle spring, and drops back down when it closes. With reduced motion it only fades.
 */
export function panelIn(level: MotionLevel) {
  if (level === 'reduced') return FadeIn.duration(timing.reduced);
  return SlideInDown.springify().damping(springs.sheet.damping).stiffness(springs.sheet.stiffness).mass(springs.sheet.mass);
}

export function panelOut(level: MotionLevel) {
  if (level === 'reduced') return FadeOut.duration(timing.reduced);
  return SlideOutDown.duration(timing.base);
}

export function breathe(min: number = glowRange.min, max: number = glowRange.max, period: number = timing.glow) {
  'worklet';
  const half = { duration: period / 2, easing: Easing.inOut(Easing.sin) };
  return withRepeat(withSequence(withTiming(max, half), withTiming(min, half)), -1, false);
}

/** A 0 → 1 linear loop, for shimmers and sweeps. Worklet-safe. */
export function loop(duration: number = timing.shimmer) {
  'worklet';
  return withRepeat(withTiming(1, { duration, easing: Easing.linear }), -1, false);
}

/**
 * A hero emblem's slow drift: translateY between -`range` and +`range` over `duration.float`.
 * Only one hero emblem per screen floats, and never when motion is reduced. Worklet-safe.
 */
export function drift(range: number = floatRange, period: number = timing.float) {
  'worklet';
  const half = { duration: period / 2, easing: Easing.inOut(Easing.sin) };
  return withRepeat(withSequence(withTiming(-range, half), withTiming(range, half)), -1, true);
}

/** The live-location ring: 0 → 1 every `duration.pulse` (scale the ring up, fade it out). Worklet-safe. */
export function pulse(period: number = timing.pulse) {
  'worklet';
  return withRepeat(withTiming(1, { duration: period, easing: Easing.out(Easing.quad) }), -1, false);
}
