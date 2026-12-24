/**
 * Sends shares waiting in the outbox: when the phone comes back online, when the student signs
 * in, when the app comes back to the front, and every half minute while any are waiting. In
 * Study Mode this waits (the server would refuse them) and they go on a break or when it ends;
 * a live location shared then still goes at once, as it's sent straight from the share sheet.
 * Draws nothing.
 */
import { useEffect } from 'react';
import { AppState } from 'react-native';

import { flushOutbox, hasWaiting } from '@/services/share/outbox';
import { useStudyMode } from '@/services/studyMode';
import { useSocial } from '@/store/social-store';

const RETRY_MS = 30_000;

export function ShareOutboxRunner() {
  const { configured, userId, online, server } = useSocial();
  const { ready, locked } = useStudyMode();
  const live = configured && !!userId && online && server !== 'not_ready' && ready && !locked;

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
