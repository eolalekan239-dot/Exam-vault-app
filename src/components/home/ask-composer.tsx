import { useEffect, useRef } from 'react';
import { KeyboardAvoidingView, Modal, Pressable, StyleSheet, TextInput, View, type TextInputInstance } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { AskTools, type AskToolHandlers } from '@/components/home/ask-tools';
import { Icon } from '@/components/icon';
import { AppText } from '@/components/text';
import { createStyles, useMotion, useTokens } from '@/theme';
import { springs, timing } from '@/theme/motion';
import { alpha, moduleAccent, noFocusRing, radius, size, space, type as t } from '@/theme/tokens';
import { useModalMount } from '@/ui/bottom-sheet';
import { CornerTint } from '@/ui/corner-tint';

/** How far below its resting place the composer starts its lift. */
const LIFT = 28;

/**
 * The Home AI box, lifted into a card that floats just above the keyboard (Craft's quick capture):
 * it springs up from a little lower and a touch smaller while the page behind dims slightly, and
 * sinks back the same way. Reduced motion fades it in and out instead.
 */
export function AskComposer({
  visible,
  onClose,
  value,
  onChangeText,
  placeholder,
  ...tools
}: AskToolHandlers & {
  visible: boolean;
  onClose: () => void;
  value: string;
  onChangeText: (text: string) => void;
  /** The example prompt the box was showing when it was tapped. */
  placeholder: string;
}) {
  const styles = useStyles();
  const { mounted, unmount } = useModalMount(visible);
  if (!mounted) return null;
  return (
    <Modal visible transparent animationType="none" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <KeyboardAvoidingView behavior="padding" style={styles.root}>
        <ComposerBody visible={visible} onClose={onClose} onHidden={unmount} value={value} onChangeText={onChangeText} placeholder={placeholder} {...tools} />
      </KeyboardAvoidingView>
    </Modal>
  );
}

function ComposerBody({
  visible,
  onClose,
  onHidden,
  value,
  onChangeText,
  placeholder,
  ...tools
}: AskToolHandlers & {
  visible: boolean;
  onClose: () => void;
  onHidden: () => void;
  value: string;
  onChangeText: (text: string) => void;
  placeholder: string;
}) {
  const { accents, color, scheme } = useTokens();
  const styles = useStyles();
  const reduced = useMotion() === 'reduced';
  const insets = useSafeAreaInsets();
  const input = useRef<TextInputInstance>(null);
  // 0 = resting in the card on Home; 1 = floating above the keyboard.
  const lift = useSharedValue(0);

  useEffect(() => {
    if (visible) {
      lift.set(reduced ? withTiming(1, { duration: timing.reduced }) : withSpring(1, springs.sheet));
      return;
    }
    input.current?.blur();
    const duration = reduced ? timing.reduced : timing.fast;
    lift.set(
      withTiming(0, { duration }, (finished) => {
        if (finished) scheduleOnRN(onHidden);
      }),
    );
    // If something stops the animation, the composer still goes.
    const fallback = setTimeout(onHidden, duration + 600);
    return () => clearTimeout(fallback);
  }, [visible, reduced, lift, onHidden]);

  const scrim = useAnimatedStyle(() => ({ opacity: Math.max(0, Math.min(1, lift.get())) }));
  const card = useAnimatedStyle(() => {
    const value = lift.get();
    const opacity = Math.max(0, Math.min(1, value * 1.6));
    if (reduced) return { opacity };
    return { opacity, transform: [{ translateY: (1 - value) * LIFT }, { scale: 0.97 + 0.03 * value }] };
  });

  const ready = value.trim().length > 0;
  const violet = accents[moduleAccent.ai];

  return (
    <>
      <Animated.View style={[StyleSheet.absoluteFill, styles.scrim, scrim]}>
        <Pressable style={styles.flex} onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" />
      </Animated.View>
      <Animated.View style={[styles.stack, { paddingBottom: Math.max(insets.bottom, space.md) }, card]}>
        <View style={styles.card}>
          <CornerTint color={violet.solid} opacity={scheme === 'dark' ? 0.18 : 0.1} />
          <View style={styles.head}>
            <Icon name="sparkles" size={14} color={violet.fg} />
            <AppText variant="caption" color={color.textMuted} style={styles.flex}>
              SchoolVault AI
            </AppText>
          </View>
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
            maxLength={4000}
            accessibilityLabel="Ask SchoolVault AI"
            style={styles.input}
          />
          <AskTools ready={ready} {...tools} />
        </View>
      </Animated.View>
    </>
  );
}

const useStyles = createStyles((_c, scheme, { color }) => ({
  flex: { flex: 1 },
  root: { flex: 1, justifyContent: 'flex-end' },
  // A slight dim, not the heavier one under sheets: the page should still show through.
  scrim: { backgroundColor: alpha(color.black, scheme === 'dark' ? 0.45 : 0.25) },
  stack: { paddingHorizontal: space.md, width: '100%', maxWidth: size.maxContent, alignSelf: 'center' },
  card: {
    gap: space.sm,
    padding: space.md,
    paddingTop: space.md,
    borderRadius: radius.card,
    backgroundColor: color.card,
    borderWidth: 1,
    borderColor: color.border,
    overflow: 'hidden',
  },
  head: { flexDirection: 'row', alignItems: 'center', gap: space.xs + space.xxs, paddingHorizontal: space.xs },
  input: {
    ...t.body,
    color: color.text,
    minHeight: 72,
    maxHeight: 180,
    textAlignVertical: 'top',
    paddingHorizontal: space.xs,
    paddingVertical: 0,
    ...noFocusRing,
  },
}));
