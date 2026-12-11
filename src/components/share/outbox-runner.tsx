/**
 * Sends shares waiting in the outbox: when the phone comes back online, when the student signs
 * in, when the app comes back to the front, and every half minute while any are waiting. Draws
 * nothing.
 */
import { useEffect } from 'react';
import { AppState } from 'react-native';

import { flushOutbox, hasWaiting } from '@/services/share/outbox';
import { useSocial } from '@/store/social-store';

const RETRY_MS = 30_000;

export function ShareOutboxRunner() {
  const { configured, userId, online, server } = useSocial();
  const live = configured && !!userId && online && server !== 'not_ready';

  useEffect(() => {
    if (!live || !userId) return;
    void flushOutbox(userId);
    const timer = setInterval(() => {
      if (hasWaiting(userId)) void flushOutbox(userId);
    }, RETRY_MS);
    const listener = AppState.addEventListener('change', (state) => {
      if (state === 'active') void flushOutbox(userId);
    });
    return () => {
      clearInterval(timer);
      listener.remove();
    };
  }, [live, userId]);

  return null;
}
