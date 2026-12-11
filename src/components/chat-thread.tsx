/**
 * A chat's messages, newest at the bottom: a centred time over each group, blue bubbles on
 * the right for the student's own and dark ones on the left for everyone else, with the
 * sender's face at the end of their run. Rooms also show the sender's name at the start of a
 * run. Older messages load when the student scrolls up. Used by rooms and private chats.
 */
import { useMemo, type ReactNode } from 'react';
import { FlatList, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { Icon } from '@/components/icon';
import { LinkCard } from '@/components/social';
import { AppText } from '@/components/text';
import { accents, color, moduleAccent, size, space } from '@/theme/tokens';
import { Avatar } from '@/ui/avatar';
import { ChatBubble, ChatTimestamp } from '@/ui/chat';
import { Skeleton } from '@/ui/skeleton';
import { chatGap, chatStamp } from '@/utils/time';

/** Chat, study rooms and friends are sky. */
const CHAT = accents[moduleAccent.chat];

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
};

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
  // The list is drawn upside down, so it opens at the newest message and grows upwards.
  const newestFirst = useMemo(() => [...messages].reverse(), [messages]);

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
              <AppText variant="caption" color={CHAT.fg} numberOfLines={1} style={styles.name}>
                {item.authorName}
              </AppText>
            ) : null}
            <ChatBubble
              text={item.body}
              mine={item.mine}
              pending={item.pending}
              failed={item.failed}
              avatar={
                !item.mine && runEnd ? (
                  <Avatar name={item.authorName} url={item.authorAvatar} size={AVATAR} onPress={onOpenProfile ? () => onOpenProfile(item.authorId) : undefined} />
                ) : undefined
              }
              onLongPress={onMessageMenu && !item.pending ? () => onMessageMenu(item) : undefined}
              accessibilityLabel={`${who}: ${item.body}`}
              footer={item.link_url ? <LinkCard url={item.link_url} accent={moduleAccent.chat} /> : undefined}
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
  name: { marginLeft: AVATAR + space.sm, marginTop: space.xs },
  older: { alignItems: 'center', paddingVertical: space.md },
  // The list is upside down, so its empty state is turned back.
  empty: { alignItems: 'center', gap: space.sm, paddingVertical: space.xxl, transform: [{ scaleY: -1 }] },
  center: { textAlign: 'center' },
  skeletons: { paddingHorizontal: space.gutter, paddingVertical: space.lg, gap: space.md, justifyContent: 'flex-end' },
  skeletonLine: { flexDirection: 'row', alignItems: 'flex-end', gap: space.sm },
  skeletonMine: { justifyContent: 'flex-end' },
});
