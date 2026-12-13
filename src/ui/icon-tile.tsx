import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { Icon, type IconName } from '@/components/icon';
import { useTokens } from '@/theme';
import { alpha, tint, type AccentName } from '@/theme/tokens';
import { Emblem, type EmblemName } from '@/ui/emblems';

/**
 * A rounded square that says which part of the app a row or card belongs to: the accent's tint
 * behind its `fg` icon (or a small emblem). The one place an accent appears on a list row.
 */
export function IconTile({
  icon,
  emblem,
  accent,
  size = 44,
  style,
}: {
  icon?: IconName;
  /** A small emblem instead of an icon, for richer tiles in grids. */
  emblem?: EmblemName;
  accent: AccentName;
  size?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const { accents } = useTokens();
  const hue = accents[accent];
  return (
    <View
      style={[
        styles.tile,
        { width: size, height: size, borderRadius: Math.round(size * 0.3), backgroundColor: tint(accent), borderColor: alpha(hue.fg, 0.22) },
        style,
      ]}>
      {emblem ? (
        <Emblem name={emblem} accent={accent} size={Math.round(size * 0.86)} backdrop={false} />
      ) : icon ? (
        <Icon name={icon} size={Math.round(size * 0.48)} color={hue.fg} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  tile: { alignItems: 'center', justifyContent: 'center', borderWidth: StyleSheet.hairlineWidth },
});
