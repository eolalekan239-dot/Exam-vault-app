import { Text, type TextProps } from 'react-native';

import { Fonts } from '@/constants/theme';
import { createStyles } from '@/theme';
import { type as t } from '@/theme/tokens';

/**
 * The type scale from the design tokens: display 32, title 24, headline 18, body 15, label 13,
 * caption 12. `heading` is the headline style under its older name; `small` is label-size
 * secondary text; `eyebrow` is a caption-size kicker above a section.
 */
const useVariants = createStyles((c) => ({
  display: { ...t.display, color: c.text },
  title: { ...t.title, color: c.text },
  headline: { ...t.headline, color: c.text },
  heading: { ...t.headline, color: c.text },
  body: { ...t.body, color: c.text },
  bodyStrong: { ...t.body, fontWeight: '600', color: c.text },
  label: { ...t.label, color: c.text },
  small: { ...t.label, fontWeight: '400', color: c.textSecondary },
  smallStrong: { ...t.label, color: c.text },
  caption: { ...t.caption, color: c.textSecondary },
  eyebrow: { ...t.caption, fontWeight: '600', color: c.accent, letterSpacing: 0.8, textTransform: 'uppercase' },
  mono: { fontSize: 13, lineHeight: 19, fontFamily: Fonts.mono, color: c.formula },
}));

export type TextVariant = keyof ReturnType<typeof useVariants>;

/** Large text grows less with the phone's font size so headings still fit on small screens. */
const MAX_SCALE: Partial<Record<TextVariant, number>> = { display: 1.2, title: 1.3, headline: 1.4, heading: 1.4, eyebrow: 1.3 };

/** Text in the current theme. Follows the phone's font size setting, within limits that keep layouts intact. */
export function AppText({
  variant = 'body',
  color,
  tabular,
  style,
  maxFontSizeMultiplier,
  ...rest
}: TextProps & {
  variant?: TextVariant;
  color?: string;
  /** Even-width digits, for timers, codes, scores, GPAs, distances and times. */
  tabular?: boolean;
}) {
  const variants = useVariants();
  return (
    <Text
      maxFontSizeMultiplier={maxFontSizeMultiplier ?? MAX_SCALE[variant] ?? 1.6}
      style={[variants[variant], color ? { color } : null, tabular ? TABULAR : null, style]}
      {...rest}
    />
  );
}

const TABULAR = { fontVariant: ['tabular-nums' as const] };
