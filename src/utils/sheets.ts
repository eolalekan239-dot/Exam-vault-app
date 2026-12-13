import { Platform, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { space } from '@/theme/tokens';

/**
 * Android opens the app's sheets (a school, a shared item) as ordinary slide-up pages, like
 * the app's other modal pages. Its native form sheet could crash the app when a sheet's
 * contents changed size, as they do after "Set as my school", or when the sheet opened while
 * the keyboard was up. iOS and the web keep the native sheet that fits its contents.
 */
export const SHEET_AS_PAGE = Platform.OS === 'android';

/**
 * The frame of a sheet's scroll view. In a sheet it is sized by its contents, up to the
 * screen's height, and leaves room for the grabber; as a page it fills the screen and starts
 * below the status bar.
 */
export function useSheetFrame() {
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  return {
    scroll: SHEET_AS_PAGE ? { flex: 1 } : { flexGrow: 0, maxHeight: height - insets.top - space.xl },
    content: {
      paddingTop: SHEET_AS_PAGE ? insets.top + space.lg : space.xl,
      paddingBottom: Math.max(insets.bottom, space.md) + space.md,
    },
  };
}
