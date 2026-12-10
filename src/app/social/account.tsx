import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';

import { CodeField } from '@/components/code-field';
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
import { EMAIL_CODE_LENGTH, RESEND_CODE_SECONDS } from '@/services/social/config';
import { fetchBlocked, unblock } from '@/services/social/moderation';
import type { AuthorSummary } from '@/services/social/types';
import { useSocial } from '@/store/social-store';
import { createStyles, useColors } from '@/theme';
import { confirmAction } from '@/utils/confirm';
import { haptic } from '@/utils/haptics';

type Mode = 'signin' | 'signup';
/**
 * The steps after the sign-in form. "confirm": a code from the email confirms a new account
 * (`sent` when one was just sent, not when an unconfirmed account tried to sign in). "reset":
 * after "Forgot password?", a code signs the student in. "password": then a new password.
 */
type Stage = { kind: 'form' } | { kind: 'confirm'; email: string; sent: boolean } | { kind: 'reset'; email: string } | { kind: 'password' };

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
              : 'Accounts switch on once this build is connected to the SchoolVault campus server.'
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

/** Counts down to the next "Resend code": Supabase sends one email a minute to an address. */
function useCooldown() {
  const [until, setUntil] = useState(0);
  const [now, setNow] = useState(0);
  const running = until > now;
  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(id);
  }, [running]);
  return {
    seconds: running ? Math.ceil((until - now) / 1000) : 0,
    start(seconds: number) {
      const t = Date.now();
      setNow(t);
      setUntil(t + seconds * 1000);
    },
  };
}

/** Runs one delayed step (like leaving after a success message), cancelled if the screen closes. */
function useLater() {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  return (run: () => void, ms: number) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(run, ms);
  };
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

function SignInForm({ onHold }: { onHold: (hold: boolean) => void }) {
  const styles = useStyles();
  const social = useSocial();
  const [mode, setMode] = useState<Mode>('signin');
  const [stage, setStage] = useState<Stage>({ kind: 'form' });
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const cooldown = useCooldown();
  const later = useLater();

  const show = (next: Stage, message: string | null = null) => {
    setStage(next);
    setError(null);
    setNotice(message);
    setCode('');
    setPassword('');
  };

  const fail = (e: unknown) => {
    haptic.error();
    const problem = toSocialError(e);
    if (problem.retryAfter) cooldown.start(problem.retryAfter);
    setError(problem.message);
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
          cooldown.start(RESEND_CODE_SECONDS);
          show({ kind: 'confirm', email: address, sent: true });
        } else if (outcome === 'signed-up') {
          router.replace('/social/profile-edit');
        } else {
          // The profile loads in the background; the campus screens ask for one if there's none.
          leave();
        }
      })
      .catch((e: unknown) => {
        // An account that never entered its code: ask for the code instead of a dead end.
        if (toSocialError(e).kind === 'unconfirmed') show({ kind: 'confirm', email: address, sent: false });
        else fail(e);
      })
      .finally(() => setBusy(false));
  };

  const forgot = () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    const address = email.trim();
    sendPasswordReset(address)
      .then(() => {
        cooldown.start(RESEND_CODE_SECONDS);
        show({ kind: 'reset', email: address });
      })
      .catch(fail)
      .finally(() => setBusy(false));
  };

  // A right code signs the student in, so the form holds on until it is done with them.
  const confirm = (address: string, entered = code) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    onHold(true);
    confirmSignUp(address, entered)
      .then(() => {
        haptic.success();
        setNotice('Email confirmed. Welcome to SchoolVault! Next, your profile.');
        later(() => router.replace('/social/profile-edit'), 1200);
      })
      .catch((e: unknown) => {
        onHold(false);
        setBusy(false);
        fail(e);
      });
  };

  const checkResetCode = (address: string, entered = code) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    onHold(true);
    verifyResetCode(address, entered)
      .then(() => {
        haptic.success();
        show({ kind: 'password' }, 'Code accepted. You’re signed in, so choose your new password.');
      })
      .catch((e: unknown) => {
        onHold(false);
        fail(e);
      })
      .finally(() => setBusy(false));
  };

  const saveNewPassword = () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    setNewPassword(password)
      .then(() => {
        haptic.success();
        setPassword('');
        setNotice('Password changed. You’re signed in.');
        later(() => {
          onHold(false);
          leave();
        }, 1200);
      })
      .catch((e: unknown) => {
        // The code already signed them in, so the step stays for another password, or Skip.
        setBusy(false);
        fail(e);
      });
  };

  const resend = (kind: 'confirm' | 'reset', address: string) => {
    setSending(true);
    setError(null);
    setNotice(null);
    (kind === 'confirm' ? resendConfirmation(address) : sendPasswordReset(address))
      .then(() => {
        haptic.success();
        setCode('');
        cooldown.start(RESEND_CODE_SECONDS);
        setNotice(`We sent a new code to ${address}. Use the newest email: older codes stop working.`);
      })
      .catch(fail)
      .finally(() => setSending(false));
  };

  if (stage.kind === 'password') {
    const done = !!notice && !busy && !error && notice.startsWith('Password changed');
    return (
      <>
        <Reveal>
          <View style={styles.intro}>
            <IconBadge name="lock" size={52} />
            <AppText variant="title">Choose a new password</AppText>
            <AppText variant="small">Use at least 8 characters. You’ll sign in with it from now on.</AppText>
          </View>
        </Reveal>
        <Reveal index={1} style={styles.form}>
          {notice ? <Notice text={notice} /> : null}
          <TextField
            icon="lock"
            value={password}
            onChangeText={setPassword}
            placeholder="New password (at least 8 characters)"
            secureTextEntry
            textContentType="newPassword"
            autoComplete="new-password"
            returnKeyType="go"
            editable={!done}
            onSubmitEditing={saveNewPassword}
          />
          {error ? <ErrorNote message={error} /> : null}
          <PrimaryButton label="Save new password" icon="lock" loading={busy} disabled={done || !social.online || password.length < 8} onPress={saveNewPassword} />
          {done ? null : (
            <GhostButton
              label="Skip for now"
              icon="back"
              onPress={() => {
                onHold(false);
                leave();
              }}
            />
          )}
        </Reveal>
      </>
    );
  }

  if (stage.kind !== 'form') {
    const address = stage.email;
    const resetting = stage.kind === 'reset';
    const confirmed = !!notice && notice.startsWith('Email confirmed');
    const check = resetting ? () => checkResetCode(address) : () => confirm(address);
    return (
      <>
        <Reveal>
          <View style={styles.intro}>
            <IconBadge name={resetting ? 'key' : 'mail'} size={52} />
            <AppText variant="title">{resetting ? 'Reset your password' : 'Check your email'}</AppText>
            <AppText variant="small">
              {resetting
                ? `If ${address} has a SchoolVault account, we sent it a ${EMAIL_CODE_LENGTH}-digit code. Enter it below to choose a new password.`
                : stage.kind === 'confirm' && !stage.sent
                  ? `Your email isn’t confirmed yet. Enter the code we emailed to ${address}, or tap Resend code for a new one.`
                  : `We sent a ${EMAIL_CODE_LENGTH}-digit code to ${address}. Enter it below to confirm your email.`}
            </AppText>
          </View>
        </Reveal>
        {!social.online ? <OfflineNote text="You're offline. Connect to use the code." /> : null}
        <Reveal index={1} style={styles.form}>
          <CodeField
            value={code}
            onChange={setCode}
            digits={EMAIL_CODE_LENGTH}
            editable={!busy && !confirmed}
            onComplete={(entered) => (resetting ? checkResetCode(address, entered) : confirm(address, entered))}
            onSubmit={code.length >= EMAIL_CODE_LENGTH ? check : undefined}
          />
          <AppText variant="small" style={styles.fine}>
            Can’t see it? Check your spam or promotions folder. The newest code is the one that works.
          </AppText>
          {error ? <ErrorNote message={error} /> : null}
          {notice ? <Notice text={notice} /> : null}
          <PrimaryButton
            label={resetting ? 'Check code' : 'Confirm email'}
            icon="check"
            loading={busy}
            disabled={confirmed || !social.online || code.length < EMAIL_CODE_LENGTH}
            onPress={check}
          />
          {confirmed ? null : (
            <>
              <GhostButton
                label={cooldown.seconds > 0 ? `Resend code in ${clock(cooldown.seconds)}` : sending ? 'Sending a new code…' : 'Resend code'}
                icon="mail"
                disabled={!social.online || sending || cooldown.seconds > 0}
                onPress={() => resend(resetting ? 'reset' : 'confirm', address)}
              />
              <GhostButton label="Back to sign in" icon="back" onPress={() => show({ kind: 'form' })} />
            </>
          )}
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
