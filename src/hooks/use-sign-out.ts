/**
 * Signing out of the School Vault account, from Settings or the School Vault account screen: asks
 * first (saying what stays and what stops), then signs out on this phone with `signOut()` from
 * services/social/account.ts, which removes the session even offline.
 *
 *   const { signOut, busy } = useSignOut();
 *   const result = await signOut(); // 'signed_out' | 'cancelled' | { error }
 */
import { useCallback, useRef, useState } from 'react';

import { listOfflinePacks } from '@/services/applicant/offline';
import { useLiveSession } from '@/services/share/live';
import { signOut as signOutOnThisPhone } from '@/services/social/account';
import { toSocialError } from '@/services/social/client';
import { useSocial } from '@/store/social-store';
import { confirmAction } from '@/utils/confirm';
import { haptic } from '@/utils/haptics';
import { SIGN_OUT_TITLE, signOutMessage } from '@/utils/signOut';

export type SignOutResult = 'signed_out' | 'cancelled' | { error: string };

export function useSignOut() {
  const social = useSocial();
  const live = useLiveSession();
  const sharingLive = !!live && !!social.userId && live.userId === social.userId;
  const [busy, setBusy] = useState(false);
  // A second tap while the question is open (or the sign-out is running) does nothing.
  const running = useRef(false);

  const signOut = useCallback(async (): Promise<SignOutResult> => {
    if (running.current) return 'cancelled';
    running.current = true;
    try {
      const offlinePacks = (await listOfflinePacks(social.userId)).length;
      const ok = await confirmAction(SIGN_OUT_TITLE, signOutMessage({ sharingLive, online: social.online, offlinePacks }), 'Sign out', false);
      if (!ok) return 'cancelled';
      setBusy(true);
      await signOutOnThisPhone();
      haptic.success();
      return 'signed_out';
    } catch (e) {
      haptic.error();
      return { error: toSocialError(e).message };
    } finally {
      running.current = false;
      setBusy(false);
    }
  }, [sharingLive, social.online, social.userId]);

  return { signOut, busy };
}
