import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useId } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { cancelAnimation, useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import Svg, { Circle, Defs, RadialGradient, Stop } from 'react-native-svg';

import { AppText } from '@/components/text';
import { useMotion, useTokens } from '@/theme';
import { drift } from '@/theme/motion';
import { alpha, tint, type AccentName } from '@/theme/tokens';

import { SHAPES, type EmblemName } from './shapes';

export type { EmblemName } from './shapes';
export const EMBLEM_NAMES = Object.keys(SHAPES) as EmblemName[];

/**
 * A minimal two-colour emblem for a card that would otherwise be an empty box: line art in the
 * accent's `fg` over a soft radial tint of the accent. Static by default; `float` gives the
 * screen's one hero emblem a slow ±2 pt drift (never with reduced or lite motion).
 */
export function Emblem({
  name,
  accent,
  size = 64,
  float = false,
  backdrop = true,
  style,
}: {
  name: EmblemName;
  accent: AccentName;
  /** 48–72 on cards, smaller inside tiles. */
  size?: number;
  float?: boolean;
  /** The soft radial tint behind the art. */
  backdrop?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const { accents, color } = useTokens();
  const level = useMotion();
  const id = `emblem${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const y = useSharedValue(0);
  const floating = float && level === 'full';

  useEffect(() => {
    if (floating) y.set(drift());
    return () => cancelAnimation(y);
  }, [floating, y]);

  const drifting = useAnimatedStyle(() => ({ transform: [{ translateY: y.get() }] }));
  const hue = accents[accent];
  const paint = { fg: hue.fg, tint: alpha(hue.solid, 0.3), paper: color.cardHigh, ink: color.bg };

  return (
    <Animated.View
      style={[{ width: size, height: size }, floating && drifting, style]}
      aria-hidden
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants">
      <Svg width={size} height={size} viewBox="0 0 64 64">
        {backdrop ? (
          <>
            <Defs>
              <RadialGradient id={id} cx="50%" cy="50%" r="50%">
                <Stop offset="0" stopColor={hue.solid} stopOpacity={0.24} />
                <Stop offset="1" stopColor={hue.solid} stopOpacity={0} />
              </RadialGradient>
            </Defs>
            <Circle cx={32} cy={32} r={32} fill={`url(#${id})`} />
          </>
        ) : null}
        {SHAPES[name](paint)}
      </Svg>
    </Animated.View>
  );
}

/**
 * A school's acronym on an accent gradient: the School Bar's crest when the school has no crest
 * image. Up to four letters sit on one line; longer acronyms stack on two (UNI / LAG, LAU / TECH)
 * so they aren't cut short.
 */
export function Monogram({
  text,
  accent = 'blue',
  size = 40,
  style,
}: {
  text: string;
  accent?: AccentName;
  size?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const { accents, color } = useTokens();
  const lines = monogramLines(text);
  const longest = Math.max(...lines.map((line) => line.length));
  const hue = accents[accent];
  const scale = lines.length === 2 ? (longest <= 3 ? 0.25 : longest === 4 ? 0.22 : 0.19) : longest <= 2 ? 0.4 : longest === 3 ? 0.31 : 0.25;
  const fontSize = Math.round(size * scale);
  return (
    <View
      style={[styles.monogram, { width: size, height: size, borderRadius: Math.round(size * 0.28), borderColor: alpha(hue.fg, 0.45) }, style]}
      aria-hidden
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants">
      <LinearGradient colors={[hue.solid, tint(accent, 0.55)]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
      {lines.map((line, i) => (
        <AppText key={i} variant="label" color={color.white} style={{ fontSize, lineHeight: Math.round(fontSize * 1.15), fontWeight: '800' }} numberOfLines={1}>
          {line}
        </AppText>
      ))}
    </View>
  );
}

/** "UNILAG" → ["UNI", "LAG"]; "LAUTECH" → ["LAU", "TECH"]; "OAU" → ["OAU"]. Five letters a line at most. */
export function monogramLines(text: string): string[] {
  const letters = text.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  if (!letters) return ['?'];
  if (letters.length <= 4) return [letters];
  const cut = letters.startsWith('UNI') ? 3 : Math.floor(letters.length / 2);
  return [letters.slice(0, cut).slice(0, 5), letters.slice(cut).slice(0, 5)];
}

const styles = StyleSheet.create({
  monogram: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth },
});
