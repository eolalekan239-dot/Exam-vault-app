import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { Linking, Share, StyleSheet, View } from 'react-native';
import Animated, { FadeIn, FadeOut, useAnimatedStyle, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '@/components/icon';
import { VaultLoader } from '@/components/motion';
import { PortalView, type PortalNavState, type PortalViewHandle } from '@/components/portal-view';
import { PressableScale } from '@/components/pressable-scale';
import { AppText } from '@/components/text';
import { GoldButton, IconButton } from '@/components/ui';
import { Motion, Radius, Spacing } from '@/constants/theme';
import { useStore } from '@/store/app-store';
import { haptic } from '@/utils/haptics';
import { hostOf } from '@/utils/portal';
import { createStyles, useColors } from '@/theme';

/** In-app browser for school portals and ExamVault pages. */
export default function PortalScreen() {
  const colors = useColors();
  const styles = useStyles();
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
  const [firstLoad, setFirstLoad] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [trackWidth, setTrackWidth] = useState(0);

  const bar = useAnimatedStyle(() => ({
    width: withTiming(Math.max(progress, 0.05) * trackWidth, { duration: Motion.base }),
    opacity: withTiming(progress >= 1 && !nav.loading ? 0 : 1, { duration: Motion.slow }),
  }));

  const onNavState = useCallback((state: PortalNavState) => {
    setNav((old) => ({ ...state, title: state.title && !/^https?:/.test(state.title) ? state.title : old.title }));
  }, []);
  const onLoadEnd = useCallback(() => {
    setFirstLoad(false);
    setProgress(1);
  }, []);

  const secure = nav.url.startsWith('https://');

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
              {hostOf(nav.url)}
            </AppText>
          </View>
        </View>
        <IconButton icon="share" label="Share link" size={36} onPress={() => Share.share({ message: nav.url, url: nav.url }).catch(() => {})} />
      </View>
      <View style={styles.progressTrack} onLayout={(e) => setTrackWidth(e.nativeEvent.layout.width)}>
        <Animated.View style={[styles.progress, bar]} />
      </View>

      <View style={styles.flex}>
        {error ? (
          <View style={styles.error}>
            <Icon name="info" size={36} color={colors.gold} />
            <AppText variant="heading">This page didn&apos;t load</AppText>
            <AppText variant="small" style={styles.center}>
              {error} School portals are sometimes slow or offline. Check your connection and try again.
            </AppText>
            <GoldButton
              label="Try again"
              icon="refresh"
              onPress={() => {
                setError(null);
                setFirstLoad(true);
                setProgress(0.05);
                setAttempt(attempt + 1);
              }}
            />
          </View>
        ) : (
          <PortalView
            key={attempt}
            ref={view}
            url={startUrl}
            dataSaver={data.dataSaver}
            onProgress={setProgress}
            onNavState={onNavState}
            onLoadEnd={onLoadEnd}
            onError={setError}
          />
        )}
        {firstLoad && !error ? (
          <Animated.View entering={FadeIn.duration(Motion.fast)} exiting={FadeOut.duration(Motion.base)} style={styles.loader} pointerEvents="none">
            <VaultLoader label={`Opening ${hostOf(startUrl)}…`} />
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
        <IconButton icon="openExternal" label="Open in browser" onPress={() => Linking.openURL(nav.url).catch(() => {})} />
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
  loader: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: c.background, alignItems: 'center', justifyContent: 'center' },
  error: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: Spacing.md, padding: Spacing.xl },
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
