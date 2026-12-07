import { useEffect, useState } from 'react';
import { AppState, Linking } from 'react-native';

import { notificationPermission, requestNotificationPermission, type PermissionState } from '@/services/notifications';

/**
 * Whether the app may show notifications, checked again whenever the student comes back to
 * the app (they may have changed it in the phone's settings).
 */
export function useNotificationPermission() {
  const [state, setState] = useState<PermissionState | null>(null);

  useEffect(() => {
    let current = true;
    const check = () =>
      notificationPermission().then((value) => {
        if (current) setState(value);
      });
    check();
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') check();
    });
    return () => {
      current = false;
      subscription.remove();
    };
  }, []);

  /** Asks the phone, or opens the app's settings when the student said no before. */
  const request = async () => {
    if (state === 'denied') {
      await Linking.openSettings().catch(() => {});
      return false;
    }
    const granted = await requestNotificationPermission();
    setState(granted ? 'granted' : await notificationPermission());
    return granted;
  };

  return {
    state,
    granted: state === 'granted',
    /** Worth asking for: the phone can show notifications but hasn't been allowed to. */
    askable: state === 'undetermined' || state === 'denied',
    request,
  };
}
