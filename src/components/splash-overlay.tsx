import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { Platform, StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withDelay, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { SCV_LETTERS_SHARE, ScvLogo, scvLogoSize } from '@/components/scv-logo';
import { AppText } from '@/components/text';
import { SPLASH_BACKGROUND, Spacing } from '@/constants/theme';
import { useStartupUpdate } from '@/hooks/use-startup-update';
import { createStyles, SchemeProvider, useColors, useMotion } from '@/theme';
import { alpha, type as t } from '@/theme/tokens';
import { Shimmer } from '@/ui/skeleton';

/** The logo is seen at least this long, even when everything is already loaded. */
const MIN_SHOW = 1600;
/** The longest the opening screen waits for a launch update before letting the student in. */
const UPDATE_WAIT = 8000;
/**
 * Width of the phone's own splash image, logo and light together (app.json, expo-splash-screen):
 * on iPhone, and on Android, where it keeps the letters inside the 192 dp circle Android allows.
 */
const IOS_SPLASH_IMAGE = 403;
const ANDROID_SPLASH_IMAGE = 192;
/** Width of the SCV letters: on iPhone the phone's own splash shows them at the same size. */
const LETTERS = IOS_SPLASH_IMAGE * SCV_LETTERS_SHARE;
/** Width of the letters on Android's own splash. */
const ANDROID_SPLASH_LETTERS = ANDROID_SPLASH_IMAGE * SCV_LETTERS_SHARE;

/**
 * The opening screen: the large SCV logo, rounded, solid letters lit from behind, so blue light
 * spills out around their edges. It brightens and dims, with a brighter blue running across
 * behind the letters, for as long as start-up takes (see ScvLogo), on a near-black navy. The
 * app's name fades in under it.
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
export function SplashOverlay({ ready, fonts }: { ready: boolean; fonts: boolean }) {
  return (
    <SchemeProvider scheme="dark">
      <Splash ready={ready} fonts={fonts} />
    </SchemeProvider>
  );
}

/**
 * `fonts`: the app's font is settled (`useAppFonts`). The name and the status line wait for it,
 * because text drawn before the font is registered would change font under its measured size.
 */
function Splash({ ready, fonts }: { ready: boolean; fonts: boolean }) {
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
  const letters = Math.min(LETTERS, width - 48);
  const logo = scvLogoSize(letters);
  const grows = Platform.OS !== 'ios' && motion !== 'reduced';
  const fadesIn = Platform.OS === 'web';
  const startScale = Platform.OS === 'android' ? Math.min(1, ANDROID_SPLASH_LETTERS / letters) : 0.94;
  const [enter] = useState(() => (grows ? 0 : 1));
  const entered = useSharedValue(enter);
  const named = useSharedValue(0);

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

  // The name fades in under the logo once its font is settled; on a fast phone that is no later than before.
  useEffect(() => {
    if (fonts) named.set(withDelay(enter < 1 ? 380 : 160, withTiming(1, { duration: 620, easing: Easing.out(Easing.quad) })));
  }, [fonts, enter, named]);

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
  const name = useAnimatedStyle(() => ({ opacity: named.get() }));

  if (!visible) return null;
  const status = update.label || (ready ? 'Opening your study space…' : 'Loading your study space…');

  return (
    <Animated.View
      style={[StyleSheet.absoluteFill, styles.screen, cover]}
      pointerEvents={holding ? 'auto' : 'none'}
      accessible
      accessibilityLabel={`School Vault is starting. ${status}`}>
      {/* Light status-bar icons over the dark opening screen, even in light mode. */}
      <StatusBar style="light" />
      <View style={styles.center}>
        <Animated.View style={mark}>
          <ScvLogo width={letters} active={visible} />
          {/* Under the letters, outside the layout, so the logo stays exactly where the phone's splash had it. */}
          <Animated.View style={[styles.name, { top: logo.height / 2 + logo.unit * 150 }, name]}>
            {fonts ? (
              <AppText style={styles.nameText}>
                SCHOOL VAULT
              </AppText>
            ) : null}
          </Animated.View>
        </Animated.View>
      </View>

      <View style={styles.status} accessibilityLiveRegion="polite">
        {fonts ? (
          <AppText variant="small" color={colors.textMuted}>
            {status}
          </AppText>
        ) : (
          // Its line's height, so the track under it doesn't move when the words arrive.
          <View style={styles.statusLine} />
        )}
        {/* A thin track: the download's progress when there is one, otherwise a light sweeping along it. */}
        <View style={styles.track}>
          {update.progress !== undefined ? (
            <View style={[styles.bar, { width: `${Math.max(4, Math.round(update.progress * 100))}%` }]} />
          ) : (
            <Shimmer strength={0.5} />
          )}
        </View>
      </View>
    </Animated.View>
  );
}

const useStyles = createStyles((c, _scheme, { color }) => ({
  screen: { backgroundColor: SPLASH_BACKGROUND },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  name: { position: 'absolute', left: -40, right: -40, alignItems: 'center' },
  // Part of the logo lockup, so it keeps the phone's own font like the wordmark.
  nameText: { fontSize: t.label.fontSize, lineHeight: t.label.lineHeight, fontWeight: '700', letterSpacing: 5, color: c.textSecondary, textAlign: 'center' },
  status: { position: 'absolute', left: 0, right: 0, bottom: '11%', alignItems: 'center', gap: Spacing.sm, minHeight: 44 },
  statusLine: { height: t.caption.lineHeight },
  track: { width: 120, height: 3, borderRadius: 2, backgroundColor: alpha(color.white, 0.1), overflow: 'hidden' },
  bar: { height: 3, borderRadius: 2, backgroundColor: color.accent },
}));
