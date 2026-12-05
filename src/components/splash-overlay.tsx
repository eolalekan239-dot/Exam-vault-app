import * as SplashScreen from 'expo-splash-screen';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withDelay, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { VaultShield, Wordmark } from '@/components/brand';
import { createStyles } from '@/theme';

/** Covers the app until saved data has loaded, then the shield settles and the cover fades away. */
export function SplashOverlay({ ready }: { ready: boolean }) {
  const styles = useStyles();
  const [visible, setVisible] = useState(true);
  const fade = useSharedValue(1);
  const settle = useSharedValue(0);

  useEffect(() => {
    SplashScreen.hideAsync().catch(() => {});
    settle.set(withTiming(1, { duration: 380, easing: Easing.out(Easing.back(1.4)) }));
  }, [settle]);

  useEffect(() => {
    if (!ready) return;
    fade.set(
      withDelay(
        280,
        withTiming(0, { duration: 260 }, (finished) => {
          if (finished) scheduleOnRN(setVisible, false);
        }),
      ),
    );
  }, [ready, fade]);

  const cover = useAnimatedStyle(() => ({ opacity: fade.get() }));
  const logo = useAnimatedStyle(() => ({
    opacity: settle.get(),
    transform: [{ scale: 0.82 + 0.18 * settle.get() }],
  }));

  if (!visible) return null;
  return (
    <Animated.View style={[StyleSheet.absoluteFill, styles.cover, cover]} pointerEvents="none">
      <Animated.View style={[styles.center, logo]}>
        <VaultShield size={84} />
        <View style={styles.word}>
          <Wordmark size={24} />
        </View>
      </Animated.View>
    </Animated.View>
  );
}

const useStyles = createStyles((c) => ({
  cover: { backgroundColor: c.background, alignItems: 'center', justifyContent: 'center' },
  center: { alignItems: 'center' },
  word: { marginTop: 14 },
}));
