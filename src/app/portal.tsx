import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, Share, StyleSheet, View } from 'react-native';
import Animated, { FadeIn, FadeOut, useAnimatedStyle, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '@/components/icon';
import { revealEntering, VaultLoader } from '@/components/motion';
import { PortalView, type PortalNavState, type PortalViewHandle } from '@/components/portal-view';
import { PressableScale } from '@/components/pressable-scale';
import { AppText } from '@/components/text';
import { GhostButton, GoldButton, IconButton } from '@/components/ui';
import { Motion, Radius, Spacing } from '@/constants/theme';
import { useStore } from '@/store/app-store';
import { haptic } from '@/utils/haptics';
import { describeLoadError, hostOf } from '@/utils/portal';
import { createStyles, useColors, useMotion } from '@/theme';

/** How long the opening screen waits before saying the site is slow and offering a way out. */
const SLOW_AFTER_MS = 12_000;
/** Load progress at which a page has something to show, in case the page-ready signal never comes. */
const SHOW_AT_PROGRESS = 0.5;

/** In-app browser for school portals and ExamVault pages. */
export default function PortalScreen() {
  const colors = useColors();
  const styles = useStyles();
  const motion = useMotion();
  const params = useLocalSearchParams<{ url: string; title?: string }>();
  const startUrl = params.url ?? 'https://examvault.com.ng';
  const { data } = useStore();
  const insets = useSafeAreaInsets();
  const view = useRef<PortalViewHandle>(null);
  const [nav, setNav] = useState<PortalNavState>({
    url: startUrl,
    title: params.title || hostOf(startUrl),
    canGoBack: false,
    canGoForward: false,
    loading: true,
  });
  const [progress, setProgress] = useState(0.05);
  // The opening screen covers the page until it has something to show. Slow school
  // sites can take minutes to finish loading every file, so this doesn't wait for that.
  const [opening, setOpening] = useState(true);
  const [slow, setSlow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [trackWidth, setTrackWidth] = useState(0);

  const bar = useAnimatedStyle(() => ({
    width: withTiming(Math.max(progress, 0.05) * trackWidth, { duration: Motion.base }),
    opacity: withTiming(progress >= 1 && !nav.loading ? 0 : 1, { duration: Motion.slow }),
  }));

  useEffect(() => {
    if (!opening || error) return;
    const timer = setTimeout(() => setSlow(true), SLOW_AFTER_MS);
    return () => clearTimeout(timer);
  }, [opening, error, attempt]);

  const onNavState = useCallback((state: PortalNavState) => {
    setNav((old) => ({ ...state, title: state.title && !/^https?:/.test(state.title) ? state.title : old.title }));
  }, []);
  const onReady = useCallback(() => setOpening(false), []);
  const onProgress = useCallback((value: number) => {
    setProgress(value);
    if (value >= SHOW_AT_PROGRESS) setOpening(false);
  }, []);
  const onLoadEnd = useCallback(() => {
    setOpening(false);
    setProgress(1);
  }, []);

  const retry = () => {
    setError(null);
    setOpening(true);
    setSlow(false);
    setProgress(0.05);
    setAttempt((n) => n + 1);
  };
  const openInBrowser = () => Linking.openURL(nav.url).catch(() => {});

  const secure = nav.url.startsWith('https://');
  const host = hostOf(nav.url);

  return (
    <View style={[styles.flex, { paddingTop: insets.top }]}>
      <View style={styles.top}>
        <PressableScale
          onPress={() => {
            haptic.tap();
            router.back();
          }}
          accessibilityLabel="Close portal and return to ExamVault"
          style={styles.close}>
          <Icon name="close" size={14} color={colors.onGold} />
          <AppText variant="smallStrong" color={colors.onGold}>
            Close Portal
          </AppText>
        </PressableScale>
        <View style={styles.address}>
          <AppText variant="smallStrong" numberOfLines={1}>
            {nav.title}
          </AppText>
          <View style={styles.host}>
            <Icon name={secure ? 'lock' : 'info'} size={10} color={secure ? colors.success : colors.textMuted} />
            <AppText variant="small" numberOfLines={1} style={styles.hostText}>
              {host}
            </AppText>
          </View>
        </View>
        <IconButton icon="share" label="Share link" size={36} onPress={() => Share.share({ message: nav.url, url: nav.url }).catch(() => {})} />
      </View>
      <View style={styles.progressTrack} onLayout={(e) => setTrackWidth(e.nativeEvent.layout.width)}>
        <Animated.View style={[styles.progress, bar]} />
      </View>

      <View style={styles.flex}>
        {error !== null ? (
          <View style={styles.message}>
            <Icon name="info" size={36} color={colors.gold} />
            <AppText variant="heading">This page didn&apos;t load</AppText>
            <AppText variant="small" style={styles.center}>
              {describeLoadError(error, nav.url)} You can try again, or open it in your browser.
            </AppText>
            <View style={styles.actions}>
              <GoldButton label="Try again" icon="refresh" onPress={retry} />
              <GhostButton label="Open in browser" icon="openExternal" onPress={openInBrowser} />
            </View>
          </View>
        ) : (
          <PortalView
            key={attempt}
            ref={view}
            url={startUrl}
            dataSaver={data.dataSaver}
            onProgress={onProgress}
            onNavState={onNavState}
            onReady={onReady}
            onLoadEnd={onLoadEnd}
            onError={setError}
          />
        )}
        {opening && error === null ? (
          // Covers the page while it opens, so taps can't reach a page the user can't see yet.
          <Animated.View entering={FadeIn.duration(Motion.fast)} exiting={FadeOut.duration(Motion.base)} style={styles.loader}>
            <VaultLoader label={slow ? `Still opening ${host}…` : `Opening ${host}…`} />
            {slow ? (
              <Animated.View entering={revealEntering(motion)} style={styles.slow}>
                <AppText variant="small" style={styles.center}>
                  School sites are often slow or busy. Keep waiting here, or open it in your browser.
                </AppText>
                <View style={styles.actions}>
                  <GoldButton label="Open in browser" icon="openExternal" onPress={openInBrowser} />
                  <GhostButton label="Try again" icon="refresh" onPress={retry} />
                </View>
              </Animated.View>
            ) : null}
          </Animated.View>
        ) : null}
      </View>

      <View style={[styles.toolbar, { paddingBottom: Math.max(insets.bottom, Spacing.sm) }]}>
        <IconButton icon="back" label="Back" disabled={!nav.canGoBack} onPress={() => view.current?.goBack()} />
        <IconButton icon="forward" label="Forward" disabled={!nav.canGoForward} onPress={() => view.current?.goForward()} />
        <IconButton
          icon="refresh"
          label="Refresh"
          onPress={() => {
            if (error !== null) {
              retry();
              return;
            }
            setProgress(0.05);
            view.current?.reload();
          }}
        />
        {data.dataSaver ? (
          <View style={styles.saver} accessibilityLabel="Data saver is on">
            <Icon name="dataSaver" size={14} color={colors.success} />
            <AppText variant="small" color={colors.success}>
              Lite
            </AppText>
          </View>
        ) : null}
        <IconButton icon="openExternal" label="Open in browser" onPress={openInBrowser} />
      </View>
    </View>
  );
}

const useStyles = createStyles((c) => ({
  flex: { flex: 1, backgroundColor: c.background },
  top: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
  },
  close: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    height: 34,
    borderRadius: Radius.pill,
    backgroundColor: c.goldFill,
  },
  address: { flex: 1, gap: 1 },
  host: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  hostText: { flexShrink: 1, fontSize: 12 },
  progressTrack: { height: 2.5, backgroundColor: c.surface },
  progress: { height: '100%', backgroundColor: c.goldFill, borderTopRightRadius: 2, borderBottomRightRadius: 2 },
  loader: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: c.background,
    alignItems: 'center',
    justifyContent: 'center',
    padding: Spacing.xl,
    gap: Spacing.lg,
  },
  slow: { alignItems: 'center', gap: Spacing.md, maxWidth: 360 },
  message: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: Spacing.md, padding: Spacing.xl },
  actions: { alignSelf: 'stretch', gap: Spacing.sm },
  center: { textAlign: 'center' },
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingTop: Spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: c.border,
    backgroundColor: c.background,
  },
  saver: { flexDirection: 'row', alignItems: 'center', gap: 4 },
}));
