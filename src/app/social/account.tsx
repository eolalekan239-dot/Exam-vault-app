import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { Reveal } from '@/components/motion';
import { Screen, StackHeader } from '@/components/screen';
import { Segmented } from '@/components/segmented';
import { ErrorNote, OfflineNote, openProfile, UserAvatar } from '@/components/social';
import { AppText } from '@/components/text';
import { Card, EmptyState, GhostButton, IconBadge, ListRow, PrimaryButton, SectionHeader, TextField } from '@/components/ui';
import { Radius, Spacing } from '@/constants/theme';
import {
  confirmSignUp,
  deleteAccount,
  resendConfirmation,
  sendPasswordReset,
  setNewPassword,
  signIn,
  signOut,
  signUp,
  verifyResetCode,
} from '@/services/social/account';
import { toSocialError } from '@/services/social/client';
import { fetchBlocked, unblock } from '@/services/social/moderation';
import type { AuthorSummary } from '@/services/social/types';
import { useSocial } from '@/store/social-store';
import { createStyles, useColors } from '@/theme';
import { confirmAction } from '@/utils/confirm';
import { haptic } from '@/utils/haptics';

type Mode = 'signin' | 'signup';
/** After sign-up, a code may confirm the email; after "Forgot password?", a code allows a new password. */
type Stage = { kind: 'form' } | { kind: 'confirm'; email: string } | { kind: 'reset'; email: string; verified: boolean };

/** Campus account: sign in or create one; once signed in, the profile, blocked accounts and sign-out. */
export default function CampusAccountScreen() {
  const social = useSocial();
  // A code signs the student in before the form is done (a new password still to save, or the
  // profile screen to open), so the form stays until it lets go.
  const [holding, setHolding] = useState(false);
  return (
    <Screen header={<StackHeader title="Campus account" ai={false} />}>
      {!social.configured ? (
        <EmptyState
          icon="people"
          title="Campus social is coming"
          body={
            social.secretKeyRefused
              ? 'This build was given a secret Supabase key, so campus social is switched off. Only the public anon key belongs in an app.'
              : 'Accounts switch on once this build is connected to the ExamVault campus server.'
          }
        />
      ) : social.userId && !holding ? (
        <SignedIn />
      ) : (
        <SignInForm onHold={setHolding} />
      )}
    </Screen>
  );
}

function SignInForm({ onHold }: { onHold: (hold: boolean) => void }) {
  const styles = useStyles();
  const social = useSocial();
  const [mode, setMode] = useState<Mode>('signin');
  const [stage, setStage] = useState<Stage>({ kind: 'form' });
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const show = (next: Stage, message: string | null = null) => {
    setStage(next);
    setError(null);
    setNotice(message);
    setCode('');
    setPassword('');
  };

  const fail = (e: unknown) => {
    haptic.error();
    setError(toSocialError(e).message);
  };

  const submit = () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    const address = email.trim();
    const request = mode === 'signin' ? signIn(email, password).then(() => 'signed-in' as const) : signUp(email, password).then((r) => (r.confirm ? ('confirm' as const) : ('signed-up' as const)));
    request
      .then((outcome) => {
        haptic.success();
        if (outcome === 'confirm') {
          setMode('signin');
          show({ kind: 'confirm', email: address });
        } else if (outcome === 'signed-up') {
          router.replace('/social/profile-edit');
        } else {
          // The profile loads in the background; the campus screens ask for one if there's none.
          leave();
        }
      })
      .catch(fail)
      .finally(() => setBusy(false));
  };

  const forgot = () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    const address = email.trim();
    sendPasswordReset(address)
      .then(() => show({ kind: 'reset', email: address, verified: false }))
      .catch(fail)
      .finally(() => setBusy(false));
  };

  const confirm = (address: string) => {
    setBusy(true);
    setError(null);
    onHold(true);
    confirmSignUp(address, code)
      .then(() => {
        haptic.success();
        router.replace('/social/profile-edit');
      })
      .catch(fail)
      .finally(() => {
        setBusy(false);
        onHold(false);
      });
  };

  const saveNewPassword = (address: string, verified: boolean) => {
    setBusy(true);
    setError(null);
    onHold(true);
    let signedIn = verified;
    const checked = verified
      ? Promise.resolve()
      : verifyResetCode(address, code).then(() => {
          signedIn = true;
          setStage({ kind: 'reset', email: address, verified: true });
        });
    checked
      .then(() => setNewPassword(password))
      .then(() => {
        haptic.success();
        onHold(false);
        leave();
      })
      .catch((e: unknown) => {
        fail(e);
        // A wrong code leaves the student signed out. Once the code worked they are signed in,
        // so the form stays for another password, or Skip.
        if (!signedIn) onHold(false);
      })
      .finally(() => setBusy(false));
  };

  const sendAgain = (kind: 'confirm' | 'reset', address: string) => {
    setError(null);
    setNotice(null);
    (kind === 'confirm' ? resendConfirmation(address) : sendPasswordReset(address))
      .then(() => setNotice(`A new code is on its way to ${address}. Use the newest email.`))
      .catch(fail);
  };

  if (stage.kind !== 'form') {
    const address = stage.email;
    const resetting = stage.kind === 'reset';
    const verified = stage.kind === 'reset' && stage.verified;
    return (
      <>
        <Reveal>
          <View style={styles.intro}>
            <IconBadge name={resetting ? 'key' : 'mail'} size={52} />
            <AppText variant="title">{resetting ? 'Choose a new password' : 'Check your email'}</AppText>
            <AppText variant="small">
              {verified
                ? 'Code accepted. Now choose your new password.'
                : resetting
                  ? `If ${address} has a campus account, we sent it a code. Type the code and your new password below.`
                  : `We sent a code to ${address}. Type it here to finish creating your account, or open the link in the email and then sign in.`}
            </AppText>
          </View>
        </Reveal>
        {!social.online ? <OfflineNote text="You're offline. Connect to use the code." /> : null}
        <Reveal index={1} style={styles.form}>
          {verified ? null : (
            <TextField
              icon="key"
              value={code}
              onChangeText={(text) => setCode(text.replace(/[^\d]/g, ''))}
              placeholder="Code from the email"
              keyboardType="number-pad"
              textContentType="oneTimeCode"
              autoComplete="one-time-code"
              maxLength={10}
              returnKeyType={resetting ? 'next' : 'go'}
              onSubmitEditing={resetting ? undefined : () => confirm(address)}
            />
          )}
          {resetting ? (
            <TextField
              icon="lock"
              value={password}
              onChangeText={setPassword}
              placeholder="New password (at least 8 characters)"
              secureTextEntry
              textContentType="newPassword"
              autoComplete="new-password"
              returnKeyType="go"
              onSubmitEditing={() => saveNewPassword(address, verified)}
            />
          ) : null}
          {error ? <ErrorNote message={error} /> : null}
          {notice ? <Notice text={notice} /> : null}
          <PrimaryButton
            label={resetting ? 'Save new password' : 'Confirm email'}
            icon={resetting ? 'lock' : 'check'}
            loading={busy}
            disabled={!social.online || (!verified && code.length < 6) || (resetting && password.length < 8)}
            onPress={resetting ? () => saveNewPassword(address, verified) : () => confirm(address)}
          />
          {verified ? null : <GhostButton label="Send a new code" icon="mail" onPress={() => sendAgain(resetting ? 'reset' : 'confirm', address)} />}
          <GhostButton
            label={verified ? 'Skip for now' : 'Back to sign in'}
            icon="back"
            onPress={() => {
              if (verified) {
                onHold(false);
                leave();
              } else {
                show({ kind: 'form' });
              }
            }}
          />
        </Reveal>
      </>
    );
  }

  return (
    <>
      <Reveal>
        <View style={styles.intro}>
          <IconBadge name="people" size={52} />
          <AppText variant="title">Join campus chat</AppText>
          <AppText variant="small">
            Post, comment, share links and chat with students from every school. Your study tools keep working without an account.
          </AppText>
        </View>
      </Reveal>
      {!social.online ? <OfflineNote text="You're offline. Connect to sign in or create an account." /> : null}
      <Reveal index={1}>
        <Segmented
          options={[
            { value: 'signin', label: 'Sign in' },
            { value: 'signup', label: 'Create account' },
          ]}
          value={mode}
          onChange={(m) => {
            setMode(m);
            setError(null);
          }}
        />
      </Reveal>
      <Reveal index={2} style={styles.form}>
        <TextField
          icon="mail"
          value={email}
          onChangeText={setEmail}
          placeholder="Email address"
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="email-address"
          textContentType="emailAddress"
          autoComplete="email"
          returnKeyType="next"
        />
        <TextField
          icon="lock"
          value={password}
          onChangeText={setPassword}
          placeholder={mode === 'signup' ? 'Password (at least 8 characters)' : 'Password'}
          secureTextEntry
          textContentType={mode === 'signup' ? 'newPassword' : 'password'}
          autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
          returnKeyType="go"
          onSubmitEditing={submit}
        />
        {error ? <ErrorNote message={error} /> : null}
        {notice ? <Notice text={notice} /> : null}
        <PrimaryButton
          label={mode === 'signin' ? 'Sign in' : 'Create account'}
          icon={mode === 'signin' ? 'login' : 'person'}
          loading={busy}
          disabled={!email.trim() || !password || !social.online}
          onPress={submit}
        />
        {mode === 'signin' ? <GhostButton label="Forgot password?" icon="key" onPress={forgot} /> : null}
        <AppText variant="small" style={styles.fine}>
          Be kind and keep it about school. Posts, comments and messages can be reported, and anything several students report is hidden.
        </AppText>
      </Reveal>
    </>
  );
}

function Notice({ text }: { text: string }) {
  const styles = useStyles();
  const colors = useColors();
  return (
    <View style={styles.notice}>
      <AppText variant="small" color={colors.success}>
        {text}
      </AppText>
    </View>
  );
}

function SignedIn() {
  const styles = useStyles();
  const social = useSocial();
  const [blocked, setBlocked] = useState<AuthorSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'out' | 'delete' | null>(null);
  const profile = social.profile;
  const name = profile?.display_name || social.email || 'You';

  useEffect(() => {
    if (!social.online) return;
    let alive = true;
    fetchBlocked()
      .then((list) => alive && setBlocked(list))
      .catch(() => alive && setBlocked([]));
    return () => {
      alive = false;
    };
  }, [social.online]);

  const out = () => {
    setBusy('out');
    signOut()
      .then(leave)
      .catch((e: unknown) => setError(toSocialError(e).message))
      .finally(() => setBusy(null));
  };

  const remove = async () => {
    const ok = await confirmAction(
      'Delete your campus account?',
      'Your profile, posts, comments, messages, links and uploaded files are deleted for good. Your study data on this phone stays.',
      'Delete account',
    );
    if (!ok || !social.userId) return;
    setBusy('delete');
    deleteAccount(social.userId)
      .then(leave)
      .catch((e: unknown) => setError(toSocialError(e).message))
      .finally(() => setBusy(null));
  };

  const unblockUser = async (user: AuthorSummary) => {
    try {
      await unblock(user.id);
      setBlocked((list) => list?.filter((u) => u.id !== user.id) ?? null);
    } catch (e) {
      setError(toSocialError(e).message);
    }
  };

  return (
    <>
      <Reveal>
        <Card style={styles.who}>
          <UserAvatar url={profile?.avatar_url} name={name} size={64} />
          <View style={styles.flex}>
            <AppText variant="title" numberOfLines={1}>
              {name}
            </AppText>
            <AppText variant="small" numberOfLines={1}>
              {profile ? `@${profile.username}` : 'No campus profile yet'}
            </AppText>
            <AppText variant="small" numberOfLines={1}>
              {social.email}
            </AppText>
          </View>
        </Card>
      </Reveal>
      {!social.online ? <OfflineNote text="You're offline. Changes to your account need a connection." /> : null}
      {error ? <ErrorNote message={error} /> : null}

      <Reveal index={1} style={styles.group}>
        <ListRow
          icon="edit"
          title={profile ? 'Edit campus profile' : 'Create campus profile'}
          subtitle="Name, @username, About you, school, department, level and photo"
          onPress={() => router.push('/social/profile-edit')}
        />
        {profile ? <ListRow icon="person" title="View my profile" subtitle="How other students see you" onPress={() => openProfile(profile.id)} /> : null}
        <ListRow icon="bell" title="Notifications" subtitle="Likes, comments and replies" onPress={() => router.push('/social/notifications')} />
      </Reveal>

      <Reveal index={2} style={styles.group}>
        <SectionHeader title="Blocked accounts" />
        {blocked === null ? (
          <AppText variant="small">{social.online ? 'Loading…' : 'Shown when you are online.'}</AppText>
        ) : blocked.length === 0 ? (
          <AppText variant="small">You haven&apos;t blocked anyone. Blocked students can&apos;t see your posts or reply to you, and you won&apos;t see theirs.</AppText>
        ) : (
          blocked.map((user) => (
            <View key={user.id} style={styles.blockedRow}>
              <UserAvatar url={user.avatar_url} name={user.display_name || user.username} size={36} />
              <View style={styles.flex}>
                <AppText variant="bodyStrong" numberOfLines={1}>
                  {user.display_name || `@${user.username}`}
                </AppText>
                <AppText variant="small" numberOfLines={1}>
                  @{user.username}
                </AppText>
              </View>
              <GhostButton label="Unblock" onPress={() => unblockUser(user)} />
            </View>
          ))
        )}
      </Reveal>

      <Reveal index={3} style={styles.group}>
        <PrimaryButton label="Sign out" icon="login" loading={busy === 'out'} onPress={out} />
        <GhostButton label={busy === 'delete' ? 'Deleting…' : 'Delete campus account'} icon="trash" tone="danger" onPress={remove} />
      </Reveal>
    </>
  );
}

/** Back to where the student came from, or the feed when the account screen opened first. */
function leave() {
  if (router.canGoBack()) router.back();
  else router.replace('/feed');
}

const useStyles = createStyles((c) => ({
  flex: { flex: 1 },
  intro: { alignItems: 'flex-start', gap: Spacing.sm, marginTop: Spacing.sm },
  form: { gap: Spacing.md },
  notice: { padding: Spacing.md, borderRadius: Radius.md, backgroundColor: c.successSoft },
  fine: { textAlign: 'center' },
  who: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  group: { gap: Spacing.md },
  blockedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    padding: Spacing.md,
    borderRadius: Radius.lg,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.border,
  },
}));
