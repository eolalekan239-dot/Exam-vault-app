/**
 * The EXV logo: heavy, rounded E, X and V letters in a dark fill, lit from behind by a soft
 * rainbow glow (blue, violet, pink, amber, green, teal) with a bright rim along their edges.
 * The colours drift slowly across the letters while the glow brightens and dims, in a smooth
 * loop that runs until `active` turns false or the logo unmounts.
 *
 * Motion follows the phone (see `useMotion`):
 * - full: the colours flow and the glow breathes.
 * - lite: the glow breathes in one set of colours, with a single image to blend.
 * - reduced: the glow holds still.
 *
 * How it is built: the letters are one SVG path of strokes with round ends, so the same path
 * drawn wider makes their rim and glow (src/constants/exv-logo.json holds the shapes and
 * colours). The glow is pre-drawn, blurred, as one small image for each step of the colour
 * flow (scripts/render-exv-logo.mjs). The logo blends from one image into the next and
 * draws the rim and letters sharp on top. Only opacity animates, on the UI thread: no image
 * or path is redrawn while it runs.
 */
import { Image } from 'expo-image';
import { useEffect, useId } from 'react';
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
import Svg, { Defs, LinearGradient, Path, Stop } from 'react-native-svg';

import LOGO from '@/constants/exv-logo.json';
import { useMotion } from '@/theme';

/** One glow image per step of the colour flow, in order (scripts/render-exv-logo.mjs). */
const GLOWS = [
  require('@/assets/images/exv/glow-0.webp'),
  require('@/assets/images/exv/glow-1.webp'),
  require('@/assets/images/exv/glow-2.webp'),
  require('@/assets/images/exv/glow-3.webp'),
  require('@/assets/images/exv/glow-4.webp'),
  require('@/assets/images/exv/glow-5.webp'),
] as const;
const STEPS = GLOWS.length;
/** Seconds for the colours to move on by one step at speed 1: a full turn takes about 10 s. */
const STEP_SECONDS = 1.7;
/** Seconds for the glow to brighten and dim once at speed 1. */
const BREATH_SECONDS = 2.8;
/** The rim's strength over the glow: it lightens the glow's colour at the letters' edge. */
const RIM_OPACITY = 0.42;

const { width: W, height: H, margin: M, stroke: T } = LOGO;
const CANVAS = `${-M} ${-M} ${W + 2 * M} ${H + 2 * M}`;

/** How wide the whole logo is, glow included, for letters `width` wide. */
export function exvLogoSize(width: number) {
  const unit = width / W;
  return { width: (W + 2 * M) * unit, height: (H + 2 * M) * unit, unit };
}

export type ExvLogoProps = {
  /** Width of the letters. The glow reaches about an eighth of it further on each side. */
  width: number;
  /** Turns the moving light on or off. Off, the glow holds steady. */
  active?: boolean;
  /** Speed multiplier for the colour flow and the breathing. */
  speed?: number;
};

export function ExvLogo({ width, active = true, speed = 1 }: ExvLogoProps) {
  const level = useMotion();
  const moving = active && level !== 'reduced';
  const flowing = moving && level === 'full';
  // `flow` counts steps of the colour flow (0 → STEPS, then round again); `breath` goes
  // 1 → 0 → 1 as the glow dims and brightens. Both start where the phone's splash image is
  // (first colours, full glow), so the hand-over from it doesn't show.
  const flow = useSharedValue(0);
  const breath = useSharedValue(1);

  useEffect(() => {
    if (flowing) {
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
  }, [flowing, moving, speed, flow, breath]);

  const id = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const size = exvLogoSize(width);
  // Dimmest to brightest glow: the breathing is gentler on phones that asked for less motion.
  const low = level === 'full' ? 0.6 : 0.75;
  const rim = useAnimatedStyle(() => ({ opacity: 0.7 + 0.3 * breath.get() }));

  return (
    <View
      style={{ width: size.width, height: size.height }}
      accessible
      accessibilityRole="header"
      accessibilityLabel="Exam Vault">
      {(flowing ? GLOWS : GLOWS.slice(0, 1)).map((source, step) => (
        <GlowStep key={step} step={step} source={source} flow={flow} breath={breath} low={low} />
      ))}
      <Animated.View style={[StyleSheet.absoluteFill, rim]} renderToHardwareTextureAndroid pointerEvents="none">
        <Svg width={size.width} height={size.height} viewBox={CANVAS}>
          <Path
            d={LOGO.path}
            fill="none"
            stroke="#FFFFFF"
            strokeOpacity={RIM_OPACITY}
            strokeWidth={T + 2 * LOGO.rim}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </Svg>
      </Animated.View>
      <Svg style={StyleSheet.absoluteFill} width={size.width} height={size.height} viewBox={CANVAS} pointerEvents="none">
        <Defs>
          <LinearGradient id={`exv-fill-${id}`} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2={H}>
            <Stop offset="0" stopColor={LOGO.fillTop} />
            <Stop offset="1" stopColor={LOGO.fillBottom} />
          </LinearGradient>
        </Defs>
        <Path
          d={LOGO.path}
          fill="none"
          stroke={`url(#exv-fill-${id})`}
          strokeWidth={T}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </Svg>
    </View>
  );
}

/**
 * One step of the colour flow. Each step shows fully at its own point in the flow and blends
 * into its neighbours either side, so two images share the stage at any moment.
 *
 * Laying one see-through image over another dims their sum a little mid-blend, so the lower of
 * the two is held a little stronger (exact for a half-strength glow), which keeps the light
 * even as the colours move.
 */
function GlowStep({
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
    // How far the flow is from this step, wrapped to -STEPS/2 … STEPS/2.
    let offset = (flow.get() - step) % STEPS;
    if (offset < -STEPS / 2) offset += STEPS;
    if (offset >= STEPS / 2) offset -= STEPS;
    const distance = Math.abs(offset);
    const weight = distance >= 1 ? 0 : 0.5 + 0.5 * Math.cos(Math.PI * distance);
    // The neighbour it is blending with, and whether that one is drawn on top of it.
    const neighbour = (step + (offset >= 0 ? 1 : STEPS - 1)) % STEPS;
    const strength = neighbour > step ? (2 * weight) / (1 + weight) : weight;
    return { opacity: strength * (low + (1 - low) * breath.get()) };
  });
  return (
    <Animated.View style={[StyleSheet.absoluteFill, style]} renderToHardwareTextureAndroid pointerEvents="none">
      <Image source={source} style={StyleSheet.absoluteFill} contentFit="fill" accessible={false} />
    </Animated.View>
  );
}
