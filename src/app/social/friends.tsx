import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { GroupedList, openChat, PersonRow } from '@/components/friends';
import { Reveal } from '@/components/motion';
import { Screen, StackHeader } from '@/components/screen';
import { ErrorNote, MenuSheet, OfflineNote, openProfile, SocialGate, when, whenAgo, type MenuItem } from '@/components/social';
import { withStudyMode } from '@/components/study-mode';
import { AppText } from '@/components/text';
import { EmptyState } from '@/components/ui';
import { NOT_READY_MESSAGE, toSocialError } from '@/services/social/client';
import { friendName, loadConversations, loadFriends, removeFriend, requestFriend, respondToFriend, searchStudents } from '@/services/social/friends';
import { fetchBlocked } from '@/services/social/moderation';
import type { AuthorSummary, Conversation, FriendEntry } from '@/services/social/types';
import { useSocial } from '@/store/social-store';
import { useTokens } from '@/theme';
import { moduleAccent, space } from '@/theme/tokens';
import { Button, IconButton } from '@/ui/button';
import { ChipBar, type ChipBarItem } from '@/ui/chip';
import { SearchBar } from '@/ui/search-bar';
import { SkeletonList } from '@/ui/skeleton';
import { confirmAction } from '@/utils/confirm';
import { haptic } from '@/utils/haptics';

type Tab = 'chats' | 'friends' | 'requests';

/** Private chats, friends (with a search to find more students) and friend requests. */
function FriendsScreen() {
  const { tab } = useLocalSearchParams<{ tab?: string }>();
  const first: Tab = tab === 'friends' || tab === 'requests' ? tab : 'chats';
  return (
    <Screen header={<StackHeader title="Friends" ai={false} />}>
      <SocialGate intro="Sign in to add friends and chat with them privately.">
        <FriendsHub key={first} first={first} />
      </SocialGate>
    </Screen>
  );
}

function FriendsHub({ first }: { first: Tab }) {
  const social = useSocial();
  const me = social.userId!;
  const [tab, setTab] = useState<Tab>(first);
  const [friends, setFriends] = useState<FriendEntry[] | null>(null);
  const [chats, setChats] = useState<Conversation[] | null>(null);
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notReady, setNotReady] = useState(false);
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [menu, setMenu] = useState<{ title: string; items: MenuItem[] } | null>(null);
  const [reload, setReload] = useState(0);

  const friendsVersion = social.friendsVersion;
  const messagesVersion = social.messagesVersion;

  // Reload when the screen comes back into view: an unfriend or a withdrawn request isn't sent live.
  const seen = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (seen.current) setReload((n) => n + 1);
      seen.current = true;
    }, []),
  );

  useEffect(() => {
    let alive = true;
    loadFriends(me)
      .then((result) => {
        if (!alive) return;
        setFriends(result.friends);
        setOffline(result.offline);
        setNotReady(false);
        setError(null);
      })
      .catch((e: unknown) => {
        if (!alive) return;
        const err = toSocialError(e);
        if (err.kind === 'not_ready') setNotReady(true);
        else setError(err.message);
        setFriends((list) => list ?? []);
      });
    return () => {
      alive = false;
    };
  }, [me, friendsVersion, reload]);

  useEffect(() => {
    let alive = true;
    loadConversations(me)
      .then((result) => {
        if (alive) setChats(result.conversations);
      })
      .catch(() => {
        if (alive) setChats((list) => list ?? []);
      });
    return () => {
      alive = false;
    };
  }, [me, messagesVersion, reload]);

  const accepted = useMemo(() => friends?.filter((f) => f.status === 'friends') ?? [], [friends]);
  const incoming = useMemo(() => friends?.filter((f) => f.status === 'incoming') ?? [], [friends]);
  const sent = useMemo(() => friends?.filter((f) => f.status === 'requested') ?? [], [friends]);

  const items: ChipBarItem<Tab>[] = [
    { value: 'chats', label: 'Chats', icon: 'chat', count: social.unreadMessages || undefined },
    { value: 'friends', label: 'Friends', icon: 'people', count: accepted.length || undefined },
    { value: 'requests', label: 'Requests', icon: 'personAdd', count: incoming.length || undefined },
  ];

  /** Runs a friend action for one student, then reloads the lists. */
  const act = async (person: AuthorSummary, run: () => Promise<unknown>) => {
    if (busy.has(person.id)) return;
    setBusy((set) => new Set(set).add(person.id));
    setError(null);
    try {
      await run();
      haptic.success();
      social.refreshUnread();
    } catch (e) {
      haptic.error();
      setError(toSocialError(e).message);
    } finally {
      setBusy((set) => {
        const next = new Set(set);
        next.delete(person.id);
        return next;
      });
      setReload((n) => n + 1);
    }
  };

  const unfriend = async (person: AuthorSummary) => {
    const name = friendName(person);
    const ok = await confirmAction(
      `Unfriend ${name}?`,
      "You'll still see each other's posts. Your chat stays, but neither of you can send new messages until you're friends again.",
      'Unfriend',
    );
    if (ok) act(person, () => removeFriend(person.id));
  };

  const friendMenu = (person: AuthorSummary) =>
    setMenu({
      title: friendName(person),
      items: [
        { label: 'Message', icon: 'chat', onPress: () => openChat(person) },
        { label: 'View profile', icon: 'person', onPress: () => openProfile(person.id) },
        { label: 'Unfriend', icon: 'personRemove', tone: 'danger', onPress: () => unfriend(person) },
      ],
    });

  if (notReady) {
    return (
      <EmptyState
        icon="people"
        title="Friends are almost ready"
        body={NOT_READY_MESSAGE}
        action="Try again"
        onAction={() => {
          setNotReady(false);
          setReload((n) => n + 1);
        }}
      />
    );
  }

  return (
    <>
      <Reveal>
        <ChipBar accent={moduleAccent.chat} items={items} value={tab} onChange={setTab} inset={0} accessibilityLabel="Friends sections" />
      </Reveal>
      {offline ? <OfflineNote /> : null}
      {error ? <ErrorNote message={error} onRetry={() => setReload((n) => n + 1)} /> : null}

      {tab === 'chats' ? (
        <ChatList chats={chats} onFindFriends={() => setTab('friends')} />
      ) : tab === 'friends' ? (
        <FriendList
          me={me}
          friends={friends}
          accepted={accepted}
          busy={busy}
          onMenu={friendMenu}
          onAdd={(person) => act(person, () => requestFriend(person.id))}
          onAccept={(person) => act(person, () => respondToFriend(person.id, true))}
          onCancel={(person) => act(person, () => removeFriend(person.id))}
        />
      ) : (
        <RequestList
          loading={!friends}
          incoming={incoming}
          sent={sent}
          busy={busy}
          onAccept={(person) => act(person, () => respondToFriend(person.id, true))}
          onDecline={(person) => act(person, () => respondToFriend(person.id, false))}
          onCancel={(person) => act(person, () => removeFriend(person.id))}
          onFindStudents={() => setTab('friends')}
        />
      )}

      <MenuSheet visible={!!menu} title={menu?.title ?? ''} items={menu?.items ?? []} onClose={() => setMenu(null)} accent={moduleAccent.chat} />
    </>
  );
}

function ChatList({ chats, onFindFriends }: { chats: Conversation[] | null; onFindFriends: () => void }) {
  if (!chats) return <SkeletonList count={4} />;
  if (!chats.length) {
    return (
      <EmptyState
        icon="chat"
        title="No chats yet"
        body="Chats with your friends are private: only the two of you can read them. Open a friend's profile and tap Message to start one."
        action="Find friends"
        onAction={onFindFriends}
      />
    );
  }
  return (
    <Reveal index={1}>
      <GroupedList>
        {chats.map((chat) => {
          const name = friendName(chat.friend);
          const preview = `${chat.last_from_me ? 'You: ' : ''}${chat.last_body}`;
          return (
            <PersonRow
              key={chat.friend.id}
              person={chat.friend}
              detail={preview}
              meta={when(chat.last_at)}
              unread={chat.unread}
              onPress={() => openChat(chat.friend)}
              accessibilityLabel={`${name}. ${chat.unread ? `${chat.unread} unread. ` : ''}${preview}`}
            />
          );
        })}
      </GroupedList>
    </Reveal>
  );
}

function FriendList({
  me,
  friends,
  accepted,
  busy,
  onMenu,
  onAdd,
  onAccept,
  onCancel,
}: {
  me: string;
  friends: FriendEntry[] | null;
  accepted: FriendEntry[];
  busy: ReadonlySet<string>;
  onMenu: (person: AuthorSummary) => void;
  onAdd: (person: AuthorSummary) => void;
  onAccept: (person: AuthorSummary) => void;
  onCancel: (person: AuthorSummary) => void;
}) {
  const { color } = useTokens();
  const social = useSocial();
  const [query, setQuery] = useState('');
  const [found, setFound] = useState<AuthorSummary[] | null>(null);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [blocked, setBlocked] = useState<ReadonlySet<string> | null>(null);
  const term = query.trim().replace(/^@+/, '').toLowerCase();
  const searching = term.length >= 2;

  // Blocked accounts never show up in the search; the list is loaded the first time it's needed.
  useEffect(() => {
    if (!searching || blocked) return;
    let alive = true;
    fetchBlocked()
      .then((list) => {
        if (alive) setBlocked(new Set(list.map((p) => p.id)));
      })
      .catch(() => {
        if (alive) setBlocked(new Set());
      });
    return () => {
      alive = false;
    };
  }, [searching, blocked]);

  // Other students, a moment after the typing stops.
  useEffect(() => {
    if (!searching || !blocked || !social.online) return;
    let alive = true;
    const timer = setTimeout(() => {
      searchStudents(term, me, blocked)
        .then((list) => {
          if (!alive) return;
          setFound(list);
          setSearchError(null);
        })
        .catch((e: unknown) => {
          if (alive) setSearchError(toSocialError(e).message);
        });
    }, 350);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [searching, term, me, blocked, social.online]);

  const relation = useMemo(() => new Map((friends ?? []).map((f) => [f.friend.id, f.status])), [friends]);
  const matches = searching
    ? accepted.filter((f) => `${f.friend.display_name} ${f.friend.username}`.toLowerCase().includes(term))
    : accepted;
  const others = searching ? (found ?? []).filter((p) => relation.get(p.id) !== 'friends') : [];

  const detail = (person: AuthorSummary) => [`@${person.username}`, person.school_name].filter(Boolean).join(' · ');

  return (
    <>
      <Reveal index={1}>
        <SearchBar
          value={query}
          onChangeText={(text) => {
            setQuery(text);
            if (text.trim().replace(/^@+/, '').length < 2) setFound(null);
          }}
          placeholder="Search friends or find students"
          accessibilityLabel="Search friends or find students by name or username"
        />
      </Reveal>

      {!friends ? <SkeletonList count={4} /> : null}

      {friends && !searching && !accepted.length ? (
        <EmptyState
          icon="people"
          title="No friends yet"
          body="Search for classmates by name or @username above, or tap Add friend on anyone's profile in the campus feed."
        />
      ) : null}

      {matches.length ? (
        <Reveal index={2}>
          {searching ? <SectionLabel>Your friends</SectionLabel> : null}
          <GroupedList>
            {matches.map((f) => (
              <PersonRow
                key={f.friend.id}
                person={f.friend}
                detail={detail(f.friend)}
                onPress={() => openProfile(f.friend.id)}
                right={
                  <>
                    <IconButton icon="chat" label={`Message ${friendName(f.friend)}`} variant="ghost" onPress={() => openChat(f.friend)} />
                    <IconButton icon="more" label={`More for ${friendName(f.friend)}`} variant="ghost" onPress={() => onMenu(f.friend)} />
                  </>
                }
              />
            ))}
          </GroupedList>
        </Reveal>
      ) : null}

      {searching ? (
        <Reveal index={3}>
          <SectionLabel>Other students</SectionLabel>
          {searchError ? <ErrorNote message={searchError} /> : null}
          {!found && !searchError ? <SkeletonList count={2} /> : null}
          {found && !others.length ? (
            <AppText variant="caption" color={color.textMuted}>
              No other students match “{query.trim()}”.
            </AppText>
          ) : null}
          <GroupedList>
            {others.map((person) => {
              const status = relation.get(person.id);
              const working = busy.has(person.id);
              return (
                <PersonRow
                  key={person.id}
                  person={person}
                  detail={detail(person)}
                  onPress={() => openProfile(person.id)}
                  right={
                    status === 'incoming' ? (
                      <Button label="Accept" icon="personCheck" compact pill loading={working} onPress={() => onAccept(person)} />
                    ) : status === 'requested' ? (
                      <Button label="Requested" variant="secondary" compact pill loading={working} onPress={() => onCancel(person)} accessibilityHint="Cancels the friend request" />
                    ) : (
                      <Button label="Add" icon="personAdd" compact pill loading={working} onPress={() => onAdd(person)} accessibilityLabel={`Add ${friendName(person)} as a friend`} />
                    )
                  }
                />
              );
            })}
          </GroupedList>
        </Reveal>
      ) : null}
    </>
  );
}

function RequestList({
  loading,
  incoming,
  sent,
  busy,
  onAccept,
  onDecline,
  onCancel,
  onFindStudents,
}: {
  loading: boolean;
  incoming: FriendEntry[];
  sent: FriendEntry[];
  busy: ReadonlySet<string>;
  onAccept: (person: AuthorSummary) => void;
  onDecline: (person: AuthorSummary) => void;
  onCancel: (person: AuthorSummary) => void;
  onFindStudents: () => void;
}) {
  if (loading) return <SkeletonList count={3} />;
  if (!incoming.length && !sent.length) {
    return <EmptyState icon="personAdd" title="No friend requests" body="Requests you receive and send show up here. Students can chat privately once they're friends." />;
  }
  return (
    <>
      {incoming.length ? (
        <Reveal index={1}>
          <SectionLabel>Received</SectionLabel>
          <GroupedList>
            {incoming.map((f) => {
              const working = busy.has(f.friend.id);
              return (
                <PersonRow
                  key={f.id}
                  person={f.friend}
                  detail={`Sent ${whenAgo(f.since)}`}
                  onPress={() => openProfile(f.friend.id)}
                  right={
                    <View style={styles.pair}>
                      <Button label="Accept" compact pill loading={working} onPress={() => onAccept(f.friend)} accessibilityLabel={`Accept ${friendName(f.friend)}'s friend request`} />
                      <IconButton icon="close" label={`Decline ${friendName(f.friend)}'s friend request`} variant="surface" disabled={working} onPress={() => onDecline(f.friend)} />
                    </View>
                  }
                />
              );
            })}
          </GroupedList>
        </Reveal>
      ) : null}
      {sent.length ? (
        <Reveal index={2}>
          <SectionLabel>Sent</SectionLabel>
          <GroupedList>
            {sent.map((f) => (
              <PersonRow
                key={f.id}
                person={f.friend}
                detail={`Sent ${whenAgo(f.since)}`}
                onPress={() => openProfile(f.friend.id)}
                right={
                  <Button
                    label="Cancel"
                    variant="secondary"
                    compact
                    pill
                    loading={busy.has(f.friend.id)}
                    onPress={() => onCancel(f.friend)}
                    accessibilityLabel={`Cancel your friend request to ${friendName(f.friend)}`}
                  />
                }
              />
            ))}
          </GroupedList>
        </Reveal>
      ) : null}
      <Button label="Find more students" icon="search" variant="ghost" onPress={onFindStudents} />
    </>
  );
}

function SectionLabel({ children }: { children: string }) {
  const { color } = useTokens();
  return (
    <AppText variant="label" color={color.textMuted} style={styles.section}>
      {children}
    </AppText>
  );
}

const styles = StyleSheet.create({
  pair: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  section: { marginBottom: space.sm, marginTop: space.xs },
});

export default withStudyMode(FriendsScreen, 'friends');
