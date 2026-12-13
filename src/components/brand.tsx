import { StyleSheet, Text, View } from 'react-native';

import { ScvMark } from '@/components/scv-logo';
import { createStyles, useTokens } from '@/theme';
import { alpha, TOKENS, type as t } from '@/theme/tokens';

/** School Vault's SCV mark in white on a navy tile with an accent edge: the app's small logo. */
export function BrandTile({ size = 32 }: { size?: number }) {
  const { color } = useTokens();
  const styles = useStyles();
  return (
    <View style={[styles.tile, { width: size, height: size, borderRadius: size * 0.3 }]}>
      <ScvMark width={size * 0.72} fill={color.white} />
    </View>
  );
}

/** "SchoolVault" in white with "Vault" in the accent blue; `compact` on the narrowest phones. */
export function Wordmark({ compact }: { compact?: boolean }) {
  const styles = useStyles();
  return (
    <Text style={[compact ? t.wordmarkCompact : t.wordmark, styles.wordmark]} accessibilityRole="header" maxFontSizeMultiplier={1.2}>
      School<Text style={styles.vault}>Vault</Text>
    </Text>
  );
}

/** The logo with an optional dot for unread updates. */
export function BrandBadge({ size = 34, dot }: { size?: number; dot?: boolean }) {
  const styles = useStyles();
  return (
    <View>
      <BrandTile size={size} />
      {dot ? <View style={styles.dot} /> : null}
    </View>
  );
}

const DOT = 9;

const useStyles = createStyles((_c, _scheme, { color }) => ({
  tile: {
    alignItems: 'center',
    justifyContent: 'center',
    // Navy in both schemes, like the app icon, so the white letters always show.
    backgroundColor: TOKENS.dark.color.cardHigh,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: alpha(color.accent, 0.55),
  },
  wordmark: { color: color.text },
  vault: { color: color.accent },
  dot: {
    position: 'absolute',
    top: -DOT / 4,
    right: -DOT / 4,
    width: DOT,
    height: DOT,
    borderRadius: DOT / 2,
    backgroundColor: color.dangerSolid,
    borderWidth: 1.5,
    borderColor: color.bg,
  },
}));
