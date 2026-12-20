import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';

import { PATH_WORDS } from '@/components/campus/recorder';
import { Screen, StackHeader } from '@/components/screen';
import { SocialGate } from '@/components/social';
import { AppText } from '@/components/text';
import { EmptyState, TextField } from '@/components/ui';
import { getInstitution } from '@/data/institutions';
import { fetchReviewQueue, reviewAction, toMapError, type ReviewItem } from '@/services/campusMapping';
import { isAppAdmin } from '@/services/schoolPhotoReview';
import { createStyles, useTokens } from '@/theme';
import { radius, space } from '@/theme/tokens';
import { StatusPill } from '@/ui/badges';
import { Button } from '@/ui/button';
import { Card } from '@/ui/card';
import { PageSkeleton } from '@/ui/skeleton';
import { StatusBanner } from '@/ui/status-banner';
import { categoryInfo } from '@/utils/campus';
import { formatCoordinates, formatDistance } from '@/utils/geo';

/**
 * Places and paths on the shared campus maps that students rated wrong: an admin checks each
 * one, keeps it (the flag clears) or takes it off the map. Admins only (see the campus mapping
 * SQL for how admins are added).
 */
export default function ReviewCampusMapsScreen() {
  return (
    <Screen header={<StackHeader title="Review campus maps" ai={false} />}>
      <SocialGate needProfile={false} intro="Sign in with your admin account to review campus maps.">
        <AdminOnly />
      </SocialGate>
    </Screen>
  );
}

function AdminOnly() {
  const [admin, setAdmin] = useState<boolean | null>(null);
  useEffect(() => {
    let alive = true;
    isAppAdmin()
      .then((yes) => alive && setAdmin(yes))
      .catch(() => alive && setAdmin(false));
    return () => {
      alive = false;
    };
  }, []);
  if (admin === null) return <PageSkeleton label="Checking your account…" />;
  if (!admin) {
    return (
      <EmptyState
        icon="lock"
        title="For School Vault admins"
        body="Only admins can review flagged places and paths. An admin is added once in the Supabase SQL Editor."
      />
    );
  }
  return <Review />;
}

const keyOf = (item: ReviewItem) => (item.what === 'place' ? `place-${item.place.id}` : `path-${item.path.id}`);
const targetOf = (item: ReviewItem) => (item.what === 'place' ? { placeId: item.place.id } : { pathId: item.path.id });

function Review() {
  const { color } = useTokens();
  const styles = useStyles();
  const [items, setItems] = useState<ReviewItem[] | null>(null);
  const [query, setQuery] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  /** The last one taken off the map, to put back if that was a mistake. */
  const [hidden, setHidden] = useState<ReviewItem | null>(null);

  const load = useCallback(() => {
    setError(null);
    fetchReviewQueue()
      .then(setItems)
      .catch((e: unknown) => setError(toMapError(e).message));
  }, []);
  useEffect(() => {
    const timer = setTimeout(load, 0);
    return () => clearTimeout(timer);
  }, [load]);

  const act = async (item: ReviewItem, action: 'keep' | 'hide' | 'restore', message: string) => {
    setBusy(keyOf(item));
    setError(null);
    setDone(null);
    try {
      await reviewAction(action, targetOf(item));
      setDone(message);
      setHidden(action === 'hide' ? item : null);
      load();
    } catch (e) {
      setError(toMapError(e).message);
    } finally {
      setBusy(null);
    }
  };

  if (!items && !error) return <PageSkeleton label="Loading flagged places and paths…" />;

  const needle = query.trim().toLowerCase();
  const shown = (items ?? []).filter((item) => {
    if (!needle) return true;
    const school = getInstitution(item.schoolId);
    const name = item.what === 'place' ? item.place.name : PATH_WORDS[item.path.type].label;
    return [item.schoolId, school?.acronym, school?.name, name].some((v) => v?.toLowerCase().includes(needle));
  });

  return (
    <View style={styles.page}>
      <AppText variant="small" color={color.textMuted}>
        Students rated these wrong. Check each against what they said (and the satellite view): keep it if it’s right, or take it off the map.
      </AppText>
      <TextField icon="search" value={query} onChangeText={setQuery} placeholder="Find a school or place" accessibilityLabel="Find a school or place" />
      {error ? <StatusBanner tone="danger" label={error} onPress={load} detail="Tap to try again" /> : null}
      {done ? (
        <StatusBanner
          tone="success"
          label={done}
          detail={hidden ? 'Tap to put it back' : undefined}
          onPress={hidden ? () => void act(hidden, 'restore', 'Put back on the map.') : undefined}
        />
      ) : null}
      {items && !shown.length ? (
        <EmptyState icon="checkCircle" title="Nothing to review" body="No place or path is flagged right now. Students’ “wrong” ratings send them here." />
      ) : null}
      {shown.map((item) => (
        <ItemCard
          key={keyOf(item)}
          item={item}
          busy={busy === keyOf(item)}
          onKeep={() => void act(item, 'keep', 'Kept: the flag is cleared.')}
          onHide={() => void act(item, 'hide', 'Taken off the map.')}
        />
      ))}
    </View>
  );
}

function ItemCard({ item, busy, onKeep, onHide }: { item: ReviewItem; busy: boolean; onKeep: () => void; onHide: () => void }) {
  const { color } = useTokens();
  const styles = useStyles();
  const school = getInstitution(item.schoolId);
  const entry = item.what === 'place' ? item.place : item.path;
  const title = item.what === 'place' ? item.place.name : `${PATH_WORDS[item.path.type].label}, ${formatDistance(item.path.meters)}`;
  const detail =
    item.what === 'place'
      ? `${categoryInfo(item.place.kind).one} · ${formatCoordinates(item.place)}`
      : `${item.path.restricted ? 'Restricted' : 'Open to everyone'} · from ${formatCoordinates(item.path.points[0])}`;
  return (
    <Card style={styles.card}>
      <View style={styles.pills}>
        <StatusPill label={item.what === 'place' ? 'Place' : 'Path'} tone="info" dot={false} />
        <StatusPill label={school?.acronym || item.schoolId} tone="neutral" dot={false} />
        <StatusPill label={`${Math.round(entry.accuracy * 100)}% right · ${entry.reviews} ${entry.reviews === 1 ? 'rating' : 'ratings'}`} tone="warning" dot={false} />
      </View>
      <AppText variant="bodyStrong" numberOfLines={2}>
        {title}
      </AppText>
      <AppText variant="small" color={color.textMuted}>
        {detail}
      </AppText>
      {item.notes.length ? (
        <View style={styles.notes}>
          <AppText variant="caption" color={color.textMuted}>
            What students said
          </AppText>
          {item.notes.slice(0, 5).map((note, i) => (
            <AppText key={`${i}-${note}`} variant="small">
              “{note}”
            </AppText>
          ))}
        </View>
      ) : null}
      <View style={styles.actions}>
        <Button label="It’s right" icon="check" compact loading={busy} disabled={busy} onPress={onKeep} />
        <Button label="Take it off" icon="trash" compact variant="ghost" disabled={busy} onPress={onHide} />
        <Button
          label="Open the map"
          icon="map"
          compact
          variant="ghost"
          onPress={() => router.push({ pathname: '/map-your-campus', params: { school: item.schoolId } })}
        />
      </View>
    </Card>
  );
}

const useStyles = createStyles((_c, _scheme, { color }) => ({
  page: { gap: space.md },
  card: { gap: space.sm },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  notes: { gap: space.xxs, padding: space.md, borderRadius: radius.input, backgroundColor: color.fill },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
}));
