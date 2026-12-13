/**
 * A list of actions in a sheet (report, block, delete…). Kept on its own so the share card can use
 * it without importing all of campus social (which shows share cards itself).
 */
import { View } from 'react-native';

import { Icon, type IconName } from '@/components/icon';
import { PressableScale } from '@/components/pressable-scale';
import { Sheet } from '@/components/sheet';
import { AppText } from '@/components/text';
import { Radius, Spacing } from '@/constants/theme';
import { createStyles, useColors, useTokens } from '@/theme';
import { type AccentName } from '@/theme/tokens';
import { haptic } from '@/utils/haptics';

export type MenuItem = { label: string; icon: IconName; onPress: () => void; tone?: 'danger' };

export function MenuSheet({
  visible,
  title,
  items,
  onClose,
  accent,
}: {
  visible: boolean;
  title: string;
  items: MenuItem[];
  onClose: () => void;
  /** The screen's accent for the row icons; the brand accent when left out. */
  accent?: AccentName;
}) {
  const { accents } = useTokens();
  const styles = useStyles();
  const colors = useColors();
  return (
    <Sheet visible={visible} onClose={onClose} title={title}>
      <View style={styles.menu}>
        {items.map((item) => (
          <PressableScale
            key={item.label}
            highlight
            onPress={() => {
              haptic.tap();
              onClose();
              item.onPress();
            }}
            accessibilityLabel={item.label}
            style={styles.menuRow}>
            <Icon name={item.icon} size={18} color={item.tone === 'danger' ? colors.danger : accent ? accents[accent].fg : colors.accent} />
            <AppText variant="bodyStrong" color={item.tone === 'danger' ? colors.danger : colors.text}>
              {item.label}
            </AppText>
          </PressableScale>
        ))}
      </View>
    </Sheet>
  );
}

const useStyles = createStyles((c) => ({
  menu: { gap: Spacing.sm, paddingBottom: Spacing.sm },
  menuRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md, padding: Spacing.md, borderRadius: Radius.md, backgroundColor: c.surfaceRaised },
}));
