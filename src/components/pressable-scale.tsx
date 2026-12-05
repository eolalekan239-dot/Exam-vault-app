import type { ReactNode } from 'react';
import { Pressable, StyleSheet, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';

import { Motion } from '@/constants/theme';
import { useColors } from '@/theme';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

export type PressableScaleProps = Omit<PressableProps, 'style' | 'children'> & {
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
  /** How far the view shrinks while pressed. */
  scaleTo?: number;
  /** Tint the row while it is pressed, like a hover highlight. */
  highlight?: boolean;
};

/** Pressable that shrinks slightly while pressed and springs back on release. */
export function PressableScale({
  scaleTo = 0.97,
  style,
  onPressIn,
  onPressOut,
  disabled,
  highlight,
  children,
  ...rest
}: PressableScaleProps) {
  const colors = useColors();
  const pressed = useSharedValue(0);
  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ scale: 1 - (1 - scaleTo) * pressed.get() }],
  }));
  const tint = useAnimatedStyle(() => ({ opacity: pressed.get() }));

  return (
    <AnimatedPressable
      accessibilityRole="button"
      disabled={disabled}
      {...rest}
      onPressIn={(e) => {
        pressed.set(withTiming(1, { duration: Motion.fast }));
        onPressIn?.(e);
      }}
      onPressOut={(e) => {
        pressed.set(withSpring(0, Motion.spring));
        onPressOut?.(e);
      }}
      style={[style, highlight && styles.clip, animatedStyle]}>
      {highlight ? (
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: colors.surfacePressed }, tint]} />
      ) : null}
      {children}
    </AnimatedPressable>
  );
}

const styles = StyleSheet.create({ clip: { overflow: 'hidden' } });
