/**
 * Remote push for campus activity (likes, comments, replies). Optional and off by default.
 *
 * In-app notifications (the bell, its unread badge and the Notifications view) don't need this:
 * they come from the notifications table over Supabase Realtime and work in Expo Go.
 *
 * Remote push also needs:
 *   - a development or store build, because Expo Go on Android can't receive remote pushes;
 *   - EXPO_PUBLIC_REMOTE_PUSH=on;
 *   - something on the server that sends the pushes, for example a Supabase Edge Function or
 *     database webhook on new notifications rows that calls Expo's push service with the
 *     tokens saved in push_tokens.
 * Until all three are in place these functions do nothing, so Expo Go is never blocked.
 * https://docs.expo.dev/push-notifications/push-notifications-setup/
 */
import Constants, { ExecutionEnvironment } from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

import { getSupabase } from '@/services/social/client';
import { REMOTE_PUSH_ON } from '@/services/social/config';

let registeredToken: string | null = null;

/** True only in a development or store build on a real phone, with remote push switched on. */
export function remotePushAvailable() {
  return (
    REMOTE_PUSH_ON &&
    (Platform.OS === 'ios' || Platform.OS === 'android') &&
    Device.isDevice &&
    Constants.executionEnvironment !== ExecutionEnvironment.StoreClient
  );
}

export type PushRegistration = 'registered' | 'off' | 'no_permission' | 'failed';

/**
 * Saves this phone's push token for the signed-in student. It never asks for permission
 * itself: the student turns notifications on in Settings first.
 */
export async function registerForRemotePush(): Promise<PushRegistration> {
  if (!remotePushAvailable()) return 'off';
  const sb = getSupabase();
  if (!sb) return 'off';
  try {
    const permission = await Notifications.getPermissionsAsync();
    if (!permission.granted) return 'no_permission';
    const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
    const token = (await Notifications.getExpoPushTokenAsync(projectId ? { projectId } : undefined)).data;
    const { error } = await sb.from('push_tokens').insert({ token, platform: Platform.OS });
    // 23505: this phone is already registered.
    if (error && error.code !== '23505') return 'failed';
    registeredToken = token;
    return 'registered';
  } catch {
    return 'failed';
  }
}

/** Forgets this phone's token before signing out, so the next student doesn't get the pushes. */
export async function unregisterRemotePush(): Promise<void> {
  const sb = getSupabase();
  if (!sb || !registeredToken) return;
  try {
    await sb.from('push_tokens').delete().eq('token', registeredToken);
  } catch {
    // The token is deleted with the account, or replaced on the next sign-in.
  }
  registeredToken = null;
}
