import { DarkTheme, DefaultTheme, ThemeProvider } from 'expo-router';
import { Stack } from 'expo-router/stack';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import { useEffect, useState } from 'react';
import { Appearance, Platform, StyleSheet, useColorScheme, View } from 'react-native';
import Animated, { FadeOut, useReducedMotion } from 'react-native-reanimated';

import { AccountProfileFill } from '@/components/account-profile-fill';
import { EntitlementsSync } from '@/components/entitlements-sync';
import { ProfilePanelHost } from '@/components/profile-panel';
import { BackgroundServices } from '@/components/background-services';
import { LiveLocationBanner, LiveLocationRunner, LiveScreenInsets } from '@/components/share/live-banner';
import { ShareOutboxRunner } from '@/components/share/outbox-runner';
import { ShareSheetProvider } from '@/components/share/share-sheet';
import { SplashOverlay } from '@/components/splash-overlay';
import { StudyModeBar, StudyModeRunner } from '@/components/study-mode';
import { UnlockFeatureHost } from '@/components/unlock-feature-modal';
import { Palettes, Radius, type Scheme } from '@/constants/theme';
import { AppStoreProvider, useStore } from '@/store/app-store';
import { SocialProvider } from '@/store/social-store';
import { MotionProvider, resolveMotion, SchemeProvider, useColors, useMotion } from '@/theme';
import { useAppFonts } from '@/theme/fonts';
import { SHEET_AS_PAGE } from '@/utils/sheets';

SplashScreen.preventAutoHideAsync().catch(() => {});
// The phone's splash shows the same wordmark as the opening screen underneath it, so fading
// it out hands over without a jump.
SplashScreen.setOptions({ duration: 350, fade: true });

/** Screens opened from a link (a school sheet, a portal page) keep the tabs underneath them. */
export const unstable_settings = { anchor: '(tabs)' };

function navigationTheme(scheme: Scheme) {
  const base = scheme === 'dark' ? DarkTheme : DefaultTheme;
  const c = Palettes[scheme];
  return {
    ...base,
    colors: {
      ...base.colors,
      primary: c.accent,
      background: c.background,
      card: c.background,
      text: c.text,
      border: c.border,
      notification: c.notification,
    },
  };
}

export default function RootLayout() {
  return (
    <AppStoreProvider>
      <SocialProvider>
        <ThemedApp />
      </SocialProvider>
    </AppStoreProvider>
  );
}

/**
 * Light, dark, or whatever the phone uses (Settings → Appearance; System by default). This
 * also picks how much to animate.
 */
function ThemedApp() {
  const { data, ready } = useStore();
  const fontsReady = useAppFonts();
  const systemReducedMotion = useReducedMotion();
  const choice = data.appearance;
  const phone = useColorScheme();
  // Without a phone setting (some web browsers) the app keeps its original dark look.
  const scheme: Scheme = choice === 'system' ? (phone === 'light' ? 'light' : 'dark') : choice;

  useEffect(() => {
    if (Platform.OS === 'web') return;
    // Native pieces (keyboard, alerts, date pickers, sheets) follow the same choice; `auto`
    // hands them back to the phone.
    Appearance.setColorScheme(choice === 'system' ? 'auto' : choice);
  }, [choice]);

  useEffect(() => {
    // The window behind the app shows during transitions: keep it the page colour.
    SystemUI.setBackgroundColorAsync(Palettes[scheme].background).catch(() => {});
  }, [scheme]);

  return (
    <SchemeProvider scheme={scheme}>
      <MotionProvider level={resolveMotion(data.motion, systemReducedMotion)}>
        <ThemeProvider value={navigationTheme(scheme)}>
          <StatusBar style={scheme === 'dark' ? 'light' : 'dark'} />
          {/* Screens are drawn only once the font is settled (see `useAppFonts`): text measured in
              one font and drawn in another loses its last letters. The opening screen covers the wait. */}
          {fontsReady ? (
            <>
              <ShareSheetProvider>
                <View style={styles.app}>
                  {/* While a live location is shared, its bar sits above every screen. */}
                  <LiveLocationBanner />
                  {/* So does Study Mode's, while it's on or on a break. */}
                  <StudyModeBar />
                  <View style={styles.app}>
                    <RootStack />
                  </View>
                </View>
                <ProfilePanelHost />
                {/* The pass and access-code sheet any locked Applicant feature opens. */}
                <UnlockFeatureHost />
              </ShareSheetProvider>
              {/* A tapped reminder opens its screen, so this waits for the screens to exist. */}
              <BackgroundServices />
            </>
          ) : null}
          <EntitlementsSync />
          {/* After a sign-in, empty parts of the phone's profile come from the campus profile. */}
          <AccountProfileFill />
          <ShareOutboxRunner />
          <LiveLocationRunner />
          <StudyModeRunner />
          <SchemeFade scheme={scheme} />
          <SplashOverlay ready={ready && fontsReady} fonts={fontsReady} />
        </ThemeProvider>
      </MotionProvider>
    </SchemeProvider>
  );
}

function RootStack() {
  const colors = useColors();
  // A school and a shared item: a sheet that fits its contents, or a slide-up page on Android.
  const sheet = SHEET_AS_PAGE
    ? ({ presentation: 'modal', animation: 'slide_from_bottom', contentStyle: { backgroundColor: colors.background } } as const)
    : ({
        presentation: 'formSheet',
        animation: 'slide_from_bottom',
        sheetAllowedDetents: 'fitToContents',
        sheetGrabberVisible: true,
        sheetCornerRadius: Radius.xl,
        contentStyle: { backgroundColor: colors.background },
      } as const);
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: colors.background },
        animation: 'slide_from_right',
      }}
      screenLayout={({ children, options }) => <LiveScreenInsets presentation={options.presentation}>{children}</LiveScreenInsets>}>
      <Stack.Screen name="(tabs)" />
      <Stack.Screen name="portal" options={{ presentation: 'fullScreenModal', animation: 'slide_from_bottom' }} />
      <Stack.Screen name="school/[id]" options={sheet} />
      <Stack.Screen name="s/[id]" options={sheet} />
      <Stack.Screen name="trace/[id]" />
      <Stack.Screen name="onboarding" options={{ presentation: 'fullScreenModal', animation: 'fade', gestureEnabled: false }} />
      <Stack.Screen name="quiz/[id]" options={{ gestureEnabled: false }} />
      <Stack.Screen name="cbt/exam" options={{ gestureEnabled: false }} />
      <Stack.Screen name="page/create" options={{ presentation: 'modal' }} />
      <Stack.Screen name="page/join" options={{ presentation: 'modal' }} />
      <Stack.Screen name="post/create" options={{ presentation: 'modal' }} />
      <Stack.Screen name="storefront/edit" options={{ presentation: 'modal' }} />
      <Stack.Screen name="portal-login" options={{ presentation: 'modal' }} />
      <Stack.Screen name="article" options={{ presentation: 'modal' }} />
      <Stack.Screen name="ai" options={{ presentation: 'fullScreenModal', animation: 'slide_from_bottom' }} />
      <Stack.Screen name="ai-settings" options={{ presentation: 'modal' }} />
      <Stack.Screen name="notebook/run" options={{ presentation: 'modal' }} />
      <Stack.Screen name="social/compose" options={{ presentation: 'modal' }} />
      <Stack.Screen name="social/profile-edit" options={{ presentation: 'modal' }} />
      <Stack.Screen name="social/add-link" options={{ presentation: 'modal' }} />
      <Stack.Screen name="school-photo/suggest" options={{ presentation: 'modal' }} />
    </Stack>
  );
}

/**
 * When light/dark changes, the old page colour covers the screen for a moment and fades
 * away, so the switch reads as a soft fade instead of a flash.
 */
function SchemeFade({ scheme }: { scheme: Scheme }) {
  const level = useMotion();
  const [shown, setShown] = useState(scheme);
  const [cover, setCover] = useState<Scheme | null>(null);
  if (shown !== scheme) {
    setShown(scheme);
    setCover(shown);
  }
  useEffect(() => {
    if (!cover) return;
    const frame = requestAnimationFrame(() => setCover(null));
    return () => cancelAnimationFrame(frame);
  }, [cover]);

  if (!cover || level === 'reduced') return null;
  return (
    <Animated.View
      exiting={FadeOut.duration(320)}
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, { backgroundColor: Palettes[cover].background }]}
    />
  );
}

const styles = StyleSheet.create({
  app: { flex: 1 },
});
