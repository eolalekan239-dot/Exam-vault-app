/**
 * Electric blue and white edge lightning: light from behind a frame that spills out around its
 * edge, white-hot right at the edge and saturated blue beyond. It brightens and dims in a smooth,
 * endless loop, with two white-hot sparks sweeping along the edge.
 *
 * It marks moments, not furniture: ExamVault AI while it works, a study tool that is
 * generating, an upload in progress, one featured card. Keep it off list rows and form fields.
 * (The opening screen has its own light, the same blue and white behind the EXV logo; see ExvLogo.)
 *
 * Motion follows the phone (see `useMotion`):
 * - full: breathing glow, sweeping sparks and a soft shimmer.
 * - lite: breathing glow only. It animates opacity alone, the cheapest change there is.
 * - reduced: a still glow, because the phone asked for less motion.
 *
 * Every loop runs on the UI thread and is cancelled when `active` turns false or the frame
 * unmounts. `EdgeLightning` also pauses while its screen is out of sight (another tab, or a
 * screen on top), so nothing keeps animating off screen. Outside a screen, where there is no
 * navigation to follow, use `EdgeLightningFrame`.
 */
import { LinearGradient } from 'expo-linear-gradient';
import { useIsFocused } from 'expo-router';
import { useEffect, useState, type ReactNode } from 'react';
import { StyleSheet, View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

import { Radius } from '@/constants/theme';
import { useColors, useMotion } from '@/theme';

export type EdgeLightningProps = {
  children?: ReactNode;
  /** 0–1: how bright the glow and sparks get. Default 0.7; use about 0.4 for a quiet card. */
  intensity?: number;
  /** Speed multiplier. At 1 the glow breathes every 2.8 s and a spark circles every 3.6 s. */
  speed?: number;
  /** Turns the light on or off. It fades out smoothly and its loops stop. */
  active?: boolean;
  /** Corner radius of the frame. */
  radius?: number;
  /** Width of the lit edge, in points. */
  thickness?: number;
  /** Fill behind the content. It covers the middle of the light, so it must be opaque. */
  background?: string;
  /** Sweeping sparks on full motion. Turn off for a calmer, breathing-only glow. */
  sparks?: boolean;
  style?: StyleProp<ViewStyle>;
  contentStyle?: StyleProp<ViewStyle>;
};

/** "#1E9BFF" with an alpha, as rgba(), so gradients fade to see-through blue rather than grey. */
function withAlpha(hex: string, alpha: number) {
  const n = parseInt(hex.replace('#', '').slice(0, 6), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

const SPARK_AT = [0, 0.41, 0.47, 0.5, 0.53, 0.59, 1] as const;
const FADE = 320;

/** Edge lightning on a screen: it pauses while the screen is out of sight. */
export function EdgeLightning(props: EdgeLightningProps) {
  const focused = useIsFocused();
  return <EdgeLightningFrame {...props} active={(props.active ?? true) && focused} />;
}

/** Edge lightning anywhere, including outside the screens (it doesn't follow screen focus). */
export function EdgeLightningFrame({
  children,
  intensity = 0.7,
  speed = 1,
  active = true,
  radius = Radius.lg,
  thickness = 1.5,
  background,
  sparks = true,
  style,
  contentStyle,
}: EdgeLightningProps) {
  const colors = useColors();
  const level = useMotion();
  const [size, setSize] = useState({ w: 0, h: 0 });

  const k = Math.max(0, Math.min(1, intensity));
  const rate = Math.max(0.25, speed);
  const breathing = level !== 'reduced';
  const sweeping = sparks && level === 'full';

  const on = useSharedValue(active ? 1 : 0);
  const breath = useSharedValue(0.5);
  const spin = useSharedValue(0);
  const shimmer = useSharedValue(0.5);

  useEffect(() => {
    on.set(withTiming(active ? 1 : 0, { duration: FADE }));
    if (active && breathing) {
      breath.set(0);
      breath.set(withRepeat(withTiming(1, { duration: 1400 / rate, easing: Easing.inOut(Easing.sin) }), -1, true));
    } else {
      breath.set(withTiming(0.5, { duration: FADE }));
    }
    if (active && sweeping) {
      spin.set(0);
      spin.set(withRepeat(withTiming(1, { duration: 3600 / rate, easing: Easing.linear }), -1, false));
      // A second, faster breath at an unrelated period: the glow never pulses in a plain rhythm.
      shimmer.set(withRepeat(withTiming(1, { duration: 830 / rate, easing: Easing.inOut(Easing.sin) }), -1, true));
    }
    return () => {
      cancelAnimation(on);
      cancelAnimation(breath);
      cancelAnimation(spin);
      cancelAnimation(shimmer);
    };
  }, [active, breathing, sweeping, rate, on, breath, spin, shimmer]);

  const glow = useAnimatedStyle(() => ({
    opacity: on.get() * k * (0.28 + 0.72 * breath.get()) * (0.88 + 0.12 * shimmer.get()),
  }));
  const edge = useAnimatedStyle(() => ({
    opacity: on.get() * (0.3 + 0.7 * k) * (0.5 + 0.5 * breath.get()),
  }));
  const spark = useAnimatedStyle(() => ({
    opacity: on.get() * (0.45 + 0.55 * k),
    transform: [{ rotate: `${spin.get() * 360}deg` }],
  }));

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    const w = Math.round(width);
    const h = Math.round(height);
    if (w !== size.w || h !== size.h) setSize({ w, h });
  };

  // The sparks are one bright stripe through a square big enough to cover the frame at any
  // angle; turning it moves the two places where it crosses the edge around the frame.
  const diagonal = Math.ceil(Math.hypot(size.w, size.h));
  const blue = colors.electric;
  const sparkColors = [
    withAlpha(blue, 0),
    withAlpha(blue, 0),
    withAlpha(blue, 0.95),
    '#FFFFFF',
    withAlpha(blue, 0.95),
    withAlpha(blue, 0),
    withAlpha(blue, 0),
  ] as const;

  return (
    <View style={style} onLayout={onLayout}>
      <Animated.View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          // White-hot where the light leaves the edge, then saturated blue further out.
          { borderRadius: radius, boxShadow: `0px 0px 5px 1px ${withAlpha(colors.electricLight, 0.9)}, 0px 0px 22px 3px ${blue}` },
          glow,
        ]}
      />
      <Animated.View
        pointerEvents="none"
        style={[styles.halo, { borderRadius: radius + 4, borderColor: withAlpha(colors.electricLight, 0.55) }, glow]}
      />
      <View style={[styles.frame, { borderRadius: radius, padding: thickness }]}>
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: blue }, edge]} />
        {sweeping && diagonal > 0 ? (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.sparks,
              { width: diagonal, height: diagonal, left: (size.w - diagonal) / 2, top: (size.h - diagonal) / 2 },
              spark,
            ]}>
            <LinearGradient
              colors={sparkColors}
              locations={SPARK_AT}
              start={{ x: 0, y: 0.5 }}
              end={{ x: 1, y: 0.5 }}
              style={StyleSheet.absoluteFill}
            />
          </Animated.View>
        ) : null}
        <View
          style={[
            styles.content,
            { borderRadius: Math.max(0, radius - thickness), backgroundColor: background ?? colors.surface },
            contentStyle,
          ]}>
          {children}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  halo: { position: 'absolute', top: -4, left: -4, right: -4, bottom: -4, borderWidth: 1 },
  frame: { overflow: 'hidden' },
  sparks: { position: 'absolute' },
  content: { overflow: 'hidden' },
});
