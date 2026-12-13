/**
 * The box-per-digit field for the codes Supabase emails when a student signs up or resets
 * their password. One real text field lies over the boxes, so typing, pasting, the keyboard's
 * "From Mail" suggestion and screen readers all work as they do with any field.
 */
import { useEffect, useState } from 'react';
import { TextInput, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withRepeat, withSequence, withTiming } from 'react-native-reanimated';

import { AppText } from '@/components/text';
import { createStyles, useMotion, useScheme } from '@/theme';
import { alpha, noFocusRing, radius, space, type as t } from '@/theme/tokens';

/** Supabase codes are 6 to 10 digits long, depending on the project's settings. */
const MAX_DIGITS = 10;

function Caret() {
  const styles = useStyles();
  const level = useMotion();
  const on = useSharedValue(1);
  useEffect(() => {
    if (level === 'reduced') return;
    on.set(withRepeat(withSequence(withTiming(0, { duration: 500 }), withTiming(1, { duration: 500 })), -1));
  }, [level, on]);
  const style = useAnimatedStyle(() => ({ opacity: on.get() }));
  return <Animated.View style={[styles.caret, style]} />;
}

export function OtpInput({
  value,
  onChange,
  digits,
  onComplete,
  onSubmit,
  editable = true,
  error = false,
  label = 'Code from the email',
}: {
  value: string;
  onChange: (code: string) => void;
  /** How many boxes to show. A longer code still fits: a box appears for each extra digit. */
  digits: number;
  /** Called when a whole code arrives at once: pasted, or filled in from the email. */
  onComplete?: (code: string) => void;
  onSubmit?: () => void;
  editable?: boolean;
  /** Outlines every box in red, after a wrong or expired code. */
  error?: boolean;
  label?: string;
}) {
  const scheme = useScheme();
  const styles = useStyles();
  const [focused, setFocused] = useState(false);
  const boxes = Math.min(MAX_DIGITS, Math.max(digits, value.length));
  const cursor = Math.min(value.length, boxes - 1);
  // Ten boxes don't fit a narrow phone at full size, so the boxes shrink a little past six.
  const compact = boxes > 6;

  return (
    <View style={styles.wrap}>
      <View style={[styles.row, compact && styles.rowCompact]} aria-hidden>
        {Array.from({ length: boxes }, (_, i) => {
          const active = focused && editable && i === cursor;
          const filled = !!value[i];
          return (
            <View
              key={i}
              style={[
                styles.box,
                compact && styles.boxCompact,
                filled && styles.filled,
                active && styles.active,
                error && styles.error,
                !editable && styles.locked,
              ]}>
              {filled ? (
                <AppText variant="title" tabular style={compact ? styles.digitCompact : undefined}>
                  {value[i]}
                </AppText>
              ) : active && value.length < boxes ? (
                <Caret />
              ) : null}
            </View>
          );
        })}
      </View>
      <TextInput
        value={value}
        onChangeText={(text) => {
          const next = text.replace(/\D/g, '').slice(0, MAX_DIGITS);
          onChange(next);
          // Several digits in one go means a pasted or filled-in code, so it can go straight in.
          if (next.length >= digits && next.length - value.length > 1) onComplete?.(next);
        }}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onSubmitEditing={onSubmit}
        editable={editable}
        accessibilityLabel={label}
        accessibilityHint={`${digits} digits`}
        keyboardType="number-pad"
        inputMode="numeric"
        textContentType="oneTimeCode"
        autoComplete="one-time-code"
        returnKeyType="done"
        maxLength={MAX_DIGITS}
        keyboardAppearance={scheme}
        caretHidden
        style={styles.input}
      />
    </View>
  );
}

const useStyles = createStyles((_c, _scheme, { color }) => ({
  wrap: { justifyContent: 'center' },
  row: { flexDirection: 'row', justifyContent: 'center', gap: space.sm + space.xxs },
  rowCompact: { gap: space.xs + space.xxs },
  box: {
    flex: 1,
    maxWidth: 52,
    height: 60,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: radius.input,
    borderWidth: 1.5,
    borderColor: color.border,
    backgroundColor: color.card,
  },
  boxCompact: { height: 52, borderRadius: radius.sm },
  filled: { borderColor: color.borderStrong, backgroundColor: color.cardHigh },
  active: { borderColor: color.accent, backgroundColor: alpha(color.accent, 0.08) },
  error: { borderColor: color.danger },
  locked: { opacity: 0.6 },
  digitCompact: { ...t.headline },
  caret: { width: 2, height: 26, borderRadius: 1, backgroundColor: color.accent },
  // Covers the boxes so every tap lands in the field; its own text and caret stay invisible.
  input: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    opacity: 0.011,
    color: 'transparent',
    // 16 pt or more, or iOS Safari zooms the page when the field takes focus.
    fontSize: t.reading.fontSize,
    ...noFocusRing,
  },
}));
