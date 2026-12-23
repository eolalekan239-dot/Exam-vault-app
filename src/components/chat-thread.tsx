/**
 * A chat's messages, newest at the bottom: a centred time over each group, blue bubbles on
 * the right for the student's own and dark ones on the left for everyone else, with the
 * sender's face at the end of their run. Rooms also show the sender's name at the start of a
 * run. Older messages load when the student scrolls up. Used by rooms and private chats.
 */
import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import { FlatList, Keyboard, Platform, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { Icon, type IconName } from '@/components/icon';
import { ShareCard } from '@/components/share/share-card';
import { LinkCard } from '@/components/social';
import { AppText } from '@/components/text';
import type { ShareTarget } from '@/services/share/api';
import { autoBody, previewOf, shareOfRow, type SharePreview } from '@/services/share/model';
import type { OutboxJob } from '@/services/share/outbox';
import { pendingFor, removeShare, retryShare } from '@/services/share/outbox';
import { useTokens } from '@/theme';
import { moduleAccent, size, space, type AccentName } from '@/theme/tokens';
import { Avatar } from '@/ui/avatar';
import { StatusPill } from '@/ui/badges';
import { ChatBubble, ChatTimestamp } from '@/ui/chat';
import { Skeleton } from '@/ui/skeleton';
import { chatGap, chatStamp } from '@/utils/time';

export type ThreadMessage = {
  id: string;
  body: string;
  link_url: string | null;
  created_at: string;
  mine: boolean;
  authorId: string;
  authorName: string;
  authorAvatar?: string | null;
  /** Sent from this phone and not confirmed yet. */
  pending?: boolean;
  /** Couldn't be sent: long press to try again. */
  failed?: boolean;
  /** A shared place, timetable, task list or PDF: drawn as a card under the message. */
  share?: SharePreview | null;
  /** A share that stopped sending: why, with Try again and Remove. */
  shareProblem?: string;
  /** Badges drawn above the message: in Suggestions & App Reports, its type and the part of the app. */
  badges?: { label: string; icon: IconName; accent: AccentName }[];
  /** A card of the room's own under the message, in place of its link (a map request to open on the campus map). */
  card?: ReactNode;
  onRetryShare?: () => void;
  onRemoveShare?: () => void;
};

export { shareOfRow };

/** Shares waiting in the outbox for this chat, as the student's own messages ("Sending…", or stopped). */
export function outboxThread(jobs: OutboxJob[], me: string, target: ShareTarget, myName: string, myAvatar?: string | null): ThreadMessage[] {
  return pendingFor(jobs, me, target).map(({ job, delivery }) => {
    const preview = previewOf(job.share);
    return {
      id: delivery.messageId,
      body: job.caption || autoBody(preview),
      link_url: null,
      created_at: job.createdAt,
      mine: true,
      authorId: me,
      authorName: myName,
      authorAvatar: myAvatar,
      pending: !job.error,
      share: preview,
      shareProblem: job.error,
      onRetryShare: () => retryShare(job.id),
      onRemoveShare: () => removeShare(job.id),
    };
  });
}

/** Messages and waiting shares together, oldest first, each once. */
export function withOutbox(messages: ThreadMessage[], waiting: ThreadMessage[]): ThreadMessage[] {
  if (!waiting.length) return messages;
  const have = new Set(messages.map((m) => m.id));
  return [...messages, ...waiting.filter((w) => !have.has(w.id))].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
}

const AVATAR = 28;

export function ChatThread({
  messages,
  loading,
  loadingOlder,
  hasOlder,
  onLoadOlder,
  onMessageMenu,
  onOpenProfile,
  showNames,
  empty,
  header,
  style,
}: {
  /** Oldest first. */
  messages: ThreadMessage[];
  loading?: boolean;
  loadingOlder?: boolean;
  hasOlder?: boolean;
  onLoadOlder?: () => void;
  onMessageMenu?: (message: ThreadMessage) => void;
  onOpenProfile?: (authorId: string) => void;
  /** Rooms: the sender's name over the first bubble of each run. */
  showNames?: boolean;
  /** Shown when there are no messages yet. */
  empty?: ReactNode;
  /** Shown above the first message (a pinned topic, a "start of the chat" note). */
  header?: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const { accents } = useTokens();
  const CHAT = accents[moduleAccent.chat];
  // The list is drawn upside down, so it opens at the newest message and grows upwards.
  const newestFirst = useMemo(() => [...messages].reverse(), [messages]);
  const list = useRef<FlatList<ThreadMessage>>(null);

  useEffect(() => {
    // The keyboard makes the list shorter: show the newest message, right above the box being typed in.
    const sub = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', () => {
      list.current?.scrollToOffset({ offset: 0, animated: true });
    });
    return () => sub.remove();
  }, []);

  if (loading) {
    return (
      <View style={[styles.flex, styles.skeletons]} accessibilityLabel="Loading messages" accessible>
        {[0.62, 0.4, 0.7, 0.5, 0.36].map((width, i) => (
          <View key={i} style={[styles.skeletonLine, i % 2 === 1 && styles.skeletonMine]}>
            {i % 2 === 0 ? <Skeleton width={AVATAR} height={AVATAR} round={AVATAR / 2} /> : null}
            <Skeleton width={`${width * 100}%`} height={40} round={20} />
          </View>
        ))}
      </View>
    );
  }

  return (
    <FlatList
      ref={list}
      data={newestFirst}
      inverted
      keyExtractor={(m) => m.id}
      style={[styles.flex, style]}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="interactive"
      onEndReached={hasOlder ? onLoadOlder : undefined}
      onEndReachedThreshold={0.3}
      renderItem={({ item, index }) => {
        const older = newestFirst[index + 1];
        const newer = newestFirst[index - 1];
        const at = Date.parse(item.created_at);
        const stamp = !older || chatGap(Date.parse(older.created_at), at);
        const runStart = stamp || older?.authorId !== item.authorId;
        const runEnd = !newer || newer.authorId !== item.authorId || chatGap(at, Date.parse(newer.created_at));
        const who = item.mine ? 'You' : item.authorName;
        return (
          <View style={runEnd ? styles.runEnd : undefined}>
            {stamp ? <ChatTimestamp label={chatStamp(at)} /> : null}
            {showNames && !item.mine && runStart ? (
              <AppText variant="caption" color={CHAT.fg} style={styles.name}>
                {item.authorName}
              </AppText>
            ) : null}
            {item.badges?.length ? (
              <View style={[styles.tag, item.mine && styles.tagMine]}>
                {item.badges.map((badge) => (
                  <StatusPill key={badge.label} label={badge.label} icon={badge.icon} accent={badge.accent} />
                ))}
              </View>
            ) : null}
            <ChatBubble
              // A share's own card says what it is: the automatic "Shared a place: …" text isn't repeated.
              text={item.share && item.body === autoBody(item.share) ? undefined : item.body}
              mine={item.mine}
              pending={item.share ? false : item.pending}
              failed={item.failed}
              avatar={
                !item.mine && runEnd ? (
                  <Avatar name={item.authorName} url={item.authorAvatar} size={AVATAR} onPress={onOpenProfile ? () => onOpenProfile(item.authorId) : undefined} />
                ) : undefined
              }
              onLongPress={onMessageMenu && !item.pending ? () => onMessageMenu(item) : undefined}
              accessibilityLabel={`${who}: ${item.body}`}
              footer={
                item.share ? (
                  <ShareCard
                    preview={item.share}
                    mine={item.mine}
                    sending={item.pending && !item.shareProblem}
                    problem={item.shareProblem}
                    onRetry={item.onRetryShare}
                    onRemove={item.onRemoveShare}
                    onLongPress={onMessageMenu && !item.pending ? () => onMessageMenu(item) : undefined}
                    style={styles.share}
                  />
                ) : item.card ? (
                  item.card
                ) : item.link_url ? (
                  <LinkCard url={item.link_url} accent={moduleAccent.chat} />
                ) : undefined
              }
            />
          </View>
        );
      }}
      ListFooterComponent={
        loadingOlder ? (
          <View style={styles.older}>
            <Skeleton width={120} height={12} round={6} />
          </View>
        ) : !hasOlder && messages.length && header ? (
          <View>{header}</View>
        ) : undefined
      }
      ListEmptyComponent={<View style={styles.empty}>{empty ?? <DefaultEmpty />}</View>}
    />
  );
}

function DefaultEmpty() {
  const { color } = useTokens();
  return (
    <>
      <Icon name="chat" size={28} color={color.textMuted} />
      <AppText variant="label" color={color.textMuted} style={styles.center}>
        No messages yet. Say hello!
      </AppText>
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { paddingHorizontal: space.gutter, paddingVertical: space.md, width: '100%', maxWidth: size.maxContent, alignSelf: 'center' },
  runEnd: { marginBottom: space.sm },
  share: { width: 280, maxWidth: '100%', marginTop: space.xs },
  name: { marginLeft: AVATAR + space.sm, marginTop: space.xs },
  tag: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs, marginLeft: AVATAR + space.sm, marginTop: space.xxs, marginBottom: space.xxs, justifyContent: 'flex-start' },
  tagMine: { marginLeft: 0, justifyContent: 'flex-end' },
  older: { alignItems: 'center', paddingVertical: space.md },
  // The list is drawn upside down, and React Native turns its empty state back the right way up
  // by itself: on Android by turning it both ways, on iPhone and the web only vertically. Turning
  // it here as well left it mirrored on Android ("!olleh yaS").
  empty: { alignItems: 'center', gap: space.sm, paddingVertical: space.xxl },
  center: { textAlign: 'center' },
  skeletons: { paddingHorizontal: space.gutter, paddingVertical: space.lg, gap: space.md, justifyContent: 'flex-end' },
  skeletonLine: { flexDirection: 'row', alignItems: 'flex-end', gap: space.sm },
  skeletonMine: { justifyContent: 'flex-end' },
});
