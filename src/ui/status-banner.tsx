import type { ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { Icon, type IconName } from '@/components/icon';
import { AppText } from '@/components/text';
import { useMotion } from '@/theme';
import { fadeIn, fadeOut } from '@/theme/motion';
import { alpha, color, radius, space } from '@/theme/tokens';
import type { Tone } from '@/ui/badges';
import { PressableScale } from '@/ui/pressable-scale';

const TONES: Record<Tone, { bg: string; fg: string; border: string }> = {
  neutral: { bg: color.cardHigh, fg: color.text, border: color.borderStrong },
  primary: { bg: color.primary, fg: color.white, border: color.primary },
  accent: { bg: alpha(color.accent, 0.16), fg: color.accentLight, border: alpha(color.accent, 0.4) },
  success: { bg: alpha(color.success, 0.16), fg: color.success, border: alpha(color.success, 0.4) },
  warning: { bg: color.warning, fg: color.bg, border: color.warning },
  danger: { bg: color.danger, fg: color.white, border: color.danger },
};

/**
 * A full-width rounded banner across the top of a session ("Paused", "Offline — answers are
 * saved on this phone", "2 minutes left"). Solid for states that need attention now, tinted
 * for information. Tapping it, when `onPress` is set, does the obvious thing (resume, retry).
 */
export function StatusBanner({
  label,
  detail,
  tone = 'warning',
  icon,
  onPress,
  trailing,
  style,
}: {
  label: string;
  detail?: string;
  tone?: Tone;
  icon?: IconName;
  onPress?: () => void;
  trailing?: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const level = useMotion();
  const c = TONES[tone];
  const body = (
    <>
      {icon ? <Icon name={icon} size={18} color={c.fg} /> : null}
      <View style={styles.text}>
        <AppText variant="label" color={c.fg} style={styles.center} numberOfLines={1}>
          {label}
        </AppText>
        {detail ? (
          <AppText variant="caption" color={c.fg} style={[styles.center, styles.detail]} numberOfLines={2}>
            {detail}
          </AppText>
        ) : null}
      </View>
      {trailing}
    </>
  );
  return (
    <Animated.View entering={fadeIn(level)} exiting={fadeOut(level)} style={style} accessibilityLiveRegion="polite">
      {onPress ? (
        <PressableScale
          scaleTo={0.98}
          onPress={onPress}
          accessibilityRole="button"
          accessibilityLabel={detail ? `${label}. ${detail}` : label}
          style={[styles.banner, { backgroundColor: c.bg, borderColor: c.border }]}>
          {body}
        </PressableScale>
      ) : (
        <View
          accessible
          accessibilityRole="text"
          accessibilityLabel={detail ? `${label}. ${detail}` : label}
          style={[styles.banner, { backgroundColor: c.bg, borderColor: c.border }]}>
          {body}
        </View>
      )}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  banner: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    paddingHorizontal: space.lg,
    paddingVertical: space.sm + space.xxs,
    borderRadius: radius.button,
    borderWidth: 1,
  },
  text: { flexShrink: 1, alignItems: 'center' },
  center: { textAlign: 'center' },
  detail: { opacity: 0.85 },
});
