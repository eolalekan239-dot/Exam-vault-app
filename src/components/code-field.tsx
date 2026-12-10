/**
 * The box-per-digit field for the codes Supabase emails when a student signs up or resets
 * their password. One real text field lies over the boxes, so typing, pasting, the keyboard's
 * "From Mail" suggestion and screen readers all work as they do with any field.
 */
import { useState } from 'react';
import { TextInput, View } from 'react-native';

import { AppText } from '@/components/text';
import { Radius, Spacing } from '@/constants/theme';
import { createStyles, useScheme } from '@/theme';

/** Supabase codes are 6 to 10 digits long, depending on the project's settings. */
const MAX_DIGITS = 10;

export function CodeField({
  value,
  onChange,
  digits,
  onComplete,
  onSubmit,
  editable = true,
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
  label?: string;
}) {
  const styles = useStyles();
  const scheme = useScheme();
  const [focused, setFocused] = useState(false);
  const boxes = Math.min(MAX_DIGITS, Math.max(digits, value.length));
  const cursor = Math.min(value.length, boxes - 1);

  return (
    <View style={styles.wrap}>
      <View style={styles.row} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        {Array.from({ length: boxes }, (_, i) => (
          <View key={i} style={[styles.box, value[i] ? styles.filled : null, focused && editable && i === cursor ? styles.active : null]}>
            <AppText variant="title" style={styles.digit}>
              {value[i] ?? ''}
            </AppText>
          </View>
        ))}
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

const useStyles = createStyles((c) => ({
  wrap: { justifyContent: 'center' },
  row: { flexDirection: 'row', justifyContent: 'center', gap: Spacing.sm },
  box: {
    flex: 1,
    maxWidth: 52,
    height: 60,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: Radius.md,
    borderWidth: 1.5,
    borderColor: c.border,
    backgroundColor: c.surface,
  },
  filled: { borderColor: c.borderStrong },
  active: { borderColor: c.electric },
  digit: { fontVariant: ['tabular-nums'] },
  // Covers the boxes so every tap lands in the field; its own text and caret stay invisible.
  input: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    opacity: 0.011,
    color: 'transparent',
    fontSize: 16,
    outlineWidth: 0,
  },
}));
