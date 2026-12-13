/**
 * The SCV logo: rounded, solid S, C and V shapes, flat and dark, with blue light behind them
 * that spills out around every edge and through the gaps cut in them (the S's diagonal split,
 * the C's slot). The light is brightest right at the edges and fades out evenly, like a
 * backlight. It brightens and dims, swelling out a little as it brightens, and a brighter blue
 * runs across behind the letters, in a smooth loop until `active` turns false or the logo
 * unmounts. Only blue: no white and no other colours.
 *
 * Motion follows the phone (see `useMotion`):
 * - full: the light breathes and the brighter blue runs across.
 * - lite: the light breathes.
 * - reduced: the light holds still.
 *
 * How it is built: scripts/render-scv-logo.mjs works out the letters (src/constants/scv-logo.json)
 * and pre-draws the light as images: a wide soft glow, a bright glow hugging the edges, and one
 * image for each step of the run across, which the logo blends from one into the next. The
 * letters are drawn sharp on top, in the background's colour. Only opacity animates, on the UI
 * thread: no image or path is redrawn while it runs.
 */
import { Image } from 'expo-image';
import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';

import LOGO from '@/constants/scv-logo.json';
import { useMotion, useTokens } from '@/theme';

/** The light behind the letters (scripts/render-scv-logo.mjs): wide and soft, and hugging the edges. */
const GLOW_WIDE = require('@/assets/images/scv/glow-wide.webp');
const GLOW_EDGE = require('@/assets/images/scv/glow-edge.webp');
/** The brighter blue at each step of its run across the letters, from left to right. */
const SWEEPS = [
  require('@/assets/images/scv/sweep-1.webp'),
  require('@/assets/images/scv/sweep-2.webp'),
  require('@/assets/images/scv/sweep-3.webp'),
  require('@/assets/images/scv/sweep-4.webp'),
  require('@/assets/images/scv/sweep-5.webp'),
  require('@/assets/images/scv/sweep-6.webp'),
  require('@/assets/images/scv/sweep-7.webp'),
] as const;
/** Steps in the run: one for each image, and one at rest before it starts again. */
const STEPS = SWEEPS.length + 1;
/** Seconds for the brighter blue to move on by one step at speed 1: a run across takes about 3.4 s. */
const STEP_SECONDS = 0.42;
/** Seconds for the light to brighten and dim once at speed 1. */
const BREATH_SECONDS = 2.8;

const [CW, CH] = LOGO.canvas;
const VIEW_BOX = `0 0 ${CW} ${CH}`;

if (__DEV__ && SWEEPS.length !== LOGO.sweepSteps) {
  console.warn('ScvLogo: run scripts/render-scv-logo.mjs and list each sweep image in scv-logo.tsx.');
}

/**
 * The share of the logo's width, light included, that the letters take. The phone's own splash
 * image (assets/images/splash-icon.png) is the logo across its width, so this also gives the
 * letters' width there.
 */
export const SCV_LETTERS_SHARE = LOGO.width / CW;

/** How big the whole logo is, light included, for letters `width` wide. */
export function scvLogoSize(width: number) {
  const unit = width / LOGO.width;
  return { width: CW * unit, height: CH * unit, unit };
}

export type ScvLogoProps = {
  /** Width of the letters. The light reaches about an eighth of it further on each side. */
  width: number;
  /** Turns the moving light on or off. Off, the light holds steady. */
  active?: boolean;
  /** Speed multiplier for the run across and the breathing. */
  speed?: number;
  /** The letters' colour: the background they sit on, so they read as dark cut-outs. */
  fill?: string;
};

export function ScvLogo({ width, active = true, speed = 1, fill: fillProp }: ScvLogoProps) {
  const { color } = useTokens();
  const fill = fillProp ?? color.bg;
  const level = useMotion();
  const moving = active && level !== 'reduced';
  const sweeping = moving && level === 'full';
  // `flow` counts steps of the run (0, at rest → STEPS, then round again); `breath` goes
  // 1 → 0 → 1 as the light dims and brightens. Both start where the phone's splash image is
  // (at rest, full light), so the hand-over from it doesn't show.
  const flow = useSharedValue(0);
  const breath = useSharedValue(1);

  useEffect(() => {
    if (sweeping) {
      flow.set(0);
      flow.set(
        withRepeat(withTiming(STEPS, { duration: (STEPS * STEP_SECONDS * 1000) / speed, easing: Easing.linear }), -1, false),
      );
    } else {
      cancelAnimation(flow);
      flow.set(0);
    }
    if (moving) {
      breath.set(1);
      breath.set(
        withRepeat(
          withTiming(0, { duration: (BREATH_SECONDS * 500) / speed, easing: Easing.inOut(Easing.sin) }),
          -1,
          true,
        ),
      );
    } else {
      cancelAnimation(breath);
      breath.set(1);
    }
    return () => {
      cancelAnimation(flow);
      cancelAnimation(breath);
    };
  }, [sweeping, moving, speed, flow, breath]);

  const size = scvLogoSize(width);
  // As it dims, the wide light pulls in more than the light at the edges, so the glow seems to
  // swell and settle. Gentler on phones that asked for less motion.
  const wideLow = level === 'full' ? 0.4 : 0.6;
  const edgeLow = level === 'full' ? 0.72 : 0.82;
  const wide = useAnimatedStyle(() => ({ opacity: wideLow + (1 - wideLow) * breath.get() }));
  const edge = useAnimatedStyle(() => ({ opacity: edgeLow + (1 - edgeLow) * breath.get() }));

  return (
    <View style={{ width: size.width, height: size.height }} accessible accessibilityRole="header" accessibilityLabel="School Vault">
      <Animated.View style={[StyleSheet.absoluteFill, wide]} renderToHardwareTextureAndroid pointerEvents="none">
        <Image source={GLOW_WIDE} style={StyleSheet.absoluteFill} contentFit="fill" aria-hidden />
      </Animated.View>
      <Animated.View style={[StyleSheet.absoluteFill, edge]} renderToHardwareTextureAndroid pointerEvents="none">
        <Image source={GLOW_EDGE} style={StyleSheet.absoluteFill} contentFit="fill" aria-hidden />
      </Animated.View>
      {sweeping
        ? SWEEPS.map((source, i) => <SweepStep key={i} step={i + 1} source={source} flow={flow} breath={breath} low={edgeLow} />)
        : null}
      <Svg style={StyleSheet.absoluteFill} width={size.width} height={size.height} viewBox={VIEW_BOX} pointerEvents="none">
        <Path d={LOGO.path} fill={fill} />
      </Svg>
    </View>
  );
}

/**
 * One step of the run across. Each step's image is shown around its turn in `flow`, fading in
 * and out with a cosine, so neighbouring steps cross-fade; the one underneath the blend between
 * the two is held a little stronger (exact for half-strength light), which keeps the brighter
 * blue even as it moves.
 */
function SweepStep({
  step,
  source,
  flow,
  breath,
  low,
}: {
  step: number;
  source: number;
  flow: SharedValue<number>;
  breath: SharedValue<number>;
  low: number;
}) {
  const style = useAnimatedStyle(() => {
    // How far the run is from this step, wrapped to -STEPS/2 … STEPS/2.
    let offset = (flow.get() - step) % STEPS;
    if (offset < -STEPS / 2) offset += STEPS;
    if (offset >= STEPS / 2) offset -= STEPS;
    const distance = Math.abs(offset);
    const weight = distance >= 1 ? 0 : 0.5 + 0.5 * Math.cos(Math.PI * distance);
    // Blending into the next step, which is drawn on top of this one (the last step blends
    // into the rest, which has no image).
    const under = offset >= 0 && step < SWEEPS.length;
    const strength = under ? (2 * weight) / (1 + weight) : weight;
    return { opacity: strength * (low + (1 - low) * breath.get()) };
  });
  return (
    <Animated.View style={[StyleSheet.absoluteFill, style]} renderToHardwareTextureAndroid pointerEvents="none">
      <Image source={source} style={StyleSheet.absoluteFill} contentFit="fill" aria-hidden />
    </Animated.View>
  );
}

const MARK_BOX = `${(CW - LOGO.width) / 2} ${(CH - LOGO.height) / 2} ${LOGO.width} ${LOGO.height}`;

/** The letters alone, without the light, cropped to their outline: for small marks. */
export function ScvMark({ width, fill: fillProp }: { width: number; fill?: string }) {
  const { color } = useTokens();
  const fill = fillProp ?? color.text;
  const height = (width * LOGO.height) / LOGO.width;
  return (
    <Svg width={width} height={height} viewBox={MARK_BOX} aria-hidden pointerEvents="none">
      <Path d={LOGO.path} fill={fill} />
    </Svg>
  );
}
