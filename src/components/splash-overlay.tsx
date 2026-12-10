import * as SplashScreen from 'expo-splash-screen';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Platform, StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { ExvLogo } from '@/components/exv-logo';
import { AppText } from '@/components/text';
import { SPLASH_BACKGROUND, Spacing } from '@/constants/theme';
import { useStartupUpdate } from '@/hooks/use-startup-update';
import { createStyles, SchemeProvider, useColors, useMotion } from '@/theme';

/** The logo is seen at least this long, even when everything is already loaded. */
const MIN_SHOW = 1600;
/** The longest the opening screen waits for a launch update before letting the student in. */
const UPDATE_WAIT = 8000;
/**
 * Width of the EXV letters. The phone's own splash on iPhone shows them at the same size
 * (app.json: the splash image is 409 pt wide on iOS, and the letters fill 78.5% of it).
 */
const LETTERS = 321;
/** Width of the letters on Android's own splash, which keeps them inside a 192 dp circle. */
const ANDROID_SPLASH_LETTERS = 151;

/**
 * The opening screen: the large EXV logo, dark, solid leaning letters lit from behind, so blue
 * and white light spills out around their edges. It brightens and dims, with a white light
 * running across behind the letters, for as long as start-up takes (see ExvLogo), on a
 * near-black navy.
 *
 * It stays while saved data loads and, in an app build, while the launch update check runs,
 * with a status line near the bottom (checking, the download's progress, restarting). It
 * waits for an update for at most 8 s, so a slow network never keeps a student out; an
 * update that finishes downloading in that time starts straight away. In Expo Go and on the
 * web there is no launch check, so only the saved data counts. It looks the same in light
 * and dark mode, and follows the phone's own splash screen, which shows the same logo: on
 * iPhone at the same size, so the hand-over doesn't show; on Android smaller, so the logo
 * grows into place.
 */
export function SplashOverlay({ ready }: { ready: boolean }) {
  return (
    <SchemeProvider scheme="dark">
      <Splash ready={ready} />
    </SchemeProvider>
  );
}

function Splash({ ready }: { ready: boolean }) {
  const styles = useStyles();
  const colors = useColors();
  const { width } = useWindowDimensions();
  const [visible, setVisible] = useState(true);
  const [shownLongEnough, setShownLongEnough] = useState(false);
  const [waitedForUpdate, setWaitedForUpdate] = useState(false);
  const update = useStartupUpdate(visible);
  const motion = useMotion();
  const fade = useSharedValue(1);
  // On iPhone the phone's splash fades out over the same logo at the same size, so it is
  // already in place. Android's splash shows it smaller, so it grows into place; on the web,
  // where there is no splash, it fades in.
  const letters = Math.round(Math.min(LETTERS, width - 64));
  const grows = Platform.OS !== 'ios' && motion !== 'reduced';
  const fadesIn = Platform.OS === 'web';
  const startScale = Platform.OS === 'android' ? Math.min(1, ANDROID_SPLASH_LETTERS / letters) : 0.94;
  const [enter] = useState(() => (grows ? 0 : 1));
  const entered = useSharedValue(enter);

  useEffect(() => {
    SplashScreen.hideAsync().catch(() => {});
    if (enter < 1) entered.set(withTiming(1, { duration: fadesIn ? 560 : 720, easing: Easing.out(Easing.cubic) }));
    const shown = setTimeout(() => setShownLongEnough(true), MIN_SHOW);
    const waited = setTimeout(() => setWaitedForUpdate(true), UPDATE_WAIT);
    return () => {
      clearTimeout(shown);
      clearTimeout(waited);
    };
  }, [enter, entered, fadesIn]);

  const holding = !ready || !shownLongEnough || (update.busy && !waitedForUpdate);
  useEffect(() => {
    if (holding) return;
    fade.set(
      withTiming(0, { duration: 340, easing: Easing.in(Easing.quad) }, (finished) => {
        if (finished) scheduleOnRN(setVisible, false);
      }),
    );
  }, [holding, fade]);

  const cover = useAnimatedStyle(() => ({ opacity: fade.get() }));
  const mark = useAnimatedStyle(() => ({
    opacity: fadesIn ? entered.get() : 1,
    transform: [{ scale: startScale + (1 - startScale) * entered.get() }],
  }));

  if (!visible) return null;
  const status = update.label || (ready ? 'Opening your study space…' : 'Loading your study space…');

  return (
    <Animated.View
      style={[StyleSheet.absoluteFill, styles.screen, cover]}
      pointerEvents={holding ? 'auto' : 'none'}
      accessible
      accessibilityLabel={`Exam Vault is starting. ${status}`}>
      <View style={styles.center}>
        <Animated.View style={mark}>
          <ExvLogo width={letters} active={visible} />
        </Animated.View>
      </View>

      <View style={styles.status} accessibilityLiveRegion="polite">
        <View style={styles.statusRow}>
          <ActivityIndicator size="small" color={colors.electricLight} />
          <AppText variant="small" color={colors.textMuted}>
            {status}
          </AppText>
        </View>
        {update.progress !== undefined ? (
          <View style={styles.track}>
            <View style={[styles.bar, { width: `${Math.max(4, Math.round(update.progress * 100))}%` }]} />
          </View>
        ) : null}
      </View>
    </Animated.View>
  );
}

const useStyles = createStyles((c) => ({
  screen: { backgroundColor: SPLASH_BACKGROUND },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  status: { position: 'absolute', left: 0, right: 0, bottom: '11%', alignItems: 'center', gap: Spacing.sm, minHeight: 44 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  track: { width: 180, height: 3, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.12)', overflow: 'hidden' },
  bar: { height: 3, borderRadius: 2, backgroundColor: c.electric },
}));
