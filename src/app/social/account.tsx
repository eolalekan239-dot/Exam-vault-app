import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';

import { Reveal } from '@/components/motion';
import { Screen, StackHeader } from '@/components/screen';
import { ErrorNote, OfflineNote, openProfile, UserAvatar } from '@/components/social';
import { AppText } from '@/components/text';
import { Card, EmptyState, GhostButton, ListRow, PrimaryButton, SectionHeader, TextField } from '@/components/ui';
import { Radius, Spacing } from '@/constants/theme';
import { useSignOut } from '@/hooks/use-sign-out';
import {
  confirmSignUp,
  deleteAccount,
  resendConfirmation,
  sendPasswordReset,
  setNewPassword,
  signIn,
  signUp,
  verifyResetCode,
} from '@/services/social/account';
import { toSocialError } from '@/services/social/client';
import { EMAIL_CODE_LENGTH, RESEND_CODE_SECONDS } from '@/services/social/config';
import { fetchBlocked, unblock } from '@/services/social/moderation';
import type { AuthorSummary } from '@/services/social/types';
import { useSocial } from '@/store/social-store';
import { createStyles, useTokens } from '@/theme';
import { Button } from '@/ui/button';
import { Card as KitCard } from '@/ui/card';
import { GlowMark } from '@/ui/glow-mark';
import { OtpInput } from '@/ui/otp-input';
import { PressableScale } from '@/ui/pressable-scale';
import { SegmentedPills } from '@/ui/segmented-pills';
import { AUTOFILL_EMAIL, AUTOFILL_PASSWORD, newPasswordAutofill } from '@/utils/autofill';
import { confirmAction } from '@/utils/confirm';
import { haptic } from '@/utils/haptics';
import { softShadow } from '@/theme/tokens';
import { STORE_BUILD } from '@/utils/storeBuild';

type Mode = 'signin' | 'signup';
/**
 * The steps after the sign-in form. "confirm": a code from the email confirms a new account
 * (`sent` when one was just sent, not when an unconfirmed account tried to sign in). "reset":
 * after "Forgot password?", a code signs the student in. "password": then a new password.
 */
type Stage = { kind: 'form' } | { kind: 'confirm'; email: string; sent: boolean } | { kind: 'reset'; email: string } | { kind: 'password'; email: string };

/** Shortest password the app accepts; iPhone's suggested strong passwords follow it too. */
const MIN_PASSWORD = 8;

/** What the one account keeps (a store build sells no codes in the app). */
const ACCOUNT_HOLDS = STORE_BUILD ? 'your packages and Campus Social' : 'your packages, codes and Campus Social';

/**
 * The School Vault account: sign in or create one. It is the one account behind packages, codes,
 * admin tools and Campus Social. Once signed in: the campus profile, blocked accounts and sign-out.
 */
export default function SchoolVaultAccountScreen() {
  const social = useSocial();
  // A code signs the student in before the form is done (a new password still to save, or the
  // profile screen to open), so the form stays until it lets go.
  const [holding, setHolding] = useState(false);
  // Opened to sign in on the way to something (a shared timetable, say): back to it once signed in.
  const { next } = useLocalSearchParams<{ next?: string }>();
  const [arrivedSignedOut] = useState(!social.userId);
  const signedIn = !!social.userId && !holding;
  useEffect(() => {
    if (next === 'back' && arrivedSignedOut && signedIn && router.canGoBack()) router.back();
  }, [next, arrivedSignedOut, signedIn]);
  return (
    <Screen header={<StackHeader title="School Vault account" ai={false} />}>
      {!social.configured ? (
        <EmptyState
          icon="people"
          title="Accounts are coming"
          body={
            social.secretKeyRefused
              ? 'This build was given a secret Supabase key, so accounts and campus social are switched off. Only the public anon key belongs in an app.'
              : 'School Vault accounts switch on once this build is connected to the School Vault server. Your study tools work without one.'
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
  const { color } = useTokens();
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
        show({ kind: 'password', email: address }, 'Code accepted. You’re signed in, so choose your new password.');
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
        // The password stays in its (now locked) field until the screen closes: that's when
        // the phone's password manager offers to update the saved login.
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
          <View style={styles.hero}>
            <GlowMark size={128} />
            <AppText variant="title" style={styles.center} accessibilityRole="header">
              Choose a new password
            </AppText>
            <AppText variant="body" color={color.textMuted} style={styles.center}>
              Use at least 8 characters. Tap the eye to check what you typed. You’ll sign in with it from now on.
            </AppText>
          </View>
        </Reveal>
        <Reveal index={1}>
          <KitCard style={styles.formCard}>
            {notice ? <Notice text={notice} /> : null}
            {/* The account the password is for, so the password manager updates the right login. */}
            <TextField
              icon="mail"
              value={stage.email}
              editable={false}
              accessibilityLabel="Account email"
              {...AUTOFILL_EMAIL}
            />
            <TextField
              icon="lock"
              value={password}
              onChangeText={setPassword}
              placeholder={`New password (at least ${MIN_PASSWORD} characters)`}
              secureTextEntry
              {...newPasswordAutofill(MIN_PASSWORD)}
              returnKeyType="go"
              editable={!done}
              onSubmitEditing={saveNewPassword}
            />
            {error ? <ErrorNote message={error} /> : null}
            <Button label="Save new password" loading={busy} disabled={done || !social.online || password.length < MIN_PASSWORD} onPress={saveNewPassword} />
            {done ? null : (
              <Button
                label="Skip for now"
                variant="ghost"
                onPress={() => {
                  onHold(false);
                  leave();
                }}
              />
            )}
          </KitCard>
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
          <View style={styles.hero}>
            <GlowMark size={128} />
            <AppText variant="title" style={styles.center} accessibilityRole="header">
              {resetting ? 'Reset your password' : 'Check your email'}
            </AppText>
            <AppText variant="body" color={color.textMuted} style={styles.center}>
              {resetting
                ? `If this email has a SchoolVault account, we sent it a ${EMAIL_CODE_LENGTH}-digit code to choose a new password:`
                : stage.kind === 'confirm' && !stage.sent
                  ? 'Your email isn’t confirmed yet. Enter the code we emailed to'
                  : `Enter the ${EMAIL_CODE_LENGTH}-digit code we sent to`}
            </AppText>
            <View style={styles.who}>
              <AppText variant="bodyStrong" numberOfLines={1} style={styles.address}>
                {address}
              </AppText>
              {confirmed ? null : (
                <PressableScale onPress={() => show({ kind: 'form' })} hitSlop={12} accessibilityRole="link" accessibilityLabel="Not you? Back to sign in">
                  <AppText variant="label" color={color.accent}>
                    Not you?
                  </AppText>
                </PressableScale>
              )}
            </View>
          </View>
        </Reveal>
        {!social.online ? <OfflineNote text="You're offline. Connect to use the code." /> : null}
        <Reveal index={1} style={styles.form}>
          <OtpInput
            value={code}
            onChange={(next) => {
              setCode(next);
              if (error) setError(null);
            }}
            digits={EMAIL_CODE_LENGTH}
            editable={!busy && !confirmed}
            error={!!error}
            onComplete={(entered) => (resetting ? checkResetCode(address, entered) : confirm(address, entered))}
            onSubmit={code.length >= EMAIL_CODE_LENGTH ? check : undefined}
          />
          {error ? <ErrorNote message={error} /> : null}
          {notice ? <Notice text={notice} /> : null}
          <Button
            label={resetting ? 'Check code' : 'Confirm email'}
            loading={busy}
            disabled={confirmed || !social.online || code.length < EMAIL_CODE_LENGTH}
            onPress={check}
          />
          {confirmed ? null : (
            <View style={styles.resendRow}>
              <AppText variant="small" color={color.textMuted}>
                Didn’t get it?
              </AppText>
              {cooldown.seconds > 0 ? (
                <AppText variant="label" color={color.textFaint} tabular accessibilityLiveRegion="polite">
                  Resend code in {clock(cooldown.seconds)}
                </AppText>
              ) : (
                <PressableScale
                  onPress={() => resend(resetting ? 'reset' : 'confirm', address)}
                  disabled={!social.online || sending}
                  hitSlop={12}
                  accessibilityRole="button"
                  accessibilityLabel="Resend code">
                  <AppText variant="label" color={!social.online || sending ? color.textFaint : color.accent}>
                    {sending ? 'Sending a new code…' : 'Resend code'}
                  </AppText>
                </PressableScale>
              )}
            </View>
          )}
          <AppText variant="caption" color={color.textFaint} style={styles.center}>
            Check your spam or promotions folder too. Only the newest code works.
          </AppText>
        </Reveal>
      </>
    );
  }

  return (
    <>
      <Reveal>
        <View style={styles.hero}>
          <AppText variant="display" style={styles.center} accessibilityRole="header">
            {mode === 'signin' ? 'Welcome back' : 'Join School Vault'}
          </AppText>
          <AppText variant="body" color={color.textMuted} style={styles.center}>
            {mode === 'signin'
              ? `Sign in to use ${ACCOUNT_HOLDS} on this phone.`
              : `One free account for ${ACCOUNT_HOLDS}. We’ll email you a ${EMAIL_CODE_LENGTH}-digit code to confirm it.`}
          </AppText>
        </View>
      </Reveal>
      {!social.online ? <OfflineNote text="You're offline. Connect to sign in or create an account." /> : null}
      <Reveal index={1}>
        <KitCard style={styles.formCard}>
          <SegmentedPills
            stretch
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
          <TextField
            icon="mail"
            value={email}
            onChangeText={setEmail}
            placeholder="Email address"
            {...AUTOFILL_EMAIL}
            returnKeyType="next"
          />
          <TextField
            icon="lock"
            value={password}
            onChangeText={setPassword}
            placeholder={mode === 'signup' ? `Password (at least ${MIN_PASSWORD} characters)` : 'Password'}
            secureTextEntry
            {...(mode === 'signup' ? newPasswordAutofill(MIN_PASSWORD) : AUTOFILL_PASSWORD)}
            returnKeyType="go"
            onSubmitEditing={submit}
          />
          {error ? <ErrorNote message={error} /> : null}
          {notice ? <Notice text={notice} /> : null}
          <Button
            label={mode === 'signin' ? 'Sign in' : 'Create account'}
            iconRight="arrowRight"
            loading={busy}
            disabled={!email.trim() || !password || !social.online}
            onPress={submit}
          />
          {mode === 'signin' ? <Button label="Forgot password?" variant="ghost" onPress={forgot} /> : null}
        </KitCard>
      </Reveal>
      <Reveal index={2}>
        <AppText variant="caption" color={color.textFaint} style={styles.center}>
          Your study tools keep working without an account. Be kind and keep it about school: posts, comments and messages can be
          reported, and anything several students report is hidden.
        </AppText>
      </Reveal>
    </>
  );
}

function Notice({ text }: { text: string }) {
  const { color } = useTokens();
  const styles = useStyles();
  return (
    <View style={styles.notice} accessibilityLiveRegion="polite">
      <AppText variant="small" color={color.success}>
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
  const [busy, setBusy] = useState<'delete' | null>(null);
  const { signOut: askAndSignOut, busy: signingOut } = useSignOut();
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

  // Asks first, like Sign out in Settings, and clears the same things on this phone.
  const out = async () => {
    setError(null);
    const result = await askAndSignOut();
    if (result === 'signed_out') leave();
    else if (result !== 'cancelled') setError(result.error);
  };

  const remove = async () => {
    const ok = await confirmAction(
      'Delete your School Vault account?',
      "Your profile, posts, comments, messages, links and uploaded files are deleted for good, and your passes end. Codes you bought keep working, but you won't see them again, so copy any you haven't handed out. Records of your payments are kept for receipts and refunds. Your study data on this phone stays.",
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
            <AppText variant="title">
              {name}
            </AppText>
            <AppText variant="small">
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
                <AppText variant="bodyStrong">
                  {user.display_name || `@${user.username}`}
                </AppText>
                <AppText variant="small">
                  @{user.username}
                </AppText>
              </View>
              <GhostButton label="Unblock" onPress={() => unblockUser(user)} />
            </View>
          ))
        )}
      </Reveal>

      <Reveal index={3} style={styles.group}>
        <PrimaryButton label="Sign out" icon="logout" loading={signingOut} onPress={out} />
        <GhostButton label={busy === 'delete' ? 'Deleting…' : 'Delete School Vault account'} icon="trash" tone="danger" onPress={remove} />
      </Reveal>
    </>
  );
}

/** Back to where the student came from, or the feed when the account screen opened first. */
function leave() {
  if (router.canGoBack()) router.back();
  else router.replace('/feed');
}

const useStyles = createStyles((c, scheme) => ({
  flex: { flex: 1 },
  hero: { alignItems: 'center', gap: Spacing.sm, marginTop: Spacing.md, paddingHorizontal: Spacing.sm },
  center: { textAlign: 'center' },
  address: { flexShrink: 1 },
  formCard: { gap: Spacing.md, padding: Spacing.lg },
  form: { gap: Spacing.md },
  resendRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: Spacing.sm, minHeight: 44 },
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
    ...softShadow(scheme),
  },
}));
