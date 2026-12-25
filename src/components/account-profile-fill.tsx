/**
 * When a student signs in, fills the empty parts of the phone's profile (name, school,
 * department, level) from their campus profile, once per sign-in. An account that was already
 * signed in when the app opened is left alone, so clearing a field on this phone sticks.
 * See utils/accountProfile.ts for what is filled.
 */
import { useEffect, useRef } from 'react';

import { useStore } from '@/store/app-store';
import { useSocial } from '@/store/social-store';
import { profileFillFromAccount } from '@/utils/accountProfile';

export function AccountProfileFill() {
  const social = useSocial();
  const { data, ready, dispatch } = useStore();
  // The account signed in when the app opened (undefined until the saved sign-in is read).
  const known = useRef<string | null | undefined>(undefined);
  // An account signed in since then whose profile hasn't been looked at yet.
  const pending = useRef<string | null>(null);

  useEffect(() => {
    if (!social.ready) return;
    if (known.current === undefined) known.current = social.userId;
    else if (social.userId !== known.current) {
      known.current = social.userId;
      pending.current = social.userId;
    }
    const id = pending.current;
    if (!id || !ready) return;
    if (social.profile?.id === id) {
      pending.current = null;
      const patch = profileFillFromAccount(data.profile, social.profile);
      if (patch) dispatch({ type: 'profile', patch });
    } else if (social.profileChecked && !social.profile) {
      // No campus profile yet: making one starts from the phone's profile instead.
      pending.current = null;
    }
  }, [social.ready, social.userId, social.profile, social.profileChecked, ready, data.profile, dispatch]);

  return null;
}
