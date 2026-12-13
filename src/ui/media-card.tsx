import { Image, type ImageSource } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import type { ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { AppText } from '@/components/text';
import { createStyles, useTokens } from '@/theme';
import { alpha, radius, space, tint, type AccentName } from '@/theme/tokens';
import { Emblem, type EmblemName } from '@/ui/emblems';
import { PressableScale } from '@/ui/pressable-scale';
import { haptic } from '@/utils/haptics';

/**
 * A card with a picture: a real image under a left-to-right scrim (canvas at 95% → 40%) so the
 * text stays sharp, or, with no image, the accent's gradient and an emblem on the right. Used
 * for the School Bar, campus and place cards, role covers and share previews.
 */
export function MediaCard({
  image,
  blurhash,
  accent = 'blue',
  emblem,
  floatEmblem = false,
  eyebrow,
  title,
  subtitle,
  leading,
  trailing,
  children,
  onPress,
  accessibilityLabel,
  minHeight = 112,
  style,
}: {
  image?: string | ImageSource | number;
  blurhash?: string;
  accent?: AccentName;
  /** Shown on the right when there's no image. */
  emblem?: EmblemName;
  /** Only the screen's hero card floats its emblem. */
  floatEmblem?: boolean;
  eyebrow?: string;
  title: string;
  subtitle?: string;
  /** A crest, monogram or icon tile before the text. */
  leading?: ReactNode;
  /** An action or chevron after the text. */
  trailing?: ReactNode;
  /** Extra rows under the subtitle (badges, meta). */
  children?: ReactNode;
  onPress?: () => void;
  accessibilityLabel?: string;
  minHeight?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const { accents, color } = useTokens();
  const styles = useStyles();
  const hue = accents[accent];
  const source = typeof image === 'string' ? { uri: image } : image;
  const body = (
    <>
      {source ? (
        <>
          <Image
            source={source}
            placeholder={blurhash ? { blurhash } : undefined}
            contentFit="cover"
            transition={200}
            cachePolicy="memory-disk"
            style={StyleSheet.absoluteFill}
            accessible={false}
          />
          <LinearGradient
            colors={[alpha(color.bg, 0.95), alpha(color.bg, 0.4)]}
            start={{ x: 0, y: 0.5 }}
            end={{ x: 1, y: 0.5 }}
            style={StyleSheet.absoluteFill}
          />
        </>
      ) : (
        <LinearGradient colors={[tint(accent, 0.28), color.card]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
      )}
      {leading}
      <View style={styles.text}>
        {eyebrow ? (
          <AppText variant="eyebrow" color={hue.fg} numberOfLines={1}>
            {eyebrow}
          </AppText>
        ) : null}
        <AppText variant="headline" numberOfLines={2}>
          {title}
        </AppText>
        {subtitle ? (
          <AppText variant="small" color={color.textMuted} numberOfLines={2}>
            {subtitle}
          </AppText>
        ) : null}
        {children}
      </View>
      {!source && emblem ? <Emblem name={emblem} accent={accent} size={64} float={floatEmblem} /> : null}
      {trailing}
    </>
  );
  const look = [styles.card, { minHeight, borderColor: source ? color.border : alpha(hue.fg, 0.18) }, style];
  if (onPress) {
    return (
      <PressableScale
        onPress={() => {
          haptic.tap();
          onPress();
        }}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel ?? title}
        style={look}>
        {body}
      </PressableScale>
    );
  }
  return (
    <View style={look} accessible={!!accessibilityLabel} accessibilityLabel={accessibilityLabel}>
      {body}
    </View>
  );
}

const useStyles = createStyles((_c, _scheme, { color }) => ({
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    padding: space.lg,
    borderRadius: radius.card,
    borderWidth: StyleSheet.hairlineWidth,
    backgroundColor: color.card,
    overflow: 'hidden',
  },
  text: { flex: 1, gap: space.xs },
}));
