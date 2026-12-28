import { useState, type ReactNode } from 'react';
import { Linking, Platform, View } from 'react-native';

import { OsmCredit } from '@/components/campus/search';
import { Icon, type IconName } from '@/components/icon';
import { AppText } from '@/components/text';
import type { LiveFix, LocationAccess } from '@/hooks/use-live-location';
import { mapsUrl } from '@/services/share/live';
import { createStyles, useTokens } from '@/theme';
import { alpha, moduleAccent, radius, softShadow, space } from '@/theme/tokens';
import { StatusPill } from '@/ui/badges';
import { Button, IconButton } from '@/ui/button';
import { Chip } from '@/ui/chip';
import { PressableScale } from '@/ui/pressable-scale';
import { categoryInfo } from '@/utils/campus';
import type { Destination } from '@/utils/campus-places';
import {
  aimOf,
  noRouteText,
  routeSourceLabel,
  routeSourceText,
  routeUsesOsm,
  stepText,
  turnAngle,
  type RoutePlan,
  type RouteProgress,
  type RouteStep,
  type WalkRoute,
} from '@/utils/campus-route';
import { bearingDegrees, compassWord, formatDistance, relativeAngle, turnHint, type GeoPoint } from '@/utils/geo';

/** Where the student is going, and how: worked out afresh with each GPS fix. */
export type Trip = {
  destination: Destination;
  /** The way there along mapped paths, why there's none, or "it's just there"; null until the phone knows where it is. */
  plan: RoutePlan | null;
  progress: RouteProgress | null;
  /** Waiting for the server's walking route. */
  asking: boolean;
  /** They're there (within the GPS's margin). */
  arrived: boolean;
};

/** The route of a trip, when there is one. */
export const routeOf = (trip: Trip | null): WalkRoute | null => (trip?.plan?.kind === 'route' ? trip.plan.route : null);

const minutesOf = (seconds: number) => Math.max(1, Math.round(seconds / 60));

/** Where a destination comes from, in a few words. */
export function sourceText(destination: Destination) {
  const info = categoryInfo(destination.category);
  if (destination.saved) return `Your place · ${info.one}`;
  if (destination.community) {
    const c = destination.community;
    const state = c.needsReview ? ' · Being checked' : c.verified ? ' · Verified' : '';
    return `${destination.kind} · Campus map by students${state}`;
  }
  return `${destination.kind} · OpenStreetMap`;
}

/**
 * The place window over the map, as the map was first built: the place's own colour, its name and
 * kind with a close button, which way to walk and how far along mapped paths, the turns, then
 * "Walk here" with save or edit, share, full screen and delete beside it. With no mapped path
 * there, it says so and offers to record the path or report it, never a straight line.
 */
export function DirectionsCard({
  trip,
  fix,
  heading,
  access,
  walking,
  onClose,
  onWalk,
  onFullScreen,
  onAllow,
  onSave,
  onShare,
  onEdit,
  onDelete,
  onRecordPath,
  onReport,
  rating,
}: {
  trip: Trip;
  fix: LiveFix | null;
  heading: number | null;
  access: LocationAccess;
  walking: boolean;
  onClose(): void;
  onWalk(): void;
  onFullScreen(): void;
  onAllow(): void;
  /** Keeps a place from the map data as one of the student's own. */
  onSave?(): void;
  onShare(): void;
  onEdit?(): void;
  onDelete?(): void;
  /** Opens Map your campus to record the path there. */
  onRecordPath?(): void;
  /** Reports a missing path or a wrong place in the Suggestions room. */
  onReport?(): void;
  /** "Was this right?": rating the place and the route, shown on arrival and on shared places. */
  rating?: ReactNode;
}) {
  const { color } = useTokens();
  const styles = useStyles();
  const { destination, plan } = trip;
  const info = categoryInfo(destination.category);
  const noPath = !!fix && !trip.arrived && plan?.kind === 'none';
  return (
    <View style={styles.card}>
      <View style={styles.row}>
        <View style={[styles.placeIcon, { backgroundColor: info.color }]}>
          <Icon name={info.icon} size={20} color={color.white} />
        </View>
        <View style={styles.flex}>
          <AppText variant="headline">
            {destination.name}
          </AppText>
          <View style={styles.tags}>
            {destination.community?.verified && !destination.community.needsReview ? <Icon name="verified" size={14} color={color.success} /> : null}
            {destination.community?.needsReview ? <Icon name="flagged" size={14} color={color.warning} /> : null}
            <AppText variant="caption" color={color.textMuted} style={styles.flex}>
              {sourceText(destination)}
            </AppText>
          </View>
        </View>
        <IconButton icon="close" label="Close place" size={34} onPress={onClose} />
      </View>
      {destination.note ? (
        <AppText variant="caption" color={color.textMuted}>
          {destination.note}
        </AppText>
      ) : null}
      {noPath && plan?.kind === 'none' ? (
        <NoPathCard place={destination.name} reason={plan.reason} meters={plan.meters} to={destination} onRecord={onRecordPath} onReport={onReport} />
      ) : (
        <Guidance trip={trip} fix={fix} heading={heading} access={access} onAllow={onAllow} />
      )}
      {trip.plan?.kind === 'route' && !trip.arrived ? <RouteNotes route={trip.plan.route} /> : null}
      {trip.plan?.kind === 'route' && !trip.arrived ? <RouteSteps route={trip.plan.route} progress={trip.progress} destination={destination.name} /> : null}
      {rating}
      {!noPath && onReport ? (
        <View style={styles.wrap}>
          <Chip accent={moduleAccent.map} label="Report a problem" icon="flag" onPress={onReport} />
        </View>
      ) : null}
      {/* Its own row: next to the round buttons the label wouldn't fit on a phone. */}
      {noPath && onRecordPath ? <Button label="Record this path" icon="record" onPress={onRecordPath} /> : null}
      <View style={[styles.row, noPath && styles.rowEnd]}>
        {noPath ? null : (
          <Button
            label={walking ? (trip.arrived ? 'Done' : 'Stop') : 'Walk here'}
            icon={walking ? (trip.arrived ? 'check' : 'stop') : 'walk'}
            variant={walking ? 'secondary' : 'primary'}
            accessibilityHint={walking ? undefined : 'Follows you on a full-screen map as you walk there'}
            onPress={onWalk}
            // Narrower sides, so the label fits beside four round buttons on a small phone.
            tight
            style={styles.flex}
          />
        )}
        {onSave ? <IconButton icon="bookmark" label="Save to my places" onPress={onSave} /> : null}
        {onEdit ? <IconButton icon="edit" label="Edit place" onPress={onEdit} /> : null}
        <IconButton icon="share" label="Share place" onPress={onShare} />
        <IconButton icon="expand" label="Full-screen map" onPress={onFullScreen} />
        {onDelete ? <IconButton icon="trash" label="Delete place" color={color.danger} onPress={onDelete} /> : null}
      </View>
    </View>
  );
}

/**
 * No mapped path joins the student to the place: say so plainly, with how far it is as the crow
 * flies for a sense of distance (no line is drawn), and ways to fix it. With `to`, it also offers
 * walking directions in the phone's maps app, which knows the roads off campus.
 */
export function NoPathCard({
  place,
  reason,
  meters,
  to,
  onRecord,
  onReport,
  compact,
}: {
  place: string;
  reason: Parameters<typeof noRouteText>[0];
  meters: number;
  to?: GeoPoint;
  onRecord?(): void;
  onReport?(): void;
  compact?: boolean;
}) {
  const { color } = useTokens();
  const styles = useStyles();
  const blocked = reason === 'start_blocked' || reason === 'end_blocked';
  const external = to ? mapsUrl(to) : null;
  return (
    <View style={styles.noPath}>
      <View style={styles.row}>
        <View style={styles.noPathIcon}>
          <Icon name="noPath" size={20} color={color.warning} />
        </View>
        <View style={styles.flex}>
          <AppText variant="label">Walking path not mapped yet</AppText>
          <AppText variant="caption" color={color.textMuted}>
            {noRouteText(reason)}
          </AppText>
        </View>
      </View>
      {compact ? null : (
        <AppText variant="caption" color={color.textMuted}>
          {place} is about {formatDistance(meters)} away as the crow flies.{' '}
          {blocked ? 'Go round through a gate or over a bridge' : 'Walk there by the paths you know'}, then record the way so classmates get directions.
        </AppText>
      )}
      <View style={styles.wrap}>
        {onRecord && compact ? <Chip accent={moduleAccent.map} label="Record this path" icon="record" onPress={onRecord} /> : null}
        {external ? (
          <Chip
            accent={moduleAccent.map}
            label={`Directions in ${external.app}`}
            icon="directions"
            onPress={() => {
              Linking.openURL(external.url).catch(() => {});
            }}
          />
        ) : null}
        {onReport ? <Chip accent={moduleAccent.map} label="Report in Suggestions room" icon="megaphone" onPress={onReport} /> : null}
      </View>
    </View>
  );
}

/** Where the route comes from, and warnings: a long way round, or a stretch someone reported wrong. */
function RouteNotes({ route }: { route: WalkRoute }) {
  const { color } = useTokens();
  const flagged = route.legs.some((leg) => leg.flagged);
  return (
    <View style={{ gap: space.xxs }}>
      <AppText variant="caption" color={color.textFaint}>
        {routeSourceText(route)}.
        {route.startGap > 15 ? ` Walk about ${formatDistance(route.startGap)} to the nearest mapped path first (the dotted line).` : ''}
      </AppText>
      {routeUsesOsm(route) ? <OsmCredit /> : null}
      {route.detour ? (
        <AppText variant="caption" color={color.warning}>
          This goes a long way round: a shorter path may not be mapped yet. If you know one, record it.
        </AppText>
      ) : null}
      {flagged ? (
        <AppText variant="caption" color={color.warning}>
          Part of this way was reported wrong or blocked and is being checked. Watch out, and rate it after.
        </AppText>
      ) : null}
    </View>
  );
}

const stepIcon = (step: RouteStep): IconName => {
  if (step.turn === 'arrive') return 'pin';
  if (step.type === 'stairs') return 'stairs';
  if (step.type === 'bridge') return 'bridge';
  return 'arrowUp';
};

/** The turns, one under the other, the current one marked as the student walks. */
export function RouteSteps({ route, progress, destination, open: startOpen = false }: { route: WalkRoute; progress: RouteProgress | null; destination: string; open?: boolean }) {
  const { color, accents } = useTokens();
  const MAP = accents[moduleAccent.map];
  const styles = useStyles();
  const [open, setOpen] = useState(startOpen);
  const steps = route.steps;
  if (steps.length < 2) return null;
  const current = progress?.step ?? 0;
  return (
    <View style={styles.steps}>
      <PressableScale scaleTo={0.98} onPress={() => setOpen((o) => !o)} accessibilityRole="button" accessibilityState={{ expanded: open }} style={styles.stepsHead}>
        <Icon name="directions" size={16} color={MAP.fg} />
        <AppText variant="label" style={styles.flex}>
          {open ? 'Hide the steps' : `Steps (${steps.length - 1})`}
        </AppText>
        <Icon name={open ? 'chevronUp' : 'chevronDown'} size={16} color={color.textMuted} />
      </PressableScale>
      {open
        ? steps.map((step, i) => {
            const now = i === current && step.turn !== 'arrive';
            const done = i < current;
            const rotate = step.turn === 'arrive' || step.type === 'stairs' || step.type === 'bridge' ? 0 : turnAngle(step.turn);
            return (
              <View key={`${i}-${step.at}`} style={[styles.step, now && { backgroundColor: alpha(MAP.solid, 0.12) }]}>
                <View style={[styles.stepIcon, { transform: [{ rotate: `${rotate}deg` }] }]}>
                  <Icon name={stepIcon(step)} size={16} color={done ? color.textFaint : MAP.fg} />
                </View>
                <AppText variant="caption" color={done ? color.textFaint : color.text} style={styles.flex}>
                  {stepText(step, destination)}
                </AppText>
                {step.meters > 0 ? (
                  <AppText variant="caption" color={color.textMuted} tabular>
                    {formatDistance(step.meters)}
                  </AppText>
                ) : null}
              </View>
            );
          })
        : null}
    </View>
  );
}

/**
 * The place card floating at the bottom of the full-screen map: which way to head, the place,
 * the distance and time left and the next turn, Start or Stop, and a close button.
 */
export function DirectionsBar({
  trip,
  fix,
  heading,
  walking,
  onWalk,
  onClose,
  onRecordPath,
}: {
  trip: Trip;
  fix: LiveFix | null;
  heading: number | null;
  walking: boolean;
  onWalk(): void;
  onClose(): void;
  onRecordPath?(): void;
}) {
  const { accents, color } = useTokens();
  const MAP = accents[moduleAccent.map];
  const styles = useStyles();
  const { destination, plan, progress, arrived } = trip;
  const info = categoryInfo(destination.category);
  const route = plan?.kind === 'route' ? plan.route : null;
  const noPath = !!fix && !arrived && plan?.kind === 'none';
  let status: string;
  if (arrived) status = 'You’re here';
  else if (!fix) status = 'Finding where you are…';
  else if (plan?.kind === 'here') status = `It’s just here, about ${formatDistance(plan.meters)} away`;
  else if (route && progress) status = `${formatDistance(progress.remaining)} · ${minutesOf(progress.seconds)} min walk`;
  else if (noPath) status = 'Walking path not mapped yet';
  else status = 'Finding a walking route…';
  const next = route && progress?.next && !arrived ? progress.next : null;
  const aim = fix && !arrived ? (route ? aimOf(route, fix) : plan?.kind === 'here' ? destination : null) : null;
  const bearing = aim && fix ? bearingDegrees(fix, aim) : null;
  const angle = bearing === null ? 0 : heading === null ? bearing : relativeAngle(bearing, heading);
  return (
    <View style={styles.bar}>
      <View style={styles.row}>
        {arrived ? (
          <View style={[styles.tile, { backgroundColor: alpha(color.success, 0.18) }]}>
            <Icon name="checkCircle" size={24} color={color.success} />
          </View>
        ) : bearing !== null ? (
          <View style={[styles.tile, styles.tileArrow]} accessibilityLabel={`Head ${compassWord(bearing)}`}>
            <View style={{ transform: [{ rotate: `${Math.round(angle)}deg` }] }}>
              <Icon name="arrowUp" size={24} color={color.white} />
            </View>
          </View>
        ) : noPath ? (
          <View style={[styles.tile, { backgroundColor: alpha(color.warning, 0.16) }]}>
            <Icon name="noPath" size={22} color={color.warning} />
          </View>
        ) : (
          <View style={[styles.tile, { backgroundColor: alpha(info.color, 0.18) }]}>
            <Icon name={info.icon} size={22} color={info.color} />
          </View>
        )}
        <View style={styles.flex}>
          <View style={styles.tags}>
            <StatusPill label={info.one} tone="neutral" dot={false} />
            {route && fix && !arrived ? (
              <AppText variant="caption" color={color.textMuted}>
                {routeSourceLabel(route)}
              </AppText>
            ) : null}
          </View>
          <AppText variant="label">
            {destination.name}
          </AppText>
          <AppText variant="caption" color={arrived ? color.success : noPath ? color.warning : MAP.fg} tabular>
            {status}
          </AppText>
          {next ? (
            <AppText variant="caption" color={color.textMuted}>
              {next.turn === 'arrive' ? `Arrive in ${formatDistance(progress?.toNext ?? 0)}` : `In ${formatDistance(progress?.toNext ?? 0)}: ${stepText(next)}`}
            </AppText>
          ) : null}
        </View>
        <IconButton icon="close" label="End directions" variant="ghost" size={36} onPress={onClose} />
      </View>
      {noPath && onRecordPath ? (
        <Button label="Record this path" icon="record" compact onPress={onRecordPath} style={styles.barButton} />
      ) : (
        <Button
          label={walking ? (arrived ? 'Done' : 'Stop') : 'Start walking'}
          icon={walking ? (arrived ? 'check' : 'stop') : 'walk'}
          variant={walking ? 'secondary' : 'primary'}
          compact
          onPress={onWalk}
          style={styles.barButton}
        />
      )}
    </View>
  );
}

/**
 * Which way to walk and how far: a round arrow that turns with the phone (north up without a
 * compass) towards the route's next bend, the distance and walking time left along the paths,
 * and the next turn. Or what is needed first.
 */
function Guidance({ trip, fix, heading, access, onAllow }: { trip: Trip; fix: LiveFix | null; heading: number | null; access: LocationAccess; onAllow(): void }) {
  const { accents, color } = useTokens();
  const MAP = accents[moduleAccent.map];
  const styles = useStyles();
  if (!fix || !trip.plan) {
    return (
      <View style={styles.prompt}>
        <Icon name="myLocation" size={18} color={MAP.fg} />
        <AppText variant="caption" color={color.textMuted} style={styles.flex}>
          {access === 'granted'
            ? 'Finding where you are…'
            : access === 'unavailable'
              ? 'Location isn’t available here, so the way there can’t be shown.'
              : 'Allow location to see the way there, how far it is and how long the walk takes.'}
        </AppText>
        {access === 'undetermined' || (access === 'blocked' && Platform.OS !== 'web') ? (
          <Chip accent={moduleAccent.map} label={access === 'blocked' ? 'Settings' : 'Allow'} onPress={onAllow} />
        ) : null}
      </View>
    );
  }
  if (trip.arrived) {
    return (
      <View style={styles.guide}>
        <View style={[styles.arrow, styles.arrowHere]}>
          <Icon name="checkCircle" size={24} color={color.success} />
        </View>
        <AppText variant="headline" color={color.success} style={styles.flex}>
          You’re here
        </AppText>
      </View>
    );
  }
  if (trip.asking && trip.plan.kind === 'none') {
    return (
      <View style={styles.prompt}>
        <Icon name="directions" size={18} color={MAP.fg} />
        <AppText variant="caption" color={color.textMuted} style={styles.flex}>
          Finding a walking route along the mapped paths…
        </AppText>
      </View>
    );
  }
  const { plan, progress } = trip;
  let aim: GeoPoint;
  let meters: number;
  let minutes: number;
  let next: string | null = null;
  if (plan.kind === 'route') {
    aim = aimOf(plan.route, fix);
    meters = progress?.remaining ?? plan.route.meters + plan.route.startGap + plan.route.endGap;
    minutes = minutesOf(progress?.seconds ?? plan.route.seconds);
    const step = progress?.next;
    if (step && step.turn !== 'arrive') next = `In ${formatDistance(progress?.toNext ?? 0)}: ${stepText(step)}`;
  } else if (plan.kind === 'here') {
    aim = trip.destination;
    meters = plan.meters;
    minutes = 1;
  } else {
    return null;
  }
  const bearing = bearingDegrees(fix, aim);
  // With the compass the arrow turns with the phone; without it, it points as on the map (north up).
  const angle = heading === null ? bearing : relativeAngle(bearing, heading);
  const way = compassWord(bearing);
  return (
    <View style={styles.guide}>
      <View style={[styles.arrow, { transform: [{ rotate: `${Math.round(angle)}deg` }] }]} accessibilityLabel={`Head ${way}`}>
        <Icon name="arrowUp" size={24} color={color.white} />
      </View>
      <View style={styles.flex}>
        <AppText variant="headline" tabular>
          {formatDistance(meters)}
          <AppText variant="caption" color={color.textMuted}>
            {plan.kind === 'here' ? '  ·  it’s just here' : `  ·  about ${minutes} min walk`}
          </AppText>
        </AppText>
        <AppText variant="caption" color={color.textMuted}>
          Head {way}
          {heading !== null ? `: it’s ${turnHint(bearing, heading)}` : ''}
        </AppText>
        {next ? (
          <AppText variant="caption" color={MAP.fg}>
            {next}
          </AppText>
        ) : null}
        {fix.accuracy && fix.accuracy > 40 ? (
          <AppText variant="caption" color={color.warning}>
            GPS is rough here (within {Math.round(fix.accuracy)} m)
          </AppText>
        ) : null}
      </View>
    </View>
  );
}

const useStyles = createStyles((_c, scheme, { color }) => ({
  flex: { flex: 1 },
  card: { gap: space.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  rowEnd: { justifyContent: 'flex-end' },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  placeIcon: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  prompt: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md, borderRadius: radius.input, backgroundColor: color.fill },
  guide: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  arrow: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: color.primary },
  arrowHere: { backgroundColor: alpha(color.success, 0.14) },
  noPath: { gap: space.sm, padding: space.md, borderRadius: radius.input, backgroundColor: alpha(color.warning, 0.1) },
  noPathIcon: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: alpha(color.warning, 0.16) },
  steps: { gap: space.xxs },
  stepsHead: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 32 },
  step: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: space.xs, paddingHorizontal: space.sm, borderRadius: radius.input },
  stepIcon: { width: 20, alignItems: 'center' },
  bar: {
    gap: space.md,
    padding: space.md,
    borderRadius: radius.card,
    backgroundColor: color.card,
    ...softShadow(scheme),
  },
  tile: { width: 56, height: 56, borderRadius: radius.input, alignItems: 'center', justifyContent: 'center' },
  tileArrow: { backgroundColor: color.primary },
  tags: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  barButton: { alignSelf: 'stretch' },
}));
