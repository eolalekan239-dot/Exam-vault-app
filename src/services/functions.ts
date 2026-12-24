/**
 * Calling SchoolVault's Edge Functions (question-bank, paystack-init, redeem-access-code) as the
 * signed-in student. Every call carries an x-sv-client header naming the app, which the server only
 * records: what a student may do is decided there from their sign-in and what their account holds.
 */
import { FunctionsFetchError, FunctionsHttpError, FunctionsRelayError } from '@supabase/supabase-js';
import Constants from 'expo-constants';
import { Platform } from 'react-native';

import { requireSupabase, SocialError, toSocialError } from '@/services/social/client';
import { STORE_BUILD } from '@/utils/storeBuild';

/** "app/1.4.0 android", "store/1.4.0 ios" or "web/1.4.0 web": for the server's records only. */
export function clientTag() {
  const version = Constants.expoConfig?.version ?? '0';
  const channel = STORE_BUILD ? 'store' : Platform.OS === 'web' ? 'web' : 'app';
  return `${channel}/${version} ${Platform.OS}`;
}

export type FunctionReply = Record<string, unknown>;

/** What a student reads while a function isn't on the server yet. */
export const FUNCTION_NOT_READY = 'This is being updated on SchoolVault’s side. Try again in a few minutes.';

/**
 * Calls an Edge Function and returns its status and JSON body, whatever the status: refusals come
 * back as a body with a reason, for the screen to explain. Throws a SocialError when the student
 * is signed out, offline, or the function isn't deployed.
 */
export async function callFunction(name: string, body: Record<string, unknown>, options: { timeoutMs?: number } = {}): Promise<{ status: number; body: FunctionReply }> {
  const sb = requireSupabase();
  const { data: session } = await sb.auth.getSession();
  if (!session.session) throw new SocialError('signed_out', 'Sign in first.');
  let result: Awaited<ReturnType<typeof sb.functions.invoke>>;
  try {
    result = await sb.functions.invoke(name, { body, headers: { 'x-sv-client': clientTag() }, timeout: options.timeoutMs ?? 60_000 });
  } catch (error) {
    throw toSocialError(error);
  }
  const { data, error } = result;
  if (!error) return { status: 200, body: data && typeof data === 'object' ? (data as FunctionReply) : {} };
  if (error instanceof FunctionsHttpError) {
    const res = error.context as Response;
    let parsed: FunctionReply = {};
    try {
      const value: unknown = await res.json();
      if (value && typeof value === 'object') parsed = value as FunctionReply;
    } catch {
      // No JSON body.
    }
    if (res.status === 401) throw new SocialError('signed_out', 'Your sign-in expired. Sign in again.');
    // Supabase's own "Requested function was not found": the function isn't deployed yet.
    if (res.status === 404 && parsed.reason === undefined && parsed.error === undefined) throw new SocialError('not_ready', FUNCTION_NOT_READY);
    return { status: res.status, body: parsed };
  }
  if (error instanceof FunctionsFetchError || error instanceof FunctionsRelayError) {
    throw new SocialError('offline', "You're offline or the connection is weak. Try again when you're back online.");
  }
  throw toSocialError(error);
}

/** The message in a function's reply, or the fallback. */
export function replyMessage(body: FunctionReply, fallback: string) {
  const said = typeof body.message === 'string' ? body.message : typeof body.error === 'string' ? body.error : '';
  return said ? said.slice(0, 240) : fallback;
}
