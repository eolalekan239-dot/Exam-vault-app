import { DMSans_400Regular } from '@expo-google-fonts/dm-sans/400Regular';
import { DMSans_500Medium } from '@expo-google-fonts/dm-sans/500Medium';
import { DMSans_600SemiBold } from '@expo-google-fonts/dm-sans/600SemiBold';
import { DMSans_700Bold } from '@expo-google-fonts/dm-sans/700Bold';
import { Asset } from 'expo-asset';
import { FontDisplay, isLoaded, loadAsync, type FontFamilyDefinition } from 'expo-font';
import { useEffect, useState } from 'react';
import { Platform } from 'react-native';

import { FONT_FAMILY } from '@/theme/tokens';

const FACES = [DMSans_400Regular, DMSans_500Medium, DMSans_600SemiBold, DMSans_700Bold];

/**
 * DM Sans as one family with four faces, so `fontWeight` picks the face (SDK 58 and later).
 * Loaded at runtime, which works in Expo Go; on Android 9 and older only the regular face
 * loads and the phone thickens it for bold.
 */
const FAMILY: FontFamilyDefinition[] = [
  {
    fontFamily: FONT_FAMILY,
    fontDefinitions: [
      { path: FACES[0], weight: 400, style: 'normal', display: FontDisplay.SWAP },
      { path: FACES[1], weight: 500, style: 'normal', display: FontDisplay.SWAP },
      { path: FACES[2], weight: 600, style: 'normal', display: FontDisplay.SWAP },
      { path: FACES[3], weight: 700, style: 'normal', display: FontDisplay.SWAP },
    ],
  },
];

/** How long the opening screen waits for DM Sans's files before opening in the phone's sans. */
const FONT_WAIT_MS = 5000;
/** Files already on the phone register in a moment; this only stops a stuck call holding the app. */
const REGISTER_WAIT_MS = 3000;

/**
 * True once the app's text can be drawn: DM Sans is registered, or this launch keeps the phone's
 * sans. Nothing that shows text is drawn before.
 *
 * React Native remembers the size of each piece of text it has measured, by its words and style.
 * Text measured before DM Sans is registered keeps the phone font's narrower size, and once it is
 * drawn in DM Sans its last letters are cut off ("Hom", "Questio"). So DM Sans is registered before
 * the first screen is drawn, or not at all in this launch: when its files take longer than
 * `FONT_WAIT_MS` to arrive, the app opens in the phone's sans and keeps it everywhere until the
 * next launch, by which time the files are saved on the phone. On the web the browser swaps the
 * font in and lays the text out again itself, so nothing waits.
 */
export function useAppFonts(): boolean {
  const [ready, setReady] = useState(() => Platform.OS === 'web' || isLoaded(FONT_FAMILY));
  useEffect(() => {
    if (Platform.OS === 'web') {
      loadAsync(FAMILY).catch(() => {});
      return;
    }
    if (isLoaded(FONT_FAMILY)) return;
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      setReady(true);
    };
    let timer = setTimeout(finish, FONT_WAIT_MS);
    Promise.all(FACES.map((face) => Asset.fromModule(face).downloadAsync()))
      .then(() => {
        // Too late for this launch: registering now would change the font under text already measured.
        if (settled) return;
        clearTimeout(timer);
        timer = setTimeout(finish, REGISTER_WAIT_MS);
        return loadAsync(FAMILY);
      })
      // A font that fails to load leaves the phone's sans, which measures and draws alike.
      .catch(() => {})
      .finally(finish);
    return () => clearTimeout(timer);
  }, []);
  return ready;
}
