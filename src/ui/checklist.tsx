import { View, type StyleProp, type ViewStyle } from 'react-native';

import { Icon } from '@/components/icon';
import { AppText } from '@/components/text';
import { createStyles, useTokens } from '@/theme';
import { alpha, radius, space } from '@/theme/tokens';
import { PressableScale } from '@/ui/pressable-scale';
import { haptic } from '@/utils/haptics';

export type ChecklistItem = { id: string; label: string; done?: boolean; detail?: string };

/**
 * Ticked lines: what a plan covers, or steps to finish. With `onToggle` each line is a tappable
 * checkbox; without it, a read-only list of ticks (like "what's included").
 */
export function Checklist({
  items,
  onToggle,
  style,
}: {
  items: ChecklistItem[];
  onToggle?: (id: string, done: boolean) => void;
  style?: StyleProp<ViewStyle>;
}) {
  const { color } = useTokens();
  const styles = useStyles();
  return (
    <View style={[styles.list, style]}>
      {items.map((item) => {
        const box = (
          <>
            <View style={[styles.box, item.done && styles.boxDone, !onToggle && styles.tick]}>
              {item.done || !onToggle ? <Icon name="check" size={14} color={onToggle ? color.white : color.success} strokeWidth={3} /> : null}
            </View>
            <View style={styles.text}>
              <AppText variant="body" color={item.done && onToggle ? color.textMuted : color.text} style={item.done && onToggle ? styles.struck : undefined}>
                {item.label}
              </AppText>
              {item.detail ? (
                <AppText variant="caption" color={color.textMuted}>
                  {item.detail}
                </AppText>
              ) : null}
            </View>
          </>
        );
        return onToggle ? (
          <PressableScale
            key={item.id}
            scaleTo={0.98}
            onPress={() => {
              haptic.select();
              onToggle(item.id, !item.done);
            }}
            accessibilityRole="checkbox"
            accessibilityLabel={item.label}
            accessibilityState={{ checked: !!item.done }}
            style={styles.row}>
            {box}
          </PressableScale>
        ) : (
          <View key={item.id} style={styles.row} accessible accessibilityLabel={item.label}>
            {box}
          </View>
        );
      })}
    </View>
  );
}

const useStyles = createStyles((_c, _scheme, { color }) => ({
  list: { gap: space.xxs },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md, minHeight: 44, paddingVertical: space.sm },
  box: {
    width: 22,
    height: 22,
    marginTop: 0,
    borderRadius: 7,
    borderWidth: 1.5,
    borderColor: color.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  boxDone: { backgroundColor: color.primary, borderColor: color.primary },
  tick: { borderWidth: 0, backgroundColor: alpha(color.success, 0.14), borderRadius: radius.pill },
  text: { flex: 1, gap: space.xxs },
  struck: { textDecorationLine: 'line-through' },
}));
