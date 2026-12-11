/**
 * School Vault design tokens: the single source of truth for colour, type, spacing, radius and
 * sizes. Everything else (the semantic palette in `@/constants/theme`, `src/ui` components,
 * screens) reads from here, so no colour literal lives outside `src/theme/`.
 *
 * Dark navy only. Depth comes from the bg → surface → card steps and a 1 px `border` hairline,
 * never from drop shadows. `primary` is for filled surfaces (always with white text); `accent`
 * is for text links, focus rings, glow and active icons, because blue text on `bg` fails AA.
 */
import { Platform, type TextStyle } from 'react-native';

export const color = {
  /** App canvas. */
  bg: '#060B14',
  /** Headers, tab bar, sheets. */
  surface: '#0B1324',
  /** Cards and inputs. */
  card: '#111D35',
  /** One step above a card: pressed rows, raised chips, avatars without a photo. */
  cardHigh: '#16264A',
  /** Two steps above a card: the pressed state of a raised element. */
  cardHigher: '#1C3060',
  /** 1 px hairlines. */
  border: '#1E2A44',
  /** A hairline that must stand out on a card (focus-free outlines, dividers on cardHigh). */
  borderStrong: '#2B3B5E',
  text: '#F1F5F9',
  textMuted: '#94A3B8',
  textFaint: '#64748B',
  /** Filled CTAs and active chips, always with white text. */
  primary: '#2563EB',
  primaryPressed: '#1D4ED8',
  /** Links, focus rings, glow, active icons. */
  accent: '#38BDF8',
  /** The lighter end of the glow, and the white core of the edge light. */
  accentLight: '#BAE6FD',
  success: '#22C55E',
  warning: '#F59E0B',
  danger: '#EF4444',
  white: '#FFFFFF',
  black: '#000000',
  /** The phone's own UI behind the app (Android navigation bar, splash, update screen). */
  system: '#060B14',
} as const;

export type ColorToken = keyof typeof color;

/** `alpha('#2563EB', 0.2)` → `rgba(37,99,235,0.2)`. Only for the hex tokens above. */
export function alpha(hex: string, opacity: number): string {
  const value = hex.replace('#', '');
  const full = value.length === 3 ? value.split('').map((ch) => ch + ch).join('') : value;
  const n = parseInt(full.slice(0, 6), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${opacity})`;
}

/** Colour per kind of planner entry, so a month grid reads at a glance. */
export const categoryColor = {
  lecture: color.primary,
  study: color.accent,
  exam: color.danger,
  task: color.warning,
  personal: color.success,
} as const;

/** Map overlays: the walking route, pins and the "you are here" dot. */
export const mapColor = {
  route: color.accent,
  /** The walking route drawn on Apple or Google map tiles: a deeper electric blue that stands out on light tiles too. */
  routeOnTiles: '#1E9BFF',
  routeCasing: color.bg,
  pin: color.primary,
  pinText: color.white,
  you: color.accent,
  youHalo: alpha(color.accent, 0.22),
  area: alpha(color.primary, 0.12),
  areaStroke: alpha(color.accent, 0.6),
  /** Base map colours for the offline drawn campus plan. */
  ground: '#0A1222',
  building: '#1A2847',
  buildingStroke: '#2A3B60',
  path: '#24324F',
  water: '#0E2A4A',
  green: '#0F2A22',
} as const;

/** Colour per kind of campus place, for map pins, place tiles and list icons. */
export const placeColor = {
  faculty: '#2F6FED',
  department: '#7C4DDB',
  exam: '#E0413A',
  library: '#1E9E6A',
  hostel: '#E8792B',
  admin: '#D2409A',
  other: '#5B6B82',
} as const;

/** Typography: system sans. Timers, codes, scores, GPAs, distances and times use tabular figures. */
export const type = {
  display: { fontSize: 32, lineHeight: 38, fontWeight: '700', letterSpacing: -0.4 },
  title: { fontSize: 24, lineHeight: 30, fontWeight: '700', letterSpacing: -0.2 },
  headline: { fontSize: 18, lineHeight: 24, fontWeight: '600' },
  body: { fontSize: 15, lineHeight: 22, fontWeight: '400' },
  label: { fontSize: 13, lineHeight: 18, fontWeight: '600' },
  caption: { fontSize: 12, lineHeight: 16, fontWeight: '400' },
  /** Tab bar labels, stamps and tiny tags. */
  micro: { fontSize: 11, lineHeight: 14, fontWeight: '600' },
  /** Numbers in count bubbles and on thumbnails. */
  badge: { fontSize: 10, lineHeight: 12, fontWeight: '700' },
  /** Formulas and code, set in the monospace font. */
  code: { fontSize: 13, lineHeight: 19, fontWeight: '400' },
  /** Long text a student reads or writes: notes, articles. 16 pt also stops iOS zooming into a field. */
  reading: { fontSize: 16, lineHeight: 24, fontWeight: '400' },
  /** A CBT or quiz question: headline size with roomier lines, since questions run long. */
  question: { fontSize: 18, lineHeight: 26, fontWeight: '600' },
  /** The big running clock on the reading timer. */
  timer: { fontSize: 46, lineHeight: 54, fontWeight: '700' },
  /** The "SchoolVault" name in the header, and its size on the narrowest phones. */
  wordmark: { fontSize: 20, lineHeight: 26, fontWeight: '600', letterSpacing: 0.2 },
  wordmarkCompact: { fontSize: 17, lineHeight: 22, fontWeight: '600', letterSpacing: 0.2 },
} as const satisfies Record<string, TextStyle>;

export const tabular: TextStyle = { fontVariant: ['tabular-nums'] };

/**
 * Hides the browser's own focus ring on a text field, on the web only: Chrome draws it in the
 * `auto` style, which ignores `outlineWidth: 0`. Fields show focus with their accent border instead.
 */
export const noFocusRing: TextStyle =
  Platform.OS === 'web' ? ({ outlineStyle: 'none', outlineWidth: 0 } as unknown as TextStyle) : { outlineWidth: 0 };

/** 4-point spacing scale. Screens use a 20 pt gutter. */
export const space = {
  xxs: 2,
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  gutter: 20,
  xl: 24,
  xxl: 32,
  xxxl: 40,
} as const;

export const radius = {
  /** Small inner elements: thumbnails, badges inside cards. */
  sm: 10,
  button: 14,
  input: 14,
  card: 20,
  sheet: 28,
  chip: 999,
  pill: 999,
} as const;

export const size = {
  /** The smallest thing a finger may have to hit. */
  touch: 44,
  button: 52,
  buttonSmall: 40,
  input: 52,
  chip: 36,
  iconButton: 44,
  fab: 56,
  tabBar: 64,
  /** A profile's big avatar. */
  avatarLarge: 96,
  /** The height of a photo or video preview inside a card. */
  mediaPreview: 160,
  /** Room a scrolling screen leaves at the bottom for a docked action bar above it. */
  dockClearance: 120,
  maxContent: 720,
} as const;

/** Motion numbers; `@/theme/motion` turns them into Reanimated presets. */
export const duration = {
  /** What every spring becomes when the phone asks for reduced motion. */
  reduced: 150,
  fast: 150,
  base: 220,
  enter: 280,
  /** Delay between list items fading in; only the first `staggerCap` items wait. */
  stagger: 40,
  staggerCap: 8,
  /** One sweep of a skeleton's shimmer. */
  shimmer: 1200,
  /** One breath of the accent glow, there and back. */
  glow: 2400,
} as const;

// Mass is set on purpose: Reanimated 4 defaults it to 4, which would make these springs
// bounce far more than intended (a sheet would overshoot by about a quarter of its travel).
export const spring = {
  /** Press feedback: scale to `pressScale` and back. */
  press: { damping: 18, stiffness: 260, mass: 1 },
  /** Sheets settling on a snap point. */
  sheet: { damping: 22, stiffness: 200, mass: 1 },
  /** The sliding underline or pill under the selected tab, chip or day. */
  indicator: { damping: 20, stiffness: 240, mass: 1 },
} as const;

export const pressScale = 0.97;

export const glowRange = { min: 0.55, max: 0.9 } as const;
