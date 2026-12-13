/**
 * While the student shares their live location, a bar at the top of every screen says so, with
 * the time left, Pause (or Resume) and Stop. It sits above the app, so each screen starts below
 * it: `LiveScreenInsets` tells the screens the top is already taken. Also here, the runner that
 * picks sharing back up when the app opens.
 */
import { router } from 'expo-router';
import { useEffect, type ReactNode } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { SafeAreaInsetsContext, useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon, type IconName } from '@/components/icon';
import { AppText } from '@/components/text';
import { useNow } from '@/hooks/use-now';
import { pauseLive, restoreLive, resumeLive, stopLive, timeLeft, useLiveSession } from '@/services/share/live';
import { useSocial } from '@/store/social-store';
import { createStyles, useMotion, useTokens } from '@/theme';
import { pulse } from '@/theme/motion';
import { alpha, radius, space, tint } from '@/theme/tokens';
import { PressableScale } from '@/ui/pressable-scale';
import { haptic } from '@/utils/haptics';

/** The bar's height under the status bar. */
export const LIVE_BANNER_HEIGHT = 44;

export function LiveLocationBanner() {
  const { color } = useTokens();
  const styles = useStyles();
  const session = useLiveSession();
  const insets = useSafeAreaInsets();
  const now = useNow(15_000).getTime();
  if (!session) return null;
  const paused = !!session.paused;
  const left = timeLeft(session.until, now);
  const where = session.chat.kind === 'friend' ? `with ${session.chat.name}` : `in ${session.chat.name}`;
  const openChat = () =>
    session.chat.kind === 'friend'
      ? router.navigate({ pathname: '/social/chat/[id]', params: { id: session.chat.id } })
      : router.navigate({ pathname: '/social/room/[id]', params: { id: session.chat.id } });
  return (
    <View style={[styles.bar, { paddingTop: insets.top }]}>
      <View style={[StyleSheet.absoluteFill, { backgroundColor: tint('green', 0.16) }]} />
      <View style={styles.row}>
        <PressableScale
          onPress={openChat}
          scaleTo={0.98}
          accessibilityRole="button"
          accessibilityLabel={`${paused ? 'Live location paused' : 'Sharing live location'} ${where}, ${left}. Opens the chat`}
          style={styles.what}>
          <LiveDot active={!paused} />
          {/* Two short lines fit beside Pause and Stop on a narrow phone; one long line didn't. */}
          <View style={styles.flex}>
            <AppText variant="label" numberOfLines={1}>
              {paused ? (session.paused === 'background' ? 'Paused in the background' : 'Live location paused') : 'Sharing live location'}
            </AppText>
            <AppText variant="caption" color={color.textMuted} numberOfLines={1} tabular>
              {`${left} · ${where}`}
            </AppText>
          </View>
        </PressableScale>
        <BarButton
          label={paused ? 'Resume' : 'Pause'}
          icon={paused ? 'play' : 'pause'}
          onPress={() => {
            haptic.tap();
            void (paused ? resumeLive() : pauseLive());
          }}
        />
        <BarButton
          label="Stop"
          icon="stop"
          danger
          onPress={() => {
            haptic.select();
            stopLive().catch(() => {});
          }}
        />
      </View>
    </View>
  );
}

function BarButton({ label, icon, danger, onPress }: { label: string; icon: IconName; danger?: boolean; onPress: () => void }) {
  const { accents, color } = useTokens();
  const styles = useStyles();
  const fg = danger ? color.danger : accents.green.fg;
  return (
    <PressableScale
      onPress={onPress}
      hitSlop={4}
      accessibilityRole="button"
      accessibilityLabel={label === 'Stop' ? 'Stop sharing live location' : `${label} live location`}
      style={[styles.button, { borderColor: alpha(fg, 0.4), backgroundColor: alpha(fg, 0.12) }]}>
      <Icon name={icon} size={12} color={fg} />
      <AppText variant="caption" color={fg}>
        {label}
      </AppText>
    </PressableScale>
  );
}

function LiveDot({ active }: { active: boolean }) {
  const { accents, color } = useTokens();
  const styles = useStyles();
  const level = useMotion();
  const ring = useSharedValue(0);
  useEffect(() => {
    if (level === 'reduced' || !active) return;
    ring.value = pulse();
    return () => {
      ring.value = withTiming(0, { duration: 0 });
    };
  }, [level, ring, active]);
  const ringStyle = useAnimatedStyle(() => ({ opacity: 0.6 * (1 - ring.value), transform: [{ scale: 1 + ring.value * 1.4 }] }));
  const fill = active ? accents.green.fg : color.textFaint;
  return (
    <View style={styles.dotWrap} aria-hidden>
      {active ? <Animated.View style={[styles.ring, { backgroundColor: fill }, ringStyle]} /> : null}
      <View style={[styles.dot, { backgroundColor: fill }]} />
    </View>
  );
}

/** iOS shows these above the whole app, banner included, so their screens keep the real top inset. */
const ABOVE_THE_APP = new Set(['modal', 'formSheet', 'fullScreenModal', 'pageSheet', 'transparentModal']);

/**
 * Wraps each screen (the stack's `screenLayout`): while the banner shows, the screen's top is
 * already below the status bar, so it gets a top inset of 0. The provider is always there, so
 * a screen isn't rebuilt when sharing starts or stops.
 */
export function LiveScreenInsets({ presentation, children }: { presentation?: string; children: ReactNode }) {
  const session = useLiveSession();
  const insets = useSafeAreaInsets();
  const covered = !!session && !(Platform.OS === 'ios' && presentation && ABOVE_THE_APP.has(presentation));
  return <SafeAreaInsetsContext.Provider value={covered ? { ...insets, top: 0 } : insets}>{children}</SafeAreaInsetsContext.Provider>;
}

/** Picks a live location back up when the app opens or the student signs in. Draws nothing. */
export function LiveLocationRunner() {
  const { configured, userId, ready, online } = useSocial();
  useEffect(() => {
    if (!configured || !ready) return;
    void restoreLive(userId);
  }, [configured, ready, userId, online]);
  return null;
}

const useStyles = createStyles((_c, _scheme, { accents, color }) => ({
  bar: { backgroundColor: color.bg, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: alpha(accents.green.fg, 0.35), overflow: 'hidden' },
  row: { height: LIVE_BANNER_HEIGHT, flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.md },
  what: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: LIVE_BANNER_HEIGHT },
  flex: { flex: 1, minWidth: 0 },
  button: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 30, paddingHorizontal: space.sm, borderRadius: radius.pill, borderWidth: StyleSheet.hairlineWidth },
  dotWrap: { width: 18, height: 18, alignItems: 'center', justifyContent: 'center' },
  ring: { position: 'absolute', width: 10, height: 10, borderRadius: 5 },
  dot: { width: 10, height: 10, borderRadius: 5 },
}));
