import { Image } from 'expo-image';
import { useState } from 'react';

import { Icon } from '@/components/icon';
import { PressableScale } from '@/components/pressable-scale';
import { AppText } from '@/components/text';
import { Radius, Spacing } from '@/constants/theme';
import { createStyles, useColors } from '@/theme';

/**
 * A picture from the web (a news story, a question's diagram), sized to its own shape.
 * With data saver on, it loads only when tapped. A picture that fails to load is left out.
 */
export function RemoteImage({
  src,
  dataSaver,
  label = 'picture',
  fit = 'contain',
}: {
  src: string;
  dataSaver: boolean;
  label?: string;
  /** "cover" fills the frame (photos); "contain" shows all of it (diagrams). */
  fit?: 'cover' | 'contain';
}) {
  const styles = useStyles();
  const colors = useColors();
  const [ratio, setRatio] = useState(16 / 9);
  const [show, setShow] = useState(!dataSaver);
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  if (!show) {
    return (
      <PressableScale onPress={() => setShow(true)} accessibilityLabel={`Load ${label}`} style={styles.holder}>
        <Icon name="dataSaver" size={18} color={colors.textMuted} />
        <AppText variant="small">Data saver is on. Tap to load the {label}.</AppText>
      </PressableScale>
    );
  }
  return (
    <Image
      source={{ uri: src }}
      style={[styles.image, { aspectRatio: ratio }]}
      contentFit={fit}
      transition={200}
      onLoad={(e) => {
        const { width, height } = e.source;
        if (width > 0 && height > 0) setRatio(Math.min(2.4, Math.max(0.6, width / height)));
      }}
      onError={() => setFailed(true)}
      accessibilityIgnoresInvertColors
    />
  );
}

const useStyles = createStyles((c) => ({
  image: { width: '100%', borderRadius: Radius.md, backgroundColor: c.surfaceRaised },
  holder: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    padding: Spacing.lg,
    borderRadius: Radius.md,
    backgroundColor: c.surfaceRaised,
  },
}));
