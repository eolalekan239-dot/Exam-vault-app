import { useState, type ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';

import { Icon, type IconName } from '@/components/icon';
import { AppText } from '@/components/text';
import { createStyles, createThemed, useMotion, useTokens } from '@/theme';
import { timing } from '@/theme/motion';
import { alpha, radius, size, space, type as t } from '@/theme/tokens';
import { PressableScale } from '@/ui/pressable-scale';
import { Shimmer } from '@/ui/skeleton';
import { haptic } from '@/utils/haptics';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'light';

/**
 * Buttons: `primary` is a filled blue CTA with white text; `secondary` an outline; `ghost` an
 * accent text button; `danger` a red outline; `light` a white pill for promo cards.
 * `pill` rounds it fully (the welcome screen's "Get started →"). While `loading` a shimmer
 * sweeps across it instead of a spinner.
 */
export function Button({
  label,
  onPress,
  variant = 'primary',
  icon,
  iconRight,
  loading,
  disabled,
  pill,
  compact,
  style,
  accessibilityLabel,
  accessibilityHint,
}: {
  label: string;
  onPress: () => void;
  variant?: ButtonVariant;
  icon?: IconName;
  iconRight?: IconName;
  loading?: boolean;
  disabled?: boolean;
  pill?: boolean;
  /** 40 pt tall and hugging its label, for rows and cards. */
  compact?: boolean;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
  accessibilityHint?: string;
}) {
  const styles = useStyles();
  const looks = useLooks();
  const level = useMotion();
  const inactive = !!disabled && !loading;
  // A button that waited in its disabled state fades its colour in when it becomes ready.
  const [waited, setWaited] = useState(inactive);
  if (inactive && !waited) setWaited(true);

  const look = inactive ? looks.inactive : looks[variant];
  const content = (
    <View
      style={[
        styles.base,
        compact ? styles.compact : styles.regular,
        { borderRadius: pill || compact ? radius.pill : radius.button },
        look.box,
      ]}>
      {loading ? <Shimmer strength={variant === 'primary' ? 0.28 : 0.1} /> : null}
      {icon ? <Icon name={icon} size={compact ? 16 : 18} color={look.fg} /> : null}
      <AppText variant={compact ? 'label' : 'bodyStrong'} color={look.fg} numberOfLines={1}>
        {label}
      </AppText>
      {iconRight ? <Icon name={iconRight} size={compact ? 16 : 18} color={look.fg} /> : null}
    </View>
  );

  return (
    <PressableScale
      onPress={() => {
        haptic.tap();
        onPress();
      }}
      disabled={disabled || loading}
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{ disabled: !!(disabled || loading), busy: !!loading }}
      hitSlop={compact ? 4 : 0}
      style={[compact ? styles.hug : null, style]}>
      {!inactive && waited && level !== 'reduced' ? (
        <Animated.View entering={FadeIn.duration(timing.base)}>{content}</Animated.View>
      ) : (
        content
      )}
    </PressableScale>
  );
}

/** Round icon-only button. Always at least 44 × 44 to the finger; `label` is read aloud. */
export function IconButton({
  icon,
  onPress,
  label,
  disabled,
  variant = 'surface',
  size: diameter = size.iconButton,
  color: tint,
  badge,
}: {
  icon: IconName;
  onPress: () => void;
  label: string;
  disabled?: boolean;
  variant?: 'surface' | 'ghost' | 'primary' | 'glass';
  size?: number;
  color?: string;
  /** A count in a red dot on the corner (unread alerts). */
  badge?: number;
}) {
  const { color } = useTokens();
  const styles = useStyles();
  const look = useIconLooks()[variant];
  const slop = Math.max(0, (size.touch - diameter) / 2);
  return (
    <PressableScale
      scaleTo={0.92}
      onPress={() => {
        haptic.tap();
        onPress();
      }}
      disabled={disabled}
      accessibilityLabel={badge ? `${label}, ${badge} unread` : label}
      accessibilityState={{ disabled: !!disabled }}
      hitSlop={slop}
      style={[styles.iconButton, { width: diameter, height: diameter, borderRadius: diameter / 2 }, look.box, disabled && styles.disabled]}>
      <Icon name={icon} size={Math.round(diameter * 0.46)} color={tint ?? look.fg} />
      {badge ? (
        <View style={styles.badge} pointerEvents="none">
          <AppText variant="caption" color={color.white} tabular style={styles.badgeText}>
            {badge > 99 ? '99+' : badge}
          </AppText>
        </View>
      ) : null}
    </PressableScale>
  );
}

/**
 * Floating action button: a 56 pt blue circle, or a pill with a label ("+ Create post").
 * Place it yourself (usually bottom-right above the tab bar).
 */
export function Fab({
  icon = 'plus',
  label,
  onPress,
  accessibilityLabel,
  style,
  children,
}: {
  icon?: IconName;
  label?: string;
  onPress: () => void;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
  /** Replaces the icon (the AI entry point puts its glowing mark here). */
  children?: ReactNode;
}) {
  const { color } = useTokens();
  const styles = useStyles();
  return (
    <PressableScale
      scaleTo={0.94}
      onPress={() => {
        haptic.tap();
        onPress();
      }}
      accessibilityLabel={accessibilityLabel ?? label ?? 'Create'}
      style={[styles.fab, label ? styles.fabPill : null, style]}>
      {children ?? <Icon name={icon} size={24} color={color.white} />}
      {label ? (
        <AppText variant="bodyStrong" color={color.white}>
          {label}
        </AppText>
      ) : null}
    </PressableScale>
  );
}

type Look = { box: ViewStyle; fg: string };

const useLooks = createThemed(
  ({ color }, scheme): Record<ButtonVariant | 'inactive', Look> => ({
    primary: { box: { backgroundColor: color.primary }, fg: color.white },
    secondary: { box: { borderWidth: 1, borderColor: color.borderStrong, backgroundColor: color.card }, fg: color.text },
    ghost: { box: {}, fg: color.accent },
    danger: { box: { borderWidth: 1, borderColor: alpha(color.danger, 0.5), backgroundColor: alpha(color.danger, 0.08) }, fg: color.danger },
    // A white pill with dark ink in both schemes (it sits on coloured promo cards).
    light: { box: { backgroundColor: color.white }, fg: scheme === 'dark' ? color.bg : color.text },
    inactive: { box: { backgroundColor: color.cardHigh }, fg: color.textFaint },
  }),
);

const useIconLooks = createThemed(
  ({ color }): Record<'surface' | 'ghost' | 'primary' | 'glass', Look> => ({
    surface: { box: { backgroundColor: color.card, borderWidth: StyleSheet.hairlineWidth, borderColor: color.borderStrong }, fg: color.text },
    ghost: { box: {}, fg: color.text },
    primary: { box: { backgroundColor: color.primary }, fg: color.white },
    glass: { box: { backgroundColor: alpha(color.surface, 0.86), borderWidth: StyleSheet.hairlineWidth, borderColor: color.borderStrong }, fg: color.text },
  }),
);

const useStyles = createStyles((_c, _scheme, { color }) => ({
  base: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    overflow: 'hidden',
  },
  regular: { height: size.button, paddingHorizontal: space.xl },
  compact: { height: size.buttonSmall, paddingHorizontal: space.lg },
  hug: { alignSelf: 'flex-start' },
  disabled: { opacity: 0.4 },
  iconButton: { alignItems: 'center', justifyContent: 'center' },
  badge: {
    position: 'absolute',
    top: -3,
    right: -5,
    minWidth: 18,
    height: 18,
    paddingHorizontal: space.xs,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.dangerSolid,
    borderWidth: 2,
    borderColor: color.bg,
  },
  badgeText: t.badge,
  fab: {
    minWidth: size.fab,
    height: size.fab,
    borderRadius: size.fab / 2,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    backgroundColor: color.primary,
  },
  fabPill: { paddingHorizontal: space.xl, height: 52, borderRadius: 26 },
}));
