import { Text, type TextProps } from 'react-native';

import { Fonts } from '@/constants/theme';
import { createStyles } from '@/theme';

const useVariants = createStyles((c) => ({
  display: { fontSize: 28, lineHeight: 34, fontWeight: 700, color: c.text, letterSpacing: -0.3 },
  title: { fontSize: 22, lineHeight: 28, fontWeight: 700, color: c.text, letterSpacing: -0.2 },
  heading: { fontSize: 17, lineHeight: 22, fontWeight: 600, color: c.text },
  body: { fontSize: 15, lineHeight: 22, fontWeight: 400, color: c.text },
  bodyStrong: { fontSize: 15, lineHeight: 22, fontWeight: 600, color: c.text },
  small: { fontSize: 13, lineHeight: 18, fontWeight: 400, color: c.textSecondary },
  smallStrong: { fontSize: 13, lineHeight: 18, fontWeight: 600, color: c.text },
  caption: { fontSize: 11, lineHeight: 14, fontWeight: 700, color: c.accent, letterSpacing: 1.4, textTransform: 'uppercase' },
  mono: { fontSize: 13, lineHeight: 19, fontFamily: Fonts.mono, color: c.formula },
}));

export type TextVariant = keyof ReturnType<typeof useVariants>;

/** Large text grows less with the phone's font size so headings still fit on small screens. */
const MAX_SCALE: Partial<Record<TextVariant, number>> = { display: 1.2, title: 1.3, caption: 1.3 };

/** Text in the current theme. Follows the phone's font size setting, within limits that keep layouts intact. */
export function AppText({
  variant = 'body',
  color,
  style,
  maxFontSizeMultiplier,
  ...rest
}: TextProps & { variant?: TextVariant; color?: string }) {
  const variants = useVariants();
  return (
    <Text
      maxFontSizeMultiplier={maxFontSizeMultiplier ?? MAX_SCALE[variant] ?? 1.6}
      style={[variants[variant], color ? { color } : null, style]}
      {...rest}
    />
  );
}
