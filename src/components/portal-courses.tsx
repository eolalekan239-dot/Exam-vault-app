import { router } from 'expo-router';
import { View } from 'react-native';

import { Icon } from '@/components/icon';
import { PressableScale } from '@/components/pressable-scale';
import { AppText } from '@/components/text';
import { IconBadge } from '@/components/ui';
import { Radius, Spacing } from '@/constants/theme';
import { useActiveSchool } from '@/hooks/use-active-school';
import { useStore } from '@/store/app-store';
import { createStyles, useColors } from '@/theme';
import { syncPortal, whenSynced } from '@/utils/portalData';
import { space } from '@/theme/tokens';

/**
 * The student's registered courses from their school portal, or an invitation to sync them.
 * Tapping opens My portal data.
 */
export function PortalCoursesCard() {
  const styles = useStyles();
  const colors = useColors();
  const { data } = useStore();
  const school = useActiveSchool();
  if (!school) return null;
  const snapshot = data.portal[school.id];
  const courses = snapshot?.courses ?? [];
  const units = courses.reduce((sum, c) => sum + (c.units ?? 0), 0);

  return (
    <PressableScale
      highlight
      onPress={() => (snapshot ? router.push({ pathname: '/portal-data', params: { school: school.id } }) : syncPortal(school.id))}
      accessibilityLabel={snapshot ? `My ${school.acronym} courses` : `Sync your ${school.acronym} courses`}
      style={styles.card}>
      <View style={styles.head}>
        <IconBadge name={snapshot ? 'registration' : 'sync'} size={44} />
        <View style={styles.flex}>
          <AppText variant="caption">{school.acronym} portal</AppText>
          <AppText variant="bodyStrong" numberOfLines={1}>
            {courses.length ? `${courses.length} registered courses${units ? ` · ${units} units` : ''}` : snapshot ? 'Profile synced' : 'Sync your registered courses'}
          </AppText>
          <AppText variant="small" numberOfLines={1}>
            {snapshot ? `Synced ${whenSynced(snapshot.syncedAt)}` : 'Sign in once and your courses work offline here.'}
          </AppText>
        </View>
        <Icon name="chevronRight" size={16} color={colors.textMuted} />
      </View>
      {courses.length ? (
        <View style={styles.codes}>
          {courses.slice(0, 8).map((c) => (
            <View key={c.code} style={styles.code}>
              <AppText variant="smallStrong" color={colors.accent}>
                {c.code}
              </AppText>
            </View>
          ))}
          {courses.length > 8 ? <AppText variant="small">+{courses.length - 8} more</AppText> : null}
        </View>
      ) : null}
    </PressableScale>
  );
}

const useStyles = createStyles((c) => ({
  flex: { flex: 1 },
  card: {
    gap: Spacing.md,
    padding: Spacing.lg,
    borderRadius: Radius.lg,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.border,
  },
  head: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  codes: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.xs, alignItems: 'center' },
  code: { paddingHorizontal: space.md, paddingVertical: space.xs, borderRadius: Radius.pill, backgroundColor: c.accentSoft },
}));
