/**
 * School pieces shared by the School Hub, the school sheet and Home: a directory row,
 * and the row of one-tap actions (the workspace's portals, or Login, Course reg, Results, News, Website).
 */
import { memo } from 'react';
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
import { alpha, space, tint, TOKENS, type AccentName, type as t } from '@/theme/tokens';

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
        <AppText variant="bodyStrong" numberOfLines={2}>
          {school.name}
        </AppText>
        <AppText variant="small" numberOfLines={1}>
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
  solid,
}: {
  school: Institution;
  saved: SavedLinks;
  accent?: AccentName;
  actions?: PortalAction[];
  /** Over a photo: a near-solid navy fill, so the buttons stay clear on any picture. */
  solid?: boolean;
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
            style={styles.quick}>
            <View
              style={[
                styles.quickIcon,
                accent ? { backgroundColor: tint(accent), borderColor: alpha(accents[accent].fg, 0.25) } : null,
                solid ? styles.quickSolid : null,
              ]}>
              <Icon name={info.icon} size={20} color={accent ? accents[accent].fg : colors.accent} />
              {hasSaved ? <View style={styles.savedDot} /> : null}
            </View>
            <AppText variant="small" color={colors.text} numberOfLines={2} maxFontSizeMultiplier={1.3} style={styles.quickLabel}>
              {info.short}
            </AppText>
          </PressableScale>
        );
      })}
    </View>
  );
}

const useStyles = createStyles((c) => ({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    paddingHorizontal: Spacing.md,
    paddingVertical: space.md,
    minHeight: 64,
    backgroundColor: c.surface,
    borderRadius: Radius.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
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
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.borderStrong,
  },
  quickSolid: { backgroundColor: alpha(TOKENS.dark.color.surface, 0.85), borderColor: alpha(TOKENS.dark.color.text, 0.18) },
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
}));
