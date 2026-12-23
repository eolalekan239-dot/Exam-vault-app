import { useState, type ReactNode } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';

import { Icon, type IconName } from '@/components/icon';
import { AppText } from '@/components/text';
import { createStyles, createThemed, useMotion, useTokens } from '@/theme';
import { timing } from '@/theme/motion';
import { alpha, quietSurface, radius, size, softShadow, space, type as t } from '@/theme/tokens';
import { useOnCard } from '@/ui/on-card';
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
  tight,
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
  /** Narrower sides, so the label fits beside other buttons in a row on a small phone. */
  tight?: boolean;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
  accessibilityHint?: string;
}) {
  const styles = useStyles();
  const looks = useLooks();
  const quiet = useQuietSurface();
  const level = useMotion();
  const inactive = !!disabled && !loading;
  // A button that waited in its disabled state fades its colour in when it becomes ready.
  const [waited, setWaited] = useState(inactive);
  if (inactive && !waited) setWaited(true);

  const look = inactive ? looks.inactive : variant === 'secondary' ? { box: quiet, fg: looks.secondary.fg } : looks[variant];
  const content = (
    <View
      style={[
        styles.base,
        compact ? styles.compact : styles.regular,
        tight ? styles.tight : null,
        { borderRadius: pill || compact ? radius.pill : radius.button },
        look.box,
      ]}>
      {loading ? <Shimmer strength={variant === 'primary' ? 0.28 : 0.1} /> : null}
      {icon ? <Icon name={icon} size={compact ? 16 : 18} color={look.fg} /> : null}
      <AppText variant={compact ? 'label' : 'bodyStrong'} color={look.fg} style={styles.label}>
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
  const quiet = useQuietSurface();
  const iconLooks = useIconLooks();
  const look = variant === 'surface' ? { box: quiet, fg: iconLooks.surface.fg } : iconLooks[variant];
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
    // The box comes from `useQuietSurface()`: its own soft card on the page, the soft fill on a card.
    secondary: { box: {}, fg: color.text },
    ghost: { box: {}, fg: color.accent },
    danger: { box: { backgroundColor: alpha(color.danger, 0.1) }, fg: color.danger },
    // A white pill with dark ink in both schemes (it sits on coloured promo cards).
    light: { box: { backgroundColor: color.white }, fg: scheme === 'dark' ? color.bg : color.text },
    inactive: { box: { backgroundColor: color.cardHigh }, fg: color.textFaint },
  }),
);

const useIconLooks = createThemed(
  ({ color }, scheme): Record<'surface' | 'ghost' | 'primary' | 'glass', Look> => ({
    // As `secondary`: the box comes from `useQuietSurface()`.
    surface: { box: {}, fg: color.text },
    ghost: { box: {}, fg: color.text },
    primary: { box: { backgroundColor: color.primary }, fg: color.white },
    // Over a map or photo: a near-solid disc with the soft shadow in light.
    glass: { box: { backgroundColor: alpha(color.surface, 0.92), ...softShadow(scheme) }, fg: color.text },
  }),
);

/** A quiet control's box: its own soft card on the page, the soft fill on a card or sheet. */
function useQuietSurface(): ViewStyle {
  const { color, scheme } = useTokens();
  return quietSurface(color, scheme, useOnCard());
}

const useStyles = createStyles((_c, _scheme, { color }) => ({
  base: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    overflow: 'hidden',
  },
  // At least this tall; a label too long for one line wraps, centred, and the button grows.
  regular: { minHeight: size.button, paddingHorizontal: space.xl, paddingVertical: space.sm },
  compact: { minHeight: size.buttonSmall, paddingHorizontal: space.lg, paddingVertical: space.xs },
  label: { flexShrink: 1, textAlign: 'center' },
  tight: { paddingHorizontal: space.md },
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
