import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Icon } from '@/components/icon';
import { useNow } from '@/hooks/use-now';
import { Reveal } from '@/components/motion';
import { Screen, StackHeader } from '@/components/screen';
import { ErrorNote, OfflineNote, SocialGate, whenAgo } from '@/components/social';
import { withStudyMode } from '@/components/study-mode';
import { AppText } from '@/components/text';
import { getInstitution } from '@/data/institutions';
import { friendName } from '@/services/social/friends';
import { toSocialError } from '@/services/social/client';
import { loadRoomActivity, loadRooms, type RoomActivity } from '@/services/social/rooms';
import { SUGGESTIONS_ROOM_DESCRIPTION, SUGGESTIONS_ROOM_ID, SUGGESTIONS_ROOM_NAME } from '@/services/social/suggestions';
import type { ChatRoom } from '@/services/social/types';
import { useSocial } from '@/store/social-store';
import { createStyles, useTokens } from '@/theme';
import { alpha, moduleAccent, radius, softShadow, space } from '@/theme/tokens';
import { AvatarCluster } from '@/ui/avatar';
import { StatusPill } from '@/ui/badges';
import { PressableScale } from '@/ui/pressable-scale';
import { SkeletonList } from '@/ui/skeleton';

/** Topic chat rooms for every school, with the student's own school room first. */
function RoomsScreen() {
  return (
    <Screen header={<StackHeader title="Chat rooms" ai={false} />}>
      <SocialGate>
        <RoomList />
      </SocialGate>
    </Screen>
  );
}

function RoomList() {
  const { color } = useTokens();
  const styles = useStyles();
  const social = useSocial();
  const schoolId = social.profile?.school_id ?? null;
  const schoolName = getInstitution(schoolId ?? undefined)?.acronym ?? social.profile?.school_name ?? null;
  const [rooms, setRooms] = useState<ChatRoom[] | null>(null);
  const [activity, setActivity] = useState<Record<string, RoomActivity>>({});
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const now = useNow().getTime();

  useEffect(() => {
    let alive = true;
    loadRooms(schoolId && schoolName ? { id: schoolId, name: schoolName } : null)
      .then((result) => {
        if (!alive) return;
        setRooms(pinned(result.rooms));
        setOffline(result.offline);
        setError(null);
        if (!result.offline) {
          loadRoomActivity(result.rooms.map((r) => r.id))
            .then((next) => {
              if (alive) setActivity(next);
            })
            .catch(() => {});
        }
      })
      .catch((e: unknown) => {
        if (alive) setError(toSocialError(e).message);
      });
    return () => {
      alive = false;
    };
  }, [schoolId, schoolName, reload]);

  return (
    <>
      <Reveal>
        <AppText variant="caption" color={color.textMuted}>
          Talk with students live. Share videos and big files as links. Be kind: messages can be reported, and anything several students report is hidden.
        </AppText>
      </Reveal>
      {offline ? <OfflineNote /> : null}
      {error ? <ErrorNote message={error} onRetry={() => setReload((n) => n + 1)} /> : null}
      {!rooms && !error ? <SkeletonList count={4} variant="card" /> : null}
      <View style={styles.list}>
        {rooms?.map((room, i) => (
          <Reveal key={room.id} index={1 + Math.min(i, 8)}>
            <RoomCard room={room} activity={activity[room.id]} now={now} />
          </Reveal>
        ))}
      </View>
      {rooms && !schoolId ? (
        <AppText variant="caption" color={color.textMuted}>
          Add your school to your campus profile to get your school&apos;s own room.
        </AppText>
      ) : null}
    </>
  );
}

/**
 * Suggestions & App Reports first, as School Vault's official room, then the rest in order. It is
 * listed even before the server has it, so students can find it (the room says it's coming).
 */
function pinned(rooms: ChatRoom[]): ChatRoom[] {
  const official = rooms.find((r) => r.id === SUGGESTIONS_ROOM_ID) ?? { id: SUGGESTIONS_ROOM_ID, name: SUGGESTIONS_ROOM_NAME, description: SUGGESTIONS_ROOM_DESCRIPTION, sort: -10 };
  return [{ ...official, name: SUGGESTIONS_ROOM_NAME }, ...rooms.filter((r) => r.id !== SUGGESTIONS_ROOM_ID)];
}

/** A room as a card: where it's from, its name and topic, and the faces of who's been talking. */
function RoomCard({ room, activity, now }: { room: ChatRoom; activity?: RoomActivity; now: number }) {
  const { accents, color } = useTokens();
  const CHAT = accents[moduleAccent.chat];
  const OFFICIAL = accents[moduleAccent.suggestions];
  const styles = useStyles();
  const official = room.id === SUGGESTIONS_ROOM_ID;
  const people = activity?.people.map((p) => ({ id: p.id, name: friendName(p), url: p.avatar_url })) ?? [];
  const recent = activity && now - Date.parse(activity.lastAt) < 15 * 60_000;
  const summary = activity
    ? `${activity.count} ${activity.count === 1 ? 'student' : 'students'} this week · ${whenAgo(activity.lastAt)}`
    : official
      ? 'Suggest a feature or report a bug.'
      : 'Quiet this week. Start the conversation.';
  const kicker = official
    ? { icon: 'lightbulb' as const, label: 'Official · Pinned', tint: OFFICIAL.fg }
    : room.mine
      ? { icon: 'school' as const, label: 'Your school', tint: CHAT.fg }
      : { icon: 'hash' as const, label: 'Every school', tint: color.textMuted };
  return (
    <PressableScale
      scaleTo={0.98}
      onPress={() => router.push({ pathname: '/social/room/[id]', params: { id: room.id, name: room.name } })}
      accessibilityLabel={`${room.name}. ${room.description}. ${summary}`}
      style={[styles.card, room.mine && styles.cardMine]}>
      <View style={styles.text}>
        <View style={styles.kicker}>
          <Icon name={kicker.icon} size={14} color={kicker.tint} />
          <AppText variant="caption" color={kicker.tint}>
            {kicker.label}
          </AppText>
          {recent ? <StatusPill label="Active" tone="success" style={styles.live} /> : official ? <StatusPill label="Official" icon="verified" accent={moduleAccent.suggestions} style={styles.live} /> : null}
        </View>
        <AppText variant="headline">
          {room.name}
        </AppText>
        <AppText variant="caption" color={color.textMuted} numberOfLines={2}>
          {room.description}
        </AppText>
        <AppText variant="caption" color={color.textFaint}>
          {summary}
        </AppText>
      </View>
      {people.length ? (
        <AvatarCluster people={people} total={activity?.count} size={68} />
      ) : (
        <View style={[styles.emptyFaces, official && { backgroundColor: alpha(OFFICIAL.solid, 0.14) }]}>
          <Icon name={official ? 'lightbulb' : 'people'} size={24} color={official ? OFFICIAL.fg : color.textFaint} />
        </View>
      )}
    </PressableScale>
  );
}

const useStyles = createStyles((_c, scheme, { color }) => ({
  list: { gap: space.md },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.lg,
    padding: space.lg,
    borderRadius: radius.card,
    backgroundColor: color.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: 'transparent',
    ...softShadow(scheme),
  },
  cardMine: { borderColor: color.primary },
  text: { flex: 1, gap: space.xs },
  kicker: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  live: { marginLeft: 'auto' },
  emptyFaces: { width: 68, height: 68, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: color.cardHigh },
}));

export default withStudyMode(RoomsScreen, 'rooms');
