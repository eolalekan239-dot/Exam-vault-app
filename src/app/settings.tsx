import Constants from 'expo-constants';
import { router } from 'expo-router';
import { Linking, Switch, View } from 'react-native';

import { Icon } from '@/components/icon';
import { Reveal } from '@/components/motion';
import { Avatar } from '@/components/post-card';
import { PressableScale } from '@/components/pressable-scale';
import { Screen, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { Badge, Card, Chip, GhostButton, IconBadge, ListRow, SectionHeader, TextField } from '@/components/ui';
import { Palettes, Radius, Spacing, type Scheme } from '@/constants/theme';
import { getTrack, TRACKS } from '@/data/catalog';
import { getInstitution, placeOf } from '@/data/institutions';
import { activeSchoolIdOf } from '@/hooks/use-active-school';
import { deleteLogin, VAULT_AVAILABLE } from '@/services/vault';
import { deleteAllRecordings } from '@/services/voice';
import { useStore } from '@/store/app-store';
import type { AppearancePreference, MotionPreference, Role } from '@/store/types';
import { createStyles, LOW_END_DEVICE, useColors, useScheme } from '@/theme';
import { confirmAction } from '@/utils/confirm';
import { haptic } from '@/utils/haptics';
import { openPortal } from '@/utils/portal';
import { whenSynced } from '@/utils/portalData';
import { levelOptions, levelText } from '@/utils/profile';
import { SUPPORT_EMAIL, Website } from '@/utils/website';

const APPEARANCES: { value: AppearancePreference; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

const MOTIONS: { value: MotionPreference; label: string }[] = [
  { value: 'auto', label: 'Auto' },
  { value: 'full', label: 'Full' },
  { value: 'lite', label: 'Lite' },
];

export default function SettingsScreen() {
  const styles = useStyles();
  const colors = useColors();
  const { data, dispatch } = useStore();
  const { profile } = data;
  const school = getInstitution(profile.schoolId);
  const track = getTrack(profile.track);
  const levels = levelOptions(profile.track);

  const patch = (p: Partial<typeof profile>) => dispatch({ type: 'profile', patch: p });
  const summary = [school?.acronym ?? track?.short, levelText(profile.level)].filter(Boolean).join(' · ');
  const active = getInstitution(activeSchoolIdOf(data));
  const snapshot = active ? data.portal[active.id] : undefined;
  const hasLogin = !!active && data.savedLogins.includes(active.id);

  return (
    <Screen header={<StackHeader title="Profile and settings" />}>
      <Reveal>
        <Card>
          <View style={styles.profileHead}>
            <Avatar name={profile.name || 'You'} size={60} />
            <View style={styles.flex}>
              <AppText variant="title" numberOfLines={1}>
                {profile.name.trim() || 'Your profile'}
              </AppText>
              <AppText variant="small" numberOfLines={1}>
                {summary || 'Add your school and level'}
              </AppText>
            </View>
            <Badge label={profile.role === 'lecturer' ? 'Lecturer' : 'Student'} />
          </View>
        </Card>
      </Reveal>

      <Reveal index={1} style={styles.group}>
        <SectionHeader title="About you" />
        <TextField
          icon="person"
          placeholder="Your name"
          value={profile.name}
          onChangeText={(name) => patch({ name })}
          autoCapitalize="words"
          maxLength={40}
          accessibilityLabel="Your name"
        />
        <View style={styles.chips}>
          {(['student', 'lecturer'] as Role[]).map((role) => (
            <Chip key={role} label={role === 'student' ? 'Student' : 'Lecturer'} selected={profile.role === role} onPress={() => patch({ role })} />
          ))}
        </View>
        <AppText variant="smallStrong" style={styles.label}>
          Studying for
        </AppText>
        <View style={styles.chips}>
          {TRACKS.map((t) => (
            <Chip
              key={t.slug}
              label={t.short}
              selected={profile.track === t.slug}
              onPress={() => patch({ track: t.slug, level: undefined, schoolId: t.kind === 'tertiary' ? profile.schoolId : undefined })}
            />
          ))}
        </View>
        {levels.length ? (
          <>
            <AppText variant="smallStrong" style={styles.label}>
              Level
            </AppText>
            <View style={styles.chips}>
              {levels.map((l) => (
                <Chip key={l} label={l} selected={profile.level === l} onPress={() => patch({ level: profile.level === l ? undefined : l })} />
              ))}
            </View>
          </>
        ) : null}
        {track?.kind === 'tertiary' ? (
          <ListRow
            icon="school"
            title={school ? school.name : 'Choose your school'}
            subtitle={school ? `${school.acronym} · ${placeOf(school)} · change it in School Hub` : 'Search every Nigerian school in School Hub'}
            onPress={() => router.navigate('/school-hub')}
          />
        ) : null}
      </Reveal>

      <Reveal index={2} style={styles.group}>
        <SectionHeader title="School portal" />
        <ListRow
          icon="school"
          title={active ? `Active school · ${active.acronym}` : 'Active school'}
          subtitle={
            active
              ? active.id === profile.schoolId
                ? 'Courses, news, campus map and alerts follow this school'
                : `Browsing ${active.acronym}. Your own school is ${school?.acronym ?? 'not set'}.`
              : 'Choose a school in School Hub'
          }
          onPress={() => (active ? router.push({ pathname: '/school/[id]', params: { id: active.id } }) : router.navigate('/school-hub'))}
        />
        {active && data.activeSchoolId && data.activeSchoolId !== profile.schoolId ? (
          <GhostButton
            label={school ? `Switch back to ${school.acronym}` : 'Clear active school'}
            icon="retry"
            onPress={() => dispatch({ type: 'activeSchool', schoolId: undefined })}
          />
        ) : null}
        <Card>
          <View style={styles.switchRow}>
            <IconBadge name="lock" size={36} />
            <View style={styles.flex}>
              <AppText variant="bodyStrong">Saved Portal Login</AppText>
              <AppText variant="small">
                {!VAULT_AVAILABLE
                  ? 'Available in the phone app.'
                  : hasLogin
                    ? `Saved for ${active?.acronym}. Filled in on its sign-in pages.`
                    : 'Your Matric/Reg No and portal password, kept in secure storage on this phone only. Never sent anywhere.'}
              </AppText>
            </View>
            {hasLogin ? <Badge label="Saved" tone="success" /> : null}
          </View>
          <GhostButton
            label={hasLogin ? 'Manage saved login' : 'Save portal login'}
            icon="key"
            onPress={() => router.push({ pathname: '/portal-login', params: active ? { school: active.id } : {} })}
          />
        </Card>
        <ListRow
          icon="sync"
          title="My portal data"
          subtitle={
            snapshot
              ? `${snapshot.courses.length} courses · synced ${whenSynced(snapshot.syncedAt)}`
              : 'Sync your registered courses and details into the app'
          }
          onPress={() => router.push({ pathname: '/portal-data', params: active ? { school: active.id } : {} })}
        />
      </Reveal>

      <ListRow icon="bell" title="Notifications" subtitle="Study reminders and school news alerts" onPress={() => router.push('/notifications')} />
      <ListRow icon="sparkles" title="AI settings" subtitle="Gemini or Pollinations, your key and model" onPress={() => router.push('/ai-settings')} />
      <ListRow icon="book" title="Study Notebook" subtitle="Your files, links and saved AI answers" onPress={() => router.push('/notebook')} />

      <Reveal index={3} style={styles.group}>
        <SectionHeader title="Appearance" />
        <View style={styles.appearances}>
          {APPEARANCES.map((a) => (
            <AppearanceOption
              key={a.value}
              value={a.value}
              label={a.label}
              selected={data.appearance === a.value}
              onPress={() => {
                haptic.select();
                dispatch({ type: 'appearance', value: a.value });
              }}
            />
          ))}
        </View>
        <AppText variant="small">System follows your phone&apos;s light or dark mode, including automatic switching at night.</AppText>
      </Reveal>

      <Reveal index={4} style={styles.group}>
        <SectionHeader title="Animations" />
        <View style={styles.chips}>
          {MOTIONS.map((m) => (
            <Chip key={m.value} label={m.label} selected={data.motion === m.value} onPress={() => dispatch({ type: 'motion', value: m.value })} />
          ))}
        </View>
        <AppText variant="small">
          Auto keeps animations light on phones with less memory
          {LOW_END_DEVICE ? ', like this one,' : ''} so screens stay smooth. Lite always uses short fades. Reduce Motion in your
          phone&apos;s settings is always respected.
        </AppText>
      </Reveal>

      <Reveal index={5}>
        <Card>
          <View style={styles.switchRow}>
            <IconBadge name="dataSaver" size={36} />
            <View style={styles.flex}>
              <AppText variant="bodyStrong">Data saver</AppText>
              <AppText variant="small">Hide pictures and videos on school sites.</AppText>
            </View>
            <Switch
              value={data.dataSaver}
              onValueChange={(value) => {
                haptic.select();
                dispatch({ type: 'dataSaver', value });
              }}
              trackColor={{ true: colors.accentFill, false: colors.surfaceRaised }}
              thumbColor="#FFFFFF"
              accessibilityLabel="Data saver"
            />
          </View>
        </Card>
      </Reveal>

      <Reveal index={6} style={styles.group}>
        <SectionHeader title="SchoolVault account" />
        <ListRow icon="login" title="Sign in on the website" subtitle="Your unlocked papers follow your account" onPress={() => openPortal(Website.login, 'Sign in')} />
        <ListRow icon="person" title="Create an account" onPress={() => openPortal(Website.signup, 'Create account')} />
        <ListRow icon="key" title="My access" subtitle="Unlocked papers and payment references" onPress={() => openPortal(Website.myAccess, 'My access')} />
        <ListRow icon="ticket" title="Redeem an access code" onPress={() => openPortal(Website.redeem, 'Redeem code')} />
      </Reveal>

      <Reveal index={7} style={styles.group}>
        <SectionHeader title="Help" />
        <ListRow icon="info" title="Help centre" onPress={() => openPortal(Website.help, 'Help')} />
        <ListRow
          icon="mail"
          title="Contact support"
          subtitle={SUPPORT_EMAIL}
          onPress={() => Linking.openURL(`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent('SchoolVault app')}`).catch(() => {})}
        />
      </Reveal>

      <Reveal index={8} style={styles.group}>
        <GhostButton
          label="Reset app data"
          icon="trash"
          tone="danger"
          onPress={() =>
            confirmAction(
              'Reset SchoolVault on this phone?',
              'Your profile, saved courses, quiz scores, CGPA, timetable, notes and voice notes, saved portal logins and pages will be deleted. Your website account is not affected.',
              'Reset',
            ).then(async (ok) => {
              if (!ok) return;
              await Promise.all(data.savedLogins.map((id) => deleteLogin(id)));
              deleteAllRecordings();
              dispatch({ type: 'reset' });
              router.replace('/onboarding');
            })
          }
        />
        <View style={styles.about}>
          <Icon name="verified" size={14} color={colors.textMuted} />
          <AppText variant="small">SchoolVault {Constants.expoConfig?.version ?? ''} · examvault.com.ng</AppText>
        </View>
      </Reveal>
    </Screen>
  );
}

/** A small picture of the app in each mode, so the choice is easy to see. */
function AppearanceOption({
  value,
  label,
  selected,
  onPress,
}: {
  value: AppearancePreference;
  label: string;
  selected: boolean;
  onPress: () => void;
}) {
  const styles = useStyles();
  const current = useScheme();
  const previews: Scheme[] = value === 'system' ? ['light', 'dark'] : [value];
  return (
    <PressableScale
      onPress={onPress}
      accessibilityLabel={`${label} appearance`}
      accessibilityState={{ selected }}
      style={[styles.appearance, selected && styles.appearanceSelected]}>
      <View style={styles.preview}>
        {previews.map((scheme) => {
          const p = Palettes[scheme];
          return (
            <View key={scheme} style={[styles.previewHalf, { backgroundColor: p.background }]}>
              <View style={[styles.previewCard, { backgroundColor: p.surface, borderColor: p.border }]}>
                <View style={[styles.previewLine, { backgroundColor: p.text, width: '70%' }]} />
                <View style={[styles.previewLine, { backgroundColor: p.textMuted, width: '45%' }]} />
              </View>
              <View style={[styles.previewBar, { backgroundColor: '#0B1628' }]}>
                <View style={[styles.previewDot, { backgroundColor: Palettes.dark.accent }]} />
              </View>
            </View>
          );
        })}
      </View>
      <AppText variant="smallStrong">{label}</AppText>
      {selected ? <AppText variant="caption" style={styles.inUse}>{value === 'system' ? `Now ${current}` : 'On'}</AppText> : null}
    </PressableScale>
  );
}

const useStyles = createStyles((c) => ({
  flex: { flex: 1 },
  group: { gap: Spacing.md },
  label: { marginTop: Spacing.xs },
  profileHead: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  appearances: { flexDirection: 'row', gap: Spacing.md },
  appearance: {
    flex: 1,
    alignItems: 'center',
    gap: Spacing.sm,
    padding: Spacing.sm,
    paddingBottom: Spacing.md,
    borderRadius: Radius.lg,
    backgroundColor: c.surface,
    borderWidth: 1.5,
    borderColor: c.border,
    boxShadow: c.shadowCard,
  },
  appearanceSelected: { borderColor: c.accentFill },
  preview: {
    flexDirection: 'row',
    width: '100%',
    aspectRatio: 1.1,
    borderRadius: Radius.sm,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: c.border,
  },
  previewHalf: { flex: 1, padding: 6, justifyContent: 'space-between' },
  previewCard: { borderRadius: 5, borderWidth: 1, padding: 5, gap: 4 },
  previewLine: { height: 3, borderRadius: 2 },
  previewBar: { height: 12, borderRadius: 4, alignItems: 'center', justifyContent: 'center' },
  previewDot: { width: 5, height: 5, borderRadius: 3 },
  inUse: { fontSize: 10, letterSpacing: 0.8 },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  about: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, marginTop: Spacing.sm },
}));
