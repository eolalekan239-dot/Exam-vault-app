import { Platform, View } from 'react-native';

import { Icon } from '@/components/icon';
import { AppText } from '@/components/text';
import type { LiveFix, LocationAccess } from '@/hooks/use-live-location';
import { createStyles, useTokens } from '@/theme';
import { alpha, moduleAccent, radius, softShadow, space } from '@/theme/tokens';
import { StatusPill } from '@/ui/badges';
import { Button, IconButton } from '@/ui/button';
import { Chip } from '@/ui/chip';
import { categoryInfo } from '@/utils/campus';
import type { Destination } from '@/utils/campus-places';
import { aimOf, routeNote, type WalkRoute } from '@/utils/campus-route';
import { bearingDegrees, compassWord, formatDistance, relativeAngle, turnHint, walkMinutes } from '@/utils/geo';

/** Where the student is going, and how: worked out afresh with each GPS fix. */
export type Trip = {
  destination: Destination;
  /** The way there, from where the phone is; null until the phone knows where it is. */
  route: WalkRoute | null;
  /** They're there (within the GPS's margin). */
  arrived: boolean;
};

/**
 * The place window over the map, as the map was first built: the place's own colour, its name and
 * kind with a close button, which way to walk and how far, then "Walk here" with save or edit,
 * share, full screen and delete beside it. It updates with every GPS fix.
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
}) {
  const { color } = useTokens();
  const styles = useStyles();
  const { destination } = trip;
  const info = categoryInfo(destination.category);
  return (
    <View style={styles.card}>
      <View style={styles.row}>
        <View style={[styles.placeIcon, { backgroundColor: info.color }]}>
          <Icon name={info.icon} size={20} color={color.white} />
        </View>
        <View style={styles.flex}>
          <AppText variant="headline" numberOfLines={2}>
            {destination.name}
          </AppText>
          <AppText variant="caption" color={color.textMuted} numberOfLines={1}>
            {destination.saved ? `Your place · ${info.one}` : `${destination.kind} · OpenStreetMap`}
          </AppText>
        </View>
        <IconButton icon="close" label="Close place" size={34} onPress={onClose} />
      </View>
      {destination.note ? (
        <AppText variant="caption" color={color.textMuted}>
          {destination.note}
        </AppText>
      ) : null}
      <Guidance trip={trip} fix={fix} heading={heading} access={access} onAllow={onAllow} />
      {trip.route && !trip.arrived ? (
        <AppText variant="caption" color={color.textFaint}>
          {routeNote(trip.route)}
          {trip.route.kind === 'straight' && trip.route.reason !== 'close' ? '. Follow the paths and roads, and watch the distance drop.' : '.'}
        </AppText>
      ) : null}
      <View style={styles.row}>
        <Button
          label={walking ? (trip.arrived ? 'Done' : 'Stop') : 'Walk here'}
          icon={walking ? (trip.arrived ? 'check' : 'stop') : 'walk'}
          variant={walking ? 'secondary' : 'primary'}
          accessibilityHint={walking ? undefined : 'Follows you on a full-screen map as you walk there'}
          onPress={onWalk}
          style={styles.flex}
        />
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
 * The place card floating at the bottom of the full-screen map: which way to head, the place,
 * the distance and time left, Start or Stop, and a close button.
 */
export function DirectionsBar({
  trip,
  fix,
  heading,
  walking,
  onWalk,
  onClose,
}: {
  trip: Trip;
  fix: LiveFix | null;
  heading: number | null;
  walking: boolean;
  onWalk(): void;
  onClose(): void;
}) {
  const { accents, color } = useTokens();
  const MAP = accents[moduleAccent.map];
  const styles = useStyles();
  const { destination, route, arrived } = trip;
  const info = categoryInfo(destination.category);
  let status: string;
  if (arrived) status = 'You’re here';
  else if (route && fix) status = `${formatDistance(route.meters)} · ${walkMinutes(route.meters)} min walk`;
  else status = 'Finding where you are…';
  const aim = route && fix && !arrived ? aimOf(route, fix) : null;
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
        ) : (
          <View style={[styles.tile, { backgroundColor: alpha(info.color, 0.18) }]}>
            <Icon name={info.icon} size={22} color={info.color} />
          </View>
        )}
        <View style={styles.flex}>
          <View style={styles.tags}>
            <StatusPill label={info.one} tone="neutral" dot={false} />
            {route && fix && !arrived ? (
              <AppText variant="caption" color={color.textMuted} numberOfLines={1}>
                {route.kind === 'paths' ? 'Along paths' : 'Straight line'}
              </AppText>
            ) : null}
          </View>
          <AppText variant="label" numberOfLines={1}>
            {destination.name}
          </AppText>
          <AppText variant="caption" color={arrived ? color.success : MAP.fg} tabular numberOfLines={1}>
            {status}
          </AppText>
        </View>
        <IconButton icon="close" label="End directions" variant="ghost" size={36} onPress={onClose} />
      </View>
      <Button
        label={walking ? (arrived ? 'Done' : 'Stop') : 'Start walking'}
        icon={walking ? (arrived ? 'check' : 'stop') : 'walk'}
        variant={walking ? 'secondary' : 'primary'}
        compact
        onPress={onWalk}
        style={styles.barButton}
      />
    </View>
  );
}

/**
 * Which way to walk and how far: a round arrow that turns with the phone (north up without a
 * compass), the distance and walking time, and the heading in words. Or what is needed first.
 */
function Guidance({ trip, fix, heading, access, onAllow }: { trip: Trip; fix: LiveFix | null; heading: number | null; access: LocationAccess; onAllow(): void }) {
  const { accents, color } = useTokens();
  const MAP = accents[moduleAccent.map];
  const styles = useStyles();
  if (!fix || !trip.route) {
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
  const { route } = trip;
  const aim = aimOf(route, fix);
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
          {formatDistance(route.meters)}
          <AppText variant="caption" color={color.textMuted}>{`  ·  about ${walkMinutes(route.meters)} min walk`}</AppText>
        </AppText>
        <AppText variant="caption" color={color.textMuted}>
          Head {way}
          {heading !== null ? `: it’s ${turnHint(bearing, heading)}` : ''}
          {route.kind === 'paths' ? ' · along paths' : ''}
        </AppText>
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
  placeIcon: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  prompt: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md, borderRadius: radius.input, backgroundColor: color.fill },
  guide: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  arrow: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: color.primary },
  arrowHere: { backgroundColor: alpha(color.success, 0.14) },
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
