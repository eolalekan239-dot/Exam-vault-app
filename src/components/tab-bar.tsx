import type { BottomTabBarProps } from 'expo-router/tabs';
import { useState } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, withSpring, withTiming } from 'react-native-reanimated';

import { VaultShield } from '@/components/brand';
import { Icon, type IconName } from '@/components/icon';
import { Motion, TAB_BAR_HEIGHT } from '@/constants/theme';
import { createStyles, SchemeProvider, useColors } from '@/theme';
import { haptic } from '@/utils/haptics';

const TAB_ICONS: Record<string, IconName> = {
  index: 'home',
  questions: 'questions',
  'school-hub': 'school',
  feed: 'feed',
};

const TAB_LABELS: Record<string, string> = {
  index: 'Home',
  questions: 'Past questions',
  vault: 'My Vault',
  'school-hub': 'School Hub',
  feed: 'Campus feed',
};

/**
 * Icon-only navy tab bar from the mockup: silver active icon, a short accent line that slides
 * above it, and the SchoolVault shield raised in the middle. It stays navy in light mode too,
 * like the navy sidebar of a light dashboard.
 */
export function TabBar(props: BottomTabBarProps) {
  return (
    <SchemeProvider scheme="dark">
      <NavyTabBar {...props} />
    </SchemeProvider>
  );
}

function NavyTabBar({ state, emitter, navigateToTab, insets }: BottomTabBarProps) {
  const styles = useStyles();
  const [width, setWidth] = useState(0);
  const count = state.routes.length;
  const slot = count ? width / count : 0;
  const activeName = state.routes[state.index]?.name;
  const indicator = useAnimatedStyle(() => ({
    opacity: withTiming(activeName === 'vault' ? 0 : 1, { duration: Motion.fast }),
    transform: [
      {
        translateX: withTiming(state.index * slot + slot / 2 - 14, {
          duration: Motion.base,
          easing: Easing.out(Easing.cubic),
        }),
      },
    ],
  }));

  return (
    <View
      style={[styles.bar, { paddingBottom: Math.max(insets.bottom, 8), height: TAB_BAR_HEIGHT + Math.max(insets.bottom, 8) }]}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      accessibilityRole="tablist">
      <Animated.View style={[styles.indicator, indicator]} />
      {state.routes.map((route, index) => {
        const focused = index === state.index;
        const onPress = () => {
          const event = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
          if (!focused && !event.defaultPrevented) {
            haptic.tap();
            navigateToTab(route.key);
          }
        };
        return (
          <Pressable
            key={route.key}
            accessibilityRole="tab"
            accessibilityState={{ selected: focused }}
            accessibilityLabel={TAB_LABELS[route.name] ?? route.name}
            onPress={onPress}
            onLongPress={() => emitter.emit({ type: 'tabLongPress', target: route.key })}
            style={styles.item}>
            {route.name === 'vault' ? (
              <CenterButton focused={focused} />
            ) : (
              <TabIcon name={TAB_ICONS[route.name] ?? 'home'} focused={focused} />
            )}
          </Pressable>
        );
      })}
    </View>
  );
}

function TabIcon({ name, focused }: { name: IconName; focused: boolean }) {
  const colors = useColors();
  const style = useAnimatedStyle(() => ({
    transform: [{ scale: withSpring(focused ? 1.08 : 1, Motion.spring) }, { translateY: withSpring(focused ? -1 : 0, Motion.spring) }],
  }));
  return (
    <Animated.View style={style}>
      <Icon name={name} size={24} color={focused ? colors.accent : colors.textMuted} />
    </Animated.View>
  );
}

function CenterButton({ focused }: { focused: boolean }) {
  const colors = useColors();
  const styles = useStyles();
  const style = useAnimatedStyle(() => ({
    transform: [{ scale: withSpring(focused ? 1.06 : 1, Motion.spring) }],
    borderColor: withTiming(focused ? colors.accentFill : colors.borderStrong, { duration: Motion.base }),
  }));
  return (
    <Animated.View style={[styles.center, style]}>
      <VaultShield size={30} />
    </Animated.View>
  );
}

const useStyles = createStyles((c) => ({
  bar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'row',
    alignItems: 'flex-start',
    paddingTop: 10,
    backgroundColor: 'rgba(11,22,40,0.97)',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: c.borderStrong,
    boxShadow: '0px -6px 24px rgba(10,20,38,0.14)',
    ...Platform.select({ web: { backdropFilter: 'blur(12px)' } as object, default: {} }),
  },
  indicator: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: 28,
    height: 3,
    borderBottomLeftRadius: 3,
    borderBottomRightRadius: 3,
    backgroundColor: c.accentFill,
  },
  item: { flex: 1, alignItems: 'center', justifyContent: 'center', height: 44 },
  center: {
    width: 50,
    height: 50,
    borderRadius: 25,
    marginTop: -16,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.surfaceRaised,
    borderWidth: 1.5,
    boxShadow: '0px 4px 12px rgba(0,0,0,0.35)',
  },
}));
