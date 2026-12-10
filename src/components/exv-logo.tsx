/**
 * The EXV logo: sharp, leaning E, X and V letters, dark and solid, lit from behind. The light
 * spills out around every edge and through the gaps cut in the letters: white-hot at the
 * edges, bright saturated blue further out and a deep blue aura beyond, with the letters' sides
 * catching it below. A brighter white runs across behind the letters while the light brightens
 * and dims, in a smooth loop that runs until `active` turns false or the logo unmounts.
 *
 * Motion follows the phone (see `useMotion`):
 * - full: the light breathes and the white runs across.
 * - lite: the light breathes.
 * - reduced: the light holds still.
 *
 * How it is built: src/constants/exv-logo.json holds the letters' shapes, depth and colours.
 * The light is pre-drawn, blurred, as small images (scripts/render-exv-logo.mjs): one steady
 * glow, and one image for each step of the white's run, which the logo blends from one into
 * the next. The letters are drawn sharp on top: their sides from the back forward, the dark
 * face with a bevel, then a thin rim where the light catches their edges. Only opacity
 * animates, on the UI thread: no image or path is redrawn while it runs.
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
import Svg, { ClipPath, Defs, LinearGradient, Path, Stop } from 'react-native-svg';

import LOGO from '@/constants/exv-logo.json';
import { useMotion } from '@/theme';

/** The steady light behind the letters (scripts/render-exv-logo.mjs). */
const GLOW = require('@/assets/images/exv/glow.webp');
/** The brighter white at each step of its run across the letters, from left to right. */
const SWEEPS = [
  require('@/assets/images/exv/sweep-1.webp'),
  require('@/assets/images/exv/sweep-2.webp'),
  require('@/assets/images/exv/sweep-3.webp'),
  require('@/assets/images/exv/sweep-4.webp'),
  require('@/assets/images/exv/sweep-5.webp'),
  require('@/assets/images/exv/sweep-6.webp'),
  require('@/assets/images/exv/sweep-7.webp'),
] as const;
/** Steps in the white's run: one for each image, and one at rest before it starts again. */
const STEPS = SWEEPS.length + 1;
/** Seconds for the white to move on by one step at speed 1: a run across takes about 3 s. */
const STEP_SECONDS = 0.42;
/** Seconds for the light to brighten and dim once at speed 1. */
const BREATH_SECONDS = 2.8;

// The letters, leaned by the slant. The script that draws the light works them out the same way.
const H = LOGO.height;
const K = Math.tan((LOGO.slant * Math.PI) / 180);
const round = (v: number) => Math.round(v * 100) / 100;
const PATH = LOGO.outlines
  .map((piece) => `M${piece.map(([x, y]) => `${round(x + K * (H - y))} ${round(y)}`).join('L')}Z`)
  .join('');
const W = Math.ceil(Math.max(...LOGO.outlines.flat().map(([x, y]) => x + K * (H - y))));
const M = LOGO.margin;
const CANVAS = `${-M} ${-M} ${W + 2 * M} ${H + 2 * M}`;

/** `a` blended towards `b` by t (0–1), as #rrggbb. */
function mix(a: string, b: string, t: number) {
  const channels = (c: string) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
  const to = channels(b);
  return `#${channels(a)
    .map((v, i) => Math.round(v + (to[i] - v) * t).toString(16).padStart(2, '0'))
    .join('')}`;
}

/**
 * The letters' sides: copies of their shape from the back to just behind the face, lit blue
 * at the back by the light behind them and darker towards the front.
 */
const SIDES = Array.from({ length: LOGO.depth.steps }, (_, i) => {
  const t = (LOGO.depth.steps - i) / LOGO.depth.steps;
  return {
    color: mix(LOGO.depth.front, LOGO.depth.back, t),
    transform: `translate(${round(LOGO.depth.x * t)} ${round(LOGO.depth.y * t)})`,
  };
});

if (__DEV__ && SWEEPS.length !== LOGO.sweep.steps) {
  console.warn('ExvLogo: run scripts/render-exv-logo.mjs and list each sweep image in exv-logo.tsx.');
}

/** How big the whole logo is, light included, for letters `width` wide. */
export function exvLogoSize(width: number) {
  const unit = width / W;
  return { width: (W + 2 * M) * unit, height: (H + 2 * M) * unit, unit };
}

export type ExvLogoProps = {
  /** Width of the letters. The light reaches about a seventh of it further on each side. */
  width: number;
  /** Turns the moving light on or off. Off, the light holds steady. */
  active?: boolean;
  /** Speed multiplier for the white's run and the breathing. */
  speed?: number;
};

export function ExvLogo({ width, active = true, speed = 1 }: ExvLogoProps) {
  const level = useMotion();
  const moving = active && level !== 'reduced';
  const sweeping = moving && level === 'full';
  // `flow` counts steps of the white's run (0, at rest → STEPS, then round again); `breath`
  // goes 1 → 0 → 1 as the light dims and brightens. Both start where the phone's splash image
  // is (at rest, full light), so the hand-over from it doesn't show.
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

  const id = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const size = exvLogoSize(width);
  // Dimmest to brightest light: the breathing is gentler on phones that asked for less motion.
  const low = level === 'full' ? 0.6 : 0.75;
  const glow = useAnimatedStyle(() => ({ opacity: low + (1 - low) * breath.get() }));
  const rim = useAnimatedStyle(() => ({ opacity: 0.7 + 0.3 * breath.get() }));

  return (
    <View
      style={{ width: size.width, height: size.height }}
      accessible
      accessibilityRole="header"
      accessibilityLabel="Exam Vault">
      <Animated.View style={[StyleSheet.absoluteFill, glow]} renderToHardwareTextureAndroid pointerEvents="none">
        <Image source={GLOW} style={StyleSheet.absoluteFill} contentFit="fill" accessible={false} />
      </Animated.View>
      {sweeping
        ? SWEEPS.map((source, i) => (
            <SweepStep key={i} step={i + 1} source={source} flow={flow} breath={breath} low={low} />
          ))
        : null}
      <Svg style={StyleSheet.absoluteFill} width={size.width} height={size.height} viewBox={CANVAS} pointerEvents="none">
        <Defs>
          <ClipPath id={`exv-in-${id}`}>
            <Path d={PATH} />
          </ClipPath>
          <LinearGradient id={`exv-face-${id}`} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2={H}>
            <Stop offset="0" stopColor={LOGO.face.top} />
            <Stop offset="1" stopColor={LOGO.face.bottom} />
          </LinearGradient>
          <LinearGradient id={`exv-bevel-${id}`} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2={H}>
            <Stop offset="0" stopColor={LOGO.bevel.top} stopOpacity={LOGO.bevel.topOpacity} />
            <Stop offset="1" stopColor={LOGO.bevel.bottom} stopOpacity={LOGO.bevel.bottomOpacity} />
          </LinearGradient>
        </Defs>
        {SIDES.map((side, i) => (
          <Path key={i} d={PATH} fill={side.color} transform={side.transform} />
        ))}
        <Path d={PATH} fill={`url(#exv-face-${id})`} />
        <Path
          d={PATH}
          fill="none"
          stroke={`url(#exv-bevel-${id})`}
          strokeWidth={2 * LOGO.bevel.width}
          strokeLinejoin="miter"
          clipPath={`url(#exv-in-${id})`}
        />
      </Svg>
      <Animated.View style={[StyleSheet.absoluteFill, rim]} renderToHardwareTextureAndroid pointerEvents="none">
        <Svg width={size.width} height={size.height} viewBox={CANVAS}>
          <Defs>
            <ClipPath id={`exv-rim-in-${id}`}>
              <Path d={PATH} />
            </ClipPath>
            <LinearGradient id={`exv-rim-${id}`} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2={H}>
              <Stop offset="0" stopColor={LOGO.rim.top} stopOpacity={LOGO.rim.topOpacity} />
              <Stop offset="1" stopColor={LOGO.rim.bottom} stopOpacity={LOGO.rim.bottomOpacity} />
            </LinearGradient>
          </Defs>
          <Path
            d={PATH}
            fill="none"
            stroke={`url(#exv-rim-${id})`}
            strokeWidth={2 * LOGO.rim.width}
            strokeLinejoin="miter"
            clipPath={`url(#exv-rim-in-${id})`}
          />
        </Svg>
      </Animated.View>
    </View>
  );
}

/**
 * One step of the white's run. Each step shows fully at its own point in the run and blends
 * into its neighbours either side, so two images share the stage at any moment (one, as the
 * run starts and ends).
 *
 * Laying one see-through image over another dims their sum a little mid-blend, so the lower of
 * the two is held a little stronger (exact for half-strength light), which keeps the white
 * even as it moves.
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
      <Image source={source} style={StyleSheet.absoluteFill} contentFit="fill" accessible={false} />
    </Animated.View>
  );
}
