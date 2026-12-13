import type { ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { Icon, type IconName } from '@/components/icon';
import { AppText } from '@/components/text';
import { useMotion, useTokens, type Tokens } from '@/theme';
import { fadeIn, fadeOut } from '@/theme/motion';
import { alpha, radius, space, type AccentName } from '@/theme/tokens';
import { toneHue, type Tone } from '@/ui/badges';
import { PressableScale } from '@/ui/pressable-scale';

function look(tokens: Tokens, tone: Tone, accent?: AccentName) {
  const { color, accents } = tokens;
  if (accent) {
    const fg = accents[accent].fg;
    return { bg: alpha(fg, 0.12), fg, border: alpha(fg, 0.4) };
  }
  if (tone === 'neutral') return { bg: color.cardHigh, fg: color.text, border: color.borderStrong };
  // The lighter accent reads on dark tints; on light ones the deeper blue keeps 4.5:1.
  const fg = tone === 'accent' ? (tokens.scheme === 'dark' ? color.accentLight : color.accent) : toneHue(tokens)[tone];
  return { bg: alpha(fg, 0.12), fg, border: alpha(fg, 0.4) };
}

/**
 * A full-width rounded banner across the top of a session ("Paused", "Offline — answers are
 * saved on this phone", "2 minutes left"): always a tint of its status colour with that colour's
 * icon and text (warning amber, error coral, success green, info sky), never a solid bar.
 * Tapping it, when `onPress` is set, does the obvious thing (resume, retry).
 */
export function StatusBanner({
  label,
  detail,
  tone = 'warning',
  accent,
  icon,
  onPress,
  trailing,
  style,
}: {
  label: string;
  detail?: string;
  tone?: Tone;
  /** A section's colour instead of a status (the reading session in teal, say). */
  accent?: AccentName;
  icon?: IconName;
  onPress?: () => void;
  trailing?: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const level = useMotion();
  const tokens = useTokens();
  const c = look(tokens, tone, accent);
  const body = (
    <>
      {icon ? <Icon name={icon} size={18} color={c.fg} /> : null}
      <View style={styles.text}>
        <AppText variant="label" color={c.fg} style={styles.center} numberOfLines={3}>
          {label}
        </AppText>
        {detail ? (
          <AppText variant="caption" color={c.fg} style={[styles.center, styles.detail]} numberOfLines={3}>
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
