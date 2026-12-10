import { router, useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';

import { Icon } from '@/components/icon';
import { Reveal } from '@/components/motion';
import { Screen, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { Badge, Card, Divider, EmptyState, GhostButton, PrimaryButton, ListRow, SectionHeader } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { getInstitution } from '@/data/institutions';
import { activeSchoolIdOf } from '@/hooks/use-active-school';
import { PORTAL_FIELD_LABEL, PORTAL_FIELDS } from '@/services/portalSync';
import { VAULT_AVAILABLE } from '@/services/vault';
import { makeId, useStore } from '@/store/app-store';
import { createStyles, useColors } from '@/theme';
import { confirmAction } from '@/utils/confirm';
import { haptic } from '@/utils/haptics';
import { semesterLabel, syncPortal, whenSynced } from '@/utils/portalData';
import { space } from '@/theme/tokens';

/**
 * My portal data: the profile details and registered courses SchoolVault copied from the
 * school's portal, kept on this phone for the Courses view, the CGPA calculator and SchoolVault AI.
 */
export default function PortalDataScreen() {
  const styles = useStyles();
  const colors = useColors();
  const { data, dispatch } = useStore();
  const params = useLocalSearchParams<{ school?: string }>();
  const school = getInstitution(params.school || activeSchoolIdOf(data));

  if (!school) {
    return (
      <Screen header={<StackHeader title="My portal data" />}>
        <EmptyState
          icon="school"
          title="Choose your school first"
          body="Pick your school in School Hub. Then sign in to its portal here and sync your courses."
          action="Open School Hub"
          onAction={() => router.navigate('/school-hub')}
        />
      </Screen>
    );
  }

  const snapshot = data.portal[school.id];
  const hasLogin = data.savedLogins.includes(school.id);
  const units = snapshot?.courses.reduce((sum, c) => sum + (c.units ?? 0), 0) ?? 0;
  const imported = snapshot ? data.cgpa.semesters.some((s) => s.name === semesterLabel(snapshot)) : false;

  const importToCgpa = () => {
    if (!snapshot) return;
    dispatch({
      type: 'importSemester',
      name: semesterLabel(snapshot),
      courses: snapshot.courses.map((c) => ({ id: makeId(), code: c.code, units: c.units ?? 0, grade: '' })),
    });
    haptic.success();
    router.push('/cgpa');
  };

  const forget = async () => {
    const ok = await confirmAction(`Forget your synced ${school.acronym} data?`, 'Your profile details and course list are removed from this phone. Your saved login stays.', 'Forget');
    if (ok) dispatch({ type: 'forgetPortal', schoolId: school.id });
  };

  return (
    <Screen header={<StackHeader title="My portal data" subtitle={school.acronym} />}>
      <Reveal>
        <Card gradient>
          <View style={styles.head}>
            <Icon name="sync" size={22} color={colors.accent} />
            <View style={styles.flex}>
              <AppText variant="heading">{snapshot ? 'Synced from your portal' : 'Bring your portal into SchoolVault'}</AppText>
              <AppText variant="small">
                {snapshot
                  ? `Updated ${whenSynced(snapshot.syncedAt)}${snapshot.sourceHost ? ` from ${snapshot.sourceHost}` : ''}.`
                  : `Sign in to ${school.acronym}'s portal in SchoolVault and open your course registration or profile page. Your courses and details are copied onto this phone, so you can use them offline.`}
              </AppText>
            </View>
          </View>
          <PrimaryButton label="Sync Latest Portal Data" icon="sync" onPress={() => syncPortal(school.id)} />
        </Card>
      </Reveal>

      {snapshot && Object.keys(snapshot.profile).length ? (
        <Reveal index={1} style={styles.group}>
          <SectionHeader title="Your details" />
          <Card>
            {PORTAL_FIELDS.filter((f) => snapshot.profile[f]).map((field, i) => (
              <View key={field}>
                {i ? <Divider /> : null}
                <View style={styles.detail}>
                  <AppText variant="small" style={styles.detailLabel}>
                    {PORTAL_FIELD_LABEL[field]}
                  </AppText>
                  <AppText variant="bodyStrong" style={styles.flex} selectable>
                    {snapshot.profile[field]}
                  </AppText>
                </View>
              </View>
            ))}
          </Card>
        </Reveal>
      ) : null}

      {snapshot?.courses.length ? (
        <Reveal index={2} style={styles.group}>
          <SectionHeader title={`Registered courses · ${snapshot.courses.length}`} />
          <Card>
            {snapshot.courses.map((course, i) => (
              <View key={course.code}>
                {i ? <Divider /> : null}
                <View style={styles.course}>
                  <AppText variant="bodyStrong" style={styles.code}>
                    {course.code}
                  </AppText>
                  <AppText variant="small" style={styles.flex} numberOfLines={2}>
                    {course.title || 'Title not shown on the portal'}
                  </AppText>
                  {course.units !== undefined ? <Badge label={`${course.units} u`} tone="muted" /> : null}
                </View>
              </View>
            ))}
            {units ? (
              <AppText variant="smallStrong" color={colors.accent}>
                {units} units in total
              </AppText>
            ) : null}
          </Card>
          <GhostButton
            label={imported ? 'Added to CGPA calculator · open it' : 'Add these courses to CGPA calculator'}
            icon="chart"
            onPress={imported ? () => router.push('/cgpa') : importToCgpa}
          />
        </Reveal>
      ) : snapshot ? (
        <Reveal index={2}>
          <EmptyState
            icon="registration"
            title="No course list yet"
            body="Open your course registration or course form page while syncing, and your registered courses are copied too."
          />
        </Reveal>
      ) : null}

      <Reveal index={3} style={styles.group}>
        <SectionHeader title="Portal" />
        <ListRow
          icon="lock"
          title={hasLogin ? 'Saved portal login' : 'Save your portal login'}
          subtitle={
            VAULT_AVAILABLE
              ? hasLogin
                ? 'Filled in for you on sign-in pages'
                : 'Kept in secure storage on this phone only'
              : 'Available in the phone app'
          }
          onPress={() => router.push({ pathname: '/portal-login', params: { school: school.id } })}
        />
        {snapshot ? <GhostButton label="Forget synced data" icon="trash" tone="danger" onPress={forget} /> : null}
      </Reveal>

      <View style={styles.footer}>
        <Icon name="info" size={14} color={colors.textMuted} />
        <AppText variant="small" color={colors.textMuted} style={styles.flex}>
          SchoolVault only reads the pages you open, only on {school.baseDomain || "your school's portal"}, and keeps what it reads on this phone. Fees and payments stay on the portal.
        </AppText>
      </View>
    </Screen>
  );
}

const useStyles = createStyles(() => ({
  flex: { flex: 1 },
  group: { gap: Spacing.md },
  head: { flexDirection: 'row', gap: Spacing.md, alignItems: 'flex-start', marginBottom: Spacing.sm },
  detail: { flexDirection: 'row', gap: Spacing.md, alignItems: 'center', paddingVertical: Spacing.sm },
  detailLabel: { width: 110 },
  course: { flexDirection: 'row', gap: Spacing.md, alignItems: 'center', paddingVertical: Spacing.sm },
  code: { width: 84 },
  footer: { flexDirection: 'row', gap: space.sm, alignItems: 'flex-start' },
}));
