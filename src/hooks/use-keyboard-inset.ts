import { useCallback, useEffect, useState } from 'react';
import { Dimensions, Keyboard, LayoutAnimation, Platform, useWindowDimensions, type KeyboardEvent, type LayoutChangeEvent } from 'react-native';
import { useSafeAreaFrame, useSafeAreaInsets } from 'react-native-safe-area-context';

import { modalKeyboard, nextModalRoot, type ModalRoot } from '@/utils/modalKeyboard';

const IOS = Platform.OS === 'ios';

/**
 * iOS moves the keyboard with its own timing and curve: the next layout follows it, as
 * KeyboardAvoidingView does. Android reports the keyboard once it's up, so nothing to follow.
 */
function follow(e: KeyboardEvent) {
  if (!IOS || !e.duration) return;
  const duration = Math.max(e.duration, 10);
  LayoutAnimation.configureNext({ duration, update: { duration, type: LayoutAnimation.Types[e.easing] ?? 'keyboard' } });
}

/** Calls `shown` and `hidden` as the keyboard comes up and goes down (never on the web). */
function listen(shown: (e: KeyboardEvent) => void, hidden: (e: KeyboardEvent) => void) {
  const subscriptions = IOS
    ? [Keyboard.addListener('keyboardWillShow', shown), Keyboard.addListener('keyboardWillHide', hidden)]
    : [Keyboard.addListener('keyboardDidShow', shown), Keyboard.addListener('keyboardDidHide', hidden)];
  return () => subscriptions.forEach((s) => s.remove());
}

/** With a hardware keyboard, iOS can report one that sits below the screen: it covers nothing. */
function belowScreen(e: KeyboardEvent) {
  return IOS && e.endCoordinates.screenY >= Dimensions.get('screen').height - 1;
}

/**
 * Keeps a chat screen's composer right on top of the keyboard, for a screen that fills the app
 * down to its bottom edge, as the chat screens do. Pad the screen's bottom by `inset`. While
 * `open`, the composer keeps only its own padding: the keyboard also covers the bottom safe area
 * (the navigation bar or the home indicator).
 *
 * `inset` is how far the keyboard reaches into the app: from the keyboard's top edge (the keyboard
 * event) to the app's bottom edge (react-native-safe-area-context's frame), both measured by the
 * system in window coordinates. Android apps on Expo SDK 58 are edge-to-edge, so the app normally
 * stays full height under the keyboard and needs the keyboard's full height. On a phone that still
 * shrinks the window, the app's bottom edge moves up to the keyboard and it needs nothing, so the
 * composer is never lifted twice.
 *
 * React Native's own view measuring isn't used: on Android it counts from below the status bar
 * unless React Native was told the app is edge-to-edge, which Expo Go may not do, and that left
 * the composer a status bar's height under the keyboard. The web has no keyboard events, so there
 * `inset` stays 0.
 */
export function useKeyboardInset() {
  const frame = useSafeAreaFrame();
  // The keyboard's top edge in the window; null while the keyboard is down.
  const [keyboardTop, setKeyboardTop] = useState<number | null>(null);

  useEffect(
    () =>
      listen(
        (e) => {
          follow(e);
          setKeyboardTop(belowScreen(e) ? null : e.endCoordinates.screenY);
        },
        (e) => {
          follow(e);
          setKeyboardTop(null);
        },
      ),
    [],
  );

  const open = keyboardTop !== null;
  // Until the frame is known (it starts empty on the web), the app is taken to reach the bottom of
  // the screen, as an edge-to-edge app does.
  const appBottom = frame.height > 0 ? frame.y + frame.height : Dimensions.get('screen').height;
  const inset = open ? Math.max(0, Math.round(appBottom - keyboardTop)) : 0;
  return { inset, open };
}

/**
 * Keeps a sheet or card in a Modal (BottomSheet, FloatingComposer) on top of the keyboard and on
 * the screen. Put `onLayout` on the Modal's full-screen root, lift the sheet by `lift` (a bottom
 * margin) and keep it no taller than `room`. While `open`, the sheet keeps only its own bottom
 * padding: the keyboard also covers the navigation bar or the home indicator.
 *
 * KeyboardAvoidingView isn't used in a Modal. On Android a Modal is a window of its own, but the
 * keyboard events come from the app's main window, so the keyboard's top edge they give can be
 * off by the keyboard's height there, and the Modal's window may or may not shrink for the
 * keyboard by itself. In the Share sheet the two added up: it rose by twice the keyboard, its top
 * went off the screen and a blank band was left above the keyboard. So the lift is worked out
 * from heights alone (modalKeyboard in src/utils/modalKeyboard.ts). The web has no keyboard
 * events: there `lift` stays 0.
 */
export function useModalKeyboard() {
  const insets = useSafeAreaInsets();
  // Turning the phone (a new width) starts the heights again.
  const width = Math.round(useWindowDimensions().width);
  // The keyboard's height; 0 while it's down. A sheet that opens over a keyboard already up starts with it.
  const [keyboard, setKeyboard] = useState(() => (Platform.OS !== 'web' && Keyboard.isVisible() ? Math.round(Keyboard.metrics()?.height ?? 0) : 0));
  // The Modal root's height now, and the tallest it has been while the keyboard was down.
  const [root, setRoot] = useState<ModalRoot>({ height: 0, full: 0, width });

  useEffect(() => {
    if (Platform.OS === 'web') return;
    return listen(
      (e) => {
        follow(e);
        setKeyboard(belowScreen(e) ? 0 : Math.max(0, Math.round(e.endCoordinates.height)));
      },
      (e) => {
        follow(e);
        setKeyboard(0);
      },
    );
  }, []);

  const down = keyboard === 0;
  const onLayout = useCallback(
    (e: LayoutChangeEvent) => {
      const height = e.nativeEvent.layout.height;
      setRoot((was) => nextModalRoot(was, height, width, down));
    },
    [width, down],
  );

  const sameWidth = root.width === width;
  const place = modalKeyboard({
    keyboard,
    android: Platform.OS === 'android',
    bottomInset: insets.bottom,
    topInset: insets.top,
    height: sameWidth ? root.height : 0,
    full: sameWidth ? root.full : 0,
    screenHeight: Dimensions.get('screen').height,
  });
  return { ...place, onLayout };
}
