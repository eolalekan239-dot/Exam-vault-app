/**
 * Light and dark mode, and how much the app animates.
 *
 * - `useColors()` gives the palette for the current scheme.
 * - `createStyles((c) => ({ ... }))` builds a light and a dark StyleSheet once, at load,
 *   and returns a hook that picks the right one. No styles are rebuilt on render.
 * - `<SchemeProvider scheme="dark">` keeps a brand surface (navy hero card, tab bar)
 *   navy in light mode: everything inside it uses the dark palette.
 * - `useMotion()` says how much to animate: `full`, `lite` on low-memory phones (or when
 *   chosen in Settings), `reduced` when the phone's Reduce Motion setting is on.
 */
import * as Device from 'expo-device';
import { createContext, useContext, type ReactNode } from 'react';
import { Platform, StyleSheet } from 'react-native';

import { GradientSets, Palettes, type Scheme, type ThemeColors } from '@/constants/theme';

export type { Scheme, ThemeColors };

const SchemeContext = createContext<Scheme>('dark');

export function SchemeProvider({ scheme, children }: { scheme: Scheme; children: ReactNode }) {
  return <SchemeContext.Provider value={scheme}>{children}</SchemeContext.Provider>;
}

export function useScheme(): Scheme {
  return useContext(SchemeContext);
}

export function useColors(): ThemeColors {
  return Palettes[useContext(SchemeContext)];
}

export function useGradients() {
  return GradientSets[useContext(SchemeContext)];
}

type NamedStyles = Parameters<typeof StyleSheet.create>[0];

/** A light and a dark StyleSheet, made once; the returned hook picks the current one. */
export function createStyles<S extends NamedStyles>(factory: (c: ThemeColors, scheme: Scheme) => S & NamedStyles) {
  const sheets = {
    light: StyleSheet.create(factory(Palettes.light, 'light')),
    dark: StyleSheet.create(factory(Palettes.dark, 'dark')),
  };
  return function useThemedStyles() {
    return sheets[useContext(SchemeContext)];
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
