import { useEffect, type ReactNode } from 'react';
import { I18nManager, Modal, Pressable, StyleSheet, useWindowDimensions } from 'react-native';
import { GestureDetector, GestureHandlerRootView, usePanGesture } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { createStyles, useMotion } from '@/theme';
import { springs, timing } from '@/theme/motion';
import { alpha, radius } from '@/theme/tokens';
import { useModalMount } from '@/ui/bottom-sheet';
import { OnCard } from '@/ui/on-card';

/** The panel's widest, in points: on a tablet it stays a panel, not a second screen. */
const MAX_WIDTH = 380;

/**
 * A panel that slides in from the leading edge over a dimmed screen, like a navigation drawer.
 * Swipe it back, tap outside or press Back to close. Its children lay themselves out (they get
 * the full height, from under the status bar to above the home indicator).
 */
export function SidePanel({ visible, onClose, children, label }: { visible: boolean; onClose: () => void; children: ReactNode; label: string }) {
  const styles = useStyles();
  const { mounted, unmount } = useModalMount(visible);
  if (!mounted) return null;
  return (
    <Modal visible transparent animationType="none" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <GestureHandlerRootView style={styles.flex}>
        <PanelBody visible={visible} onClose={onClose} onHidden={unmount} label={label}>
          {children}
        </PanelBody>
      </GestureHandlerRootView>
    </Modal>
  );
}

function PanelBody({
  visible,
  onClose,
  onHidden,
  label,
  children,
}: {
  visible: boolean;
  onClose: () => void;
  onHidden: () => void;
  label: string;
  children: ReactNode;
}) {
  const styles = useStyles();
  const reduced = useMotion() === 'reduced';
  const insets = useSafeAreaInsets();
  const { width: windowWidth } = useWindowDimensions();
  const width = Math.min(MAX_WIDTH, Math.round(windowWidth * 0.86));
  // Right-to-left layouts open it from the right: the leading edge.
  const sign = I18nManager.isRTL ? 1 : -1;
  // 0 = open; width = pushed off the leading edge.
  const offset = useSharedValue(width);
  const start = useSharedValue(0);

  useEffect(() => {
    if (visible) {
      offset.set(reduced ? withTiming(0, { duration: timing.reduced }) : withSpring(0, springs.sheet));
      return;
    }
    const duration = reduced ? timing.reduced : timing.base;
    offset.set(
      withTiming(width + 24, { duration }, (finished) => {
        if (finished) scheduleOnRN(onHidden);
      }),
    );
    // A swipe that interrupts the slide stops its callback: the panel still goes.
    const fallback = setTimeout(onHidden, duration + 600);
    return () => clearTimeout(fallback);
  }, [visible, reduced, width, offset, onHidden]);

  const pan = usePanGesture({
    // Sideways only, so the panel's own list still scrolls up and down.
    activeOffsetX: [-14, 14],
    failOffsetY: [-12, 12],
    onBegin: () => {
      'worklet';
      start.set(offset.get());
    },
    onUpdate: (e) => {
      'worklet';
      // Towards the leading edge closes it; the other way resists a little.
      const moved = start.get() + e.translationX * sign;
      offset.set(moved < 0 ? moved / 4 : moved);
    },
    onDeactivate: (e) => {
      'worklet';
      const velocity = e.velocityX * sign;
      if (offset.get() > width * 0.35 || velocity > 700) {
        scheduleOnRN(onClose);
        return;
      }
      offset.set(reduced ? withTiming(0, { duration: timing.reduced }) : withSpring(0, springs.sheet));
    },
  });

  const panel = useAnimatedStyle(() => ({ transform: [{ translateX: Math.max(-24, offset.get()) * sign }] }));
  const scrim = useAnimatedStyle(() => ({ opacity: Math.max(0, Math.min(1, 1 - offset.get() / Math.max(1, width))) }));

  return (
    <>
      <Animated.View style={[StyleSheet.absoluteFill, styles.scrim, scrim]}>
        <Pressable style={styles.flex} onPress={onClose} accessibilityLabel="Close" accessibilityRole="button" />
      </Animated.View>
      <GestureDetector gesture={pan}>
        <Animated.View
          accessibilityViewIsModal
          accessibilityLabel={label}
          style={[styles.panel, { width: width + 24, paddingTop: insets.top, paddingBottom: insets.bottom }, panel]}>
          <OnCard>{children}</OnCard>
        </Animated.View>
      </GestureDetector>
    </>
  );
}

const useStyles = createStyles((_c, scheme, { color }) => ({
  flex: { flex: 1 },
  scrim: { backgroundColor: alpha(color.black, scheme === 'dark' ? 0.6 : 0.4) },
  panel: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    start: -24,
    // 24 points hide off-screen, so pulling it open a little too far shows panel, not a gap.
    paddingStart: 24,
    backgroundColor: color.surface,
    borderEndWidth: StyleSheet.hairlineWidth,
    borderColor: color.borderStrong,
    borderTopEndRadius: radius.sheet,
    borderBottomEndRadius: radius.sheet,
    overflow: 'hidden',
  },
}));
