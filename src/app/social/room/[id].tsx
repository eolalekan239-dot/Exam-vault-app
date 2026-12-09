import { useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, KeyboardAvoidingView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '@/components/icon';
import { PressableScale } from '@/components/pressable-scale';
import { Backdrop, Screen, StackHeader } from '@/components/screen';
import { ErrorNote, LinkCard, MenuSheet, OfflineNote, openProfile, ReportSheet, SocialGate, UserAvatar, when, type MenuItem } from '@/components/social';
import { AppText } from '@/components/text';
import { IconButton, TextField } from '@/components/ui';
import { MaxContentWidth, Radius, Spacing } from '@/constants/theme';
import { toSocialError } from '@/services/social/client';
import { block } from '@/services/social/moderation';
import { fetchAuthors } from '@/services/social/profiles';
import { deleteMessage, loadMessages, MESSAGE_PAGE, sendMessage, subscribeToRoom } from '@/services/social/rooms';
import type { AuthorSummary, ChatMessage, ReportTarget } from '@/services/social/types';
import { normalizeLink } from '@/services/social/validate';
import { useSocial } from '@/store/social-store';
import { createStyles, useColors } from '@/theme';
import { confirmAction } from '@/utils/confirm';
import { haptic } from '@/utils/haptics';

/** A live chat room. New messages arrive over Supabase Realtime; older ones load on scroll. */
export default function RoomScreen() {
  const { id, name } = useLocalSearchParams<{ id: string; name?: string }>();
  const social = useSocial();
  if (!social.configured || !social.userId || !social.profile) {
    return (
      <Screen header={<StackHeader title={name || 'Chat room'} ai={false} />}>
        <SocialGate>{null}</SocialGate>
      </Screen>
    );
  }
  return <RoomChat key={id} id={id} name={name || 'Chat room'} />;
}

function RoomChat({ id, name }: { id: string; name: string }) {
  const styles = useStyles();
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const social = useSocial();
  const me = social.userId!;
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'older'>('loading');
  const [hasOlder, setHasOlder] = useState(false);
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [link, setLink] = useState('');
  const [showLink, setShowLink] = useState(false);
  const [menu, setMenu] = useState<{ title: string; items: MenuItem[] } | null>(null);
  const [reporting, setReporting] = useState<{ kind: ReportTarget; id: string; label: string } | null>(null);
  const authors = useRef(new Map<string, AuthorSummary>());

  const remember = (list: ChatMessage[]) => {
    for (const m of list) if (m.author) authors.current.set(m.author.id, m.author);
  };

  useEffect(() => {
    let alive = true;
    loadMessages(id)
      .then((result) => {
        if (!alive) return;
        remember(result.messages);
        setMessages(result.messages);
        setOffline(result.offline);
        setHasOlder(!result.offline && result.messages.length === MESSAGE_PAGE);
      })
      .catch((e: unknown) => {
        if (alive) setError(toSocialError(e).message);
      })
      .finally(() => {
        if (alive) setStatus('ready');
      });
    const stop = subscribeToRoom(id, async (row) => {
      let author = authors.current.get(row.author_id) ?? null;
      if (!author) {
        author = (await fetchAuthors([row.author_id]).catch(() => []))[0] ?? null;
        if (author) authors.current.set(author.id, author);
      }
      if (!alive) return;
      const incoming: ChatMessage = { ...row, author };
      setMessages((list) => {
        if (list.some((m) => m.id === incoming.id)) return list;
        // Our own message, echoed back: it replaces the copy waiting on screen.
        const waiting = list.findIndex((m) => m.pending && m.author_id === incoming.author_id && m.body === incoming.body);
        if (waiting >= 0) return list.map((m, i) => (i === waiting ? incoming : m));
        return [...list, incoming];
      });
    });
    return () => {
      alive = false;
      stop();
    };
  }, [id]);

  const loadOlder = () => {
    const first = messages.find((m) => !m.pending);
    if (!first || !hasOlder || status !== 'ready') return;
    setStatus('older');
    loadMessages(id, first.created_at)
      .then((result) => {
        remember(result.messages);
        setMessages((list) => [...result.messages.filter((m) => !list.some((x) => x.id === m.id)), ...list]);
        setHasOlder(result.messages.length === MESSAGE_PAGE);
      })
      .catch((e: unknown) => setError(toSocialError(e).message))
      .finally(() => setStatus('ready'));
  };

  const typedLink = link.trim();
  const linkUrl = typedLink ? normalizeLink(typedLink) : null;
  const canSend = social.online && !!text.trim() && (!typedLink || !!linkUrl);

  const send = () => {
    if (!canSend) return;
    const body = text.trim();
    const tempId = `pending-${Date.now()}`;
    const mine = social.profile!;
    const pending: ChatMessage = {
      id: tempId,
      room_id: id,
      author_id: me,
      body,
      link_url: linkUrl,
      hidden: false,
      created_at: new Date().toISOString(),
      author: { id: me, username: mine.username, display_name: mine.display_name, avatar_url: mine.avatar_url, school_name: mine.school_name },
      pending: true,
    };
    setMessages((list) => [...list, pending]);
    setText('');
    setLink('');
    setShowLink(false);
    setError(null);
    const linkArg = linkUrl ?? undefined;
    sendMessage(id, body, linkArg)
      .then((saved) => {
        haptic.tap();
        setMessages((list) => {
          const without = list.filter((m) => m.id !== tempId);
          return without.some((m) => m.id === saved.id) ? without : [...without, saved];
        });
      })
      .catch((e: unknown) => {
        haptic.error();
        setMessages((list) => list.filter((m) => m.id !== tempId));
        setText(body);
        setError(toSocialError(e).message);
      });
  };

  const messageMenu = (message: ChatMessage) => {
    if (message.pending) return;
    const username = message.author?.username ?? 'student';
    const items: MenuItem[] =
      message.author_id === me
        ? [
            {
              label: 'Delete message',
              icon: 'trash',
              tone: 'danger',
              onPress: async () => {
                try {
                  await deleteMessage(message.id);
                  setMessages((list) => list.filter((m) => m.id !== message.id));
                } catch (e) {
                  setError(toSocialError(e).message);
                }
              },
            },
          ]
        : [
            { label: `Open @${username}'s profile`, icon: 'person', onPress: () => openProfile(message.author_id) },
            { label: 'Report message', icon: 'flag', onPress: () => setReporting({ kind: 'message', id: message.id, label: 'message' }) },
            {
              label: `Block @${username}`,
              icon: 'lock',
              tone: 'danger',
              onPress: async () => {
                if (!(await confirmAction(`Block @${username}?`, "You won't see each other's messages, posts or comments. They aren't told.", 'Block'))) return;
                try {
                  await block(message.author_id);
                  setMessages((list) => list.filter((m) => m.author_id !== message.author_id));
                } catch (e) {
                  setError(toSocialError(e).message);
                }
              },
            },
          ];
    setMenu({ title: 'Message', items });
  };

  // Newest at the bottom: the list is drawn upside down, so it starts at the latest message.
  const newestFirst = [...messages].reverse();

  return (
    <Backdrop>
      <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={-insets.bottom} style={styles.flex}>
        <View style={[styles.flex, { paddingTop: insets.top }]}>
          <StackHeader title={name} subtitle={offline ? 'Offline · saved messages' : 'Live chat'} ai={false} />
          {offline ? (
            <View style={styles.banner}>
              <OfflineNote text="You're offline. New messages appear when you're back online." />
            </View>
          ) : null}
          {status === 'loading' ? (
            <View style={styles.center}>
              <ActivityIndicator color={colors.electric} />
            </View>
          ) : (
            <FlatList
              data={newestFirst}
              inverted
              keyExtractor={(m) => m.id}
              renderItem={({ item, index }) => {
                const older = newestFirst[index + 1];
                return <MessageRow message={item} mine={item.author_id === me} showName={!older || older.author_id !== item.author_id} onMore={() => messageMenu(item)} />;
              }}
              onEndReached={loadOlder}
              onEndReachedThreshold={0.3}
              contentContainerStyle={styles.listContent}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="interactive"
              ListFooterComponent={
                status === 'older' ? (
                  <ActivityIndicator color={colors.textMuted} style={styles.older} />
                ) : !hasOlder && messages.length ? (
                  <AppText variant="small" style={styles.startNote}>
                    Start of the conversation
                  </AppText>
                ) : undefined
              }
              ListEmptyComponent={
                <View style={styles.empty}>
                  <Icon name="people" size={28} color={colors.textMuted} />
                  <AppText variant="small" style={styles.centerText}>
                    No messages yet. Say hello!
                  </AppText>
                </View>
              }
            />
          )}

          <View style={[styles.composer, { paddingBottom: Math.max(insets.bottom, Spacing.sm) }]}>
            {error ? <ErrorNote message={error} /> : null}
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
                  style={styles.flex}
                />
                {typedLink && !linkUrl ? (
                  <AppText variant="small" color={colors.danger}>
                    Not a web link
                  </AppText>
                ) : null}
              </View>
            ) : null}
            <View style={styles.inputRow}>
              <IconButton icon={showLink ? 'close' : 'link'} label={showLink ? 'Remove link' : 'Add a link'} onPress={() => setShowLink((v) => !v)} size={42} />
              <TextField value={text} onChangeText={setText} placeholder="Message" multiline maxLength={1000} style={styles.flex} inputStyle={styles.input} />
              <IconButton icon="send" label="Send message" onPress={send} disabled={!canSend} color={colors.accent} size={42} />
            </View>
          </View>
        </View>
      </KeyboardAvoidingView>
      <MenuSheet visible={!!menu} title={menu?.title ?? ''} items={menu?.items ?? []} onClose={() => setMenu(null)} />
      <ReportSheet target={reporting} onClose={() => setReporting(null)} />
    </Backdrop>
  );
}

function MessageRow({ message, mine, showName, onMore }: { message: ChatMessage; mine: boolean; showName: boolean; onMore: () => void }) {
  const styles = useStyles();
  const colors = useColors();
  const name = message.author?.display_name || (message.author ? `@${message.author.username}` : 'Student');
  return (
    <View style={[styles.row, mine && styles.rowMine]}>
      {!mine ? (
        showName ? (
          <UserAvatar url={message.author?.avatar_url} name={name} size={30} onPress={() => openProfile(message.author_id)} />
        ) : (
          <View style={styles.avatarSpace} />
        )
      ) : null}
      {/* The message is one button (long press for more), and its link card another beside
          it, not inside it: screen readers then read the message itself and can open the link. */}
      <View style={[styles.bubble, mine ? styles.bubbleMine : styles.bubbleTheirs]}>
        <PressableScale
          onLongPress={onMore}
          delayLongPress={300}
          accessibilityLabel={`${mine ? 'You' : name}: ${message.body}`}
          accessibilityHint="Long press for more"
          style={styles.bubbleText}>
          {showName && !mine ? (
            <AppText variant="smallStrong" color={colors.electric} numberOfLines={1}>
              {name}
            </AppText>
          ) : null}
          <AppText variant="body" selectable>
            {message.body}
          </AppText>
        </PressableScale>
        {message.link_url ? <LinkCard url={message.link_url} /> : null}
        <AppText variant="small" style={styles.time}>
          {message.pending ? 'Sending…' : when(message.created_at)}
        </AppText>
      </View>
    </View>
  );
}

const useStyles = createStyles((c) => ({
  flex: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  centerText: { textAlign: 'center' },
  banner: { paddingHorizontal: Spacing.lg, paddingBottom: Spacing.sm },
  listContent: { paddingHorizontal: Spacing.lg, paddingVertical: Spacing.md, gap: Spacing.sm, width: '100%', maxWidth: MaxContentWidth, alignSelf: 'center' },
  older: { marginVertical: Spacing.md },
  startNote: { textAlign: 'center', marginVertical: Spacing.md },
  // The list is upside down, so its empty state is flipped back.
  empty: { alignItems: 'center', gap: Spacing.sm, paddingVertical: Spacing.xl, transform: [{ scaleY: -1 }] },
  row: { flexDirection: 'row', alignItems: 'flex-end', gap: Spacing.sm, maxWidth: '86%' },
  rowMine: { alignSelf: 'flex-end' },
  avatarSpace: { width: 30 },
  bubble: { gap: 4, paddingHorizontal: Spacing.md, paddingVertical: Spacing.sm, borderRadius: Radius.lg, flexShrink: 1 },
  bubbleText: { gap: 4 },
  bubbleTheirs: { backgroundColor: c.surface, borderWidth: 1, borderColor: c.border, borderBottomLeftRadius: 6 },
  bubbleMine: { backgroundColor: c.accentSoft, borderWidth: 1, borderColor: c.border, borderBottomRightRadius: 6 },
  time: { alignSelf: 'flex-end', fontSize: 11 },
  composer: {
    gap: Spacing.sm,
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.sm,
    borderTopWidth: 1,
    borderTopColor: c.border,
    backgroundColor: c.background,
  },
  linkRow: { gap: 4 },
  inputRow: { flexDirection: 'row', alignItems: 'flex-end', gap: Spacing.sm },
  input: { maxHeight: 120 },
}));
