import type { ReactNode } from 'react';
import { Pressable, StyleSheet, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';

import { useMotion } from '@/theme';
import { PRESS_SCALE, springTo } from '@/theme/motion';
import { color } from '@/theme/tokens';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

export type PressableScaleProps = Omit<PressableProps, 'style' | 'children'> & {
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
  /** How far the view shrinks while pressed (the `press` preset: 0.97). */
  scaleTo?: number;
  /** Tint the view while it is pressed, for rows and cards. */
  highlight?: boolean;
};

/**
 * Wraps every tappable: shrinks to 0.97 while pressed and springs back (a 150 ms timing when
 * the phone asks for reduced motion). Runs on the UI thread.
 */
export function PressableScale({
  scaleTo = PRESS_SCALE,
  style,
  onPressIn,
  onPressOut,
  disabled,
  highlight,
  children,
  ...rest
}: PressableScaleProps) {
  const reduced = useMotion() === 'reduced';
  const pressed = useSharedValue(0);
  const scaleStyle = useAnimatedStyle(() => ({
    transform: [{ scale: 1 - (1 - scaleTo) * pressed.get() }],
  }));
  const tint = useAnimatedStyle(() => ({ opacity: pressed.get() }));

  return (
    <AnimatedPressable
      accessibilityRole="button"
      disabled={disabled}
      {...rest}
      onPressIn={(e) => {
        pressed.set(springTo(1, 'press', reduced));
        onPressIn?.(e);
      }}
      onPressOut={(e) => {
        pressed.set(springTo(0, 'press', reduced));
        onPressOut?.(e);
      }}
      style={[style, highlight && styles.clip, scaleStyle]}>
      {highlight ? <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.tint, tint]} /> : null}
      {children}
    </AnimatedPressable>
  );
}

const styles = StyleSheet.create({
  clip: { overflow: 'hidden' },
  tint: { backgroundColor: color.cardHigh },
});
