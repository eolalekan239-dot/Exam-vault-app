import { useRef, type ReactNode } from 'react';
import { Modal, Pressable, StyleSheet, TextInput, View, type TextInputInstance } from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon, type IconName } from '@/components/icon';
import { AppText } from '@/components/text';
import { useModalKeyboard } from '@/hooks/use-keyboard-inset';
import { createStyles, useMotion, useScheme, useTokens } from '@/theme';
import { enterAnimation, fadeIn } from '@/theme/motion';
import { alpha, type as t, noFocusRing, radius, size, softShadow, space } from '@/theme/tokens';
import { PressableScale } from '@/ui/pressable-scale';
import { haptic } from '@/utils/haptics';

export type ComposerKind<T extends string> = { value: T; icon: IconName; label: string };

/**
 * Quick capture: a card that floats just above the keyboard with one multiline field and a
 * "Create →" action, and a detached row of icon pills under it to pick what the text becomes
 * (a note, a task, a reminder, a question for the AI).
 */
export function FloatingComposer<T extends string>({
  visible,
  onClose,
  value,
  onChangeText,
  onSubmit,
  placeholder = "What's on your mind?",
  submitLabel = 'Create',
  kinds,
  kind,
  onKindChange,
  hint,
}: {
  visible: boolean;
  onClose: () => void;
  value: string;
  onChangeText: (text: string) => void;
  onSubmit: () => void;
  placeholder?: string;
  submitLabel?: string;
  kinds?: ComposerKind<T>[];
  kind?: T;
  onKindChange?: (kind: T) => void;
  /** A line under the field, like where the note will be saved. */
  hint?: ReactNode;
}) {
  const scheme = useScheme();
  const { color } = useTokens();
  const styles = useStyles();
  const level = useMotion();
  const insets = useSafeAreaInsets();
  const keyboard = useModalKeyboard();
  const input = useRef<TextInputInstance>(null);
  const ready = value.trim().length > 0;

  return (
    <Modal visible={visible} transparent animationType="none" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <View style={styles.root} onLayout={keyboard.onLayout}>
        <Animated.View entering={fadeIn(level)} style={[StyleSheet.absoluteFill, styles.scrim]}>
          <Pressable style={styles.flex} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" />
        </Animated.View>
        {/* Just above the keyboard, which also covers the navigation bar. */}
        <View style={[styles.stack, { paddingBottom: keyboard.open ? space.md : Math.max(insets.bottom, space.md), marginBottom: keyboard.lift }]}>
          <Animated.View entering={enterAnimation(level, 0)} style={styles.card}>
            <TextInput
              ref={input}
              value={value}
              onChangeText={onChangeText}
              placeholder={placeholder}
              placeholderTextColor={color.textFaint}
              selectionColor={color.accent}
              cursorColor={color.accent}
              keyboardAppearance={scheme}
              multiline
              autoFocus
              maxLength={2000}
              accessibilityLabel={placeholder}
              style={styles.input}
            />
            <View style={styles.footer}>
              <View style={styles.flex}>{hint}</View>
              <PressableScale
                scaleTo={0.95}
                disabled={!ready}
                hitSlop={8}
                onPress={() => {
                  haptic.success();
                  onSubmit();
                }}
                accessibilityLabel={submitLabel}
                accessibilityState={{ disabled: !ready }}
                style={[styles.submit, ready && styles.submitReady]}>
                <AppText variant="label" color={ready ? color.white : color.textFaint}>
                  {submitLabel}
                </AppText>
                <Icon name="arrowRight" size={15} color={ready ? color.white : color.textFaint} />
              </PressableScale>
            </View>
          </Animated.View>
          {kinds?.length ? (
            <Animated.View entering={enterAnimation(level, 1)} style={styles.kinds} accessibilityRole="radiogroup">
              {kinds.map((k) => {
                const selected = k.value === kind;
                return (
                  <PressableScale
                    key={k.value}
                    scaleTo={0.92}
                    onPress={() => {
                      haptic.select();
                      onKindChange?.(k.value);
                      input.current?.focus();
                    }}
                    accessibilityRole="radio"
                    accessibilityLabel={k.label}
                    accessibilityState={{ selected, checked: selected }}
                    style={[styles.kind, selected && styles.kindSelected]}>
                    <Icon name={k.icon} size={18} color={selected ? color.accent : color.textMuted} />
                    {selected ? (
                      <AppText variant="label" color={color.text}>
                        {k.label}
                      </AppText>
                    ) : null}
                  </PressableScale>
                );
              })}
            </Animated.View>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}

const useStyles = createStyles((_c, scheme, { color }) => ({
  flex: { flex: 1 },
  root: { flex: 1, justifyContent: 'flex-end' },
  scrim: { backgroundColor: alpha(color.bg, 0.78) },
  stack: { paddingHorizontal: space.md, gap: space.sm, width: '100%', maxWidth: size.maxContent, alignSelf: 'center' },
  card: {
    gap: space.sm,
    padding: space.lg,
    borderRadius: radius.card,
    backgroundColor: color.card,
    ...softShadow(scheme),
  },
  input: { ...t.body, color: color.text, minHeight: 64, maxHeight: 180, textAlignVertical: 'top', padding: 0, ...noFocusRing },
  footer: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  submit: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    height: 34,
    paddingHorizontal: space.md + space.xxs,
    borderRadius: radius.pill,
    backgroundColor: color.cardHigh,
  },
  submitReady: { backgroundColor: color.primary },
  kinds: {
    flexDirection: 'row',
    alignSelf: 'flex-start',
    gap: space.xxs,
    padding: space.xs,
    borderRadius: radius.pill,
    backgroundColor: color.fill,
  },
  kind: {
    minWidth: size.touch,
    height: size.touch - 4,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
  },
  kindSelected: { backgroundColor: color.cardHigh },
}));
