/**
 * School Vault design tokens: the single source of truth for colour, type, spacing, radius and
 * sizes. Everything else (the semantic palette in `@/constants/theme`, `src/ui` components,
 * screens) reads from here, so no colour literal lives outside `src/theme/`.
 *
 * Two schemes with the same token names: dark navy, and light (a cool off-white canvas with
 * white cards and navy text). Components never import a scheme's colours directly: they read
 * them with `useTokens()` (or `createStyles`) from `@/theme`, so the whole app follows the
 * Appearance setting (System, Light or Dark).
 *
 * Depth comes from the bg → card step, never from outlines: cards, bars, fields and chips have no
 * border. On the light canvas a card also casts a very soft shadow (`softShadow`); on dark the
 * colour step alone carries it. A border marks only a state (selected, focused, flagged) or a
 * ring around a dot. Chips, filled fields and quiet buttons use `fill`. `primary` is for filled
 * surfaces (always with white text); `accent` is for text links, focus rings, glow and active
 * icons.
 *
 * Colour carries meaning: the canvas and cards make up about 60% of a screen, text about 30%,
 * and blue plus the module accents (`accents` below) at most 10%. One accent per card.
 */
import { Platform, type TextStyle, type ViewStyle } from 'react-native';

export type Scheme = 'light' | 'dark';

const darkColor = {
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
  /** Chips, filled fields and quiet buttons: a soft fill instead of an outline. */
  fill: '#16233F',
  /** Dividers inside a card, and the rare hairline that still has a job. */
  border: '#1E2A44',
  /** A hairline that must stand out on a card (focus-free outlines, dividers on cardHigh). */
  borderStrong: '#2B3B5E',
  text: '#F1F5F9',
  textMuted: '#94A3B8',
  /** Metadata. Lighter than slate-500 so small text passes WCAG AA (4.5:1) on bg, card and cardHigh. */
  textFaint: '#8190A6',
  /** Filled CTAs and active chips, always with white text. */
  primary: '#2563EB',
  primaryPressed: '#1D4ED8',
  /** Links, focus rings, glow, active icons. */
  accent: '#38BDF8',
  /** The lighter end of the glow, and the white core of the edge light. */
  accentLight: '#BAE6FD',
  /** Status text and icons (the `fg` of green, amber, coral and sky below; all pass AA on cards). */
  success: '#4ADE80',
  warning: '#FBBF24',
  danger: '#FB7185',
  info: '#38BDF8',
  /** Status fills that carry white text or a white icon (count badges, a ticked box). */
  successSolid: '#16A34A',
  warningSolid: '#D97706',
  dangerSolid: '#E11D48',
  white: '#FFFFFF',
  black: '#000000',
  /** The phone's own UI behind the app (Android navigation bar, splash, update screen). */
  system: '#060B14',
} as const;

/** The colour tokens: the same names in both schemes. */
export type ColorTokens = { readonly [K in keyof typeof darkColor]: string };
export type ColorToken = keyof ColorTokens;

/**
 * Light: a cool off-white canvas, white cards and sheets, navy text. Every text colour here is
 * at least 4.5:1 on `bg`, `card` and `cardHigh`; `primary` keeps white text at 5.2:1.
 */
const lightColor: ColorTokens = {
  bg: '#F4F6FA',
  surface: '#FFFFFF',
  card: '#FFFFFF',
  cardHigh: '#EEF2F8',
  cardHigher: '#E3E9F3',
  fill: '#EEF2F7',
  border: '#E2E8F0',
  borderStrong: '#CBD5E1',
  text: '#0B1324',
  textMuted: '#475569',
  textFaint: '#56657C',
  primary: '#2563EB',
  primaryPressed: '#1D4ED8',
  accent: '#2563EB',
  /** On a light canvas the glow's "light" end is a mid blue, so it still shows. */
  accentLight: '#3B82F6',
  success: '#137333',
  warning: '#A34A07',
  danger: '#BE123C',
  info: '#0369A1',
  successSolid: '#16A34A',
  warningSolid: '#D97706',
  dangerSolid: '#E11D48',
  white: '#FFFFFF',
  black: '#000000',
  system: '#F4F6FA',
};

/** `alpha('#2563EB', 0.2)` → `rgba(37,99,235,0.2)`. Only for the hex tokens above. */
export function alpha(hex: string, opacity: number): string {
  const value = hex.replace('#', '');
  const full = value.length === 3 ? value.split('').map((ch) => ch + ch).join('') : value;
  const n = parseInt(full.slice(0, 6), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${opacity})`;
}

/**
 * The soft depth under a card on the light canvas: navy at 6%, 4 pt down, blurred like an iOS
 * shadow of radius 12 (CSS blur 24), and elevation 2 on Android. iOS and the web draw it as a
 * `boxShadow`, which React Native keeps outside a card that clips its content (the older
 * `shadow*` props are cut off by `overflow: 'hidden'`). Dark cards cast none: the step from the
 * canvas to the card colour is enough.
 */
const SOFT_SHADOW: ViewStyle =
  Platform.select<ViewStyle>({
    android: { shadowColor: lightColor.text, elevation: 2 },
    default: { boxShadow: `0px 4px 24px ${alpha(lightColor.text, 0.06)}` },
  }) ?? {};
const NO_SHADOW: ViewStyle = {};

/**
 * The small solid white pills that sit on a photo ("Your school", the photo credit) cast a firmer
 * shadow, in both schemes, so they stay clear on a bright sky without darkening the photo.
 */
export const PHOTO_PILL_SHADOW: ViewStyle =
  Platform.select<ViewStyle>({
    android: { shadowColor: lightColor.text, elevation: 3 },
    default: { boxShadow: `0px 2px 10px ${alpha(lightColor.text, 0.2)}` },
  }) ?? {};

/**
 * Words and controls on a school photo, the same in light and dark mode. The photo itself stays
 * bright and untouched: the words are white with a soft black shadow (40%, blur 6), over a light
 * black shade (35% at the card's edge, clear a third of the way in) that covers at most a third
 * of the photo. Pills and buttons on it are solid white with navy words.
 */
const SHADE_STEPS = [0, 0.07, 0.16, 0.26, 0.35] as const;
export const ON_PHOTO = {
  text: lightColor.white,
  /** The shade from clear (a third of the way in) to 35% black at the edge, eased in so no line shows. */
  shade: SHADE_STEPS.map((a) => alpha(lightColor.black, a)) as unknown as readonly [string, string, ...string[]],
  shadeAt: SHADE_STEPS.map((_, i) => i / (SHADE_STEPS.length - 1)) as unknown as readonly [number, number, ...number[]],
  pill: lightColor.white,
  ink: lightColor.text,
  /** Frost on a photo: the blurred photo shows through a translucent white tile, with no edge line. */
  glass: alpha(lightColor.white, 0.5),
  /** The colour of the soft shadow under white words and icons. */
  shadow: lightColor.black,
} as const;

/** The soft shadow under white words on a photo: black at 40%, blur 6, 1 pt down. */
export const ON_PHOTO_TEXT: TextStyle = {
  textShadowColor: alpha(lightColor.black, 0.4),
  textShadowOffset: { width: 0, height: 1 },
  textShadowRadius: 6,
};

/** Spread into a card, bar or floating field's style: `...softShadow(scheme)`. */
export function softShadow(scheme: Scheme): ViewStyle {
  return scheme === 'light' ? SOFT_SHADOW : NO_SHADOW;
}

/**
 * A quiet control's background (secondary button, icon button, field, search bar). On the page
 * it is a small card of its own; on a card or sheet (`useOnCard()` from `@/ui/on-card`) it takes
 * the soft `fill`.
 */
export function quietSurface(color: ColorTokens, scheme: Scheme, onCard: boolean): ViewStyle {
  return onCard ? { backgroundColor: color.fill } : { backgroundColor: color.card, ...softShadow(scheme) };
}

/**
 * The accent palette: restrained colours around the brand blue on the colour wheel. Violet,
 * indigo, sky and teal sit next to it; amber is its complement; pink, coral and green are the
 * warm and fresh contrasts. `solid` is the same in both schemes: thin bars, dots and fills
 * behind white icons. `fg` (text, icons, selected chips) is light on dark (at least 5.6:1 on
 * `card`) and deep on light (at least 5:1 on `card` and 4.5:1 on its own tint). The tint (the
 * solid at 14%, see `tint`) is the soft fill behind an icon tile or chip.
 */
const ACCENT_SOLID = {
  blue: '#2563EB',
  violet: '#7C3AED',
  teal: '#0D9488',
  amber: '#D97706',
  green: '#16A34A',
  pink: '#DB2777',
  sky: '#0284C7',
  indigo: '#4F46E5',
  coral: '#E11D48',
} as const;

export type AccentName = keyof typeof ACCENT_SOLID;
export type Accent = { readonly fg: string; readonly solid: string };
export type Accents = { readonly [K in AccentName]: Accent };

const darkAccents: Accents = {
  blue: { fg: '#60A5FA', solid: ACCENT_SOLID.blue },
  violet: { fg: '#A78BFA', solid: ACCENT_SOLID.violet },
  teal: { fg: '#2DD4BF', solid: ACCENT_SOLID.teal },
  amber: { fg: '#FBBF24', solid: ACCENT_SOLID.amber },
  green: { fg: '#4ADE80', solid: ACCENT_SOLID.green },
  pink: { fg: '#F472B6', solid: ACCENT_SOLID.pink },
  sky: { fg: '#38BDF8', solid: ACCENT_SOLID.sky },
  indigo: { fg: '#818CF8', solid: ACCENT_SOLID.indigo },
  coral: { fg: '#FB7185', solid: ACCENT_SOLID.coral },
};

const lightAccents: Accents = {
  blue: { fg: '#1D4ED8', solid: ACCENT_SOLID.blue },
  violet: { fg: '#6D28D9', solid: ACCENT_SOLID.violet },
  teal: { fg: '#0E6F68', solid: ACCENT_SOLID.teal },
  amber: { fg: '#A34A07', solid: ACCENT_SOLID.amber },
  green: { fg: '#137333', solid: ACCENT_SOLID.green },
  pink: { fg: '#B0175A', solid: ACCENT_SOLID.pink },
  sky: { fg: '#0369A1', solid: ACCENT_SOLID.sky },
  indigo: { fg: '#4338CA', solid: ACCENT_SOLID.indigo },
  coral: { fg: '#BE123C', solid: ACCENT_SOLID.coral },
};

/** Every accent's name, in palette order. */
export const ACCENT_NAMES = Object.keys(ACCENT_SOLID) as AccentName[];

/** An accent's soft fill: its solid colour at 14% (promo gradients start at 28%). The same in both schemes. */
export function tint(name: AccentName, opacity = 0.14): string {
  return alpha(ACCENT_SOLID[name], opacity);
}

/** The accents people's initials can wear. Coral is left out so a face never reads as an error. */
const PERSON_ACCENTS: readonly AccentName[] = ['violet', 'teal', 'amber', 'green', 'pink', 'sky', 'indigo', 'blue'];

/** A stable accent for a person, from their name, so their initials wear the same colour everywhere. */
export function personAccent(name: string): AccentName {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) | 0;
  return PERSON_ACCENTS[Math.abs(hash) % PERSON_ACCENTS.length] ?? 'blue';
}

/** The accent each part of the app wears, so "violet" always means AI and "amber" exams. */
export const moduleAccent = {
  home: 'blue',
  lectures: 'blue',
  timetable: 'blue',
  ai: 'violet',
  notebook: 'teal',
  books: 'teal',
  study: 'teal',
  /** Study Mode. */
  focus: 'teal',
  cbt: 'amber',
  exams: 'amber',
  streak: 'amber',
  map: 'green',
  location: 'green',
  feed: 'pink',
  events: 'pink',
  promos: 'pink',
  chat: 'sky',
  rooms: 'sky',
  info: 'sky',
  directory: 'indigo',
  research: 'indigo',
  portal: 'indigo',
  deadlines: 'coral',
  /** The four workspaces: applicants amber (entry exams), undergraduates blue, postgraduates indigo, lecturers teal. */
  admission: 'amber',
  undergraduate: 'blue',
  postgraduate: 'indigo',
  faculty: 'teal',
  suggestions: 'violet',
  help: 'sky',
} as const satisfies Record<string, AccentName>;

export type Module = keyof typeof moduleAccent;

/** Status colours: success green, warning or paused amber, error coral, info sky. */
export const statusAccent = {
  success: 'green',
  warning: 'amber',
  danger: 'coral',
  info: 'sky',
} as const satisfies Record<string, AccentName>;

/**
 * Planner categories (calendar and timetable blocks): Lecture blue, Study teal, Exam amber,
 * Task violet, Deadline coral, Event pink. Blocks are a tint fill, a 3 px solid left edge and
 * `fg` text.
 */
export const categoryAccent = {
  lecture: 'blue',
  study: 'teal',
  exam: 'amber',
  task: 'violet',
  deadline: 'coral',
  event: 'pink',
  personal: 'green',
} as const satisfies Record<string, AccentName>;

export type Category = keyof typeof categoryAccent;

export type CategoryColors = { readonly [K in Category]: string };

/** A category's colour for dots, marks and text (its accent's `fg`). */
function categoryColorFor(a: Accents): CategoryColors {
  return {
    lecture: a.blue.fg,
    study: a.teal.fg,
    exam: a.amber.fg,
    task: a.violet.fg,
    deadline: a.coral.fg,
    event: a.pink.fg,
    personal: a.green.fg,
  };
}

/** Map overlays: the walking route, pins and the "you are here" dot, and the drawn campus plan. */
function mapColorFor(c: ColorTokens, scheme: Scheme) {
  const dark = scheme === 'dark';
  return {
    route: c.accent,
    /** The walking route drawn on Apple or Google map tiles: a deeper electric blue that stands out on light tiles too. */
    routeOnTiles: '#1E9BFF',
    routeCasing: c.bg,
    /** Paths students recorded for the shared campus map: quiet lines under the route. */
    pathOnTiles: dark ? '#64748B' : '#475569',
    pathRestricted: '#DC2626',
    pathFlagged: '#D97706',
    /** The walk being recorded. */
    recording: '#F43F5E',
    /** Walls, fences, water, buildings and private areas that directions never cross (shown to admins in Map your campus). */
    barrierWall: '#9A3412',
    barrierFence: '#A16207',
    barrierWater: '#0284C7',
    barrierBuilding: dark ? '#94A3B8' : '#475569',
    barrierPrivate: '#B91C1C',
    /** A path, wall or area an admin is drawing. */
    drawing: '#D946EF',
    /** The walk from where you are to the nearest mapped path (and from the path to the place): dotted grey. */
    link: dark ? '#94A3B8' : '#64748B',
    pin: c.primary,
    pinText: c.white,
    you: c.accent,
    youHalo: alpha(c.accent, 0.22),
    area: alpha(c.primary, 0.12),
    areaStroke: alpha(c.accent, 0.6),
    /** Base map colours for the offline drawn campus plan. */
    ground: dark ? '#0A1222' : '#E9EEF5',
    building: dark ? '#1A2847' : '#D3DCE8',
    buildingStroke: dark ? '#2A3B60' : '#BCC8D8',
    path: dark ? '#24324F' : '#FFFFFF',
    water: dark ? '#0E2A4A' : '#C7DDF2',
    green: dark ? '#0F2A22' : '#D3EBDA',
  };
}

export type MapColors = ReturnType<typeof mapColorFor>;

/**
 * Colour per kind of campus place, for map pins, place tiles and list icons: accent solids, so a
 * white icon on the pin stays visible (3:1 or more), in the palette's meanings (exam halls amber,
 * libraries teal).
 */
export const placeColor = {
  faculty: ACCENT_SOLID.blue,
  department: ACCENT_SOLID.violet,
  exam: ACCENT_SOLID.amber,
  library: ACCENT_SOLID.teal,
  hostel: ACCENT_SOLID.pink,
  admin: ACCENT_SOLID.indigo,
  lecture_theatre: ACCENT_SOLID.sky,
  gate: ACCENT_SOLID.coral,
  medical: '#DC2626',
  bank_atm: ACCENT_SOLID.green,
  food: '#EA580C',
  security: '#334155',
  parking: '#0E7490',
  other: '#5B6B82',
} as const;

/** Everything that changes with the scheme. Read it with `useTokens()` from `@/theme`. */
export type Tokens = {
  readonly scheme: Scheme;
  readonly color: ColorTokens;
  readonly accents: Accents;
  readonly mapColor: MapColors;
  readonly categoryColor: CategoryColors;
};

export const TOKENS: { readonly [S in Scheme]: Tokens } = {
  dark: { scheme: 'dark', color: darkColor, accents: darkAccents, mapColor: mapColorFor(darkColor, 'dark'), categoryColor: categoryColorFor(darkAccents) },
  light: { scheme: 'light', color: lightColor, accents: lightAccents, mapColor: mapColorFor(lightColor, 'light'), categoryColor: categoryColorFor(lightAccents) },
};

/**
 * Typography: DM Sans (Google Fonts, SIL Open Font License), loaded at startup in the root
 * layout as one family with four faces, so `fontWeight` 400, 500, 600 and 700 pick the matching
 * face. Until it loads (or if it can't), text falls back to the phone's own sans. Timers, codes,
 * scores, GPAs, distances and times use tabular figures. The SchoolVault wordmark keeps the
 * phone's font, as it always has.
 */
export const FONT_FAMILY = 'DMSans';
const sans = { fontFamily: FONT_FAMILY } as const;

export const type = {
  /** Screen titles ("School Hub", "My Vault"). */
  display: { ...sans, fontSize: 22, lineHeight: 28, fontWeight: '600', letterSpacing: -0.2 },
  /** Big names and numbers inside a page: a profile's name, a code, a metric. */
  title: { ...sans, fontSize: 20, lineHeight: 26, fontWeight: '600', letterSpacing: -0.1 },
  /** Section titles ("For you"). */
  section: { ...sans, fontSize: 18, lineHeight: 24, fontWeight: '600' },
  /** Card and sheet titles. */
  headline: { ...sans, fontSize: 16, lineHeight: 22, fontWeight: '600' },
  body: { ...sans, fontSize: 14, lineHeight: 20, fontWeight: '400' },
  /** Buttons, chips and links. */
  label: { ...sans, fontSize: 13, lineHeight: 18, fontWeight: '600' },
  /** Meta and muted lines. */
  caption: { ...sans, fontSize: 12, lineHeight: 16, fontWeight: '400' },
  /** Small capital labels ("READING"). */
  eyebrow: { ...sans, fontSize: 11, lineHeight: 14, fontWeight: '600', letterSpacing: 0.6 },
  /** Tab bar labels, stamps and tiny tags. */
  micro: { ...sans, fontSize: 11, lineHeight: 14, fontWeight: '600' },
  /** Numbers in count bubbles and on thumbnails. */
  badge: { ...sans, fontSize: 10, lineHeight: 12, fontWeight: '700' },
  /** Formulas and code, set in the monospace font. */
  code: { fontSize: 12, lineHeight: 18, fontWeight: '400' },
  /** Long text a student reads or writes: notes, articles. */
  reading: { ...sans, fontSize: 15, lineHeight: 22, fontWeight: '400' },
  /** A CBT or quiz question: card-title size with roomier lines, since questions run long. */
  question: { ...sans, fontSize: 16, lineHeight: 24, fontWeight: '600' },
  /** The big running clock on the reading timer. */
  timer: { ...sans, fontSize: 40, lineHeight: 48, fontWeight: '600' },
  /** The "SchoolVault" name in the header, and its size on the narrowest phones (the phone's own font). */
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
  card: 18,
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
  /** One drift of a hero emblem, up and back down. */
  float: 4000,
  /** One ring of the live-location pulse. */
  pulse: 1600,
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

/** How far a floating hero emblem drifts, up and down, in points. */
export const floatRange = 2;
