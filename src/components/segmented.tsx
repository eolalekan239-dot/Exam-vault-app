import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, withTiming, Easing } from 'react-native-reanimated';

import { AppText } from '@/components/text';
import { Motion } from '@/constants/theme';
import { haptic } from '@/utils/haptics';
import { createStyles, useColors } from '@/theme';
import { space, type as t } from '@/theme/tokens';

/** Text tabs with an accent underline that slides to the selected one (HOME | QUESTIONS). */
export function Segmented<T extends string>({
  options,
  value,
  onChange,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
}) {
  const colors = useColors();
  const styles = useStyles();
  const [width, setWidth] = useState(0);
  const index = Math.max(
    0,
    options.findIndex((o) => o.value === value),
  );
  const segment = options.length ? width / options.length : 0;
  const indicator = useAnimatedStyle(() => ({
    width: segment * 0.72,
    transform: [{ translateX: withTiming(index * segment + segment * 0.14, { duration: Motion.base, easing: Easing.out(Easing.cubic) }) }],
  }));

  return (
    <View style={styles.wrap} onLayout={(e) => setWidth(e.nativeEvent.layout.width)} accessibilityRole="tablist">
      {options.map((o) => {
        const selected = o.value === value;
        return (
          <Pressable
            key={o.value}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            aria-selected={selected}
            onPress={() => {
              if (!selected) haptic.select();
              onChange(o.value);
            }}
            style={styles.item}>
            <AppText variant="caption" color={selected ? colors.accent : colors.textMuted} style={styles.label}>
              {o.label}
            </AppText>
          </Pressable>
        );
      })}
      <Animated.View style={[styles.indicator, indicator]} />
    </View>
  );
}

const useStyles = createStyles((c) => ({
  wrap: {
    flexDirection: 'row',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: c.borderStrong,
  },
  item: { flex: 1, alignItems: 'center', paddingVertical: space.md },
  label: { fontSize: t.caption.fontSize, lineHeight: t.caption.lineHeight },
  indicator: { position: 'absolute', left: 0, bottom: -1, height: 2, borderRadius: 1, backgroundColor: c.accentFill },
}));
