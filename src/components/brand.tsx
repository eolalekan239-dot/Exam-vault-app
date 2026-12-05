import { Text, View } from 'react-native';
import Svg, { Defs, LinearGradient, Path, Stop } from 'react-native-svg';

import { createStyles } from '@/theme';

/** The ExamVault shield with its gold "V". The logo looks the same in light and dark mode. */
export function VaultShield({ size = 32 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 64 64">
      <Defs>
        <LinearGradient id="shieldFill" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor="#24406E" />
          <Stop offset="1" stopColor="#0E1A30" />
        </LinearGradient>
        <LinearGradient id="gold" x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0" stopColor="#F2D78E" />
          <Stop offset="0.55" stopColor="#D8B25B" />
          <Stop offset="1" stopColor="#A9822F" />
        </LinearGradient>
      </Defs>
      <Path
        d="M32 4 L54 11 V30 C54 44 45 54 32 60 C19 54 10 44 10 30 V11 Z"
        fill="url(#shieldFill)"
        stroke="url(#gold)"
        strokeWidth={2.5}
        strokeLinejoin="round"
      />
      <Path d="M19 20 H26.5 L32 33.5 L37.5 20 H45 L34.6 44 H29.4 Z" fill="url(#gold)" />
    </Svg>
  );
}

/** "ExamVault" wordmark: all gold on navy, navy and gold on light backgrounds. */
export function Wordmark({ size = 20 }: { size?: number }) {
  const styles = useStyles();
  return (
    <Text style={[styles.wordmark, { fontSize: size }]} accessibilityRole="header" maxFontSizeMultiplier={1.2}>
      Exam<Text style={styles.vault}>Vault</Text>
    </Text>
  );
}

/** Logo with an optional red dot for unread updates. */
export function BrandBadge({ size = 34, dot }: { size?: number; dot?: boolean }) {
  const styles = useStyles();
  return (
    <View>
      <VaultShield size={size} />
      {dot ? <View style={styles.dot} /> : null}
    </View>
  );
}

const useStyles = createStyles((c, scheme) => ({
  wordmark: { color: scheme === 'dark' ? c.gold : c.text, fontWeight: 600, letterSpacing: 0.2 },
  vault: { color: scheme === 'dark' ? c.goldLight : c.gold },
  dot: {
    position: 'absolute',
    top: 0,
    right: 0,
    width: 9,
    height: 9,
    borderRadius: 5,
    backgroundColor: c.notification,
    borderWidth: 1.5,
    borderColor: c.background,
  },
}));
