import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ChatThread, shareOfRow, withOutbox, type ThreadMessage } from '@/components/chat-thread';
import { FriendActions } from '@/components/friends';
import { Icon } from '@/components/icon';
import { Backdrop, Screen, StackHeader } from '@/components/screen';
import { AttachSheet } from '@/components/share/attach-sheet';
import { useChatShares } from '@/components/share/use-chat-shares';
import { ErrorNote, LinkRuleNote, MenuSheet, OfflineNote, openProfile, ReportSheet, SocialGate, whenAgo, type MenuItem } from '@/components/social';
import { AppText } from '@/components/text';
import { TextField } from '@/components/ui';
import { useFriendship } from '@/hooks/use-friendship';
import { useKeyboardInset } from '@/hooks/use-keyboard-inset';
import { toSocialError } from '@/services/social/client';
import {
  checkDirectMessage,
  deleteDirectMessage,
  DIRECT_MAX,
  DIRECT_PAGE,
  friendName,
  loadDirectMessages,
  markConversationRead,
  onDirectMessage,
  sendDirectMessage,
} from '@/services/social/friends';
import { block } from '@/services/social/moderation';
import { fetchProfile } from '@/services/social/profiles';
import type { AuthorSummary, DirectMessage, ReportTarget } from '@/services/social/types';
import { contentLinkRule, normalizeLink } from '@/services/social/validate';
import { useSocial } from '@/store/social-store';
import { createStyles, useTokens } from '@/theme';
import { moduleAccent, size, space } from '@/theme/tokens';
import { Avatar } from '@/ui/avatar';
import { IconButton } from '@/ui/button';
import { Composer } from '@/ui/chat';
import { PressableScale } from '@/ui/pressable-scale';
import { confirmAction } from '@/utils/confirm';
import { haptic } from '@/utils/haptics';

/** A private chat between two friends: only the two of them can read it. */
export default function PrivateChatScreen() {
  const { id, name } = useLocalSearchParams<{ id: string; name?: string }>();
  const social = useSocial();
  if (!social.configured || !social.userId || !social.profile) {
    return (
      <Screen header={<StackHeader title={name || 'Private chat'} ai={false} />}>
        <SocialGate intro="Sign in to chat privately with your friends.">{null}</SocialGate>
      </Screen>
    );
  }
  return <PrivateChat key={id} friendId={id} initialName={name} />;
}

type Message = DirectMessage & { failed?: boolean };

function PrivateChat({ friendId, initialName }: { friendId: string; initialName?: string }) {
  const { color } = useTokens();
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const keyboardView = useRef<ComponentRef<typeof View>>(null);
  const keyboard = useKeyboardInset(keyboardView);
  const social = useSocial();
  const me = social.userId!;
  const { refreshMessages, refreshUnread } = social;
  const [friend, setFriend] = useState<AuthorSummary | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [hasOlder, setHasOlder] = useState(false);
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [link, setLink] = useState('');
  const [showLink, setShowLink] = useState(false);
  const [menu, setMenu] = useState<{ title: string; items: MenuItem[] } | null>(null);
  const [reporting, setReporting] = useState<{ kind: ReportTarget; id: string; label: string } | null>(null);
  const [attaching, setAttaching] = useState(false);
  const friendship = useFriendship(friendId);

  const person: AuthorSummary = friend ?? { id: friendId, username: '', display_name: initialName ?? '', avatar_url: null, school_name: null };
  const name = friend ? friendName(friend) : initialName || 'Student';
  const firstName = name.replace(/^@/, '').split(/\s+/)[0] || name;
  const target = useMemo(() => ({ kind: 'friend' as const, id: friendId, name }), [friendId, name]);

  // Shares sent to this friend: waiting ones show as "Sending…"; a delivered one joins the chat at once.
  const waiting = useChatShares(target, { id: me, name: 'You' }, (row) =>
    setMessages((list) => (list.some((m) => m.id === row.id) ? list : [...list, { ...row, sender_id: me, recipient_id: friendId, link_url: null, read_at: null }])),
  );

  // Marks the friend's messages as read, then counts what's still unread for the badges.
  const markSeen = useCallback(() => {
    markConversationRead(friendId)
      .then(() => {
        refreshMessages();
        refreshUnread();
      })
      .catch(() => {});
  }, [friendId, refreshMessages, refreshUnread]);

  useEffect(() => {
    let alive = true;
    fetchProfile(friendId)
      .then(({ profile }) => {
        if (alive && profile) {
          setFriend({ id: profile.id, username: profile.username, display_name: profile.display_name, avatar_url: profile.avatar_url, school_name: profile.school_name });
        }
      })
      .catch(() => {});
    loadDirectMessages(me, friendId)
      .then((result) => {
        if (!alive) return;
        // Anything that arrived while loading (live, or a share just delivered) stays.
        setMessages((list) => [...result.messages, ...list.filter((m) => !result.messages.some((r) => r.id === m.id))]);
        setOffline(result.offline);
        setHasOlder(!result.offline && result.messages.length === DIRECT_PAGE);
      })
      .catch((e: unknown) => {
        if (alive) setError(toSocialError(e).message);
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [me, friendId]);

  useEffect(() => {
    if (social.online) markSeen();
  }, [markSeen, social.online]);

  // New messages in this chat, live (the social store keeps the connection).
  useEffect(
    () =>
      onDirectMessage((incoming) => {
        const here = (incoming.sender_id === friendId && incoming.recipient_id === me) || (incoming.sender_id === me && incoming.recipient_id === friendId);
        if (!here) return;
        setMessages((list) => {
          if (list.some((m) => m.id === incoming.id)) return list;
          // Our own message, echoed back: it replaces the copy waiting on screen.
          const waiting = list.findIndex((m) => m.pending && m.sender_id === incoming.sender_id && m.body === incoming.body);
          if (waiting >= 0) return list.map((m, i) => (i === waiting ? incoming : m));
          return [...list, incoming];
        });
        if (incoming.sender_id === friendId) markSeen();
      }),
    [me, friendId, markSeen],
  );

  const loadOlder = () => {
    const first = messages.find((m) => !m.pending && !m.failed);
    if (!first || !hasOlder || loadingOlder) return;
    setLoadingOlder(true);
    loadDirectMessages(me, friendId, first.created_at)
      .then((result) => {
        setMessages((list) => [...result.messages.filter((m) => !list.some((x) => x.id === m.id)), ...list]);
        setHasOlder(result.messages.length === DIRECT_PAGE);
      })
      .catch((e: unknown) => setError(toSocialError(e).message))
      .finally(() => setLoadingOlder(false));
  };

  const deliver = (message: Message) => {
    sendDirectMessage(friendId, message.body, message.link_url ?? undefined)
      .then((saved) => {
        haptic.tap();
        setMessages((list) => {
          const without = list.filter((m) => m.id !== message.id);
          return without.some((m) => m.id === saved.id) ? without : [...without, saved];
        });
      })
      .catch((e: unknown) => {
        haptic.error();
        setMessages((list) => list.map((m) => (m.id === message.id ? { ...m, pending: false, failed: true } : m)));
        setError(toSocialError(e).message);
      });
  };

  const typedLink = link.trim();
  const linkUrl = typedLink ? normalizeLink(typedLink) : null;
  // Only payment, checkout and shortened links are stopped: account numbers, prices, phone
  // numbers, pickup spots and map links all send.
  const linkRule = contentLinkRule(showLink ? linkUrl : null, text);

  const send = () => {
    if (linkRule) return;
    let checked: { text: string; linkUrl: string | null };
    try {
      checked = checkDirectMessage(text, showLink ? link : undefined);
    } catch (e) {
      setError(toSocialError(e).message);
      return;
    }
    const message: Message = {
      id: `pending-${Date.now()}`,
      sender_id: me,
      recipient_id: friendId,
      body: checked.text,
      link_url: checked.linkUrl,
      read_at: null,
      created_at: new Date().toISOString(),
      pending: true,
    };
    setMessages((list) => [...list, message]);
    setText('');
    setLink('');
    setShowLink(false);
    setError(null);
    deliver(message);
  };

  const reportAndBlock = (): MenuItem[] => [
    { label: `Report ${name}`, icon: 'flag', onPress: () => setReporting({ kind: 'profile', id: friendId, label: name }) },
    {
      label: `Block ${name}`,
      icon: 'lock',
      tone: 'danger',
      onPress: async () => {
        if (!(await confirmAction(`Block ${name}?`, "This ends your friendship and hides this chat for both of you. They aren't told.", 'Block'))) return;
        try {
          await block(friendId);
          haptic.success();
          router.back();
        } catch (e) {
          setError(toSocialError(e).message);
        }
      },
    },
  ];

  const messageMenu = (item: ThreadMessage) => {
    const message = messages.find((m) => m.id === item.id);
    if (!message) return;
    if (message.failed) {
      setMenu({
        title: 'Not sent',
        items: [
          {
            label: 'Send again',
            icon: 'retry',
            onPress: () => {
              const again = { ...message, failed: false, pending: true };
              setMessages((list) => list.map((m) => (m.id === message.id ? again : m)));
              setError(null);
              deliver(again);
            },
          },
          { label: 'Remove', icon: 'trash', tone: 'danger', onPress: () => setMessages((list) => list.filter((m) => m.id !== message.id)) },
        ],
      });
      return;
    }
    if (message.sender_id === me) {
      setMenu({
        title: 'Your message',
        items: [
          {
            label: 'Delete for both of you',
            icon: 'trash',
            tone: 'danger',
            onPress: async () => {
              try {
                await deleteDirectMessage(message.id);
                setMessages((list) => list.filter((m) => m.id !== message.id));
              } catch (e) {
                setError(toSocialError(e).message);
              }
            },
          },
        ],
      });
      return;
    }
    setMenu({ title: name, items: [{ label: 'View profile', icon: 'person', onPress: () => openProfile(friendId) }, ...reportAndBlock()] });
  };

  const headerMenu = () => setMenu({ title: name, items: [{ label: 'View profile', icon: 'person', onPress: () => openProfile(friendId) }, ...reportAndBlock()] });

  const thread: ThreadMessage[] = useMemo(
    () =>
      messages.map((m) => ({
        id: m.id,
        body: m.body,
        link_url: m.link_url,
        created_at: m.created_at,
        mine: m.sender_id === me,
        authorId: m.sender_id,
        authorName: m.sender_id === me ? 'You' : name,
        authorAvatar: m.sender_id === me ? null : friend?.avatar_url,
        pending: m.pending,
        failed: m.failed,
        share: shareOfRow(m),
      })),
    [messages, me, name, friend?.avatar_url],
  );
  const shown = withOutbox(thread, waiting);

  const last = messages.findLast((m) => !m.pending && !m.failed);
  // Friends can write; anyone else sees why not and the friend button that changes it.
  const canWrite = friendship.status === 'friends' || friendship.status === 'unknown';

  return (
    <Backdrop>
      {/* Padded by exactly as much as the keyboard covers, so the composer sits right on top of it. */}
      <View ref={keyboardView} onLayout={keyboard.onLayout} style={[styles.flex, { paddingBottom: keyboard.inset }]}>
        <View style={[styles.flex, { paddingTop: insets.top }]}>
          <View style={styles.header}>
            <IconButton icon="back" label="Back" variant="ghost" onPress={() => (router.canGoBack() ? router.back() : router.replace('/social/friends'))} />
            <PressableScale scaleTo={0.98} onPress={() => openProfile(friendId)} accessibilityLabel={`${name}'s profile`} style={styles.who}>
              <Avatar name={name} url={friend?.avatar_url} size={38} />
              <View style={styles.whoText}>
                <View style={styles.privacy}>
                  <Icon name="lock" size={12} color={color.textMuted} />
                  <AppText variant="caption" color={color.textMuted} numberOfLines={1}>
                    Private{last ? ` · ${whenAgo(last.created_at)}` : ''}
                  </AppText>
                </View>
                <AppText variant="headline" numberOfLines={1}>
                  {name}
                </AppText>
              </View>
            </PressableScale>
            <IconButton icon="more" label="More" variant="ghost" onPress={headerMenu} />
          </View>

          {offline ? (
            <View style={styles.banner}>
              <OfflineNote text="You're offline. New messages appear when you're back online." />
            </View>
          ) : null}

          <ChatThread
            messages={shown}
            loading={loading}
            loadingOlder={loadingOlder}
            hasOlder={hasOlder}
            onLoadOlder={loadOlder}
            onMessageMenu={messageMenu}
            onOpenProfile={() => openProfile(friendId)}
            empty={
              <>
                <Avatar name={name} url={friend?.avatar_url} size={64} />
                <AppText variant="headline">{name}</AppText>
                <AppText variant="caption" color={color.textMuted} style={styles.center}>
                  {canWrite ? `Say hello to ${firstName}. Only the two of you can read this chat.` : 'Only friends can message each other.'}
                </AppText>
              </>
            }
          />

          <View style={[styles.composer, { paddingBottom: keyboard.open ? space.sm : Math.max(insets.bottom, space.sm) }]}>
            {error ? <ErrorNote message={error} /> : null}
            {friendship.error ? <ErrorNote message={friendship.error} /> : null}
            {canWrite ? (
              <>
                <LinkRuleNote rule={linkRule} place="chat" />
                {showLink ? (
                  <View style={styles.linkRow}>
                    <TextField
                      icon="link"
                      value={link}
                      onChangeText={setLink}
                      placeholder="Paste a link (YouTube, Drive, a website)"
                      autoCapitalize="none"
                      autoCorrect={false}
                      keyboardType="url"
                    />
                    {typedLink && !linkUrl ? (
                      <AppText variant="caption" color={color.danger}>
                        Not a web link
                      </AppText>
                    ) : null}
                  </View>
                ) : null}
                <Composer
                  value={text}
                  onChangeText={setText}
                  onSend={send}
                  onLink={() => setShowLink((v) => !v)}
                  linkActive={showLink}
                  onAttach={() => setAttaching(true)}
                  placeholder={`Message ${firstName}`}
                  disabled={!social.online}
                  sendDisabled={!!linkRule}
                  // Shares made offline wait in the outbox and send when the phone is back online.
                  attachDisabled={false}
                  maxLength={DIRECT_MAX}
                />
              </>
            ) : (
              <View style={styles.locked}>
                <AppText variant="caption" color={color.textMuted} style={styles.center}>
                  {friendship.status === 'none' ? `You and ${firstName} aren't friends, so you can't send messages here.` : null}
                </AppText>
                <FriendActions person={person} friendship={friendship} />
              </View>
            )}
          </View>
        </View>
      </View>
      <MenuSheet visible={!!menu} title={menu?.title ?? ''} items={menu?.items ?? []} onClose={() => setMenu(null)} accent={moduleAccent.chat} />
      <ReportSheet target={reporting} onClose={() => setReporting(null)} />
      <AttachSheet visible={attaching} onClose={() => setAttaching(false)} to={target} />
    </Backdrop>
  );
}

const useStyles = createStyles((_c, _scheme, { color }) => ({
  flex: { flex: 1 },
  center: { textAlign: 'center' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    paddingHorizontal: space.sm,
    paddingVertical: space.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: color.border,
  },
  who: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: size.touch },
  whoText: { flex: 1, gap: space.xxs },
  privacy: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  banner: { paddingHorizontal: space.gutter, paddingTop: space.sm },
  composer: {
    gap: space.sm,
    paddingHorizontal: space.gutter,
    paddingTop: space.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: color.border,
    backgroundColor: color.surface,
  },
  linkRow: { gap: space.xs },
  locked: { gap: space.sm, paddingVertical: space.xs },
}));
