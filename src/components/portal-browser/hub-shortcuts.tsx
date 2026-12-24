/**
 * Shortcuts on School Hub: pages the student added from SchoolVault's browser (⋮ → Add to
 * School Hub), like a hostel portal or a payment page. One tap opens the page in the browser.
 * They stay on this phone, with the browser's bookmarks.
 */
import { Alert, View } from 'react-native';

import { Icon } from '@/components/icon';
import { PressableScale } from '@/components/pressable-scale';
import { AppText } from '@/components/text';
import { IconBadge } from '@/components/ui';
import { editBookmark, hubShortcuts, usePortalBrowserData, type Bookmark } from '@/services/portalBrowser';
import { createStyles, useTokens } from '@/theme';
import { moduleAccent, radius, softShadow, space } from '@/theme/tokens';
import { IconButton } from '@/ui/button';
import { haptic } from '@/utils/haptics';
import { hostOf, openPortal } from '@/utils/portal';

export function HubShortcuts() {
  const styles = useStyles();
  const data = usePortalBrowserData();
  const shortcuts = hubShortcuts(data.bookmarks);
  if (!shortcuts.length) return null;
  return (
    <View style={styles.wrap}>
      <AppText variant="heading">Shortcuts</AppText>
      {shortcuts.map((shortcut) => (
        <ShortcutRow key={shortcut.id} shortcut={shortcut} />
      ))}
    </View>
  );
}

/** One shortcut: the page opens with a tap; the X beside it (not inside it) takes it off School Hub. */
function ShortcutRow({ shortcut }: { shortcut: Bookmark }) {
  const { color } = useTokens();
  const styles = useStyles();
  const host = hostOf(shortcut.url);
  const remove = () =>
    Alert.alert(`Remove ${shortcut.title} from School Hub?`, "It stays in the browser's Bookmarks.", [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove', style: 'destructive', onPress: () => void editBookmark(shortcut.id, { hub: false }) },
    ]);
  return (
    <View style={styles.row}>
      <PressableScale
        onPress={() => {
          haptic.tap();
          openPortal(shortcut.url, shortcut.title);
        }}
        accessibilityRole="button"
        accessibilityLabel={`${shortcut.title}, ${host}. Opens in SchoolVault's browser`}
        highlight
        style={styles.main}>
        <IconBadge name="globe" accent={moduleAccent.directory} />
        <View style={styles.text}>
          <AppText variant="bodyStrong">{shortcut.title}</AppText>
          <AppText variant="small" color={color.textMuted}>
            {host}
          </AppText>
        </View>
        <Icon name="chevronRight" size={16} color={color.textFaint} />
      </PressableScale>
      <IconButton icon="close" label={`Remove ${shortcut.title} from School Hub`} size={36} variant="ghost" onPress={remove} />
    </View>
  );
}

const useStyles = createStyles((_c, scheme, { color }) => ({
  wrap: { gap: space.sm },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    paddingRight: space.sm,
    backgroundColor: color.card,
    borderRadius: radius.card,
    ...softShadow(scheme),
  },
  main: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 64, padding: space.md, borderRadius: radius.card },
  text: { flex: 1, minWidth: 0, gap: space.xxs },
}));
