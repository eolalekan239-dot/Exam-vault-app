import { useCallback, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import {
  Modal,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { GestureDetector, GestureHandlerRootView, usePanGesture } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { scheduleOnRN } from 'react-native-worklets';

import { AppText } from '@/components/text';
import { useModalKeyboard } from '@/hooks/use-keyboard-inset';
import { createStyles, useMotion } from '@/theme';
import { springs, timing } from '@/theme/motion';
import { alpha, radius, size, space } from '@/theme/tokens';
import { IconButton } from '@/ui/button';
import { OnCard } from '@/ui/on-card';

/*
 * iOS presents each sheet (a Modal) from the screen, and won't present one while another is still
 * on screen: the new sheet would never appear. So a sheet asked to open while another slides away
 * (a menu item that opens the next sheet, say) waits until that one has gone.
 */
let closingSheets = 0;
const closingListeners = new Set<() => void>();

function closingCount() {
  return closingSheets;
}

function onClosingChange(listener: () => void) {
  closingListeners.add(listener);
  return () => {
    closingListeners.delete(listener);
  };
}

function markClosing() {
  closingSheets += 1;
  for (const listener of closingListeners) listener();
  let done = false;
  const release = () => {
    if (done) return;
    done = true;
    closingSheets -= 1;
    for (const listener of closingListeners) listener();
  };
  // A sheet that never finishes sliding away mustn't keep the others shut.
  const timer = setTimeout(release, 1500);
  return () => {
    clearTimeout(timer);
    release();
  };
}

/**
 * When a Modal sheet or panel is on screen: it mounts a frame after it's asked to open, and not
 * while another is closing; it stays mounted while it slides away, until `unmount` is called.
 */
export function useModalMount(visible: boolean) {
  const othersClosing = useSyncExternalStore(onClosingChange, closingCount, closingCount) > 0;
  const [mounted, setMounted] = useState(false);
  // Opens a frame later, once a sheet closing at the same moment has said so, and not while one is.
  useEffect(() => {
    if (!visible || mounted || othersClosing) return;
    const frame = requestAnimationFrame(() => {
      if (closingCount() === 0) setMounted(true);
    });
    return () => cancelAnimationFrame(frame);
  }, [visible, mounted, othersClosing]);
  const closing = mounted && !visible;
  useEffect(() => (closing ? markClosing() : undefined), [closing]);
  const unmount = useCallback(() => setMounted(false), []);
  return { mounted, unmount };
}

/** The shortest a sheet is made for the keyboard: its handle, title and a row or two. */
const MIN_ROOM = 160;

/** Fraction of the window (≤ 1) or points (> 1). */
export type SnapPoint = number;

function resolve(point: SnapPoint, windowHeight: number) {
  return point <= 1 ? point * windowHeight : point;
}

function settle(target: number, reduced: boolean) {
  'worklet';
  return reduced ? withTiming(target, { duration: timing.reduced }) : withSpring(target, springs.sheet);
}

/**
 * A sheet that slides up over the screen, with a drag handle. Drag it down (or tap outside)
 * to close; with several `snapPoints` it rests at the nearest one. Without snap points it is
 * as tall as its content, up to 90 % of the screen.
 */
export function BottomSheet({
  visible,
  onClose,
  title,
  subtitle,
  children,
  footer,
  snapPoints,
  headerRight,
  showClose = true,
}: {
  visible: boolean;
  onClose: () => void;
  title?: string;
  subtitle?: string;
  children: ReactNode;
  footer?: ReactNode;
  snapPoints?: SnapPoint[];
  headerRight?: ReactNode;
  showClose?: boolean;
}) {
  const styles = useStyles();
  const { mounted, unmount } = useModalMount(visible);
  if (!mounted) return null;
  return (
    <Modal visible transparent animationType="none" onRequestClose={onClose} statusBarTranslucent navigationBarTranslucent>
      <GestureHandlerRootView style={styles.flex}>
        <SheetBody
          visible={visible}
          onClose={onClose}
          onHidden={unmount}
          title={title}
          subtitle={subtitle}
          footer={footer}
          snapPoints={snapPoints}
          headerRight={headerRight}
          showClose={showClose}>
          {children}
        </SheetBody>
      </GestureHandlerRootView>
    </Modal>
  );
}

function SheetBody({
  visible,
  onClose,
  onHidden,
  title,
  subtitle,
  children,
  footer,
  snapPoints,
  headerRight,
  showClose,
}: {
  visible: boolean;
  onClose: () => void;
  onHidden: () => void;
  title?: string;
  subtitle?: string;
  children: ReactNode;
  footer?: ReactNode;
  snapPoints?: SnapPoint[];
  headerRight?: ReactNode;
  showClose: boolean;
}) {
  const styles = useStyles();
  const reduced = useMotion() === 'reduced';
  const insets = useSafeAreaInsets();
  const keyboard = useModalKeyboard();
  const { height: windowHeight } = useWindowDimensions();
  const maxHeight = windowHeight * 0.9;
  const points = (snapPoints?.length ? snapPoints.map((p) => Math.min(resolve(p, windowHeight), maxHeight)) : []).sort(
    (a, b) => a - b,
  );
  const [contentHeight, setContentHeight] = useState(0);
  const sheetHeight = points.length ? points[points.length - 1]! : Math.min(contentHeight || maxHeight, maxHeight);
  // translateY 0 = fully open; sheetHeight = hidden below the screen.
  const y = useSharedValue(windowHeight);
  const start = useSharedValue(0);
  const ready = points.length > 0 || contentHeight > 0;
  const rest = points.length ? sheetHeight - points[0]! : 0;

  useEffect(() => {
    if (!ready) {
      // Closed before it was laid out: nothing to slide away.
      if (!visible) onHidden();
      return;
    }
    if (visible) {
      y.set(settle(rest, reduced));
      return;
    }
    const duration = reduced ? timing.reduced : timing.base;
    y.set(
      withTiming(sheetHeight + insets.bottom + 40, { duration }, (finished) => {
        if (finished) scheduleOnRN(onHidden);
      }),
    );
    // A drag that interrupts the slide stops its callback: the sheet still goes.
    const fallback = setTimeout(onHidden, duration + 600);
    return () => clearTimeout(fallback);
  }, [visible, ready, rest, sheetHeight, reduced, y, insets.bottom, onHidden]);

  const offsets = points.map((p) => sheetHeight - p);
  const pan = usePanGesture({
    onBegin: () => {
      'worklet';
      start.set(y.get());
    },
    onUpdate: (e) => {
      'worklet';
      const next = start.get() + e.translationY;
      // Resists a little when pulled above the top.
      y.set(next < 0 ? next / 4 : next);
    },
    onDeactivate: (e) => {
      'worklet';
      const current = y.get();
      const lowest = offsets.length ? offsets[0]! : 0;
      if (current > lowest + 80 || e.velocityY > 900) {
        scheduleOnRN(onClose);
        return;
      }
      let target = offsets.length ? offsets[0]! : 0;
      for (const o of offsets) {
        const projected = current + e.velocityY * 0.08;
        if (Math.abs(o - projected) < Math.abs(target - projected)) target = o;
      }
      y.set(settle(Math.max(0, target), reduced));
    },
  });

  const sheet = useAnimatedStyle(() => ({ transform: [{ translateY: Math.max(-40, y.get()) }] }));
  const scrim = useAnimatedStyle(() => ({
    opacity: Math.max(0, Math.min(1, 1 - y.get() / Math.max(1, sheetHeight))),
  }));

  // With the keyboard up, the sheet sits on top of it (the keyboard covers the navigation bar too)
  // and is never taller than the room left above it: its content scrolls instead.
  const safeBottom = keyboard.open ? 0 : insets.bottom;
  const tallest = Math.max(MIN_ROOM, keyboard.room - space.sm);

  return (
    <View style={styles.root} onLayout={keyboard.onLayout}>
      <Animated.View style={[StyleSheet.absoluteFill, styles.scrim, scrim]}>
        <Pressable style={styles.flex} onPress={onClose} accessibilityLabel="Close" accessibilityRole="button" />
      </Animated.View>
      <Animated.View
        accessibilityViewIsModal
        style={[
          styles.sheet,
          points.length ? { height: Math.min(sheetHeight + safeBottom, tallest) } : { maxHeight: Math.min(maxHeight + safeBottom, tallest) },
          { paddingBottom: Math.max(safeBottom, space.lg), marginBottom: keyboard.lift },
          sheet,
        ]}
        onLayout={(e: LayoutChangeEvent) => {
          if (!points.length) setContentHeight(e.nativeEvent.layout.height);
        }}>
        <GestureDetector gesture={pan}>
          <View style={styles.grab}>
            <View style={styles.handle} />
            {title || headerRight || showClose ? (
              <View style={styles.head}>
                <View style={styles.flex}>
                  {title ? (
                    <AppText variant="headline" accessibilityRole="header">
                      {title}
                    </AppText>
                  ) : null}
                  {subtitle ? <AppText variant="caption">{subtitle}</AppText> : null}
                </View>
                {headerRight}
                {showClose ? <IconButton icon="close" label="Close" variant="surface" size={36} onPress={onClose} /> : null}
              </View>
            ) : null}
          </View>
        </GestureDetector>
        <OnCard>
          <View style={styles.body}>{children}</View>
          {footer}
        </OnCard>
        <View style={styles.skirt} pointerEvents="none" />
      </Animated.View>
    </View>
  );
}

/**
 * A sheet docked to the bottom of a screen (over a map): always present, dragged between a
 * short `peek` and a taller `expanded` height. Content below the peek shows when expanded.
 */
export function DockedSheet({
  peek,
  expanded,
  children,
  style,
  bottomInset = 0,
}: {
  peek: number;
  expanded: number;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  /** Space kept free below the sheet (a floating tab bar). */
  bottomInset?: number;
}) {
  const styles = useStyles();
  const reduced = useMotion() === 'reduced';
  const travel = Math.max(0, expanded - peek);
  const y = useSharedValue(travel);
  const start = useSharedValue(travel);

  const pan = usePanGesture({
    onBegin: () => {
      'worklet';
      start.set(y.get());
    },
    onUpdate: (e) => {
      'worklet';
      y.set(Math.min(travel + 24, Math.max(-24, start.get() + e.translationY)));
    },
    onDeactivate: (e) => {
      'worklet';
      const projected = y.get() + e.velocityY * 0.08;
      y.set(settle(projected > travel / 2 ? travel : 0, reduced));
    },
  });

  const sheet = useAnimatedStyle(() => ({ transform: [{ translateY: y.get() }] }));

  return (
    <Animated.View style={[styles.docked, { height: expanded, bottom: bottomInset }, sheet, style]}>
      <GestureDetector gesture={pan}>
        <View style={styles.grab} accessibilityLabel="Drag to expand" accessible>
          <View style={styles.handle} />
        </View>
      </GestureDetector>
      <OnCard>{children}</OnCard>
    </Animated.View>
  );
}

const useStyles = createStyles((_c, scheme, { color }) => ({
  flex: { flex: 1 },
  root: { flex: 1, justifyContent: 'flex-end' },
  // The colour carries the dimming; the animated opacity fades it in and out with the sheet.
  scrim: { backgroundColor: alpha(color.black, scheme === 'dark' ? 0.6 : 0.4) },
  sheet: {
    width: '100%',
    maxWidth: size.maxContent,
    alignSelf: 'center',
    paddingHorizontal: space.gutter,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    backgroundColor: color.surface,
    borderBottomWidth: 0,
  },
  // Covers the strip below the sheet while it overshoots or is pulled up (at most 40 pt).
  skirt: { position: 'absolute', left: 0, right: 0, top: '100%', height: 48, backgroundColor: color.surface },
  grab: { paddingTop: space.sm, paddingBottom: space.sm, gap: space.md },
  handle: { alignSelf: 'center', width: 40, height: 5, borderRadius: 3, backgroundColor: color.borderStrong },
  head: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  body: { flexShrink: 1, gap: space.md },
  docked: {
    position: 'absolute',
    left: 0,
    right: 0,
    paddingHorizontal: space.gutter,
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    backgroundColor: color.surface,
    borderBottomWidth: 0,
  },
}));
