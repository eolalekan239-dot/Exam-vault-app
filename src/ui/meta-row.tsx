import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { Icon, type IconName } from '@/components/icon';
import { AppText } from '@/components/text';
import { useTokens } from '@/theme';
import { space } from '@/theme/tokens';
import { PressableScale } from '@/ui/pressable-scale';
import { haptic } from '@/utils/haptics';

/**
 * A detail row: a muted icon in a fixed column, a primary line, an optional secondary line and
 * a trailing action (an icon button, a switch, a value). Rows line up because the icon column
 * is always 24 pt wide.
 */
export function MetaRow({
  icon,
  iconColor: iconColorProp,
  title,
  subtitle,
  trailing,
  onPress,
  titleColor: titleColorProp,
  accessibilityLabel,
  children,
}: {
  icon?: IconName;
  iconColor?: string;
  title: string;
  subtitle?: string;
  trailing?: ReactNode;
  onPress?: () => void;
  titleColor?: string;
  accessibilityLabel?: string;
  /** Extra content under the lines (avatars, chips). */
  children?: ReactNode;
}) {
  const { color } = useTokens();
  const iconColor = iconColorProp ?? color.textMuted;
  const titleColor = titleColorProp ?? color.text;
  const body = (
    <>
      <View style={styles.iconCol}>{icon ? <Icon name={icon} size={20} color={iconColor} /> : null}</View>
      <View style={styles.text}>
        <AppText variant="body" color={titleColor} numberOfLines={2}>
          {title}
        </AppText>
        {subtitle ? (
          <AppText variant="caption" numberOfLines={2}>
            {subtitle}
          </AppText>
        ) : null}
        {children}
      </View>
      {trailing}
    </>
  );
  if (onPress) {
    return (
      <PressableScale
        highlight
        scaleTo={0.99}
        onPress={() => {
          haptic.tap();
          onPress();
        }}
        accessibilityLabel={accessibilityLabel ?? (subtitle ? `${title}, ${subtitle}` : title)}
        style={styles.row}>
        {body}
      </PressableScale>
    );
  }
  return (
    <View style={styles.row} accessible={!trailing} accessibilityLabel={accessibilityLabel}>
      {body}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.lg,
    minHeight: 52,
    paddingVertical: space.sm,
    paddingHorizontal: space.xs,
    borderRadius: 12,
  },
  iconCol: { width: 24, alignItems: 'center', alignSelf: 'flex-start', paddingTop: space.xxs },
  text: { flex: 1, gap: space.xxs },
});
