import { View } from 'react-native';
import Animated, { useAnimatedStyle, withTiming, ZoomIn } from 'react-native-reanimated';

import { Icon } from '@/components/icon';
import { PressableScale } from '@/components/pressable-scale';
import { AppText } from '@/components/text';
import { Motion, Radius, Spacing } from '@/constants/theme';
import { haptic } from '@/utils/haptics';
import { createStyles, useColors, useTokens } from '@/theme';
import { softShadow, space } from '@/theme/tokens';

export type OptionState = 'idle' | 'selected' | 'correct' | 'wrong' | 'dim';

const LETTERS = ['A', 'B', 'C', 'D', 'E'];

/** One answer option: letter, text, and a check that pops in when chosen. */
export function QuizOption({
  index,
  text,
  state,
  onPress,
  disabled,
}: {
  index: number;
  text: string;
  state: OptionState;
  onPress: () => void;
  disabled?: boolean;
}) {
  const { color } = useTokens();
  const colors = useColors();
  const styles = useStyles();
  const tone =
    state === 'correct' ? colors.success : state === 'wrong' ? colors.danger : state === 'selected' ? colors.accent : null;
  const frame = useAnimatedStyle(() => ({
    // No outline until the option is picked or marked: idle, the border is the card colour.
    borderColor: withTiming(tone ?? colors.surface, { duration: Motion.base }),
    backgroundColor: withTiming(
      state === 'correct'
        ? colors.successSoft
        : state === 'wrong'
          ? colors.dangerSoft
          : state === 'selected'
            ? colors.surfaceRaised
            : colors.surface,
      { duration: Motion.base },
    ),
    opacity: withTiming(state === 'dim' ? 0.55 : 1, { duration: Motion.base }),
  }));

  return (
    <PressableScale
      onPress={() => {
        haptic.select();
        onPress();
      }}
      disabled={disabled}
      accessibilityRole="radio"
      accessibilityState={{ selected: state === 'selected', disabled }}
      accessibilityLabel={`Option ${LETTERS[index]}: ${text}`}>
      <Animated.View style={[styles.option, frame]}>
        <View style={[styles.letter, tone ? { borderColor: tone, backgroundColor: 'transparent' } : null]}>
          <AppText variant="smallStrong" color={tone ?? colors.textSecondary}>
            {LETTERS[index]}
          </AppText>
        </View>
        <AppText variant="body" style={styles.text}>
          {text}
        </AppText>
        <View style={styles.mark}>
          {state === 'selected' || state === 'correct' ? (
            <Animated.View entering={ZoomIn.duration(Motion.base)} style={[styles.dot, { backgroundColor: tone ?? colors.accentFill }]}>
              <Icon name="check" size={12} color={tone ? color.bg : colors.onAccent} />
            </Animated.View>
          ) : state === 'wrong' ? (
            <Animated.View entering={ZoomIn.duration(Motion.base)} style={[styles.dot, { backgroundColor: colors.danger }]}>
              <Icon name="close" size={11} color={color.bg} />
            </Animated.View>
          ) : (
            <View style={styles.empty} />
          )}
        </View>
      </Animated.View>
    </PressableScale>
  );
}

const useStyles = createStyles((c, scheme) => ({
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    paddingVertical: space.md,
    paddingHorizontal: Spacing.md,
    borderRadius: Radius.md,
    borderWidth: 1,
    ...softShadow(scheme),
  },
  letter: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'transparent',
    backgroundColor: c.fill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: { flex: 1 },
  mark: { width: 24, alignItems: 'center' },
  dot: { width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  empty: { width: 20, height: 20, borderRadius: 10, borderWidth: 1, borderColor: c.borderStrong },
}));
