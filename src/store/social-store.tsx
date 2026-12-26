/**
 * Campus social state that every screen shares: whether it's set up in this build, whether
 * the phone is online, who is signed in, their campus profile (also kept on the phone, so it
 * shows offline), how many in-app notifications are unread and how many private messages
 * from friends are waiting. Both counts stay live through Supabase Realtime and are checked
 * again whenever the app comes back to the front.
 */
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';

import { useOnline } from '@/hooks/use-online';
import { readCache, writeCache } from '@/services/social/cache';
import { checkServer, getSupabase, toSocialError, type ServerState } from '@/services/social/client';
import { SECRET_KEY_REFUSED, SOCIAL_CONFIGURED } from '@/services/social/config';
import { countUnread, subscribeToNotifications } from '@/services/social/notifications';
import { announceDirectMessage, countUnreadMessages, subscribeToDirectMessages, subscribeToFriendships } from '@/services/social/friends';
import { cachedMyProfile, fetchMyProfile } from '@/services/social/profiles';
import { registerForRemotePush } from '@/services/social/push';
import type { SocialProfile } from '@/services/social/types';
import { useStudyMode } from '@/services/studyMode';
import { SOCIAL_NOTIFICATION_KINDS } from '@/utils/studyMode';

type SocialContextValue = {
  /** Supabase settings are in this build. */
  configured: boolean;
  /**
   * Whether the server has campus social's tables yet: 'unknown' until it has been asked (or
   * while offline), 'not_ready' until the setup SQL has been run.
   */
  server: ServerState | 'unknown';
  /** Asks the server again (after "not_ready"). */
  recheckServer: () => void;
  /** A secret key was put in the app's settings and refused. */
  secretKeyRefused: boolean;
  online: boolean;
  /** The saved sign-in has been read; until then, don't show "signed out". */
  ready: boolean;
  userId: string | null;
  email: string | null;
  /** The student's campus profile: from the server, or the copy saved on the phone. */
  profile: SocialProfile | null;
  /** The server was asked for this student's profile (so a null profile means "not made yet"). */
  profileChecked: boolean;
  /**
   * Unread in-app notifications, for the bell's badge. In Study Mode only account and link
   * notices count: likes, comments, messages and friend requests wait until it ends.
   */
  unread: number;
  /** Goes up whenever the notifications change, so an open list can reload. */
  notificationsVersion: number;
  setProfile: (profile: SocialProfile | null) => void;
  setUnread: (count: number) => void;
  refreshUnread: () => void;
  /** Private messages from friends not read yet, for the chats badge. */
  unreadMessages: number;
  /** Goes up when a private message is sent or received, so an open chat list can reload. */
  messagesVersion: number;
  /** Goes up when a friend request arrives or is answered, so friend lists can reload. */
  friendsVersion: number;
  /** Counts unread private messages again (after a chat is read). */
  refreshMessages: () => void;
};

const SocialContext = createContext<SocialContextValue | null>(null);

export function SocialProvider({ children }: { children: ReactNode }) {
  const online = useOnline();
  const [ready, setReady] = useState(!SOCIAL_CONFIGURED);
  const [account, setAccount] = useState<{ userId: string; email: string | null } | null>(null);
  const [profile, setProfile] = useState<SocialProfile | null>(null);
  const [checkedFor, setCheckedFor] = useState<string | null>(null);
  const [unread, setUnread] = useState(0);
  const [notificationsVersion, setNotificationsVersion] = useState(0);
  const [unreadCheck, setUnreadCheck] = useState(0);
  const [unreadMessages, setUnreadMessages] = useState(0);
  const [messagesVersion, setMessagesVersion] = useState(0);
  const [friendsVersion, setFriendsVersion] = useState(0);
  const [messagesCheck, setMessagesCheck] = useState(0);
  const [directReady, setDirectReady] = useState(false);
  const [server, setServer] = useState<ServerState | 'unknown'>('unknown');
  const [serverCheck, setServerCheck] = useState(0);
  const userId = account?.userId ?? null;
  const serverReady = server === 'ready';
  const { locked: studying } = useStudyMode();

  // Is campus social set up on the server? Asked once per launch until it is.
  useEffect(() => {
    if (!SOCIAL_CONFIGURED || !online || serverReady) return;
    let alive = true;
    checkServer().then((state) => {
      if (alive && state) setServer(state);
    });
    return () => {
      alive = false;
    };
  }, [online, serverReady, serverCheck]);

  // The saved sign-in, and every change to it.
  useEffect(() => {
    const sb = getSupabase();
    if (!sb) return;
    let alive = true;
    cachedMyProfile().then((saved) => {
      if (alive && saved) setProfile((current) => current ?? saved);
    });
    readCache<number>('unread').then((saved) => {
      if (alive && saved && typeof saved.value === 'number') setUnread((current) => current || saved.value);
    });
    sb.auth
      .getSession()
      .then(({ data }) => {
        if (!alive) return;
        const user = data.session?.user;
        if (user) setAccount({ userId: user.id, email: user.email ?? null });
      })
      .catch(() => {})
      .finally(() => {
        if (alive) setReady(true);
      });
    const { data } = sb.auth.onAuthStateChange((event, session) => {
      // Supabase asks that no other Supabase call runs inside this callback; the effects below do the loading.
      const user = session?.user;
      setAccount((current) =>
        user ? (current?.userId === user.id && current.email === (user.email ?? null) ? current : { userId: user.id, email: user.email ?? null }) : event === 'SIGNED_OUT' ? null : current,
      );
      if (event === 'SIGNED_OUT') {
        setProfile(null);
        setCheckedFor(null);
        setUnread(0);
        setUnreadMessages(0);
        setDirectReady(false);
      }
      setReady(true);
    });
    return () => {
      alive = false;
      data.subscription.unsubscribe();
    };
  }, []);

  // The student's profile from the server (the saved copy stays when the phone is offline).
  useEffect(() => {
    if (!userId || !online) return;
    let alive = true;
    fetchMyProfile(userId)
      .then((fresh) => {
        if (!alive) return;
        setProfile(fresh);
        setCheckedFor(userId);
        setServer('ready');
      })
      .catch((error: unknown) => {
        if (alive && toSocialError(error).kind === 'not_ready') setServer('not_ready');
      });
    registerForRemotePush().catch(() => {});
    return () => {
      alive = false;
    };
  }, [userId, online, serverCheck]);

  // Unread notifications: counted now, live over Realtime, and again when the app comes back.
  useEffect(() => {
    if (!userId || !online) return;
    let alive = true;
    const count = () =>
      countUnread(studying ? SOCIAL_NOTIFICATION_KINDS : [])
        .then((n) => {
          if (!alive) return;
          setUnread(n);
          writeCache('unread', n);
        })
        .catch(() => {});
    count();
    const stop = subscribeToNotifications(userId, () => {
      count();
      setNotificationsVersion((v) => v + 1);
    });
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') count();
    });
    return () => {
      alive = false;
      stop();
      appState.remove();
    };
  }, [userId, online, unreadCheck, studying]);

  // Unread private messages: counted now, again on request and when the app comes back.
  useEffect(() => {
    if (!userId || !online) return;
    let alive = true;
    const count = () =>
      countUnreadMessages(userId)
        .then((n) => {
          if (!alive) return;
          setUnreadMessages(n);
          setDirectReady(true);
        })
        .catch(() => {});
    count();
    const appState = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      count();
      setFriendsVersion((v) => v + 1);
    });
    return () => {
      alive = false;
      appState.remove();
    };
  }, [userId, online, messagesCheck]);

  // Live private messages and friend requests. This starts only once the server has answered
  // the count above, so a server without the friends tables isn't asked again and again.
  useEffect(() => {
    if (!userId || !online || !directReady) return;
    const stopMessages = subscribeToDirectMessages(userId, (message) => {
      announceDirectMessage(message);
      setMessagesVersion((v) => v + 1);
      if (message.recipient_id === userId) setMessagesCheck((n) => n + 1);
    });
    const stopFriends = subscribeToFriendships(userId, () => setFriendsVersion((v) => v + 1));
    return () => {
      stopMessages();
      stopFriends();
    };
  }, [userId, online, directReady]);

  // Stable, so screens can call them from effects without running those again.
  const recheckServer = useCallback(() => setServerCheck((n) => n + 1), []);
  const saveUnread = useCallback((count: number) => {
    setUnread(count);
    writeCache('unread', count);
  }, []);
  const refreshUnread = useCallback(() => setUnreadCheck((n) => n + 1), []);
  const refreshMessages = useCallback(() => setMessagesCheck((n) => n + 1), []);

  // A saved profile from another account is never shown.
  const visibleProfile = profile && (!userId || profile.id === userId) ? profile : null;

  const value: SocialContextValue = {
    configured: SOCIAL_CONFIGURED,
    server,
    recheckServer,
    secretKeyRefused: SECRET_KEY_REFUSED,
    online,
    ready,
    userId,
    email: account?.email ?? null,
    profile: visibleProfile,
    profileChecked: !!userId && checkedFor === userId,
    unread: userId ? unread : 0,
    notificationsVersion,
    setProfile,
    setUnread: saveUnread,
    refreshUnread,
    unreadMessages: userId ? unreadMessages : 0,
    messagesVersion,
    friendsVersion,
    refreshMessages,
  };

  return <SocialContext.Provider value={value}>{children}</SocialContext.Provider>;
}

export function useSocial() {
  const social = useContext(SocialContext);
  if (!social) throw new Error('useSocial must be used inside SocialProvider');
  return social;
}
