import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Linking, View } from 'react-native';

import { EdgeLightning } from '@/components/edge-lightning';
import { Icon } from '@/components/icon';
import { Reveal } from '@/components/motion';
import { PressableScale } from '@/components/pressable-scale';
import { Screen, StackHeader } from '@/components/screen';
import { ErrorNote, LinkRuleNote, MenuSheet, OfflineNote, SocialGate, UserAvatar, type MenuItem } from '@/components/social';
import { AppText } from '@/components/text';
import { Chip, GhostButton, PrimaryButton, SectionHeader, TextField } from '@/components/ui';
import { Radius, Spacing } from '@/constants/theme';
import { getInstitution } from '@/data/institutions';
import { SocialError, toSocialError } from '@/services/social/client';
import { pickImage, removeOwnFile, uploadAvatar } from '@/services/social/media';
import { checkUsername, relationshipStatusSaves, saveMyProfile, type UsernameCheck } from '@/services/social/profiles';
import { RELATIONSHIP_STATUSES, type ProfileDraft, type SocialProfile, type SocialRole } from '@/services/social/types';
import { normalizeUsername, suggestUsername, textLinkRule, usernameProblem } from '@/services/social/validate';
import { useStore } from '@/store/app-store';
import { useSocial } from '@/store/social-store';
import { createStyles, useColors, useTokens } from '@/theme';
import { haptic } from '@/utils/haptics';
import { levelOptions, levelText } from '@/utils/profile';
import { PageSkeleton } from '@/ui/skeleton';
import { moduleAccent, space } from '@/theme/tokens';

/** The campus profile form: name, @username, About you, school, faculty, department, level and photo. */
export default function ProfileEditScreen() {
  const social = useSocial();
  const ready = !!social.userId && (social.profileChecked || !!social.profile);
  return (
    <Screen header={<StackHeader title="Campus profile" backIcon="close" ai={false} />}>
      <SocialGate needProfile={false} intro="Sign in to create your campus profile.">
        {ready ? (
          <ProfileForm key={social.profile?.id ?? 'new'} existing={social.profile} />
        ) : social.online ? (
          <PageSkeleton shape="profile" label="Loading your profile…" />
        ) : (
          <OfflineNote text="You're offline. Your campus profile can be edited when you're back online." />
        )}
      </SocialGate>
    </Screen>
  );
}

type NameStatus = { kind: 'idle' | 'checking' | 'yours' | 'problem' | 'offline' | UsernameCheck; text?: string };
type PhotoState = { status: 'idle' } | { status: 'uploading' } | { status: 'done' } | { status: 'error'; text: string; settings?: boolean };

function ProfileForm({ existing }: { existing: SocialProfile | null }) {
  const { accents } = useTokens();
  const FEED = accents[moduleAccent.feed];
  const styles = useStyles();
  const colors = useColors();
  const social = useSocial();
  const { data } = useStore();
  const local = data.profile;
  const localSchool = getInstitution(local.schoolId);
  const [draft, setDraft] = useState<ProfileDraft>(() => ({
    display_name: existing?.display_name ?? local.name.trim(),
    username: existing?.username ?? suggestUsername(local.name),
    bio: existing?.bio ?? '',
    role: existing?.role ?? local.role,
    school_id: existing ? existing.school_id : localSchool?.id ?? null,
    school_name: existing ? existing.school_name : localSchool?.name ?? null,
    faculty: existing?.faculty ?? '',
    department: existing?.department ?? local.department ?? '',
    level: existing?.level ?? local.level ?? '',
    avatar_url: existing?.avatar_url ?? null,
    relationship_status: existing?.relationship_status ?? null,
  }));
  // The server's answer for a username, kept with the name it was about.
  const [checked, setChecked] = useState<{ name: string; kind: NameStatus['kind']; text: string } | null>(null);
  const [photo, setPhoto] = useState<PhotoState>({ status: 'idle' });
  const [menu, setMenu] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const patch = (p: Partial<ProfileDraft>) => setDraft((d) => ({ ...d, ...p }));
  const levels = levelOptions(local.track);

  // Is the username free? Checked with the server after a short pause in typing.
  const username = draft.username;
  const localProblem = usernameProblem(username);
  const isCurrent = !!existing && username === existing.username;
  useEffect(() => {
    if (localProblem || isCurrent) return;
    let alive = true;
    const timer = setTimeout(() => {
      checkUsername(username)
        .then((result) => {
          if (!alive) return;
          const text = { ok: `@${username} is available`, taken: `@${username} is taken. Try another.`, reserved: 'That username is reserved.', invalid: 'Use letters, numbers and _ only.' }[result];
          setChecked({ name: username, kind: result, text });
        })
        .catch((e: unknown) => {
          if (alive) setChecked({ name: username, kind: 'offline', text: toSocialError(e).kind === 'offline' ? "Can't check while offline." : "Couldn't check it just now." });
        });
    }, 450);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [username, localProblem, isCurrent]);
  const nameStatus: NameStatus = localProblem
    ? { kind: 'problem', text: localProblem }
    : isCurrent
      ? { kind: 'yours' }
      : checked?.name === username
        ? { kind: checked.kind, text: checked.text }
        : { kind: 'checking' };

  const choosePhoto = async (from: 'photos' | 'camera') => {
    if (!social.userId) return;
    const picked = await pickImage(from, 'avatar');
    if (!picked.ok) {
      if (!('cancelled' in picked && picked.cancelled)) setPhoto({ status: 'error', text: picked.problem, settings: picked.settings });
      return;
    }
    setPhoto({ status: 'uploading' });
    try {
      const url = await uploadAvatar(social.userId, picked.value);
      patch({ avatar_url: url });
      setPhoto({ status: 'done' });
      haptic.success();
    } catch (e) {
      haptic.error();
      setPhoto({ status: 'error', text: toSocialError(e).message });
    }
  };

  const save = () => {
    const userId = social.userId;
    if (!userId) return;
    setSaving(true);
    setError(null);
    const oldPhoto = existing?.avatar_url ?? null;
    saveMyProfile(userId, draft)
      .then((saved) => {
        // The old photo goes only now that the new one is saved.
        if (oldPhoto && oldPhoto !== saved.avatar_url) removeOwnFile(userId, oldPhoto);
        social.setProfile(saved);
        haptic.success();
        // Everything else is saved; say so plainly if the relationship status couldn't be.
        if (draft.relationship_status && !relationshipStatusSaves()) {
          setError('Your profile is saved, but your relationship status isn’t yet: campus social on the server needs an update first. Try again later.');
          return;
        }
        router.back();
      })
      .catch((e: unknown) => {
        haptic.error();
        const err = toSocialError(e);
        if (err.kind === 'taken' || (e instanceof SocialError && /username/i.test(e.message))) {
          setChecked({ name: draft.username, kind: 'taken', text: `@${draft.username} is taken. Try another.` });
        } else {
          setError(err.message);
        }
      })
      .finally(() => setSaving(false));
  };

  const photoItems: MenuItem[] = [
    { label: 'Choose from photos', icon: 'photos', onPress: () => choosePhoto('photos') },
    { label: 'Take a photo', icon: 'camera', onPress: () => choosePhoto('camera') },
    ...(draft.avatar_url ? [{ label: 'Remove photo', icon: 'trash' as const, tone: 'danger' as const, onPress: () => patch({ avatar_url: null }) }] : []),
  ];
  const usernameBlocked = ['checking', 'problem', 'taken', 'reserved', 'invalid'].includes(nameStatus.kind);
  // Payment, checkout and shortened links can't go in a profile (as in posts). Each field says so
  // under it, and the Save button says which one to fix.
  const nameRule = textLinkRule(draft.display_name);
  const bioRule = textLinkRule(draft.bio);
  const schoolRule = textLinkRule(draft.school_name);
  const facultyRule = textLinkRule(draft.faculty);
  const departmentRule = textLinkRule(draft.department);
  const levelRule = textLinkRule(draft.level);
  const linkField = nameRule
    ? 'your name'
    : bioRule
      ? 'About you'
      : schoolRule
        ? 'your school name'
        : facultyRule
          ? 'your faculty'
          : departmentRule
            ? 'your department'
            : levelRule
              ? 'your level'
              : null;
  const canSave = social.online && !!draft.display_name.trim() && !usernameBlocked && photo.status !== 'uploading' && !linkField;
  const statusColor =
    nameStatus.kind === 'ok' || nameStatus.kind === 'yours' ? colors.success : nameStatus.kind === 'checking' || nameStatus.kind === 'idle' || nameStatus.kind === 'offline' ? colors.textMuted : colors.danger;

  return (
    <>
      {!social.online ? <OfflineNote text="You're offline. Connect to save your profile." /> : null}
      <Reveal style={styles.photoBlock}>
        {photo.status === 'uploading' ? (
          <EdgeLightning intensity={0.8} radius={56} thickness={2} style={styles.lightning}>
            <UserAvatar url={draft.avatar_url} name={draft.display_name || 'You'} size={96} />
          </EdgeLightning>
        ) : (
          <UserAvatar url={draft.avatar_url} name={draft.display_name || 'You'} size={96} onPress={() => setMenu(true)} />
        )}
        <PressableScale onPress={() => setMenu(true)} disabled={photo.status === 'uploading'} accessibilityLabel="Change photo" style={styles.photoButton}>
          <Icon name="camera" size={16} color={photo.status === 'uploading' ? colors.textMuted : FEED.fg} />
          <AppText variant="smallStrong">{photo.status === 'uploading' ? 'Uploading photo…' : draft.avatar_url ? 'Change photo' : 'Add a photo'}</AppText>
        </PressableScale>
        {photo.status === 'done' ? (
          <AppText variant="small" color={colors.success}>
            Photo uploaded. Save to keep it.
          </AppText>
        ) : photo.status === 'error' ? (
          <PressableScale onPress={photo.settings ? () => Linking.openSettings().catch(() => {}) : () => setPhoto({ status: 'idle' })} accessibilityLabel={photo.text}>
            <AppText variant="small" color={colors.danger} style={styles.center}>
              {photo.text}
              {photo.settings ? ' Tap to open settings.' : ''}
            </AppText>
          </PressableScale>
        ) : (
          <AppText variant="small">JPEG, shrunk on your phone · 10 MB at most</AppText>
        )}
      </Reveal>

      <Reveal index={1} style={styles.group}>
        <SectionHeader title="Name" />
        <TextField icon="person" value={draft.display_name} onChangeText={(v) => patch({ display_name: v })} placeholder="Your name" maxLength={60} autoCapitalize="words" textContentType="name" />
        <LinkRuleNote rule={nameRule} place="profile" />
        <TextField
          value={draft.username}
          onChangeText={(v) => patch({ username: normalizeUsername(v) })}
          placeholder="username"
          autoCapitalize="none"
          autoCorrect={false}
          maxLength={20}
          style={styles.usernameField}
          inputStyle={styles.usernameInput}
          accessibilityLabel="Username"
        />
        <View style={styles.statusRow}>
          <AppText variant="smallStrong" color={colors.textMuted}>
            @
          </AppText>
          <AppText variant="small" color={statusColor} style={styles.flex}>
            {nameStatus.kind === 'checking'
              ? 'Checking…'
              : nameStatus.kind === 'yours'
                ? 'This is your username.'
                : nameStatus.kind === 'idle'
                  ? '3–20 letters, numbers or _, starting with a letter.'
                  : (nameStatus.text ?? '')}
          </AppText>
        </View>
      </Reveal>

      <Reveal index={2} style={styles.group}>
        <SectionHeader title="About you" />
        <TextField
          value={draft.bio}
          onChangeText={(v) => patch({ bio: v.slice(0, 300) })}
          placeholder="What you study, what you're good at, what you're looking for…"
          multiline
          maxLength={300}
          inputStyle={styles.bio}
        />
        <AppText variant="small" style={styles.counter}>
          {draft.bio.length}/300
        </AppText>
        <LinkRuleNote rule={bioRule} place="profile" />
        <View style={styles.chips}>
          {(['student', 'lecturer'] as SocialRole[]).map((role) => (
            <Chip accent={moduleAccent.feed} key={role} label={role === 'student' ? 'Student' : 'Lecturer'} selected={draft.role === role} onPress={() => patch({ role })} />
          ))}
        </View>
        <AppText variant="label" style={styles.subhead}>
          Relationship status (optional)
        </AppText>
        <View style={styles.chips} accessibilityRole="radiogroup" accessibilityLabel="Relationship status, optional">
          {RELATIONSHIP_STATUSES.map((option) => (
            <Chip
              accent={moduleAccent.feed}
              key={option.value}
              label={option.label}
              selected={draft.relationship_status === option.value}
              onPress={() => patch({ relationship_status: draft.relationship_status === option.value ? null : option.value })}
            />
          ))}
          {draft.relationship_status ? (
            <Chip accent={moduleAccent.feed} label="Clear" icon="close" onPress={() => patch({ relationship_status: null })} />
          ) : null}
        </View>
        <AppText variant="small" color={colors.textMuted}>
          Leave it blank if you like. Signed-in students see Single or In a relationship on your profile; Prefer not to say isn’t shown to
          anyone.
        </AppText>
      </Reveal>

      <Reveal index={3} style={styles.group}>
        <SectionHeader title="School" />
        <View style={styles.schoolRow}>
          <Icon name="school" size={18} color={FEED.fg} />
          <View style={styles.flex}>
            <AppText variant="bodyStrong">
              {draft.school_name || 'No school'}
            </AppText>
            <AppText variant="small">Used for My School posts and your school&apos;s chat room.</AppText>
          </View>
        </View>
        <LinkRuleNote rule={schoolRule} place="profile" />
        <View style={styles.chips}>
          {localSchool && localSchool.id !== draft.school_id ? (
            <Chip accent={moduleAccent.feed} label={`Use ${localSchool.acronym}`} icon="school" onPress={() => patch({ school_id: localSchool.id, school_name: localSchool.name })} />
          ) : null}
          {draft.school_id ? <Chip accent={moduleAccent.feed} label="No school" onPress={() => patch({ school_id: null, school_name: null })} /> : null}
          <Chip accent={moduleAccent.feed} label="Change school in Settings" icon="settings" onPress={() => router.push('/settings')} />
        </View>
        <TextField icon="building" value={draft.faculty ?? ''} onChangeText={(v) => patch({ faculty: v })} placeholder="Faculty or school (e.g. Faculty of Science)" maxLength={100} />
        <LinkRuleNote rule={facultyRule} place="profile" />
        <TextField icon="graduation" value={draft.department ?? ''} onChangeText={(v) => patch({ department: v })} placeholder="Department (e.g. Computer Science)" maxLength={100} />
        <LinkRuleNote rule={departmentRule} place="profile" />
        {levels.length ? (
          <View style={styles.chips}>
            {levels.map((l) => (
              <Chip accent={moduleAccent.feed} key={l} label={levelText(l)} selected={draft.level === l} onPress={() => patch({ level: draft.level === l ? '' : l })} />
            ))}
          </View>
        ) : (
          <TextField icon="layers" value={draft.level ?? ''} onChangeText={(v) => patch({ level: v })} placeholder="Level (e.g. 200, ND II, SS3)" maxLength={20} />
        )}
        <LinkRuleNote rule={levelRule} place="profile" />
      </Reveal>

      <Reveal index={4} style={styles.group}>
        {error ? <ErrorNote message={error} /> : null}
        {linkField ? (
          <AppText variant="small" color={colors.danger} style={styles.center}>
            Take the link out of {linkField} to save.
          </AppText>
        ) : null}
        <PrimaryButton label={existing ? 'Save profile' : 'Create profile'} icon="check" loading={saving} disabled={!canSave} onPress={save} />
        <GhostButton label="Cancel" onPress={() => router.back()} />
      </Reveal>

      <MenuSheet visible={menu} title="Profile photo" items={photoItems} onClose={() => setMenu(false)} accent={moduleAccent.feed} />
    </>
  );
}

const useStyles = createStyles((c) => ({
  flex: { flex: 1 },
  center: { textAlign: 'center' },
  photoBlock: { alignItems: 'center', gap: Spacing.sm, marginTop: Spacing.sm },
  lightning: { borderRadius: 56 },
  photoButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: Spacing.md,
    paddingVertical: space.sm,
    borderRadius: Radius.pill,
    backgroundColor: c.fill,
  },
  group: { gap: Spacing.sm },
  usernameField: { paddingLeft: Spacing.md },
  usernameInput: { fontWeight: 600 },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, paddingHorizontal: space.xs },
  bio: { minHeight: 88, textAlignVertical: 'top' },
  counter: { alignSelf: 'flex-end' },
  subhead: { marginTop: Spacing.sm },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  schoolRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    padding: Spacing.md,
    borderRadius: Radius.md,
    backgroundColor: c.surfaceRaised,
  },
}));
