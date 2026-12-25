/**
 * School Vault accounts: email and password through Supabase Auth. Email addresses are confirmed,
 * and passwords reset, with a short code that Supabase emails and the student types in the
 * app: the "Confirm signup" and "Reset password" email templates show {{ .Token }}, never a
 * link (a link would open a browser, and can't open Expo Go). See docs/social-setup.md.
 */
import { forgetPendingCheckouts } from '@/services/pendingCheckout';
import { stopLiveFor } from '@/services/share/live';
import { clearSocialCache } from '@/services/social/cache';
import { requireSupabase, run, SocialError, toSocialError } from '@/services/social/client';
import { STORAGE_BUCKET } from '@/services/social/config';
import { unregisterRemotePush } from '@/services/social/push';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function check(email: string, password: string) {
  if (!EMAIL.test(email.trim())) throw new SocialError('invalid', 'Enter a valid email address.');
  if (password.length < 8) throw new SocialError('invalid', 'Use a password of at least 8 characters.');
}

function authError(error: unknown): SocialError {
  const message = String((error as { message?: string })?.message ?? '');
  const code = String((error as { code?: string })?.code ?? '');
  if (/invalid login credentials/i.test(message)) return new SocialError('invalid', 'That email and password don’t match an account.');
  if (code === 'email_not_confirmed' || /email not confirmed/i.test(message)) {
    return new SocialError('unconfirmed', 'Confirm your email first: enter the code we emailed you.');
  }
  if (/already registered|already exists/i.test(message)) return new SocialError('taken', 'There is already an account with that email. Sign in instead.');
  if (/password/i.test(message) && /weak|short|characters/i.test(message)) return new SocialError('invalid', 'Choose a stronger password (at least 8 characters, mixing letters and numbers).');
  // "For security purposes, you can only request this after 42 seconds."
  const wait = /after (\d+) seconds?/i.exec(message);
  if (wait) {
    const seconds = Number(wait[1]);
    return new SocialError('rate_limited', `Wait ${seconds} second${seconds === 1 ? '' : 's'}, then ask for a new code.`, seconds);
  }
  if (code === 'over_email_send_rate_limit' || /email rate limit/i.test(message)) {
    return new SocialError('rate_limited', 'Too many emails were sent just now. Wait a while, then ask for a new code.');
  }
  if (/rate limit|too many/i.test(message)) return new SocialError('rate_limited', 'Too many tries. Wait a few minutes and try again.');
  // Supabase's built-in email only reaches the project's own team; students need custom SMTP.
  if (code === 'email_address_not_authorized' || /address not authori[sz]ed|error sending|smtp/i.test(message)) {
    return new SocialError('unknown', 'The email couldn’t be sent. School Vault accounts aren’t fully set up yet, so try again later.');
  }
  return toSocialError(error, 'Signing in didn’t work. Try again.');
}

/**
 * Creates an account. `confirm` is true when the student must confirm their email first, with
 * the code from the "Confirm signup" email.
 */
export async function signUp(email: string, password: string): Promise<{ confirm: boolean }> {
  check(email, password);
  const sb = requireSupabase();
  const { data, error } = await sb.auth.signUp({ email: email.trim().toLowerCase(), password }).catch((e: unknown) => ({ data: null, error: e }));
  if (error) throw authError(error);
  // With email confirmation on, Supabase answers a sign-up for an address that already has a
  // confirmed account with a stand-in user that has no identities, and sends no email.
  if (data?.user && !data.session && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
    throw new SocialError('taken', 'There is already an account with that email. Sign in, or use “Forgot password?”.');
  }
  return { confirm: !data?.session };
}

export async function signIn(email: string, password: string): Promise<void> {
  if (!EMAIL.test(email.trim())) throw new SocialError('invalid', 'Enter a valid email address.');
  if (!password) throw new SocialError('invalid', 'Enter your password.');
  const sb = requireSupabase();
  const { error } = await sb.auth.signInWithPassword({ email: email.trim().toLowerCase(), password }).catch((e: unknown) => ({ error: e }));
  if (error) throw authError(error);
}

/**
 * Emails a password reset code. The project's "Reset password" email template has to show
 * {{ .Token }} (see docs/social-setup.md): the code is typed in the app, because a reset link
 * can't open Expo Go.
 */
export async function sendPasswordReset(email: string): Promise<void> {
  if (!EMAIL.test(email.trim())) throw new SocialError('invalid', 'Enter the email address of your account.');
  const sb = requireSupabase();
  const { error } = await sb.auth.resetPasswordForEmail(email.trim().toLowerCase()).catch((e: unknown) => ({ error: e }));
  if (error) throw authError(error);
}

const CODE = /^\d{6,10}$/;

function cleanCode(code: string) {
  const token = code.replace(/\s+/g, '');
  if (!CODE.test(token)) throw new SocialError('invalid', 'Enter the code from the email: 6 or more digits.');
  return token;
}

function codeError(error: unknown): SocialError {
  const message = String((error as { message?: string })?.message ?? '');
  const code = String((error as { code?: string })?.code ?? '');
  if (code === 'otp_expired' || /expired|invalid|otp|token/i.test(message)) {
    return new SocialError('invalid', 'That code is wrong or has expired. Check the newest email, or tap Resend code.');
  }
  return authError(error);
}

/** Confirms a new account with the code from the "Confirm signup" email, which signs the student in. */
export async function confirmSignUp(email: string, code: string): Promise<void> {
  const token = cleanCode(code);
  const sb = requireSupabase();
  const { error } = await sb.auth.verifyOtp({ email: email.trim().toLowerCase(), token, type: 'signup' }).catch((e: unknown) => ({ error: e }));
  if (error) throw codeError(error);
}

/** Sends the "Confirm signup" email again, with a new code (the old one stops working). */
export async function resendConfirmation(email: string): Promise<void> {
  const sb = requireSupabase();
  const { error } = await sb.auth.resend({ type: 'signup', email: email.trim().toLowerCase() }).catch((e: unknown) => ({ error: e }));
  if (error) throw authError(error);
}

/** Checks the code from the "Reset password" email. It signs the student in, so a new password can be set. */
export async function verifyResetCode(email: string, code: string): Promise<void> {
  const token = cleanCode(code);
  const sb = requireSupabase();
  const { error } = await sb.auth.verifyOtp({ email: email.trim().toLowerCase(), token, type: 'recovery' }).catch((e: unknown) => ({ error: e }));
  if (error) throw codeError(error);
}

/** Sets a new password for the signed-in student. */
export async function setNewPassword(password: string): Promise<void> {
  if (password.length < 8) throw new SocialError('invalid', 'Use a password of at least 8 characters.');
  const sb = requireSupabase();
  const { error } = await sb.auth.updateUser({ password }).catch((e: unknown) => ({ error: e }));
  if (!error) return;
  const message = String((error as { message?: string })?.message ?? '');
  if (/different from the old|same/i.test(message)) throw new SocialError('invalid', 'That is your current password. Choose a different one.');
  throw authError(error);
}

/**
 * Longest wait for the server while signing out: once for the steps before the session goes (they
 * share it, as a slow connection slows them all alike), and once for removing the session.
 */
export const SIGN_OUT_SERVER_WAIT_MS = 8000;

/** `task`'s result, or undefined when it fails or takes longer than `ms`. */
function within<T>(task: () => Promise<T>, ms: number): Promise<T | undefined> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(undefined), ms);
    task().then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(undefined);
      },
    );
  });
}

/**
 * Signs out on this phone: the one School Vault account behind packages, codes, admin tools and
 * Campus Social. In order:
 *   1. While still signed in (the server only listens to the account itself): a live location
 *      share this account runs from this phone stops, and this phone stops getting its pushes.
 *      Offline, the stop waits until the account signs in here again, and the share still ends
 *      when its time is up.
 *   2. The session is removed from the phone, even offline (`scope: 'local'` removes it before
 *      it tells the server). Other phones signed in to the account stay signed in.
 *   3. What the phone kept for the account goes: the campus cache, and a payment or order still
 *      being checked (Paystack's confirmation still adds what was bought on the server). Passes,
 *      packages and offline packs are reset by EntitlementsSync when the account changes.
 * Study data on the phone stays (notes, timetable, courses, CGPA, saved portal logins, AI chats);
 * Reset app data in Settings removes most of it. Shares still waiting to send stay with the
 * account and go when it signs in here again.
 *
 * A connection that stalls (no answer, no error) can hold up step 2 while an expired session is
 * being refreshed: after the wait, the student is asked to try again, and the session goes by
 * itself once the connection answers.
 */
export async function signOut(): Promise<void> {
  const sb = requireSupabase();
  const deadline = Date.now() + SIGN_OUT_SERVER_WAIT_MS;
  const left = () => Math.max(0, deadline - Date.now());
  const session = await within(() => sb.auth.getSession().then(({ data }) => data.session), left());
  const userId = session?.user.id;
  if (userId) await within(() => stopLiveFor(userId), left());
  await within(() => unregisterRemotePush(), left());
  await within(() => sb.auth.signOut({ scope: 'local' }), SIGN_OUT_SERVER_WAIT_MS);
  // Gone from the phone? With no session this needs no network; a session still here may be
  // waiting on a refresh that the stalled connection holds up.
  const stillSignedIn = await within(() => sb.auth.getSession().then(({ data }) => !!data.session), 1000);
  await Promise.all([clearSocialCache(), forgetPendingCheckouts()]);
  if (stillSignedIn !== false) throw new SocialError('offline', 'Your connection is too slow to finish signing out. Try again in a moment.');
}

/**
 * Deletes the account: first the student's files in Storage (SQL may not remove those),
 * then the account itself, which removes their profile, posts, comments and messages.
 */
export async function deleteAccount(userId: string): Promise<void> {
  const sb = requireSupabase();
  const bucket = sb.storage.from(STORAGE_BUCKET);
  const { data: files } = await bucket.list(userId, { limit: 1000 });
  if (files?.length) await bucket.remove(files.map((f) => `${userId}/${f.name}`));
  await run(sb.rpc('delete_my_account'), 'Your account could not be deleted. Try again.');
  await sb.auth.signOut({ scope: 'local' }).catch(() => {});
  await clearSocialCache();
}
