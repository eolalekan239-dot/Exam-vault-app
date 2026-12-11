import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { Icon, type IconName } from '@/components/icon';
import { AppText } from '@/components/text';
import { accents, alpha, color, radius, space, type AccentName } from '@/theme/tokens';

export type Tone = 'neutral' | 'accent' | 'primary' | 'success' | 'warning' | 'danger' | 'info';

/** Status colours: success green, warning amber, error coral, info sky; `primary` is brand blue. */
export const TONE_HUE: Record<Tone, string> = {
  neutral: color.textMuted,
  accent: color.accent,
  primary: accents.blue.fg,
  success: color.success,
  warning: color.warning,
  danger: color.danger,
  info: color.info,
};
const HUE = TONE_HUE;

/**
 * A credential pill: icon, bold label, muted detail ("Verified", "4.8 (150)", "Official site").
 */
export function TrustBadge({
  icon,
  label,
  detail,
  tone = 'accent',
  accent,
  style,
}: {
  icon?: IconName;
  label: string;
  detail?: string;
  tone?: Tone;
  /** A section's colour for the icon instead of a status colour. */
  accent?: AccentName;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View style={[styles.trust, style]} accessible accessibilityLabel={detail ? `${label} ${detail}` : label}>
      {icon ? <Icon name={icon} size={14} color={accent ? accents[accent].fg : HUE[tone]} /> : null}
      <AppText variant="label" numberOfLines={1}>
        {label}
      </AppText>
      {detail ? (
        <AppText variant="caption" color={color.textMuted} tabular numberOfLines={1}>
          {detail}
        </AppText>
      ) : null}
    </View>
  );
}

/**
 * A small status label: a coloured dot (or icon) and text on a tint ("Live", "Moderate",
 * "Private", "Synced").
 */
export function StatusPill({
  label,
  tone = 'neutral',
  accent,
  icon,
  dot = !icon,
  style,
}: {
  label: string;
  tone?: Tone;
  /** A section's colour (a calendar category, a module) instead of a status colour. */
  accent?: AccentName;
  icon?: IconName;
  dot?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const hue = accent ? accents[accent].fg : HUE[tone];
  const neutral = !accent && tone === 'neutral';
  return (
    <View style={[styles.status, { backgroundColor: neutral ? color.cardHigh : alpha(hue, 0.14) }, style]}>
      {dot ? <View style={[styles.dot, { backgroundColor: hue }]} /> : null}
      {icon ? <Icon name={icon} size={12} color={hue} /> : null}
      <AppText variant="caption" color={neutral ? color.textMuted : hue} style={styles.statusText} numberOfLines={1}>
        {label}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  trust: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    height: 30,
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
    backgroundColor: color.cardHigh,
    alignSelf: 'flex-start',
  },
  status: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    paddingHorizontal: space.sm,
    paddingVertical: space.xxs,
    borderRadius: radius.pill,
    alignSelf: 'flex-start',
  },
  dot: { width: 6, height: 6, borderRadius: 3 },
  statusText: { fontWeight: '600' },
});
