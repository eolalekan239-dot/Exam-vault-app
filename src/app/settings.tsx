import Constants from 'expo-constants';
import { router } from 'expo-router';
import { Pressable, Switch, View } from 'react-native';

import { AppearancePicker } from '@/components/appearance-picker';
import { ContactSupportRow } from '@/components/help';
import { Icon } from '@/components/icon';
import { Reveal } from '@/components/motion';
import { Avatar } from '@/components/post-card';
import { Screen, StackHeader } from '@/components/screen';
import { SchoolVaultAccount } from '@/components/settings-account';
import { AppText } from '@/components/text';
import { Badge, Card, Chip, GhostButton, IconBadge, ListRow, SectionHeader, TextField } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { getTrack, TRACKS } from '@/data/catalog';
import { getInstitution, placeOf } from '@/data/institutions';
import { activeSchoolIdOf } from '@/hooks/use-active-school';
import { useIsAppAdmin } from '@/hooks/use-app-admin';
import { signOut } from '@/services/social/account';
import { deleteLogin, VAULT_AVAILABLE } from '@/services/vault';
import { deleteAllRecordings } from '@/services/voice';
import { useStore } from '@/store/app-store';
import { useSocial } from '@/store/social-store';
import type { MotionPreference } from '@/store/types';
import { createStyles, LOW_END_DEVICE, useColors, useTokens } from '@/theme';
import { confirmAction } from '@/utils/confirm';
import { haptic } from '@/utils/haptics';
import { openPortal } from '@/utils/portal';
import { whenSynced } from '@/utils/portalData';
import { levelText } from '@/utils/profile';
import { levelOptionsFor, switchWorkspacePatch, workspaceOf, WORKSPACE_INFO, WORKSPACES } from '@/services/roles';
import { SUGGESTIONS_ROOM_HREF } from '@/services/social/suggestions';
import { STORE_BUILD } from '@/utils/storeBuild';
import { SHOW_PARTNER_WEBSITE, Website } from '@/utils/website';
import { moduleAccent, space } from '@/theme/tokens';


const MOTIONS: { value: MotionPreference; label: string }[] = [
  { value: 'auto', label: 'Auto' },
  { value: 'full', label: 'Full' },
  { value: 'lite', label: 'Lite' },
];

export default function SettingsScreen() {
  const { color } = useTokens();
  const styles = useStyles();
  const colors = useColors();
  const { data, dispatch } = useStore();
  const { profile } = data;
  const school = getInstitution(profile.schoolId);
  const track = getTrack(profile.track);
  const workspace = workspaceOf(profile);
  const levels = levelOptionsFor(workspace, profile.track);
  // Applicants keep a target school whatever they're writing; students at a tertiary school, PG students and lecturers have one.
  const hasSchool = track?.kind === 'tertiary' || (workspace !== null && workspace !== 'undergraduate');

  const patch = (p: Partial<typeof profile>) => dispatch({ type: 'profile', patch: p });
  const summary = [school?.acronym ?? track?.short, levelText(profile.level)].filter(Boolean).join(' · ');
  const active = getInstitution(activeSchoolIdOf(data));
  const snapshot = active ? data.portal[active.id] : undefined;
  const hasLogin = !!active && data.savedLogins.includes(active.id);
  const admin = useIsAppAdmin();
  const social = useSocial();

  return (
    <Screen header={<StackHeader title="Profile and settings" />}>
      <Reveal>
        <Card>
          <View style={styles.profileHead}>
            <Avatar name={profile.name || 'You'} size={60} />
            <View style={styles.flex}>
              <AppText variant="title">
                {profile.name.trim() || 'Your profile'}
              </AppText>
              <AppText variant="small">
                {summary || 'Add your school and level'}
              </AppText>
            </View>
            <Badge label={workspace ? WORKSPACE_INFO[workspace].label : profile.role === 'lecturer' ? 'Lecturer' : 'Student'} />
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
        <AppText variant="smallStrong" style={styles.label}>
          Workspace
        </AppText>
        <View style={styles.chips} accessibilityRole="radiogroup">
          {WORKSPACES.map((w) => (
            <Chip
              key={w}
              label={WORKSPACE_INFO[w].label}
              icon={WORKSPACE_INFO[w].icon}
              selected={workspace === w}
              onPress={() => patch(switchWorkspacePatch(profile, w))}
            />
          ))}
        </View>
        <AppText variant="small" style={styles.label}>
          {workspace ? WORKSPACE_INFO[workspace].blurb : 'Pick the one that fits: Home and the second tab follow it. You can also switch from the shield at the top left.'}
        </AppText>
        <AppText variant="smallStrong" style={styles.label}>
          {workspace === 'lecturer' ? 'Kind of school' : workspace === 'applicant' ? 'Preparing for' : 'Studying for'}
        </AppText>
        <View style={styles.chips}>
          {TRACKS.map((t) => (
            <Chip
              key={t.slug}
              label={t.short}
              selected={profile.track === t.slug}
              onPress={() =>
                patch({ track: t.slug, level: undefined, schoolId: t.kind === 'tertiary' || workspace === 'applicant' ? profile.schoolId : undefined })
              }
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
        {hasSchool ? (
          <ListRow
            icon="school"
            title={school ? school.name : workspace === 'applicant' ? 'Choose your target school' : 'Choose your school'}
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
      <ListRow
        icon="target"
        accent={moduleAccent.focus}
        title="Study Mode"
        subtitle="Pause the feed, chats and friend requests while you study"
        onPress={() => router.push('/study-mode')}
      />
      <ListRow icon="sparkles" title="AI settings" subtitle="Gemini or Pollinations, your key and model" onPress={() => router.push('/ai-settings')} />
      <ListRow icon="book" title="Study Notebook" subtitle="Your files, links and saved AI answers" onPress={() => router.push('/notebook')} />
      {admin ? (
        <>
          <ListRow icon="photos" title="Review school photos" subtitle="Approve campus photos for School Hub and Home" onPress={() => router.push('/admin/school-photos')} />
          <ListRow icon="paths" title="Review campus maps" subtitle="Places and paths students rated as wrong" onPress={() => router.push('/admin/map-review')} />
          <ListRow icon="link" title="Review links" subtitle="Links hidden or reported by students" onPress={() => router.push('/admin/link-review')} />
          <ListRow icon="book" title="Question bank" subtitle="Verified past papers, and reading ALOC’s list" onPress={() => router.push('/admin/question-bank')} />
          <ListRow icon="checkCircle" title="Review questions" subtitle="Questions sent in by students’ apps and lecturers" onPress={() => router.push('/admin/question-review')} />
        </>
      ) : null}


      <Reveal index={3} style={styles.group}>
        <SectionHeader title="Appearance" />
        <AppearancePicker />
        <AppText variant="small">System follows your phone: light by day, dark at night if your phone switches. The opening screen stays dark.</AppText>
      </Reveal>

      <Reveal index={3} style={styles.group}>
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

      <Reveal index={4}>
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
              thumbColor={color.white}
              accessibilityLabel="Data saver"
            />
          </View>
        </Card>
      </Reveal>

      <Reveal index={5} style={styles.group}>
        <SectionHeader title="School Vault account" />
        <SchoolVaultAccount />
        <ListRow
          icon="ticket"
          accent={moduleAccent.admission}
          title={STORE_BUILD ? 'My packages' : 'Packages & access codes'}
          subtitle={STORE_BUILD ? 'What your packages and passes cover' : 'Question packages, redeem an SV- code, codes for your students'}
          onPress={() => router.push('/billing')}
        />
      </Reveal>

      <Reveal index={6} style={styles.group}>
        <SectionHeader title="Help & support" />
        <ListRow
          icon="info"
          accent={moduleAccent.help}
          title="Help Center"
          subtitle="Step-by-step guides for every School Vault feature"
          onPress={() => router.push('/help')}
        />
        <ListRow
          icon="lightbulb"
          accent={moduleAccent.suggestions}
          title="Suggestions & App Reports"
          subtitle="Suggest a feature or report a bug"
          onPress={() => router.push(SUGGESTIONS_ROOM_HREF)}
        />
        <ContactSupportRow />
      </Reveal>

      {SHOW_PARTNER_WEBSITE ? (
        <Reveal index={6} style={styles.group}>
          <SectionHeader title="ExamVault website (partner)" />
          <AppText variant="small">
            A separate partner site for some past papers. Its website codes are not School Vault packages or SV- codes. Your School Vault account is above.
          </AppText>
          <ListRow icon="key" title="My access" subtitle="Unlocked papers and payment references" onPress={() => openPortal(Website.myAccess, 'My access')} />
          <ListRow icon="ticket" title="Redeem a website code" subtitle="For past papers on the website" onPress={() => openPortal(Website.redeem, 'Redeem code')} />
        </Reveal>
      ) : null}

      <Reveal index={7} style={styles.group}>
        <GhostButton
          label="Reset app data"
          icon="trash"
          tone="danger"
          onPress={() =>
            confirmAction(
              'Reset SchoolVault on this phone?',
              'Your profile and settings, saved courses, quiz and CBT results, CGPA, timetable, calendar, reading sessions, notes and voice notes, Study Notebook, and saved portal logins and pages will be deleted. This phone also signs out of your School Vault account; the account itself and its packages are not affected.',
              'Reset',
            ).then(async (ok) => {
              if (!ok) return;
              await Promise.all(data.savedLogins.map((id) => deleteLogin(id)));
              // A reset phone keeps no one signed in (the account and what it holds stay on the server).
              if (social.userId) await signOut().catch(() => {});
              deleteAllRecordings();
              dispatch({ type: 'reset' });
              router.replace('/onboarding');
            })
          }
        />
        {/* A long press opens the hidden component gallery, for checking the design system. */}
        <Pressable
          onLongPress={() => router.push('/dev/ui-gallery')}
          delayLongPress={800}
          style={styles.about}>
          <Icon name="verified" size={14} color={colors.textMuted} />
          <AppText variant="small">SchoolVault {Constants.expoConfig?.version ?? ''}{SHOW_PARTNER_WEBSITE ? ' · examvault.com.ng' : ''}</AppText>
        </Pressable>
      </Reveal>
    </Screen>
  );
}

const useStyles = createStyles((c) => ({
  flex: { flex: 1 },
  group: { gap: Spacing.md },
  label: { marginTop: Spacing.xs },
  profileHead: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  about: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm, marginTop: Spacing.sm },
}));
