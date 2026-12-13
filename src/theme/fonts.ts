import { DMSans_400Regular } from '@expo-google-fonts/dm-sans/400Regular';
import { DMSans_500Medium } from '@expo-google-fonts/dm-sans/500Medium';
import { DMSans_600SemiBold } from '@expo-google-fonts/dm-sans/600SemiBold';
import { DMSans_700Bold } from '@expo-google-fonts/dm-sans/700Bold';
import { FontDisplay, useFonts, type FontFamilyDefinition } from 'expo-font';
import { useEffect, useState } from 'react';

import { FONT_FAMILY } from '@/theme/tokens';

/**
 * DM Sans as one family with four faces, so `fontWeight` picks the face (SDK 58 and later).
 * Loaded at runtime, which works in Expo Go; on Android 9 and older only the regular face
 * loads and the phone thickens it for bold.
 */
const FAMILY: FontFamilyDefinition[] = [
  {
    fontFamily: FONT_FAMILY,
    fontDefinitions: [
      { path: DMSans_400Regular, weight: 400, style: 'normal', display: FontDisplay.SWAP },
      { path: DMSans_500Medium, weight: 500, style: 'normal', display: FontDisplay.SWAP },
      { path: DMSans_600SemiBold, weight: 600, style: 'normal', display: FontDisplay.SWAP },
      { path: DMSans_700Bold, weight: 700, style: 'normal', display: FontDisplay.SWAP },
    ],
  },
];

/** How long the opening screen waits for the font before showing the app in the phone's sans. */
const FONT_WAIT_MS = 2500;

/** True once DM Sans is ready, or once it failed or took too long; text then falls back to the phone's sans. */
export function useAppFonts(): boolean {
  const [loaded, error] = useFonts(FAMILY);
  const [late, setLate] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), FONT_WAIT_MS);
    return () => clearTimeout(timer);
  }, []);
  return loaded || !!error || late;
}
