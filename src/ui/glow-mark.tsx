import { useEffect, useId, type ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';
import Svg, { Circle, Defs, RadialGradient, Stop } from 'react-native-svg';

import { ScvMark } from '@/components/scv-logo';
import { AppText } from '@/components/text';
import { useMotion, useTokens } from '@/theme';
import { breathe, glowRange, loop } from '@/theme/motion';
import { space } from '@/theme/tokens';

/**
 * A soft accent aura behind the School Vault mark (or any focal content): two blurred blue
 * light pools that slowly orbit a white core and breathe between 0.55 and 0.9 opacity.
 * Lite motion keeps the breathing; reduced motion holds it still.
 */
export function GlowMark({
  size = 220,
  children,
  active = true,
  style,
}: {
  /** Diameter of the aura. */
  size?: number;
  /** What sits in the light. Defaults to the School Vault letters. */
  children?: ReactNode;
  active?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const { color, scheme } = useTokens();
  const level = useMotion();
  const id = useId().replace(/:/g, '');
  const glow = useSharedValue<number>((glowRange.min + glowRange.max) / 2);
  const turn = useSharedValue(0);
  const breathing = active && level !== 'reduced';
  const orbiting = active && level === 'full';

  useEffect(() => {
    if (breathing) glow.set(breathe());
    if (orbiting) {
      turn.set(0);
      turn.set(loop(14000));
    }
    return () => {
      cancelAnimation(glow);
      cancelAnimation(turn);
    };
  }, [breathing, orbiting, glow, turn]);

  const aura = useAnimatedStyle(() => ({
    opacity: glow.get(),
    transform: [{ rotate: `${turn.get() * 360}deg` }],
  }));

  const r = size / 2;
  return (
    <View style={[{ width: size, height: size }, styles.center, style]} pointerEvents="box-none">
      <Animated.View style={[StyleSheet.absoluteFill, aura]} pointerEvents="none">
        <Svg width={size} height={size}>
          <Defs>
            <RadialGradient id={`${id}deep`} cx="50%" cy="50%" r="50%">
              <Stop offset="0" stopColor={color.primary} stopOpacity={0.95} />
              <Stop offset="0.55" stopColor={color.primary} stopOpacity={0.35} />
              <Stop offset="1" stopColor={color.primary} stopOpacity={0} />
            </RadialGradient>
            <RadialGradient id={`${id}sky`} cx="50%" cy="50%" r="50%">
              <Stop offset="0" stopColor={color.accent} stopOpacity={0.9} />
              <Stop offset="0.5" stopColor={color.accent} stopOpacity={0.3} />
              <Stop offset="1" stopColor={color.accent} stopOpacity={0} />
            </RadialGradient>
            <RadialGradient id={`${id}core`} cx="50%" cy="50%" r="50%">
              <Stop offset="0" stopColor={color.white} stopOpacity={0.55} />
              <Stop offset="0.6" stopColor={color.accentLight} stopOpacity={0.12} />
              <Stop offset="1" stopColor={color.accentLight} stopOpacity={0} />
            </RadialGradient>
          </Defs>
          <Circle cx={r * 0.86} cy={r * 1.12} r={r * 0.8} fill={`url(#${id}deep)`} />
          <Circle cx={r * 1.16} cy={r * 0.86} r={r * 0.7} fill={`url(#${id}sky)`} />
          <Circle cx={r} cy={r} r={r * 0.46} fill={`url(#${id}core)`} />
        </Svg>
      </Animated.View>
      {/* White letters in the light on navy; on a light page, navy letters lit from behind. */}
      {children ?? <ScvMark width={size * 0.5} fill={scheme === 'dark' ? color.white : color.text} />}
    </View>
  );
}

/**
 * The AI's "thinking" state: the School Vault mark, centred, pulsing softly. The one loading
 * state that is not a skeleton. Reduced motion shows it still, with the label.
 */
export function ThinkingIndicator({
  label = 'Thinking',
  size = 44,
  showLabel = true,
  style: containerStyle,
}: {
  label?: string;
  /** Width of the mark. */
  size?: number;
  showLabel?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const { color } = useTokens();
  const level = useMotion();
  const pulse = useSharedValue(1);

  useEffect(() => {
    if (level === 'reduced') return;
    const half = { duration: 600, easing: Easing.inOut(Easing.sin) };
    pulse.set(withRepeat(withSequence(withTiming(0, half), withTiming(1, half)), -1, false));
    return () => cancelAnimation(pulse);
  }, [level, pulse]);

  const style = useAnimatedStyle(() => ({
    opacity: 0.35 + 0.65 * pulse.get(),
    transform: [{ scale: 0.94 + 0.1 * pulse.get() }],
  }));

  return (
    <View style={[styles.thinking, containerStyle]} accessible accessibilityRole="progressbar" accessibilityLabel={`${label}…`}>
      <Animated.View style={style}>
        <ScvMark width={size} fill={color.textMuted} />
      </Animated.View>
      {showLabel ? (
        <AppText variant="caption" color={color.textFaint}>
          {label}…
        </AppText>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center' },
  thinking: { alignItems: 'center', justifyContent: 'center', gap: space.sm, paddingVertical: space.lg },
});
