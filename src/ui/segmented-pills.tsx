import { View, type StyleProp, type ViewStyle } from 'react-native';

import { Icon, type IconName } from '@/components/icon';
import { AppText } from '@/components/text';
import { createStyles, useTokens } from '@/theme';
import { radius, size, space, type AccentName } from '@/theme/tokens';
import { PressableScale } from '@/ui/pressable-scale';
import { haptic } from '@/utils/haptics';

/** `accent` fills the chosen pill with that colour's light tone (Going green, Maybe amber, Skip coral). */
export type PillOption<T extends string> = { value: T; label: string; icon?: IconName; accent?: AccentName };

/**
 * A row of outline pills with one choice filled blue, or in the option's own accent (Going /
 * Maybe / Skip, Lecture / Exam / Task). `value` may be null when nothing is chosen yet.
 */
export function SegmentedPills<T extends string>({
  options,
  value,
  onChange,
  stretch,
  style,
  accessibilityLabel,
}: {
  options: PillOption<T>[];
  value: T | null;
  onChange: (value: T) => void;
  /** Share the row's width equally instead of hugging the labels. */
  stretch?: boolean;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}) {
  const { accents, color } = useTokens();
  const styles = useStyles();
  return (
    <View style={[styles.row, style]} accessibilityRole="radiogroup" accessibilityLabel={accessibilityLabel}>
      {options.map((option) => {
        const selected = option.value === value;
        const hue = option.accent ? accents[option.accent].fg : null;
        // A light accent fill takes dark text; the brand blue fill takes white.
        const fg = selected ? (hue ? color.bg : color.white) : color.text;
        return (
          <PressableScale
            key={option.value}
            scaleTo={0.95}
            onPress={() => {
              if (selected) return;
              haptic.select();
              onChange(option.value);
            }}
            hitSlop={{ top: (size.touch - 38) / 2, bottom: (size.touch - 38) / 2 }}
            accessibilityRole="radio"
            accessibilityLabel={option.label}
            accessibilityState={{ selected, checked: selected }}
            style={[styles.pill, selected ? styles.selected : styles.idle, selected && hue ? { backgroundColor: hue } : null, stretch && styles.stretch]}>
            {option.icon ? <Icon name={option.icon} size={15} color={fg} /> : null}
            <AppText variant="label" color={fg} style={styles.label}>
              {option.label}
            </AppText>
          </PressableScale>
        );
      })}
    </View>
  );
}

const useStyles = createStyles((_c, _scheme, { color }) => ({
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  pill: {
    minHeight: 38,
    paddingVertical: space.xs,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    paddingHorizontal: space.lg,
    borderRadius: radius.pill,
  },
  // A soft fill, no outline; the chosen pill is solid.
  idle: { backgroundColor: color.fill },
  selected: { backgroundColor: color.primary },
  // Pills that share the row are as wide as it allows, so they need less room either side.
  stretch: { flex: 1, paddingHorizontal: space.sm },
  // Shown whole: a label too long for its pill wraps, centred, and the pill grows.
  label: { flexShrink: 1, textAlign: 'center' },
}));
