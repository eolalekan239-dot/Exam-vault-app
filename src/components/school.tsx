/**
 * School pieces shared by the School Hub, the school sheet and Home: a directory row,
 * and the row of one-tap actions (the workspace's portals, or Login, Course reg, Results, News, Website).
 */
import { BlurView } from 'expo-blur';
import { memo, type ComponentRef, type RefObject } from 'react';
import { StyleSheet, View } from 'react-native';

import { Icon, type IconName } from '@/components/icon';
import { PressableScale } from '@/components/pressable-scale';
import { AppText } from '@/components/text';
import { IconBadge } from '@/components/ui';
import { Radius, Spacing } from '@/constants/theme';
import { placeOf, type Institution, type InstitutionCategory } from '@/data/institutions';
import { createStyles, useColors, useTokens } from '@/theme';
import { haptic } from '@/utils/haptics';
import { ACTION_INFO, openSchoolAction, savedLinkKey, STUDENT_PAGES, type PortalAction, type SavedLinks } from '@/utils/portalResolver';
import { type AccentName, ON_PHOTO, radius, type as t, softShadow, space, tint } from '@/theme/tokens';

export const CATEGORY_ICON: Record<InstitutionCategory, IconName> = {
  University: 'school',
  Polytechnic: 'polytechnic',
  'College of Education': 'college',
};

/**
 * One school in the directory: its name, then its acronym, place and ownership.
 * Memoised, so typing in the search box only redraws rows that change.
 */
export const SchoolRow = memo(function SchoolRow({
  school,
  mine,
  onPress,
}: {
  school: Institution;
  mine: boolean;
  onPress: (school: Institution) => void;
}) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <PressableScale
      highlight
      scaleTo={0.98}
      onPress={() => {
        haptic.tap();
        onPress(school);
      }}
      accessibilityLabel={`${school.name}, ${school.acronym}, ${placeOf(school)}${mine ? ', your school' : ''}`}
      accessibilityHint="Shows the school's portal links"
      style={[styles.row, mine && styles.rowMine]}>
      <IconBadge name={CATEGORY_ICON[school.category]} size={40} tone={mine ? 'accent' : 'muted'} />
      <View style={styles.rowText}>
        <AppText variant="bodyStrong">
          {school.name}
        </AppText>
        <AppText variant="small">
          <AppText variant="smallStrong" color={colors.accent}>
            {school.acronym}
          </AppText>
          {`  ·  ${placeOf(school)} · ${school.ownership}`}
        </AppText>
      </View>
      {mine ? (
        <Icon name="checkCircle" size={20} color={colors.accent} />
      ) : (
        <Icon name="chevronRight" size={16} color={colors.textMuted} />
      )}
    </PressableScale>
  );
});

/**
 * The school's actions as round buttons in one row (the workspace's portals, or a returning
 * student's five pages). Each opens the in-app browser on that page; an accent dot marks an
 * action with a page the student saved.
 */
export function SchoolQuickActions({
  school,
  saved,
  accent,
  actions = STUDENT_PAGES,
  onPhoto,
  blurTarget,
}: {
  school: Institution;
  saved: SavedLinks;
  accent?: AccentName;
  actions?: PortalAction[];
  /** Over a school photo: frosted buttons with dark icons and labels, readable on any photo. */
  onPhoto?: boolean;
  /** The photo behind them, wrapped in a BlurTargetView: Android blurs only what it's given. */
  blurTarget?: RefObject<ComponentRef<typeof View> | null>;
}) {
  const { accents } = useTokens();
  const colors = useColors();
  const styles = useStyles();
  return (
    <View style={styles.quickRow}>
      {actions.map((action) => {
        const info = ACTION_INFO[action];
        const hasSaved = !!saved[savedLinkKey(school.id, action)];
        return (
          <PressableScale
            key={action}
            scaleTo={0.92}
            onPress={() => {
              haptic.tap();
              openSchoolAction(school, action);
            }}
            accessibilityLabel={`${school.acronym} ${info.label}${hasSaved ? ', saved page' : ''}`}
            style={[styles.quick, onPhoto ? styles.quickOnPhoto : null]}>
            {onPhoto ? <FrostedGlass target={blurTarget} /> : null}
            <View style={onPhoto ? styles.quickIconOnPhoto : [styles.quickIcon, accent ? { backgroundColor: tint(accent) } : null]}>
              <Icon name={info.icon} size={onPhoto ? 22 : 20} color={onPhoto ? ON_PHOTO.ink : accent ? accents[accent].fg : colors.accent} />
              {hasSaved ? <View style={[styles.savedDot, onPhoto ? styles.savedDotOnPhoto : null]} /> : null}
            </View>
            <AppText
              variant="small"
              color={onPhoto ? ON_PHOTO.ink : colors.text}
              maxFontSizeMultiplier={1.3}
              style={[styles.quickLabel, onPhoto ? styles.quickLabelOnPhoto : null]}>
              {info.short}
            </AppText>
          </PressableScale>
        );
      })}
    </View>
  );
}

/**
 * A frosted tile's background: the photo behind it blurred, under a translucent white layer.
 * Android blurs from Android 12 on (older phones get the translucent layer alone); iOS and the web
 * always blur.
 */
function FrostedGlass({ target }: { target?: RefObject<ComponentRef<typeof View> | null> }) {
  const styles = useStyles();
  return (
    <View style={styles.glass} pointerEvents="none">
      <BlurView
        intensity={40}
        tint="light"
        blurTarget={target}
        blurMethod={target ? 'dimezisBlurViewSdk31Plus' : 'none'}
        style={StyleSheet.absoluteFill}
      />
      <View style={styles.glassTint} />
    </View>
  );
}

const useStyles = createStyles((c, scheme) => ({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    paddingHorizontal: Spacing.md,
    paddingVertical: space.md,
    minHeight: 64,
    backgroundColor: c.surface,
    borderRadius: Radius.md,
    ...softShadow(scheme),
  },
  rowMine: { borderColor: c.accentFill, borderWidth: 1 },
  rowText: { flex: 1, gap: space.xxs },
  quickRow: { flexDirection: 'row', justifyContent: 'space-between', gap: Spacing.xs },
  quick: { flex: 1, alignItems: 'center', gap: space.sm, paddingVertical: Spacing.xs },
  quickIcon: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.accentSoft,
  },
  // On a photo, each button is one frosted tile, icon and label together: the blurred photo under
  // a translucent white layer, with no outline at its edges. Near square on a phone (about 56 wide,
  // 52 tall, or 66 when a label such as "Course reg" takes two lines: the row's tiles share a height).
  quickOnPhoto: {
    gap: space.xxs,
    paddingTop: space.xs + space.xxs,
    paddingBottom: space.xs + space.xxs,
    paddingHorizontal: space.xxs,
    borderRadius: radius.button,
    overflow: 'hidden',
  },
  glass: { ...StyleSheet.absoluteFill, borderRadius: radius.button, overflow: 'hidden' },
  glassTint: { ...StyleSheet.absoluteFill, backgroundColor: ON_PHOTO.glass },
  quickIconOnPhoto: { width: 24, height: 24, alignItems: 'center', justifyContent: 'center' },
  savedDotOnPhoto: { top: -2, right: -4, borderColor: ON_PHOTO.pill },
  savedDot: {
    position: 'absolute',
    top: 2,
    right: 2,
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: c.accentFill,
    borderWidth: 2,
    borderColor: c.surface,
  },
  quickLabel: { ...t.caption, textAlign: 'center', fontWeight: '600' },
  // 12 px, with two-line labels set a little closer.
  quickLabelOnPhoto: { lineHeight: 14 },
}));
