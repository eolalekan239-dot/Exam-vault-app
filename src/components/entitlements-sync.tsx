/**
 * Keeps the student's passes and question packages in step with whoever is signed in: loads them
 * at sign-in, listens for new passes, checks again when the app comes back (after paying in the
 * browser, say), and locks that account's offline packs for good when it signs out.
 */
import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';

import { clearOtherAccounts, lockOfflinePacks } from '@/services/applicant/offline';
import { refreshMistakeCount, resetMistakeCount } from '@/services/applicant/mistake-count';
import { refreshPacks, setPacksUser } from '@/services/applicant/packs';
import { refreshEntitlements, setEntitlementsUser } from '@/services/entitlements';
import { clearPassToken } from '@/services/passToken';
import { forgetOldAlocKey } from '@/services/questionBank';
import { useSocial } from '@/store/social-store';

/** At most one check every half minute when the app comes back to the front. */
const FOREGROUND_GAP_MS = 30_000;

export function EntitlementsSync() {
  const { userId, ready } = useSocial();
  const previous = useRef<string | null>(null);

  useEffect(() => {
    // Earlier versions could keep a student's own ALOC key here; the app no longer uses one.
    void forgetOldAlocKey();
  }, []);

  useEffect(() => {
    if (!ready) return;
    setEntitlementsUser(userId);
    setPacksUser(userId);
    const before = previous.current;
    previous.current = userId;
    if (before && before !== userId) {
      // Signed out (or another account signed in): that account's packs and its pass copy go.
      void lockOfflinePacks(before);
      void clearPassToken(before);
      resetMistakeCount();
    }
    if (userId) {
      void clearOtherAccounts(userId);
      void refreshMistakeCount();
    }
  }, [ready, userId]);

  useEffect(() => {
    if (!userId) return;
    let last = Date.now();
    const subscription = AppState.addEventListener('change', (next) => {
      if (next !== 'active' || Date.now() - last < FOREGROUND_GAP_MS) return;
      last = Date.now();
      void refreshEntitlements();
      void refreshPacks();
    });
    return () => subscription.remove();
  }, [userId]);

  return null;
}
