import { LinearGradient } from 'expo-linear-gradient';
import type { ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { Icon, type IconName } from '@/components/icon';
import { AppText } from '@/components/text';
import { createStyles, createThemed, useTokens } from '@/theme';
import { alpha, radius, space, tint, type AccentName } from '@/theme/tokens';
import { IconButton } from '@/ui/button';
import { Emblem, type EmblemName } from '@/ui/emblems';
import { PressableScale } from '@/ui/pressable-scale';
import { haptic } from '@/utils/haptics';

export type CardVariant = 'default' | 'raised' | 'outline' | 'hero';

/**
 * The dark card: one step above the canvas with a 1 px hairline, 20 pt corners, no shadow.
 * `raised` sits a step higher, `outline` has no fill, `hero` gets the deep-blue wash used for
 * focal cards (or, with `accent`, that section's wash). With `onPress` the whole card is tappable.
 */
export function Card({
  children,
  variant = 'default',
  accent,
  onPress,
  style,
  padded = true,
  accessibilityLabel,
}: {
  children: ReactNode;
  variant?: CardVariant;
  /** The hero wash in a section's colour (teal for the Study Notebook, say) instead of brand blue. */
  accent?: AccentName;
  onPress?: () => void;
  style?: StyleProp<ViewStyle>;
  padded?: boolean;
  accessibilityLabel?: string;
}) {
  const { accents, color, scheme } = useTokens();
  const styles = useStyles();
  const looks = useLooks();
  const wash = accent ? accents[accent].solid : color.primary;
  // On white the same wash reads much stronger, so light mode uses about half.
  const strength = scheme === 'dark' ? 1 : 0.45;
  const body = (
    <>
      {variant === 'hero' ? (
        <LinearGradient
          colors={[alpha(wash, (accent ? 0.3 : 0.42) * strength), alpha(wash, (accent ? 0.08 : 0.1) * strength), color.card]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={StyleSheet.absoluteFill}
        />
      ) : null}
      {children}
    </>
  );
  const look = [styles.card, looks[variant], variant === 'hero' && accent ? { borderColor: alpha(accents[accent].fg, 0.22) } : null, padded && styles.padded, style];
  if (onPress) {
    return (
      <PressableScale
        onPress={() => {
          haptic.tap();
          onPress();
        }}
        highlight
        accessibilityLabel={accessibilityLabel}
        style={look}>
        {body}
      </PressableScale>
    );
  }
  return <View style={look}>{body}</View>;
}

export type PromoTone = 'primary' | 'accent' | 'success' | 'warning' | 'danger';

/** The older tone names, as accents. */
const TONE_ACCENT: Record<PromoTone, AccentName> = {
  primary: 'blue',
  accent: 'sky',
  success: 'green',
  warning: 'amber',
  danger: 'coral',
};

/**
 * A "For you" callout in one accent: a gradient from the accent's tint (28%) down to the card,
 * white title and body on the left, a light accent pill under them, and an emblem (or an icon
 * on a tinted tile) on the right. Optional dismiss button. Use a different accent per card on
 * the same shelf.
 */
export function PromoCard({
  title,
  body,
  action,
  onAction,
  onPress,
  icon,
  emblem,
  floatEmblem = false,
  art,
  tone = 'primary',
  accent: accentProp,
  onDismiss,
  eyebrow,
  style,
}: {
  title: string;
  body?: string;
  action?: string;
  onAction?: () => void;
  onPress?: () => void;
  icon?: IconName;
  /** Art on the right; takes the place of `icon`. */
  emblem?: EmblemName;
  /** Only the screen's hero card floats its emblem. */
  floatEmblem?: boolean;
  art?: ReactNode;
  /** @deprecated Use `accent`. */
  tone?: PromoTone;
  accent?: AccentName;
  onDismiss?: () => void;
  eyebrow?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const { accents, color } = useTokens();
  const styles = useStyles();
  const accent = accentProp ?? TONE_ACCENT[tone];
  const hue = accents[accent];
  const content = (
    <>
      <LinearGradient colors={[tint(accent, 0.28), color.card]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
      <View style={styles.promoText}>
        {eyebrow ? (
          <AppText variant="eyebrow" color={hue.fg}>
            {eyebrow}
          </AppText>
        ) : null}
        <AppText variant="headline" numberOfLines={3}>
          {title}
        </AppText>
        {body ? (
          <AppText variant="small" color={color.textMuted} numberOfLines={3}>
            {body}
          </AppText>
        ) : null}
        {action && onAction ? (
          <PressableScale
            scaleTo={0.95}
            onPress={() => {
              haptic.tap();
              onAction();
            }}
            hitSlop={6}
            accessibilityLabel={action}
            style={[styles.promoAction, { backgroundColor: hue.fg }]}>
            <AppText variant="label" color={color.bg}>
              {action}
            </AppText>
          </PressableScale>
        ) : null}
      </View>
      {art ??
        (emblem ? (
          <Emblem name={emblem} accent={accent} size={72} float={floatEmblem} />
        ) : icon ? (
          <View style={[styles.art, { backgroundColor: tint(accent, 0.22), borderColor: alpha(hue.fg, 0.4) }]}>
            <Icon name={icon} size={34} color={hue.fg} />
          </View>
        ) : null)}
      {onDismiss ? (
        <View style={styles.dismiss}>
          <IconButton icon="close" label="Dismiss" variant="ghost" size={32} color={color.textMuted} onPress={onDismiss} />
        </View>
      ) : null}
    </>
  );
  if (onPress) {
    return (
      <PressableScale onPress={onPress} accessibilityLabel={title} style={[styles.card, styles.promo, { borderColor: alpha(hue.fg, 0.2) }, style]}>
        {content}
      </PressableScale>
    );
  }
  return <View style={[styles.card, styles.promo, { borderColor: alpha(hue.fg, 0.2) }, style]}>{content}</View>;
}

const useLooks = createThemed(
  ({ color }): Record<CardVariant, ViewStyle> => ({
    default: { backgroundColor: color.card },
    raised: { backgroundColor: color.cardHigh },
    outline: { backgroundColor: 'transparent' },
    hero: { backgroundColor: color.card, borderColor: alpha(color.accent, 0.22) },
  }),
);

const useStyles = createStyles((_c, _scheme, { color }) => ({
  card: {
    borderRadius: radius.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: color.border,
    overflow: 'hidden',
    gap: space.sm,
  },
  padded: { padding: space.lg },
  promo: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.lg,
    padding: space.lg,
    backgroundColor: color.card,
    minHeight: 120,
  },
  promoText: { flex: 1, gap: space.xs },
  promoAction: {
    alignSelf: 'flex-start',
    marginTop: space.sm,
    paddingHorizontal: space.md + space.xxs,
    height: 32,
    justifyContent: 'center',
    borderRadius: radius.pill,
  },
  art: {
    width: 76,
    height: 76,
    borderRadius: 22,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dismiss: { position: 'absolute', top: 4, right: 4 },
}));
