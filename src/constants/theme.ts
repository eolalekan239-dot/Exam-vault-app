/**
 * SchoolVault's semantic palette, built from the design tokens in `@/theme/tokens` (the single
 * source of truth), once per scheme: dark navy and light.
 *
 * Read colours with `useColors()` and build styles with `createStyles()` from `@/theme`,
 * never from these objects directly in a component.
 */
import { Platform } from 'react-native';

import { alpha, duration, radius, size, space, spring, TOKENS, type ColorTokens, type Scheme } from '@/theme/tokens';

export type { Scheme };

const paletteFor = (color: ColorTokens, scheme: Scheme) => ({
  /** App canvas. */
  background: color.bg,
  backgroundTop: color.bg,
  /** Headers, the tab bar and sheets. */
  chrome: color.surface,
  /** Cards, inputs and list rows. */
  surface: color.card,
  surfaceRaised: color.cardHigh,
  surfacePressed: color.cardHigher,
  fill: color.fill,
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
  formula: scheme === 'dark' ? color.accentLight : color.primaryPressed,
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
  overlay: scheme === 'dark' ? alpha(color.bg, 0.72) : alpha(color.text, 0.4),
  /** Bars and docks that float over scrolling content. */
  bar: alpha(color.surface, 0.94),
  skeleton: scheme === 'dark' ? alpha(color.white, 0.06) : alpha(color.text, 0.07),
  shimmer: scheme === 'dark' ? alpha(color.white, 0.09) : alpha(color.white, 0.6),
});

export type ThemeColors = { [K in keyof ReturnType<typeof paletteFor>]: string };

export const Palettes: Record<Scheme, ThemeColors> = {
  light: paletteFor(TOKENS.light.color, 'light'),
  dark: paletteFor(TOKENS.dark.color, 'dark'),
};

type Stops = readonly [string, string, ...string[]];

/**
 * Gradients are few: a deep-blue wash for focal hero cards, and the navy atmosphere behind the
 * welcome screen. Buttons are flat `primary`.
 */
const setsFor = (color: ColorTokens, scheme: Scheme) => {
  const dark = scheme === 'dark';
  return {
    screen: [color.bg, color.bg] as Stops,
    card: [color.cardHigh, color.card] as Stops,
    hero: [alpha(color.primary, dark ? 0.42 : 0.16), alpha(color.primary, dark ? 0.12 : 0.05), color.card] as Stops,
    accent: [color.primary, color.primary] as Stops,
    atmosphere: [alpha(color.primary, dark ? 0.35 : 0.14), color.surface, color.bg] as Stops,
  };
};

export const GradientSets: Record<Scheme, ReturnType<typeof setsFor>> = {
  light: setsFor(TOKENS.light.color, 'light'),
  dark: setsFor(TOKENS.dark.color, 'dark'),
};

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

/**
 * The opening screen's background; app.json's splash screen and the update reload screen match
 * it. The opening screen is a dark brand moment in both schemes.
 */
export const SPLASH_BACKGROUND = TOKENS.dark.color.system;

export const TAB_BAR_HEIGHT = size.tabBar;
export const MaxContentWidth = size.maxContent;
