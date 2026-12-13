import { useEffect, useState } from 'react';

import { isAppAdmin } from '@/services/schoolPhotoReview';
import { useSocial } from '@/store/social-store';

/** Whether the signed-in account is a School Vault admin: false while unknown, offline or signed out. */
export function useIsAppAdmin() {
  const { userId, online, ready } = useSocial();
  const [adminFor, setAdminFor] = useState<string | null>(null);
  useEffect(() => {
    if (!userId || !online || !ready) return;
    let alive = true;
    isAppAdmin()
      .then((yes) => alive && setAdminFor(yes ? userId : null))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [userId, online, ready]);
  return !!userId && adminFor === userId;
}
