/**
 * Friends building blocks: a person row for chat, friend and request lists, a grouped list
 * that holds them, and the friend buttons on a student's profile (Add friend, Accept or
 * Decline, Message and Unfriend).
 */
import { router } from 'expo-router';
import { Children, Fragment, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import { AppText } from '@/components/text';
import type { useFriendship } from '@/hooks/use-friendship';
import { friendName } from '@/services/social/friends';
import type { AuthorSummary } from '@/services/social/types';
import { createStyles, useTokens } from '@/theme';
import { moduleAccent, radius, space, type as t } from '@/theme/tokens';
import { Avatar } from '@/ui/avatar';
import { Button } from '@/ui/button';
import { PressableScale } from '@/ui/pressable-scale';
import { confirmAction } from '@/utils/confirm';

export function openChat(person: Pick<AuthorSummary, 'id'> & Partial<AuthorSummary>) {
  router.push({ pathname: '/social/chat/[id]', params: { id: person.id, name: friendName(person) } });
}

/** Rows on one card, with hairlines between them. */
export function GroupedList({ children }: { children: ReactNode }) {
  const styles = useStyles();
  const rows = Children.toArray(children).filter(Boolean);
  if (!rows.length) return null;
  return (
    <View style={styles.group}>
      {rows.map((row, i) => (
        <Fragment key={i}>
          {i > 0 ? <View style={styles.divider} /> : null}
          {row}
        </Fragment>
      ))}
    </View>
  );
}

/**
 * A student in a list: face, name and a second line, with actions on the right. `unread`
 * makes the name bold and shows a count; `onPress` opens the chat or profile.
 */
export function PersonRow({
  person,
  detail,
  meta,
  unread,
  right,
  onPress,
  accessibilityLabel,
}: {
  person: AuthorSummary;
  /** The second line: "@ada · UNILAG", or the latest message. */
  detail?: string;
  /** Top right, beside the name: a time. */
  meta?: string;
  unread?: number;
  right?: ReactNode;
  onPress?: () => void;
  accessibilityLabel?: string;
}) {
  const { accents, color } = useTokens();
  const CHAT = accents[moduleAccent.chat];
  const styles = useStyles();
  const name = friendName(person);
  const body = (
    <>
      <Avatar name={name} url={person.avatar_url} size={ROW_AVATAR} ring={!!unread} />
      <View style={styles.text}>
        <View style={styles.titleRow}>
          <AppText variant="label" numberOfLines={1} style={[styles.name, unread ? styles.bold : null]}>
            {name}
          </AppText>
          {meta ? (
            <AppText variant="caption" color={unread ? CHAT.fg : color.textFaint} tabular numberOfLines={1}>
              {meta}
            </AppText>
          ) : null}
        </View>
        {detail || unread ? (
          <View style={styles.titleRow}>
            <AppText variant="caption" color={unread ? color.text : color.textMuted} numberOfLines={1} style={styles.name}>
              {detail}
            </AppText>
            {unread ? (
              <View style={styles.count}>
                <AppText variant="caption" color={color.white} tabular style={styles.countText} maxFontSizeMultiplier={1.2}>
                  {unread > 99 ? '99+' : unread}
                </AppText>
              </View>
            ) : null}
          </View>
        ) : null}
      </View>
    </>
  );
  return (
    <View style={styles.row}>
      {onPress ? (
        <PressableScale scaleTo={0.98} onPress={onPress} accessibilityLabel={accessibilityLabel ?? name} style={styles.main}>
          {body}
        </PressableScale>
      ) : (
        <View style={styles.main}>{body}</View>
      )}
      {right ? <View style={styles.right}>{right}</View> : null}
    </View>
  );
}

type Friendship = ReturnType<typeof useFriendship>;

/**
 * The full-width friend buttons on a profile: Add friend; Cancel request; Accept and Decline;
 * or Message and Friends (which offers to unfriend). Nothing shows until the server answers,
 * or when friends aren't set up on it yet.
 */
export function FriendActions({ person, friendship }: { person: AuthorSummary; friendship: Friendship }) {
  const { color } = useTokens();
  const styles = useStyles();
  const name = friendName(person);
  const { status, busy } = friendship;
  if (status === 'unknown' || status === 'off') return null;

  if (status === 'none') {
    return <Button label="Add friend" icon="personAdd" onPress={friendship.add} loading={busy} pill />;
  }
  if (status === 'requested') {
    return (
      <View style={styles.actions}>
        <AppText variant="caption" color={color.textMuted} style={styles.center}>
          Friend request sent. You can chat once {name} accepts.
        </AppText>
        <Button label="Cancel request" icon="personRemove" variant="secondary" onPress={friendship.remove} loading={busy} pill />
      </View>
    );
  }
  if (status === 'incoming') {
    return (
      <View style={styles.actions}>
        <AppText variant="caption" color={color.textMuted} style={styles.center}>
          {name} sent you a friend request.
        </AppText>
        <View style={styles.pair}>
          <Button label="Accept" icon="personCheck" onPress={friendship.accept} loading={busy} pill style={styles.flex} />
          <Button label="Decline" variant="secondary" onPress={friendship.decline} disabled={busy} pill style={styles.flex} />
        </View>
      </View>
    );
  }
  return (
    <View style={styles.pair}>
      <Button label="Message" icon="chat" onPress={() => openChat(person)} pill style={styles.flex} />
      <Button
        label="Friends"
        icon="personCheck"
        variant="secondary"
        loading={busy}
        pill
        style={styles.flex}
        accessibilityHint="Offers to unfriend"
        onPress={async () => {
          const ok = await confirmAction(
            `Unfriend ${name}?`,
            "You'll still see each other's posts. Your chat stays, but neither of you can send new messages until you're friends again.",
            'Unfriend',
          );
          if (ok) friendship.remove();
        }}
      />
    </View>
  );
}

/** The avatar on a person's row; the dividers start after it. */
const ROW_AVATAR = 48;

const useStyles = createStyles((_c, _scheme, { color }) => ({
  flex: { flex: 1 },
  center: { textAlign: 'center' },
  group: { borderRadius: radius.card, backgroundColor: color.card, borderWidth: StyleSheet.hairlineWidth, borderColor: color.border, overflow: 'hidden' },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: color.border, marginLeft: space.lg + ROW_AVATAR + space.md },
  row: { flexDirection: 'row', alignItems: 'center', paddingRight: space.md },
  main: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.md, paddingLeft: space.lg, minHeight: 72 },
  text: { flex: 1, gap: space.xxs },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  name: { flex: 1 },
  bold: { fontWeight: '700' },
  right: { flexDirection: 'row', alignItems: 'center', gap: space.xs, marginLeft: space.sm },
  count: { minWidth: 20, height: 20, paddingHorizontal: space.xs, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: color.primary },
  countText: t.badge,
  actions: { gap: space.sm },
  pair: { flexDirection: 'row', gap: space.sm },
}));
