import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { Reveal, VaultLoader } from '@/components/motion';
import { Screen, StackHeader } from '@/components/screen';
import { ErrorNote, OfflineNote, SocialGate } from '@/components/social';
import { AppText } from '@/components/text';
import { Badge, ListRow } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { getInstitution } from '@/data/institutions';
import { toSocialError } from '@/services/social/client';
import { loadRooms } from '@/services/social/rooms';
import type { ChatRoom } from '@/services/social/types';
import { useSocial } from '@/store/social-store';
import { createStyles } from '@/theme';

/** Topic chat rooms for every school, with the student's own school room first. */
export default function RoomsScreen() {
  return (
    <Screen header={<StackHeader title="Chat rooms" ai={false} />}>
      <SocialGate>
        <RoomList />
      </SocialGate>
    </Screen>
  );
}

function RoomList() {
  const styles = useStyles();
  const social = useSocial();
  const schoolId = social.profile?.school_id ?? null;
  const schoolName = getInstitution(schoolId ?? undefined)?.acronym ?? social.profile?.school_name ?? null;
  const [rooms, setRooms] = useState<ChatRoom[] | null>(null);
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let alive = true;
    loadRooms(schoolId && schoolName ? { id: schoolId, name: schoolName } : null)
      .then((result) => {
        if (!alive) return;
        setRooms(result.rooms);
        setOffline(result.offline);
        setError(null);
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
        <AppText variant="small">
          Talk with students live. Share videos and big files as links. Be kind: messages can be reported, and anything several students report is hidden.
        </AppText>
      </Reveal>
      {offline ? <OfflineNote /> : null}
      {error ? <ErrorNote message={error} onRetry={() => setReload((n) => n + 1)} /> : null}
      {!rooms && !error ? <VaultLoader label="Loading rooms…" /> : null}
      <View style={styles.list}>
        {rooms?.map((room, i) => (
          <Reveal key={room.id} index={1 + Math.min(i, 8)}>
            <ListRow
              icon={room.mine ? 'school' : 'people'}
              title={room.name}
              subtitle={room.description}
              right={room.mine ? <Badge label="Your school" /> : undefined}
              onPress={() => router.push({ pathname: '/social/room/[id]', params: { id: room.id, name: room.name } })}
            />
          </Reveal>
        ))}
      </View>
      {rooms && !schoolId ? (
        <AppText variant="small">Add your school to your campus profile to get your school&apos;s own room.</AppText>
      ) : null}
    </>
  );
}

const useStyles = createStyles(() => ({
  list: { gap: Spacing.md },
}));
