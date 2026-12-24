import { View, type StyleProp, type ViewStyle } from 'react-native';

import { Icon, type IconName } from '@/components/icon';
import { AppText } from '@/components/text';
import { createStyles, createThemed, useTokens, type Tokens } from '@/theme';
import { alpha, radius, space, type AccentName } from '@/theme/tokens';

export type Tone = 'neutral' | 'accent' | 'primary' | 'success' | 'warning' | 'danger' | 'info';

/** Status colours: success green, warning amber, error coral, info sky; `primary` is brand blue. */
export const toneHue = ({ color, accents }: Tokens): Record<Tone, string> => ({
  neutral: color.textMuted,
  accent: color.accent,
  primary: accents.blue.fg,
  success: color.success,
  warning: color.warning,
  danger: color.danger,
  info: color.info,
});
const useToneHue = createThemed(toneHue);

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
  const { accents, color } = useTokens();
  const styles = useStyles();
  const hues = useToneHue();
  return (
    <View style={[styles.trust, style]} accessible accessibilityLabel={detail ? `${label} ${detail}` : label}>
      {icon ? <Icon name={icon} size={14} color={accent ? accents[accent].fg : hues[tone]} /> : null}
      <AppText variant="label" style={styles.badgeText}>
        {label}
      </AppText>
      {detail ? (
        <AppText variant="caption" color={color.textMuted} tabular style={styles.badgeText}>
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
  const { accents, color } = useTokens();
  const styles = useStyles();
  const hues = useToneHue();
  const hue = accent ? accents[accent].fg : hues[tone];
  const neutral = !accent && tone === 'neutral';
  return (
    <View style={[styles.status, { backgroundColor: neutral ? color.cardHigh : alpha(hue, 0.14) }, style]}>
      {dot ? <View style={[styles.dot, { backgroundColor: hue }]} /> : null}
      {icon ? <Icon name={icon} size={12} color={hue} /> : null}
      <AppText variant="caption" color={neutral ? color.textMuted : hue} style={styles.statusText}>
        {label}
      </AppText>
    </View>
  );
}

const useStyles = createStyles((_c, _scheme, { color }) => ({
  trust: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: 30,
    paddingHorizontal: space.md,
    paddingVertical: space.xxs,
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
  // Shown whole: a long label wraps, centred, and the badge grows.
  statusText: { fontWeight: '600', flexShrink: 1, textAlign: 'center' },
  badgeText: { flexShrink: 1, textAlign: 'center' },
}));
