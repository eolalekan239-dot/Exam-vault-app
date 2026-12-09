/**
 * Campus accounts: email and password through Supabase Auth. New projects confirm email
 * addresses by default, so a new account may need its email confirmed before signing in.
 */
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
  if (/email not confirmed/i.test(message)) return new SocialError('invalid', 'Confirm your email first: open the link we sent you, then sign in.');
  if (/already registered|already exists/i.test(message)) return new SocialError('taken', 'There is already an account with that email. Sign in instead.');
  if (/password/i.test(message) && /weak|short|characters/i.test(message)) return new SocialError('invalid', 'Choose a stronger password (at least 8 characters, mixing letters and numbers).');
  if (/rate limit|too many/i.test(message)) return new SocialError('rate_limited', 'Too many tries. Wait a few minutes and try again.');
  // Supabase's built-in email only reaches the project's own team; students need custom SMTP.
  if (code === 'email_address_not_authorized' || /address not authori[sz]ed|error sending|smtp/i.test(message)) {
    return new SocialError('unknown', 'The email couldn’t be sent. Campus accounts aren’t fully set up yet, so try again later.');
  }
  return toSocialError(error, 'Signing in didn’t work. Try again.');
}

/** Creates an account. `confirm` is true when the student must confirm their email first. */
export async function signUp(email: string, password: string): Promise<{ confirm: boolean }> {
  check(email, password);
  const sb = requireSupabase();
  const { data, error } = await sb.auth.signUp({ email: email.trim().toLowerCase(), password }).catch((e: unknown) => ({ data: null, error: e }));
  if (error) throw authError(error);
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
  if (/expired|invalid|otp|token/i.test(message)) return new SocialError('invalid', 'That code is wrong or has expired. Ask for a new one.');
  return authError(error);
}

/** Confirms a new account with the code from the "Confirm signup" email, which signs the student in. */
export async function confirmSignUp(email: string, code: string): Promise<void> {
  const token = cleanCode(code);
  const sb = requireSupabase();
  const { error } = await sb.auth.verifyOtp({ email: email.trim().toLowerCase(), token, type: 'email' }).catch((e: unknown) => ({ error: e }));
  if (error) throw codeError(error);
}

/** Sends the "Confirm signup" email again. */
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

/** Signs out on this phone and forgets the campus data saved on it. */
export async function signOut(): Promise<void> {
  const sb = requireSupabase();
  await unregisterRemotePush();
  await sb.auth.signOut({ scope: 'local' }).catch(() => {});
  await clearSocialCache();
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
