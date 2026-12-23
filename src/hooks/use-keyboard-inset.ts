import { useEffect, useState } from 'react';
import { Dimensions, Keyboard, LayoutAnimation, Platform, type KeyboardEvent } from 'react-native';
import { useSafeAreaFrame } from 'react-native-safe-area-context';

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

  useEffect(() => {
    const ios = Platform.OS === 'ios';
    // iOS moves the keyboard with its own timing and curve: the padding follows it, as
    // KeyboardAvoidingView does. Android reports the keyboard once it's up, so nothing to follow.
    const follow = (e: KeyboardEvent) => {
      if (!ios || !e.duration) return;
      const duration = Math.max(e.duration, 10);
      LayoutAnimation.configureNext({ duration, update: { duration, type: LayoutAnimation.Types[e.easing] ?? 'keyboard' } });
    };
    const shown = (e: KeyboardEvent) => {
      follow(e);
      const top = e.endCoordinates.screenY;
      // With a hardware keyboard, iOS can report one that sits below the screen: it covers nothing.
      setKeyboardTop(ios && top >= Dimensions.get('screen').height - 1 ? null : top);
    };
    const hidden = (e: KeyboardEvent) => {
      follow(e);
      setKeyboardTop(null);
    };
    const subscriptions = ios
      ? [Keyboard.addListener('keyboardWillShow', shown), Keyboard.addListener('keyboardWillHide', hidden)]
      : [Keyboard.addListener('keyboardDidShow', shown), Keyboard.addListener('keyboardDidHide', hidden)];
    return () => subscriptions.forEach((s) => s.remove());
  }, []);

  const open = keyboardTop !== null;
  // Until the frame is known (it starts empty on the web), the app is taken to reach the bottom of
  // the screen, as an edge-to-edge app does.
  const appBottom = frame.height > 0 ? frame.y + frame.height : Dimensions.get('screen').height;
  const inset = open ? Math.max(0, Math.round(appBottom - keyboardTop)) : 0;
  return { inset, open };
}
