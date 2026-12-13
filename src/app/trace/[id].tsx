/**
 * Route tracing: the way from the student to a friend's live location (or to a shared place), on
 * a map with both positions, the distance and an approximate walk. A live location moves as the
 * friend walks (Realtime), says when it's paused, and ends when they stop or the time is up.
 * The route follows the campus paths when the school's map has them, else it's the straight
 * line; either way the numbers are labelled approx., and Google or Apple Maps takes over for
 * turn-by-turn directions.
 */
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { CampusMap } from '@/components/campus/campus-map';
import type { CampusMapHandle } from '@/components/campus/types';
import { Icon, type IconName } from '@/components/icon';
import { Backdrop } from '@/components/screen';
import { AppText } from '@/components/text';
import { useActiveSchool } from '@/hooks/use-active-school';
import { useLiveLocation } from '@/hooks/use-live-location';
import { useNow } from '@/hooks/use-now';
import { ensureCampusData, useCampusData } from '@/services/campusData';
import { fetchProfile } from '@/services/social/profiles';
import { cachedShare, openShare, type OpenResult } from '@/services/share/api';
import { ago, clock, mapsUrl, useLivePoint, type LivePointState } from '@/services/share/live';
import { isShareId, type Share } from '@/services/share/model';
import { useSocial } from '@/store/social-store';
import { createStyles, useTokens } from '@/theme';
import { alpha, radius, space, tint } from '@/theme/tokens';
import { Button, IconButton } from '@/ui/button';
import { IconTile } from '@/ui/icon-tile';
import { SkeletonCard } from '@/ui/skeleton';
import type { Destination } from '@/utils/campus-places';
import { EMPTY_NETWORK, buildGraph, planWalk, type WalkRoute } from '@/utils/campus-route';
import { NIGERIA_REGION, distanceMeters, formatDistance, regionAround, regionFor, walkMinutes, type GeoPoint } from '@/utils/geo';
const close = () => (router.canGoBack() ? router.back() : router.replace('/'));

export default function TraceRoute() {
  const styles = useStyles();
  const { id } = useLocalSearchParams<{ id: string }>();
  const social = useSocial();
  const insets = useSafeAreaInsets();
  const valid = isShareId(id);
  const signedIn = social.configured && !!social.userId;

  const [share, setShare] = useState<Share | null>(null);
  const [answer, setAnswer] = useState<OpenResult | null>(null);
  const [ownerName, setOwnerName] = useState<string | null>(null);
  const [panel, setPanel] = useState(0);

  // The copy on the phone first, then the server's answer (which checks it was shared with this student).
  useEffect(() => {
    if (!valid || !signedIn) return;
    let alive = true;
    cachedShare(id).then((saved) => {
      if (alive && saved) setShare((current) => current ?? saved);
    });
    openShare(id)
      .then((result) => {
        if (!alive) return;
        setAnswer(result);
        if (result.status === 'ok') setShare(result.share);
      })
      .catch(() => {
        if (alive) setAnswer({ status: 'offline' });
      });
    return () => {
      alive = false;
    };
  }, [id, valid, signedIn]);

  const ownerId = share?.owner_id ?? '';
  const mine = !!ownerId && ownerId === social.userId;
  useEffect(() => {
    if (!ownerId || mine) return;
    let alive = true;
    fetchProfile(ownerId)
      .then(({ profile }) => {
        if (alive && profile) setOwnerName(profile.display_name || `@${profile.username}`);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [ownerId, mine]);

  const live = share?.type === 'live_location' ? share : null;
  const point = useLivePoint(live ? live.id : null, live?.expires_at ?? null);
  const location = useLiveLocation();
  const me = location.fix;
  const now = useNow(5_000).getTime();

  // Campus paths from the school's saved map, when there are any (nothing new is downloaded for this).
  const school = useActiveSchool();
  const campus = useCampusData(school?.id ?? '');
  useEffect(() => {
    if (school) void ensureCampusData(school, null).catch(() => {});
  }, [school]);
  const network = campus.status === 'idle' ? EMPTY_NETWORK : (campus.data?.network ?? EMPTY_NETWORK);
  const graph = buildGraph(network);

  const place = share?.type === 'location' ? share.payload : null;
  const livePoint = point.status === 'live' ? point.point : point.status === 'offline' ? (point.point ?? null) : null;
  const target: GeoPoint | null = place ? { lat: place.lat, lon: place.lon } : livePoint;
  const route = target && me ? planWalk(graph, me, target) : null;

  // Both positions in view once both are known.
  const map = useRef<CampusMapHandle>(null);
  const fitted = useRef(false);
  const meKnown = !!me;
  const targetKnown = !!target;
  useEffect(() => {
    if (fitted.current || !meKnown || !targetKnown) return;
    fitted.current = true;
    const timer = setTimeout(() => {
      if (me && target) map.current?.fit([me, target]);
    }, 350);
    return () => clearTimeout(timer);
  });

  const name = place ? place.name : mine ? 'You' : (ownerName ?? 'Your friend');
  const title = place ? place.name : mine ? 'Your live location' : ownerName ? `${ownerName}’s live location` : 'Live location';
  const gone = answer && answer.status !== 'ok' && answer.status !== 'offline';
  const ended = (live && point.status === 'ended') || (gone && (answer.status === 'expired' || answer.status === 'deleted'));

  const body = () => {
    if (!valid) return <Note icon="link" title="This link doesn’t open anything" text="It isn’t a SchoolVault share link, or part of it is missing." />;
    if (!signedIn) {
      return (
        <Note
          icon="lock"
          title="Sign in to see this"
          text="Locations open for the students they were shared with."
          action={{ label: 'Sign in', icon: 'login', onPress: () => router.push({ pathname: '/social/account', params: { next: 'back' } }) }}
        />
      );
    }
    if (ended) {
      return (
        <Note
          icon="clock"
          title={live || answer?.status === 'expired' ? 'Live location ended' : 'This was deleted'}
          text={mine ? 'You stopped sharing, or the time ran out.' : 'They stopped sharing, or the time they chose ran out. Ask them to share it again.'}
        />
      );
    }
    if (gone) {
      return answer.status === 'forbidden' ? (
        <Note icon="lock" title="This wasn’t shared with you" text="Ask the sender to share it with you in a chat." />
      ) : (
        <Note icon="search" title="This isn’t there" text="It may have been removed, or the link is incomplete." />
      );
    }
    if (!share || (live && point.status === 'loading')) return <SkeletonCard lines={3} />;
    if (share.type !== 'location' && share.type !== 'live_location') return <Note icon="info" title="Nothing to trace here" text="Only places and live locations open on the map." />;
    if (!target) return <Note icon="offline" title="You’re offline" text="Their location will show when you’re back online." />;
    return (
      <Panel
        title={title}
        status={live ? liveStatus(point, live.expires_at, now, mine) : { text: place?.schoolName ?? 'Shared place', tone: 'muted' as const }}
        live={!!live}
        route={route}
        me={me}
        target={target}
        mine={mine}
        onAllow={() => void location.request()}
        access={location.access}
      />
    );
  };

  const destination: Destination | null = target
    ? { id: `trace-${id}`, name, category: place?.category ?? 'other', kind: live ? 'Live location' : 'Shared place', lat: target.lat, lon: target.lon, saved: false }
    : null;

  return (
    <Backdrop>
      <View style={styles.flex}>
        {target && !ended ? (
          <View style={styles.map}>
            <TraceMap
              mapRef={map}
              destination={destination}
              me={me}
              route={route}
              showsUser={location.access === 'granted'}
              padding={{ top: insets.top + 64, right: 0, bottom: panel, left: 0 }}
            />
          </View>
        ) : null}
        <View style={[styles.scrim, { height: insets.top }]} />
        <View style={[styles.top, { paddingTop: insets.top + space.sm }]} pointerEvents="box-none">
          <IconButton icon="back" label="Back" variant="glass" onPress={close} />
          <View style={styles.flex} pointerEvents="none" />
          {target && me && !ended ? <IconButton icon="myLocation" label="Show both" variant="glass" onPress={() => map.current?.fit([me, target])} /> : null}
        </View>
        <View
          style={[styles.panel, target && !ended ? styles.floating : styles.centred, { paddingBottom: Math.max(insets.bottom, space.md) + space.sm }]}
          onLayout={(e) => setPanel(e.nativeEvent.layout.height)}>
          {body()}
        </View>
      </View>
    </Backdrop>
  );
}

/** The map, made once the target is known so it opens on the right spot. */
function TraceMap({
  mapRef,
  destination,
  me,
  route,
  showsUser,
  padding,
}: {
  mapRef: React.RefObject<CampusMapHandle | null>;
  destination: Destination | null;
  me: (GeoPoint & { accuracy?: number; at: number }) | null;
  route: WalkRoute | null;
  showsUser: boolean;
  padding: { top: number; right: number; bottom: number; left: number };
}) {
  const { accents } = useTokens();
  const GREEN = accents.green;
  const [initialRegion] = useState(() => (destination ? (regionFor(me ? [destination, me] : [destination]) ?? regionAround(destination)) : NIGERIA_REGION));
  return (
    <CampusMap
      ref={mapRef}
      pins={[]}
      destination={destination}
      destinationColor={GREEN.solid}
      selectedId={destination?.id}
      user={me}
      route={route ? route.points : null}
      routeKind={route?.kind}
      initialRegion={initialRegion}
      satellite={false}
      showsUser={showsUser}
      padding={padding}
      onSelect={() => {}}
      onLongPress={() => {}}
    />
  );
}

type Status = { text: string; tone: 'live' | 'muted' | 'warn' };

/** What the live point says now: live (with when it was last updated), paused, or quiet for a while. */
function liveStatus(point: LivePointState, expiresAt: string | null, now: number, mine: boolean): Status {
  const until = expiresAt ? ` · until ${clock(Date.parse(expiresAt))}` : '';
  if (point.status === 'offline') return { text: point.point ? `You’re offline · last seen ${ago(point.point.updatedAt, now)}` : 'You’re offline', tone: 'warn' };
  if (point.status !== 'live') return { text: 'Finding them…', tone: 'muted' };
  const at = point.point;
  if (at.paused === 'background') return { text: `${mine ? 'Paused while the app is in the background' : 'Paused while their app is in the background'} · last seen ${ago(at.updatedAt, now)}`, tone: 'warn' };
  if (at.paused === 'user') return { text: `Paused · last seen ${ago(at.updatedAt, now)}${until}`, tone: 'warn' };
  if (now - at.updatedAt > 3 * 60_000) return { text: `Last update ${ago(at.updatedAt, now)}${until}`, tone: 'warn' };
  return { text: `Live${until} · updated ${ago(at.updatedAt, now)}`, tone: 'live' };
}

function Panel({
  title,
  status,
  live,
  route,
  me,
  target,
  mine,
  access,
  onAllow,
}: {
  title: string;
  status: Status;
  live: boolean;
  route: WalkRoute | null;
  me: GeoPoint | null;
  target: GeoPoint;
  mine: boolean;
  access: string;
  onAllow: () => void;
}) {
  const { accents, color } = useTokens();
  const GREEN = accents.green;
  const styles = useStyles();
  const meters = route ? route.meters : me ? distanceMeters(me, target) : null;
  const external = mapsUrl(target);
  const statusColor = status.tone === 'live' ? GREEN.fg : status.tone === 'warn' ? accents.amber.fg : color.textMuted;
  return (
    <View style={styles.card}>
      <View style={styles.head}>
        <IconTile icon={live ? 'location' : 'pin'} accent="green" size={44} />
        <View style={styles.flex}>
          <AppText variant="headline" numberOfLines={1} accessibilityRole="header">
            {title}
          </AppText>
          <AppText variant="small" color={statusColor} tabular numberOfLines={2} accessibilityLiveRegion="polite">
            {status.text}
          </AppText>
        </View>
      </View>
      {mine ? (
        <AppText variant="small" color={color.textMuted}>
          This is where the chat sees you.
        </AppText>
      ) : meters !== null ? (
        <>
          <View style={styles.stats}>
            <Stat icon="navigate" value={formatDistance(meters)} label={route?.kind === 'paths' ? 'by path, approx.' : 'straight line, approx.'} />
            <Stat icon="walk" value={`${walkMinutes(meters)} min`} label="walk, approx." />
          </View>
          <AppText variant="caption" color={color.textMuted}>
            {route?.kind === 'paths' ? 'Along the campus paths on your saved map.' : 'No mapped paths between you, so this is as the crow flies.'} Walking time assumes an easy pace.
          </AppText>
        </>
      ) : (
        <View style={styles.allow}>
          <Icon name="myLocation" size={18} color={GREEN.fg} />
          <AppText variant="small" color={color.textMuted} style={styles.flex}>
            {access === 'blocked' ? 'Location is off for SchoolVault. Turn it on in Settings to see how far it is.' : 'Allow your location to see the way, how far it is and how long the walk takes.'}
          </AppText>
          <Button label={access === 'blocked' ? 'Settings' : 'Allow'} variant="secondary" compact onPress={onAllow} />
        </View>
      )}
      {mine ? null : (
        <Button
          label={`Directions in ${external.app}`}
          icon="directions"
          onPress={() => {
            Linking.openURL(external.url).catch(() => {});
          }}
        />
      )}
    </View>
  );
}

function Stat({ icon, value, label }: { icon: IconName; value: string; label: string }) {
  const { accents, color } = useTokens();
  const GREEN = accents.green;
  const styles = useStyles();
  return (
    <View style={[styles.stat, { backgroundColor: tint('green', 0.1), borderColor: alpha(GREEN.fg, 0.22) }]} accessible accessibilityLabel={`${value}, ${label}`}>
      <Icon name={icon} size={16} color={GREEN.fg} />
      <View>
        <AppText variant="headline" tabular>
          {value}
        </AppText>
        <AppText variant="caption" color={color.textMuted}>
          {label}
        </AppText>
      </View>
    </View>
  );
}

function Note({ icon, title, text, action }: { icon: IconName; title: string; text: string; action?: { label: string; icon: IconName; onPress: () => void } }) {
  const { color } = useTokens();
  const styles = useStyles();
  return (
    <View style={styles.note}>
      <IconTile icon={icon} accent="green" size={52} />
      <AppText variant="headline" style={styles.center} accessibilityRole="header">
        {title}
      </AppText>
      <AppText variant="small" color={color.textMuted} style={styles.center}>
        {text}
      </AppText>
      {action ? <Button label={action.label} icon={action.icon} onPress={action.onPress} style={styles.wide} /> : <Button label="Close" variant="secondary" onPress={close} style={styles.wide} />}
    </View>
  );
}

const useStyles = createStyles((_c, _scheme, { accents, color, mapColor }) => {
  const GREEN = accents.green;
  return {
    flex: { flex: 1, minWidth: 0 },
    map: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: mapColor.ground },
    scrim: { position: 'absolute', top: 0, left: 0, right: 0, backgroundColor: alpha(color.bg, 0.85), zIndex: 2, pointerEvents: 'none' },
    top: { position: 'absolute', top: 0, left: 0, right: 0, flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.gutter, zIndex: 3 },
    panel: { paddingHorizontal: space.gutter, paddingTop: space.md, zIndex: 3 },
    floating: { position: 'absolute', left: 0, right: 0, bottom: 0 },
    centred: { flex: 1, justifyContent: 'center' },
    card: { gap: space.md, padding: space.lg, borderRadius: radius.sheet, backgroundColor: color.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: alpha(GREEN.fg, 0.25) },
    head: { flexDirection: 'row', alignItems: 'center', gap: space.md },
    stats: { flexDirection: 'row', gap: space.sm },
    stat: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md, borderRadius: radius.card, borderWidth: StyleSheet.hairlineWidth },
    allow: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
    note: { alignItems: 'center', gap: space.sm, padding: space.lg, borderRadius: radius.sheet, backgroundColor: color.surface },
    center: { textAlign: 'center' },
    wide: { alignSelf: 'stretch', marginTop: space.sm },
  };
});
