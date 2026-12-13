import { Linking, View } from 'react-native';

import { Icon, type IconName } from '@/components/icon';
import { PressableScale } from '@/components/pressable-scale';
import { StatusNote } from '@/components/storefront';
import { GhostButton } from '@/components/ui';
import { AppText } from '@/components/text';
import { Radius, Spacing } from '@/constants/theme';
import type { AdderStatus } from '@/hooks/use-notebook-adder';
import { createStyles, useColors } from '@/theme';
import { haptic } from '@/utils/haptics';
import { space } from '@/theme/tokens';

/**
 * What can be added to a notebook or attached to a message: photos and videos from the gallery
 * or the camera, documents of any kind, a website link, pasted text, and (in SchoolVault AI's
 * chat) a saved notebook or note.
 */
export type AttachOption = 'photos' | 'camera' | 'video' | 'record' | 'file' | 'link' | 'text' | 'saved';

export const ATTACH_INFO: Record<AttachOption, { label: string; icon: IconName; hint: string }> = {
  photos: { label: 'Photos', icon: 'photos', hint: 'Pictures of notes, slides or the board, from your gallery' },
  camera: { label: 'Camera', icon: 'camera', hint: 'Take a photo of the board or your notes now' },
  video: { label: 'Video', icon: 'film', hint: 'A lecture or tutorial video from your gallery' },
  record: { label: 'Record video', icon: 'video', hint: 'Record a video now, up to 15 minutes' },
  file: { label: 'Document', icon: 'paper', hint: 'PDF, Word, PowerPoint, Excel, text, Markdown, CSV, JSON or any other file' },
  link: { label: 'Website link', icon: 'link', hint: 'A web page, article or Google Doc: its text is read' },
  text: { label: 'Paste text', icon: 'pencil', hint: 'Notes you copied from somewhere' },
  saved: { label: 'Saved notebook', icon: 'book', hint: 'One of your notebooks or notes' },
};

/** The add options as a grid of tiles, four to a row. `active` marks the one whose form is open. */
export function AttachGrid({ options, onPick, active, disabled }: { options: AttachOption[]; onPick: (option: AttachOption) => void; active?: AttachOption | null; disabled?: boolean }) {
  const styles = useStyles();
  const colors = useColors();
  return (
    <View style={styles.grid}>
      {options.map((option) => {
        const info = ATTACH_INFO[option];
        const on = active === option;
        return (
          <PressableScale
            key={option}
            scaleTo={0.95}
            disabled={disabled}
            onPress={() => {
              haptic.select();
              onPick(option);
            }}
            accessibilityRole="button"
            accessibilityLabel={`${info.label}. ${info.hint}`}
            accessibilityState={{ selected: on, disabled }}
            style={[styles.tile, on && styles.tileOn, disabled && styles.dim]}>
            <View style={[styles.icon, on && styles.iconOn]}>
              <Icon name={info.icon} size={20} color={on ? colors.onAccent : colors.accent} />
            </View>
            <AppText variant="caption" color={colors.text} numberOfLines={2} style={styles.label}>
              {info.label}
            </AppText>
          </PressableScale>
        );
      })}
    </View>
  );
}

/** What adding just did, with a way to the phone's settings when a permission was refused for good. */
export function AddStatus({ status }: { status: AdderStatus }) {
  const styles = useStyles();
  if (!status) return null;
  return (
    <View style={styles.status}>
      <StatusNote status={{ tone: status.tone, text: status.text }} />
      {status.settings ? <GhostButton label="Open settings" icon="settings" onPress={() => void Linking.openSettings()} /> : null}
    </View>
  );
}

const useStyles = createStyles((c) => ({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  tile: {
    flexGrow: 1,
    flexBasis: '22%',
    minWidth: 70,
    alignItems: 'center',
    gap: space.sm,
    paddingVertical: Spacing.sm,
    paddingHorizontal: space.xs,
    borderRadius: Radius.lg,
    borderWidth: 1,
    borderColor: 'transparent',
    backgroundColor: c.fill,
  },
  tileOn: { borderColor: c.accentFill, backgroundColor: c.accentSoft },
  dim: { opacity: 0.5 },
  icon: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center', backgroundColor: c.accentSoft },
  iconOn: { backgroundColor: c.accent },
  label: { textAlign: 'center', fontWeight: '600' },
  status: { gap: Spacing.sm },
}));
