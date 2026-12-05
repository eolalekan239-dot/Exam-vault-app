/**
 * ExamVault design tokens: navy and gold, in a dark and a light palette.
 *
 * The app follows the phone's light or dark setting (or the choice in Settings).
 * Brand surfaces (tab bar, hero cards) stay navy in both, like the navy sidebar of a
 * light dashboard. Read colours with `useColors()` and build styles with `createStyles()`
 * from `@/theme`, never from these objects directly in a component.
 */
import { Platform } from 'react-native';

export type Scheme = 'light' | 'dark';

const dark = {
  background: '#0A1426',
  backgroundTop: '#0F1D36',
  surface: '#14233F',
  surfaceRaised: '#1A2C4D',
  surfacePressed: '#213660',
  border: 'rgba(255,255,255,0.07)',
  borderStrong: 'rgba(255,255,255,0.14)',
  text: '#F3F5FA',
  textSecondary: '#A3B0C8',
  textMuted: '#6E7D99',
  /** Gold for text and icons on a surface. */
  gold: '#D8B25B',
  /** Gold for filled shapes: selected chips, progress, rings, focus borders. */
  goldFill: '#D8B25B',
  /** Decorative gold: ripples and glows. */
  goldLight: '#F2D78E',
  goldDeep: '#A9822F',
  goldSoft: 'rgba(216,178,91,0.14)',
  onGold: '#1A1405',
  /** Formulas and monospaced text. */
  formula: '#F2D78E',
  success: '#43C984',
  successSoft: 'rgba(67,201,132,0.14)',
  danger: '#F06A6A',
  dangerSoft: 'rgba(240,106,106,0.14)',
  notification: '#E5484D',
  overlay: 'rgba(4,9,18,0.72)',
  /** Bottom action bars that float over scrolling content. */
  bar: 'rgba(10,20,38,0.96)',
  skeleton: 'rgba(255,255,255,0.06)',
  shadowCard: '0px 1px 2px rgba(0,0,0,0.28)',
  shadowRaised: '0px 10px 28px rgba(0,0,0,0.45)',
};

export type ThemeColors = { [K in keyof typeof dark]: string };

const light: ThemeColors = {
  background: '#F3F5F9',
  backgroundTop: '#FAFBFD',
  surface: '#FFFFFF',
  surfaceRaised: '#EEF2F8',
  surfacePressed: '#E4EAF3',
  border: 'rgba(15,27,51,0.08)',
  borderStrong: 'rgba(15,27,51,0.15)',
  text: '#0F1B33',
  textSecondary: '#4A5872',
  textMuted: '#76839C',
  gold: '#8F6A16',
  goldFill: '#B8902F',
  goldLight: '#D8B25B',
  goldDeep: '#6E5110',
  goldSoft: 'rgba(196,150,46,0.13)',
  onGold: '#1A1405',
  formula: '#6E5110',
  success: '#1A9A5B',
  successSoft: 'rgba(26,154,91,0.12)',
  danger: '#D14343',
  dangerSoft: 'rgba(209,67,67,0.10)',
  notification: '#E5484D',
  overlay: 'rgba(15,27,51,0.42)',
  bar: 'rgba(250,251,253,0.96)',
  skeleton: 'rgba(15,27,51,0.06)',
  shadowCard: '0px 1px 2px rgba(15,27,51,0.06), 0px 6px 16px rgba(15,27,51,0.06)',
  shadowRaised: '0px 12px 32px rgba(15,27,51,0.18)',
};

export const Palettes: Record<Scheme, ThemeColors> = { light, dark };

type Stops = readonly [string, string, ...string[]];

const hero: Stops = ['#23406E', '#15284A', '#0F1D36'];
const gold: Stops = ['#F2D78E', '#D8B25B', '#A9822F'];

export const GradientSets: Record<Scheme, { screen: Stops; card: Stops; hero: Stops; gold: Stops }> = {
  dark: { screen: [dark.backgroundTop, dark.background], card: ['#1C3155', '#132240'], hero, gold },
  light: { screen: [light.backgroundTop, light.background], card: ['#FFFFFF', '#F6F8FC'], hero, gold },
};

export const Spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
} as const;

export const Radius = {
  sm: 10,
  md: 14,
  lg: 18,
  xl: 24,
  pill: 999,
} as const;

/**
 * Animation timings: short and purposeful so studying never waits on motion.
 * `stagger` is the gap between rows fading in, top to bottom.
 */
export const Motion = {
  fast: 150,
  base: 220,
  slow: 300,
  stagger: 60,
  spring: { damping: 18, stiffness: 240, mass: 0.6 },
} as const;

export const Fonts = {
  mono: Platform.select({ ios: 'Menlo', android: 'monospace', default: 'ui-monospace, Menlo, monospace' }),
};

export const TAB_BAR_HEIGHT = 64;
export const MaxContentWidth = 720;
