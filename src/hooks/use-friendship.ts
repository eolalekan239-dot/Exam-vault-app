/**
 * Where the signed-in student stands with another student, and the friend actions that
 * change it: add, accept, decline, cancel a request and unfriend. Reloads when a request
 * arrives or is answered (the social store hears about it live).
 */
import { useEffect, useState } from 'react';

import { toSocialError } from '@/services/social/client';
import { fetchFriendStatus, removeFriend, requestFriend, respondToFriend } from '@/services/social/friends';
import type { FriendStatus } from '@/services/social/types';
import { useSocial } from '@/store/social-store';
import { haptic } from '@/utils/haptics';

/** 'unknown' while loading or offline; 'off' when the server doesn't have friends set up yet. */
export type FriendshipState = FriendStatus | 'unknown' | 'off';

export function useFriendship(other: string | null | undefined) {
  const social = useSocial();
  const me = social.userId;
  const { refreshUnread } = social;
  const [status, setStatus] = useState<FriendshipState>('unknown');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [check, setCheck] = useState(0);
  const version = social.friendsVersion;
  const usable = !!me && !!other && me !== other && social.online;

  useEffect(() => {
    if (!usable || !me || !other) return;
    let alive = true;
    fetchFriendStatus(me, other)
      .then((next) => {
        if (alive) setStatus(next);
      })
      .catch((e: unknown) => {
        if (alive) setStatus(toSocialError(e).kind === 'not_ready' ? 'off' : 'unknown');
      });
    return () => {
      alive = false;
    };
  }, [usable, me, other, version, check]);

  const act = async (run: () => Promise<FriendStatus>) => {
    if (!other || busy) return;
    setBusy(true);
    setError(null);
    try {
      const next = await run();
      haptic.success();
      setStatus(next);
      refreshUnread();
    } catch (e) {
      haptic.error();
      setError(toSocialError(e).message);
      // Something changed on the other side (a request withdrawn): show where things stand now.
      setCheck((n) => n + 1);
    } finally {
      setBusy(false);
    }
  };

  const remove = () =>
    act(async () => {
      await removeFriend(other!);
      return 'none';
    });

  return {
    status: usable ? status : ('unknown' as FriendshipState),
    busy,
    error,
    clearError: () => setError(null),
    add: () => act(() => requestFriend(other!)),
    accept: () => act(() => respondToFriend(other!, true)),
    decline: () => act(() => respondToFriend(other!, false)),
    /** Cancels a request the student sent, or unfriends. */
    remove,
  };
}
