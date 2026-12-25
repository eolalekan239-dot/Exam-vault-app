/**
 * The question asked before signing out (Settings and the School Vault account screen), kept apart
 * from the hook so it can be checked on its own.
 */
import { STORE_BUILD } from '@/utils/storeBuild';

export const SIGN_OUT_TITLE = 'Sign out of School Vault?';

/**
 * What the sign-out question says: what stays on the account, what stays on the phone, and what
 * stops or goes (a live location share; offline packs, which are deleted so no other account on
 * the phone can open them).
 */
export function signOutMessage({
  sharingLive,
  online,
  offlinePacks = 0,
  storeBuild = STORE_BUILD,
}: {
  sharingLive: boolean;
  online: boolean;
  offlinePacks?: number;
  storeBuild?: boolean;
}): string {
  const parts = [
    storeBuild
      ? 'Your packages and campus profile stay on your account. Sign in again to use them.'
      : 'Your packages, codes and campus profile stay on your account. Sign in again to use them.',
    'Your notes, timetable, courses and saved portal logins stay on this phone.',
  ];
  if (offlinePacks === 1) parts.push('The offline pack saved on this phone is deleted. Save it again after you sign back in.');
  else if (offlinePacks > 1) parts.push(`The ${offlinePacks} offline packs saved on this phone are deleted. Save them again after you sign back in.`);
  if (sharingLive) {
    parts.push(online ? 'Sharing your live location stops.' : "You're offline, so your live location can't be stopped now. It stops when its time is up.");
  }
  return parts.join(' ');
}
