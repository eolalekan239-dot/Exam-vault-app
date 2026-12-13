/**
 * Light and dark mode, and how much the app animates.
 *
 * - `useTokens()` gives the design tokens for the current scheme: `color`, `accents`,
 *   `mapColor` and `categoryColor`. Components read colours only this way (or through
 *   `createStyles`), so the whole app follows the Appearance setting.
 * - `useColors()` gives the older semantic palette for the current scheme.
 * - `createStyles((c, scheme, { color, accents }) => ({ ... }))` builds a light and a dark
 *   StyleSheet once, at load, and returns a hook that picks the right one. No styles are
 *   rebuilt on render. `createThemed` does the same for any other value (a map of looks).
 * - `<SchemeProvider scheme="dark">` keeps a brand surface (the opening screen) dark in light
 *   mode: everything inside it uses the dark tokens.
 * - `useMotion()` says how much to animate: `full`, `lite` on low-memory phones (or when
 *   chosen in Settings), `reduced` when the phone's Reduce Motion setting is on.
 */
import * as Device from 'expo-device';
import { createContext, useContext, type ReactNode } from 'react';
import { Platform, StyleSheet } from 'react-native';

import { GradientSets, Palettes, type Scheme, type ThemeColors } from '@/constants/theme';
import { TOKENS, type Tokens } from '@/theme/tokens';

export type { Scheme, ThemeColors, Tokens };

const SchemeContext = createContext<Scheme>('dark');

export function SchemeProvider({ scheme, children }: { scheme: Scheme; children: ReactNode }) {
  return <SchemeContext.Provider value={scheme}>{children}</SchemeContext.Provider>;
}

export function useScheme(): Scheme {
  return useContext(SchemeContext);
}

/** The design tokens (`color`, `accents`, `mapColor`, `categoryColor`) for the current scheme. */
export function useTokens(): Tokens {
  return TOKENS[useContext(SchemeContext)];
}

export function useColors(): ThemeColors {
  return Palettes[useContext(SchemeContext)];
}

export function useGradients() {
  return GradientSets[useContext(SchemeContext)];
}

type NamedStyles = Parameters<typeof StyleSheet.create>[0];

/**
 * A light and a dark StyleSheet, made once; the returned hook picks the current one. The
 * factory gets the semantic palette, the scheme and the design tokens for that scheme.
 */
export function createStyles<S extends NamedStyles>(factory: (c: ThemeColors, scheme: Scheme, tokens: Tokens) => S & NamedStyles) {
  const sheets = {
    light: StyleSheet.create(factory(Palettes.light, 'light', TOKENS.light)),
    dark: StyleSheet.create(factory(Palettes.dark, 'dark', TOKENS.dark)),
  };
  return function useThemedStyles() {
    return sheets[useContext(SchemeContext)];
  };
}

/**
 * Any value that depends on the scheme (a map of button looks, say), made once for each
 * scheme; the returned hook picks the current one.
 */
export function createThemed<T>(factory: (tokens: Tokens, scheme: Scheme) => T) {
  const values = { light: factory(TOKENS.light, 'light'), dark: factory(TOKENS.dark, 'dark') };
  return function useThemed(): T {
    return values[useContext(SchemeContext)];
  };
}

/* ------------------------------------------------------------------ motion */

/**
 * - `full`: every animation.
 * - `lite`: short fades and small moves only; no looping or scroll-linked effects.
 * - `reduced`: the phone asks for reduced motion; fades only.
 */
export type MotionLevel = 'full' | 'lite' | 'reduced';
export type MotionPreference = 'auto' | 'full' | 'lite';

/**
 * Phones with little memory (common budget Androids) get lighter animations by default,
 * so screens stay smooth.
 */
export const LOW_END_DEVICE = (() => {
  if (Platform.OS === 'web') return false;
  const GB = 1024 ** 3;
  const memory = Device.totalMemory;
  if (memory != null && memory > 0 && memory < (Platform.OS === 'ios' ? 2 : 3) * GB) return true;
  const year = Device.deviceYearClass;
  return year != null && year < 2016;
})();

export function resolveMotion(preference: MotionPreference, systemReduced: boolean): MotionLevel {
  if (systemReduced) return 'reduced';
  if (preference === 'lite') return 'lite';
  if (preference === 'full') return 'full';
  return LOW_END_DEVICE ? 'lite' : 'full';
}

const MotionContext = createContext<MotionLevel>('full');

export function MotionProvider({ level, children }: { level: MotionLevel; children: ReactNode }) {
  return <MotionContext.Provider value={level}>{children}</MotionContext.Provider>;
}

export function useMotion(): MotionLevel {
  return useContext(MotionContext);
}
