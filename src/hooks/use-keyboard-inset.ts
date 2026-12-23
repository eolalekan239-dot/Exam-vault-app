import { useCallback, useEffect, useState, type ComponentRef, type RefObject } from 'react';
import { Dimensions, Keyboard, LayoutAnimation, Platform, type KeyboardEvent, type View } from 'react-native';

/**
 * Keeps a full-height chat screen clear of the keyboard, with its composer sitting right on top
 * of it. Pass the ref of the view that fills the screen, give that view `onLayout` and pad its
 * bottom by `inset`. While `open`, the composer keeps only its own padding: the keyboard also
 * covers the bottom safe area (the navigation bar or the home indicator).
 *
 * `inset` is how far the keyboard reaches into the view, measured on screen, not the keyboard's
 * height. Android apps on Expo SDK 58 are edge-to-edge, so the window normally stays full height
 * under the keyboard and the view needs the keyboard's full height, but some phones still shrink
 * the window to end at the keyboard, and then it needs nothing. Adding the keyboard's height on
 * top of a shrunk window, or the safe-area bottom inset while the keyboard is up (some phones
 * count the keyboard in it), is what lifted the composer halfway up the screen with a blank gap
 * under it. The web has no keyboard events, so there it stays 0.
 */
export function useKeyboardInset(view: RefObject<ComponentRef<typeof View> | null>) {
  // Where the keyboard starts and where the view ends, on screen. `keyboardTop` is null while
  // the keyboard is down; `viewBottom` until the view has been measured.
  const [keyboardTop, setKeyboardTop] = useState<number | null>(null);
  const [viewBottom, setViewBottom] = useState<number | null>(null);

  // A window that shrinks for the keyboard moves the view's bottom: measured again on every layout.
  const measure = useCallback(() => {
    view.current?.measureInWindow((_x, y, _width, height) => {
      if (height > 0) setViewBottom(y + height);
    });
  }, [view]);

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
      measure();
    };
    const hidden = (e: KeyboardEvent) => {
      follow(e);
      setKeyboardTop(null);
    };
    const subscriptions = ios
      ? [Keyboard.addListener('keyboardWillShow', shown), Keyboard.addListener('keyboardWillHide', hidden)]
      : [Keyboard.addListener('keyboardDidShow', shown), Keyboard.addListener('keyboardDidHide', hidden)];
    return () => subscriptions.forEach((s) => s.remove());
  }, [measure]);

  const open = keyboardTop !== null;
  const inset = open && viewBottom !== null ? Math.max(0, Math.round(viewBottom - keyboardTop)) : 0;
  return { onLayout: measure, inset, open };
}
