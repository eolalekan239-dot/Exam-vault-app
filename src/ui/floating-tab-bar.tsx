import { BlurView } from 'expo-blur';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Platform, Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';

import { Icon, type IconName } from '@/components/icon';
import { AppText } from '@/components/text';
import { createStyles, useMotion, useScheme, useTokens } from '@/theme';
import { springTo } from '@/theme/motion';
import { type AccentName, alpha, type as t, radius, size, softShadow, space, tint as accentTint } from '@/theme/tokens';
import { haptic } from '@/utils/haptics';

export type FloatingTab = {
  key: string;
  label: string;
  icon: IconName;
  badge?: number;
  /** The section's accent: the selected icon and the pill under it take its colour. */
  accent?: AccentName;
};

/** How tall the floating bar is, plus the gap under it: screens leave this much room. */
export const FLOATING_TAB_BAR_SPACE = size.tabBar + space.sm;

/**
 * The floating pill tab bar: icons with short labels in a frosted pill above the home
 * indicator, a pill tinted with the selected section's accent sliding under it (the `indicator`
 * spring), and an optional detached action button beside it.
 */
export function FloatingTabBar({
  tabs,
  activeIndex,
  onSelect,
  onLongPress,
  bottomInset,
  action,
}: {
  tabs: FloatingTab[];
  activeIndex: number;
  onSelect: (index: number) => void;
  onLongPress?: (index: number) => void;
  bottomInset: number;
  /** The detached round button to the right (create, ask the AI). */
  action?: ReactNode;
}) {
  const scheme = useScheme();
  const { accents, color } = useTokens();
  const styles = useStyles();
  const reduced = useMotion() === 'reduced';
  const { width: screenWidth } = useWindowDimensions();
  const [width, setWidth] = useState(0);
  const slot = tabs.length ? width / tabs.length : 0;
  // Narrow phones show labels only under the selected tab, so icons keep room to breathe.
  const allLabels = slot >= 62 || screenWidth >= 400;
  // A label is never shrunk or cut, so it may be wider than its fifth of the bar ("Questions"
  // with larger text). Alone, it can use the room either side up to the next icon; when every
  // tab is labelled, the next labels are short, so a little more than its fifth.
  const labelWidth = slot ? (allLabels ? slot + space.sm : 2 * slot - 22) : undefined;

  const x = useSharedValue(0);
  const placed = useRef(false);
  useEffect(() => {
    if (!slot) return;
    // The first position is set without motion; after that the pill slides to each new tab.
    x.set(placed.current ? springTo(activeIndex * slot, 'indicator', reduced) : activeIndex * slot);
    placed.current = true;
  }, [activeIndex, slot, reduced, x]);
  const pill = useAnimatedStyle(() => ({ width: slot, transform: [{ translateX: x.get() }], opacity: slot ? 1 : 0 }));
  const activeAccent = tabs[activeIndex]?.accent;

  return (
    <View style={[styles.wrap, { bottom: Math.max(bottomInset, space.sm) + space.xs }]} pointerEvents="box-none">
      <View style={styles.bar} onLayout={(e) => setWidth(e.nativeEvent.layout.width - 2 * BAR_PAD)} accessibilityRole="tablist">
        {Platform.OS === 'ios' ? <BlurView tint={scheme} intensity={50} style={StyleSheet.absoluteFill} /> : null}
        <Animated.View
          style={[styles.indicator, activeAccent ? { backgroundColor: accentTint(activeAccent, 0.24) } : null, pill]}
          pointerEvents="none"
        />
        {tabs.map((tab, index) => {
          const focused = index === activeIndex;
          const tint = focused ? (tab.accent ? accents[tab.accent].fg : color.accent) : color.textMuted;
          return (
            <Pressable
              key={tab.key}
              accessibilityRole="tab"
              accessibilityState={{ selected: focused }}
              aria-selected={focused}
              accessibilityLabel={tab.badge ? `${tab.label}, ${tab.badge} new` : tab.label}
              onPress={() => {
                if (!focused) haptic.select();
                onSelect(index);
              }}
              onLongPress={onLongPress ? () => onLongPress(index) : undefined}
              style={styles.item}>
              <View>
                <Icon name={tab.icon} size={22} color={tint} />
                {tab.badge ? <View style={styles.dot} /> : null}
              </View>
              {allLabels || focused ? (
                <AppText
                  variant="caption"
                  color={focused ? color.text : color.textMuted}
                  style={[styles.label, { width: labelWidth }]}
                  maxFontSizeMultiplier={1.15}>
                  {tab.label}
                </AppText>
              ) : null}
            </Pressable>
          );
        })}
      </View>
      {action}
    </View>
  );
}

const BAR_PAD = 6;

const useStyles = createStyles((_c, scheme, { color }) => ({
  wrap: {
    position: 'absolute',
    left: space.gutter - 4,
    right: space.gutter - 4,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm + space.xxs,
  },
  bar: {
    flex: 1,
    height: size.tabBar,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: BAR_PAD,
    borderRadius: radius.pill,
    overflow: 'hidden',
    backgroundColor: Platform.OS === 'ios' ? alpha(color.surface, 0.6) : alpha(color.surface, 0.97),
    ...softShadow(scheme),
  },
  indicator: {
    position: 'absolute',
    left: BAR_PAD,
    top: BAR_PAD,
    bottom: BAR_PAD,
    borderRadius: radius.pill,
    backgroundColor: alpha(color.text, 0.08),
  },
  item: { flex: 1, height: '100%', alignItems: 'center', justifyContent: 'center', gap: space.xxs },
  /** Centred under its icon, at its full size. */
  label: { ...t.micro, textAlign: 'center' },
  dot: {
    position: 'absolute',
    top: -2,
    right: -4,
    width: 9,
    height: 9,
    borderRadius: 5,
    backgroundColor: color.dangerSolid,
    borderWidth: 1.5,
    borderColor: color.surface,
  },
}));
