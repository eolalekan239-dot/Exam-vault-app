/**
 * SchoolVault's semantic palette, built from the design tokens in `@/theme/tokens` (the single
 * source of truth). Dark navy only: the light and dark entries are the same palette, so older
 * code that asks for a scheme keeps working.
 *
 * Read colours with `useColors()` and build styles with `createStyles()` from `@/theme`,
 * never from these objects directly in a component.
 */
import { Platform } from 'react-native';

import { alpha, color, duration, radius, size, space, spring } from '@/theme/tokens';

export type Scheme = 'light' | 'dark';

const dark = {
  /** App canvas. */
  background: color.bg,
  backgroundTop: color.bg,
  /** Headers, the tab bar and sheets. */
  chrome: color.surface,
  /** Cards, inputs and list rows. */
  surface: color.card,
  surfaceRaised: color.cardHigh,
  surfacePressed: color.cardHigher,
  border: color.border,
  borderStrong: color.borderStrong,
  text: color.text,
  /** Secondary text (the spec's `textMuted`). */
  textSecondary: color.textMuted,
  /** Metadata and placeholders (the spec's `textFaint`). */
  textMuted: color.textFaint,
  /** Links, active icons and inline highlights: readable on every surface. */
  accent: color.accent,
  /** Filled shapes: CTAs, selected chips, progress. Always paired with `onAccent` (white). */
  accentFill: color.primary,
  accentLight: color.accentLight,
  accentDeep: color.primaryPressed,
  accentSoft: alpha(color.accent, 0.12),
  onAccent: color.white,
  primary: color.primary,
  primaryPressed: color.primaryPressed,
  primarySoft: alpha(color.primary, 0.18),
  onPrimary: color.white,
  /** Focus rings and the caret. */
  focus: color.accent,
  /** Formulas and monospaced text. */
  formula: color.accentLight,
  /** The edge-light glow: accent blue with a white core. */
  electric: color.accent,
  electricLight: color.white,
  success: color.success,
  successSoft: alpha(color.success, 0.14),
  warning: color.warning,
  warningSoft: alpha(color.warning, 0.14),
  danger: color.danger,
  dangerSoft: alpha(color.danger, 0.14),
  notification: color.dangerSolid,
  white: color.white,
  overlay: alpha(color.bg, 0.72),
  /** Bars and docks that float over scrolling content. */
  bar: alpha(color.surface, 0.94),
  skeleton: alpha(color.white, 0.06),
  shimmer: alpha(color.white, 0.09),
};

export type ThemeColors = { [K in keyof typeof dark]: string };

export const Palettes: Record<Scheme, ThemeColors> = { light: dark, dark };

type Stops = readonly [string, string, ...string[]];

/**
 * Gradients are few: a deep-blue wash for focal hero cards, and the navy atmosphere behind the
 * welcome screen. Buttons are flat `primary`.
 */
const sets = {
  screen: [color.bg, color.bg] as Stops,
  card: [color.cardHigh, color.card] as Stops,
  hero: [alpha(color.primary, 0.42), alpha(color.primary, 0.12), color.card] as Stops,
  accent: [color.primary, color.primary] as Stops,
  atmosphere: [alpha(color.primary, 0.35), color.surface, color.bg] as Stops,
};

export const GradientSets: Record<Scheme, typeof sets> = { light: sets, dark: sets };

export const Spacing = {
  xs: space.xs,
  sm: space.sm,
  md: space.md,
  lg: space.lg,
  gutter: space.gutter,
  xl: space.xl,
  xxl: space.xxl,
  xxxl: space.xxxl,
} as const;

export const Radius = {
  sm: radius.sm,
  md: radius.button,
  lg: radius.card,
  xl: radius.sheet,
  pill: radius.pill,
} as const;

/** Animation timings for older screens; new code uses the presets in `@/theme/motion`. */
export const Motion = {
  fast: duration.fast,
  base: duration.base,
  slow: duration.enter,
  stagger: duration.stagger,
  spring: spring.press,
} as const;

export const Fonts = {
  mono: Platform.select({ ios: 'Menlo', android: 'monospace', default: 'ui-monospace, Menlo, monospace' }),
};

/** The opening screen's background; app.json's splash screen and the update reload screen match it. */
export const SPLASH_BACKGROUND = color.system;

export const TAB_BAR_HEIGHT = size.tabBar;
export const MaxContentWidth = size.maxContent;
