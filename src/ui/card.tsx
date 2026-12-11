import { LinearGradient } from 'expo-linear-gradient';
import type { ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { Icon, type IconName } from '@/components/icon';
import { AppText } from '@/components/text';
import { alpha, color, radius, space } from '@/theme/tokens';
import { IconButton } from '@/ui/button';
import { PressableScale } from '@/ui/pressable-scale';
import { haptic } from '@/utils/haptics';

export type CardVariant = 'default' | 'raised' | 'outline' | 'hero';

/**
 * The dark card: one step above the canvas with a 1 px hairline, 20 pt corners, no shadow.
 * `raised` sits a step higher, `outline` has no fill, `hero` gets the deep-blue wash used for
 * focal cards. With `onPress` the whole card is tappable.
 */
export function Card({
  children,
  variant = 'default',
  onPress,
  style,
  padded = true,
  accessibilityLabel,
}: {
  children: ReactNode;
  variant?: CardVariant;
  onPress?: () => void;
  style?: StyleProp<ViewStyle>;
  padded?: boolean;
  accessibilityLabel?: string;
}) {
  const body = (
    <>
      {variant === 'hero' ? (
        <LinearGradient
          colors={[alpha(color.primary, 0.42), alpha(color.primary, 0.1), color.card]}
          start={{ x: 0, y: 0 }}
          end={{ x: 1, y: 1 }}
          style={StyleSheet.absoluteFill}
        />
      ) : null}
      {children}
    </>
  );
  const look = [styles.card, LOOK[variant], padded && styles.padded, style];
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

const TONE: Record<PromoTone, string> = {
  primary: color.primary,
  accent: color.accent,
  success: color.success,
  warning: color.warning,
  danger: color.danger,
};

/**
 * A "For you" callout: title and body on the left, a small action pill under them and art on
 * the right (an icon on a glowing tile, or your own node). Optional dismiss and "more" buttons.
 */
export function PromoCard({
  title,
  body,
  action,
  onAction,
  onPress,
  icon,
  art,
  tone = 'primary',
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
  art?: ReactNode;
  tone?: PromoTone;
  onDismiss?: () => void;
  eyebrow?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const hue = TONE[tone];
  const content = (
    <>
      <LinearGradient
        colors={[alpha(hue, 0.26), alpha(hue, 0.08)]}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={StyleSheet.absoluteFill}
      />
      <View style={styles.promoText}>
        {eyebrow ? (
          <AppText variant="eyebrow" color={tone === 'primary' ? color.accent : hue}>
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
            style={styles.promoAction}>
            <AppText variant="label" color={color.bg}>
              {action}
            </AppText>
          </PressableScale>
        ) : null}
      </View>
      {art ??
        (icon ? (
          <View style={[styles.art, { backgroundColor: alpha(hue, 0.22), borderColor: alpha(hue, 0.4) }]}>
            <Icon name={icon} size={34} color={tone === 'primary' ? color.accent : hue} />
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
      <PressableScale onPress={onPress} accessibilityLabel={title} style={[styles.card, styles.promo, style]}>
        {content}
      </PressableScale>
    );
  }
  return <View style={[styles.card, styles.promo, style]}>{content}</View>;
}

const LOOK: Record<CardVariant, ViewStyle> = {
  default: { backgroundColor: color.card },
  raised: { backgroundColor: color.cardHigh },
  outline: { backgroundColor: 'transparent' },
  hero: { backgroundColor: color.card, borderColor: alpha(color.accent, 0.22) },
};

const styles = StyleSheet.create({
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
    backgroundColor: color.white,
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
});
