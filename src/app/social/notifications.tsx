import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { openChat } from '@/components/friends';
import { Icon, type IconName } from '@/components/icon';
import { Reveal } from '@/components/motion';
import { PressableScale } from '@/components/pressable-scale';
import { Screen, StackHeader } from '@/components/screen';
import { ErrorNote, OfflineNote, openPost, openProfile, SocialGate, UserAvatar, when } from '@/components/social';
import { AppText } from '@/components/text';
import { EmptyState, GhostButton, IconButton, ListRow, SectionHeader } from '@/components/ui';
import { Radius, Spacing } from '@/constants/theme';
import { toSocialError } from '@/services/social/client';
import { clearNotifications, loadNotifications, markAllRead, markRead, notificationText } from '@/services/social/notifications';
import { useStudyMode } from '@/services/studyMode';
import type { AppNotification, NotificationKind } from '@/services/social/types';
import { useSocial } from '@/store/social-store';
import { createStyles, useColors } from '@/theme';
import { confirmAction } from '@/utils/confirm';
import { PageSkeleton } from '@/ui/skeleton';
import { StatusBanner } from '@/ui/status-banner';
import { isSocialNotificationKind } from '@/utils/studyMode';
import { moduleAccent, softShadow, space } from '@/theme/tokens';

/** The small icon on each alert's avatar, and its colour. */
const KIND_ICON: Record<NotificationKind, { icon: IconName; tint: 'notification' | 'electric' | 'accent' }> = {
  like: { icon: 'heartFill', tint: 'notification' },
  comment: { icon: 'quote', tint: 'electric' },
  reply: { icon: 'quote', tint: 'electric' },
  system: { icon: 'bell', tint: 'electric' },
  friend_request: { icon: 'personAdd', tint: 'accent' },
  friend_accept: { icon: 'personCheck', tint: 'accent' },
  message: { icon: 'chat', tint: 'accent' },
  link_hidden: { icon: 'eyeOff', tint: 'electric' },
  link_kept: { icon: 'checkCircle', tint: 'accent' },
  link_removed: { icon: 'trash', tint: 'notification' },
  link_review: { icon: 'shieldCheck', tint: 'electric' },
};

/**
 * In-app notifications: likes, comments, replies, friend requests and messages, live over Supabase
 * Realtime. In Study Mode only account and link notices show; the campus social ones are kept
 * and show again when it ends or during a break.
 */
export default function NotificationsScreen() {
  const social = useSocial();
  const study = useStudyMode();
  return (
    <Screen
      header={
        <StackHeader
          title="Notifications"
          ai={false}
          right={
            social.unread > 0 && social.online && !study.locked ? (
              <IconButton
                icon="check"
                label="Mark all as read"
                onPress={() => {
                  markAllRead().catch(() => {});
                  social.setUnread(0);
                }}
                size={38}
              />
            ) : undefined
          }
        />
      }>
      <SocialGate needProfile={false} intro="Sign in to get notified when students like, comment on or reply to your posts, add you as a friend or message you.">
        <NotificationList />
      </SocialGate>
      <Reveal index={6}>
        <SectionHeader title="Also" />
      </Reveal>
      <Reveal index={7} style={{ gap: Spacing.md }}>
        <ListRow accent={moduleAccent.feed} icon="calendar" title="Reminder settings" subtitle="Class reminders, reading alarms, study time and school news alerts" onPress={() => router.push('/notifications')} />
        <ListRow accent={moduleAccent.feed} icon="feed" title="Campus feed" subtitle="Posts from your school and every school" onPress={() => router.navigate({ pathname: '/feed', params: { tab: 'campus' } })} />
      </Reveal>
    </Screen>
  );
}

function NotificationList() {
  const styles = useStyles();
  const colors = useColors();
  const social = useSocial();
  const { locked } = useStudyMode();
  const [items, setItems] = useState<AppNotification[] | null>(null);
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  // Reloads when a notification arrives (the provider listens to Realtime) or on request.
  const version = social.notificationsVersion;
  useEffect(() => {
    let alive = true;
    loadNotifications()
      .then((result) => {
        if (!alive) return;
        setItems(result.items);
        setOffline(result.offline);
        setError(null);
      })
      .catch((e: unknown) => {
        if (alive) setError(toSocialError(e).message);
      });
    return () => {
      alive = false;
    };
  }, [version, reload]);

  const open = (item: AppNotification) => {
    if (!item.read_at) {
      setItems((list) => list?.map((n) => (n.id === item.id ? { ...n, read_at: new Date().toISOString() } : n)) ?? null);
      social.setUnread(Math.max(0, social.unread - 1));
      markRead(item.id).catch(() => {});
    }
    if (item.post_id) openPost(item.post_id);
    else if (item.actor_id && item.type === 'message') openChat(item.actor ?? { id: item.actor_id });
    else if (item.type === 'friend_request') router.push({ pathname: '/social/friends', params: { tab: 'requests' } });
    else if (item.actor_id && item.type === 'friend_accept') openProfile(item.actor_id);
    else if (item.type === 'link_review') router.push('/admin/link-review');
    else if (item.type === 'link_hidden' || item.type === 'link_kept' || item.type === 'link_removed') {
      router.push({ pathname: '/social/links', params: { view: 'mine' } });
    }
  };

  const clear = async () => {
    if (!(await confirmAction('Clear all notifications?', 'They are removed from every phone you use.', 'Clear'))) return;
    try {
      await clearNotifications();
      setItems([]);
      social.setUnread(0);
    } catch (e) {
      setError(toSocialError(e).message);
    }
  };

  if (!items && !error) return <PageSkeleton label="Loading notifications…" />;

  // In Study Mode the campus social ones wait (they aren't deleted or marked read).
  const shown = locked ? (items?.filter((item) => !isSocialNotificationKind(item.type)) ?? null) : items;
  const waiting = locked && items ? items.length - (shown?.length ?? 0) : 0;

  return (
    <>
      {offline ? <OfflineNote /> : null}
      {error ? <ErrorNote message={error} onRetry={() => setReload((n) => n + 1)} /> : null}
      {locked ? (
        <StatusBanner
          accent={moduleAccent.focus}
          icon="target"
          label="Study Mode is on"
          detail={
            waiting
              ? `${waiting} ${waiting === 1 ? 'notification' : 'notifications'} about likes, comments, messages or friend requests ${waiting === 1 ? 'is' : 'are'} kept for later. They show when Study Mode ends or during a break.`
              : 'Notifications about likes, comments, messages and friend requests are kept for later. Account notices still show here.'
          }
          onPress={() => router.push('/study-mode')}
        />
      ) : null}
      {shown && shown.length === 0 && !locked ? (
        <EmptyState
          icon="bell"
          title="Nothing yet"
          body="When students like, comment on or reply to your posts, add you as a friend or message you, it shows up here and on the bell."
        />
      ) : null}
      {shown?.map((item, i) => {
        const unread = !item.read_at;
        const name = item.actor?.display_name || item.actor?.username || 'SchoolVault';
        const kind = KIND_ICON[item.type] ?? KIND_ICON.system;
        return (
          <Reveal key={item.id} index={Math.min(i, 8)}>
            <PressableScale highlight onPress={() => open(item)} accessibilityLabel={notificationText(item)} style={[styles.row, unread && styles.rowUnread]}>
              <View>
                <UserAvatar url={item.actor?.avatar_url} name={name} size={42} />
                <View style={styles.kind}>
                  <Icon name={kind.icon} size={11} color={colors[kind.tint]} />
                </View>
              </View>
              <View style={styles.flex}>
                <AppText variant={unread ? 'bodyStrong' : 'body'}>
                  {notificationText(item)}
                </AppText>
                {item.body ? (
                  <AppText variant="small" numberOfLines={2}>
                    “{item.body}”
                  </AppText>
                ) : null}
                <AppText variant="small">{when(item.created_at)}</AppText>
              </View>
              {unread ? <View style={styles.dot} accessibilityLabel="Unread" /> : null}
            </PressableScale>
          </Reveal>
        );
      })}
      {items && items.length > 0 && !locked ? <GhostButton label="Clear all" icon="trash" onPress={clear} /> : null}
    </>
  );
}

const useStyles = createStyles((c, scheme) => ({
  flex: { flex: 1, gap: space.xxs },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    padding: Spacing.md,
    borderRadius: Radius.lg,
    backgroundColor: c.surface,
    ...softShadow(scheme),
  },
  rowUnread: { backgroundColor: c.surfaceRaised },
  kind: {
    position: 'absolute',
    right: -2,
    bottom: -2,
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.surface,
    borderWidth: 2,
    borderColor: c.surface,
  },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: c.notification },
}));
