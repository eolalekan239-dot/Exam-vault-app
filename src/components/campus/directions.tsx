import { Platform, View } from 'react-native';

import { Icon } from '@/components/icon';
import { AppText } from '@/components/text';
import { Card, Chip, GhostButton, PrimaryButton, IconButton } from '@/components/ui';
import { Radius, Spacing } from '@/constants/theme';
import type { LiveFix, LocationAccess } from '@/hooks/use-live-location';
import { createStyles, useColors } from '@/theme';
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

/** The place card: where it is, the live distance and walking time, and what to do. */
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
  const styles = useStyles();
  const colors = useColors();
  const { destination } = trip;
  const info = categoryInfo(destination.category);
  return (
    <Card style={styles.card}>
      <View style={styles.row}>
        <View style={[styles.placeIcon, { backgroundColor: info.color }]}>
          <Icon name={info.icon} size={20} color="#FFFFFF" />
        </View>
        <View style={styles.flex}>
          <AppText variant="heading" numberOfLines={2}>
            {destination.name}
          </AppText>
          <AppText variant="small" numberOfLines={1}>
            {destination.saved ? `Your place · ${info.one}` : `${destination.kind} · from OpenStreetMap`}
          </AppText>
        </View>
        <IconButton icon="close" label="Close directions" onPress={onClose} size={34} />
      </View>
      {destination.note ? <AppText variant="small">{destination.note}</AppText> : null}
      <Guidance trip={trip} fix={fix} heading={heading} access={access} onAllow={onAllow} />
      {trip.route && !trip.arrived ? (
        <AppText variant="small" color={colors.textMuted}>
          {routeNote(trip.route)}
          {trip.route.kind === 'straight' && trip.route.reason !== 'close' ? '. Follow the paths and roads, and watch the distance drop.' : '.'}
        </AppText>
      ) : null}
      <View style={styles.row}>
        <PrimaryButton
          label={walking ? (trip.arrived ? 'Done' : 'Stop') : 'Start walking'}
          icon={walking ? 'stop' : 'walk'}
          onPress={onWalk}
          style={styles.flex}
        />
        <IconButton icon="expand" label="Full-screen map" onPress={onFullScreen} />
        <IconButton icon="share" label="Share place" onPress={onShare} />
      </View>
      {onSave || onEdit || onDelete ? (
        <View style={styles.row}>
          {onSave ? <GhostButton label="Save to my places" icon="bookmark" onPress={onSave} style={styles.flex} /> : null}
          {onEdit ? <GhostButton label="Edit" icon="edit" onPress={onEdit} style={styles.flex} /> : null}
          {onDelete ? <GhostButton label="Delete" icon="trash" tone="danger" onPress={onDelete} style={styles.flex} /> : null}
        </View>
      ) : null}
    </Card>
  );
}

/** The compact card at the bottom of the full-screen map. */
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
  const styles = useStyles();
  const colors = useColors();
  const { destination, route, arrived } = trip;
  let headline: string;
  let detail: string;
  if (arrived) {
    headline = 'You’re here';
    detail = destination.name;
  } else if (route && fix) {
    headline = `${formatDistance(route.meters)} · ${walkMinutes(route.meters)} min`;
    detail = `${destination.name} · ${route.kind === 'paths' ? 'along paths' : 'straight line'}`;
  } else {
    headline = destination.name;
    detail = 'Finding where you are…';
  }
  const aim = route && fix && !arrived ? aimOf(route, fix) : null;
  const bearing = aim && fix ? bearingDegrees(fix, aim) : null;
  const angle = bearing === null ? 0 : heading === null ? bearing : relativeAngle(bearing, heading);
  return (
    <View style={styles.bar}>
      {arrived ? (
        <View style={[styles.arrowSmall, { backgroundColor: colors.success }]}>
          <Icon name="check" size={20} color="#FFFFFF" />
        </View>
      ) : bearing !== null ? (
        <View style={[styles.arrowSmall, { transform: [{ rotate: `${Math.round(angle)}deg` }] }]} accessibilityLabel={`Head ${compassWord(bearing)}`}>
          <Icon name="arrowUp" size={20} color={colors.onAccent} />
        </View>
      ) : null}
      <View style={styles.flex}>
        <AppText variant="bodyStrong" numberOfLines={1} color={arrived ? colors.success : colors.text}>
          {headline}
        </AppText>
        <AppText variant="small" numberOfLines={1}>
          {detail}
        </AppText>
      </View>
      <Chip label={walking ? (arrived ? 'Done' : 'Stop') : 'Start'} icon={walking ? 'stop' : 'walk'} selected={!walking} onPress={onWalk} />
      <IconButton icon="close" label="End directions" onPress={onClose} size={34} />
    </View>
  );
}

/** How far the place is along the way and how long the walk, with an arrow that turns with the phone. */
function Guidance({ trip, fix, heading, access, onAllow }: { trip: Trip; fix: LiveFix | null; heading: number | null; access: LocationAccess; onAllow(): void }) {
  const styles = useStyles();
  const colors = useColors();
  if (!fix || !trip.route) {
    return (
      <View style={styles.prompt}>
        <Icon name="myLocation" size={18} color={colors.accent} />
        <AppText variant="small" style={styles.flex}>
          {access === 'granted'
            ? 'Finding where you are…'
            : access === 'unavailable'
              ? 'Location isn’t available here, so the way there can’t be shown.'
              : 'Allow location to see the way there, how far it is and how long the walk takes.'}
        </AppText>
        {access === 'undetermined' || (access === 'blocked' && Platform.OS !== 'web') ? (
          <Chip label={access === 'blocked' ? 'Settings' : 'Allow'} onPress={onAllow} />
        ) : null}
      </View>
    );
  }
  if (trip.arrived) {
    return (
      <View style={styles.prompt}>
        <Icon name="checkCircle" size={22} color={colors.success} />
        <AppText variant="bodyStrong" color={colors.success} style={styles.flex}>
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
  return (
    <View style={styles.guide}>
      <View style={[styles.arrow, { transform: [{ rotate: `${Math.round(angle)}deg` }] }]} accessibilityLabel={`Head ${compassWord(bearing)}`}>
        <Icon name="arrowUp" size={24} color={colors.onAccent} />
      </View>
      <View style={styles.flex}>
        <AppText variant="heading">
          {formatDistance(route.meters)}
          <AppText variant="small">{`  ·  about ${walkMinutes(route.meters)} min walk`}</AppText>
        </AppText>
        <AppText variant="small">
          Head {compassWord(bearing)}
          {heading !== null ? `: it’s ${turnHint(bearing, heading)}` : ''}
        </AppText>
        {fix.accuracy && fix.accuracy > 40 ? (
          <AppText variant="small" color={colors.textMuted}>
            GPS is rough here (within {Math.round(fix.accuracy)} m)
          </AppText>
        ) : null}
      </View>
    </View>
  );
}

const useStyles = createStyles((c) => ({
  flex: { flex: 1 },
  card: { gap: Spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  placeIcon: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  prompt: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  guide: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  arrow: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: c.accentFill },
  arrowSmall: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: c.accentFill },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    padding: Spacing.md,
    borderRadius: Radius.lg,
    backgroundColor: c.surfaceRaised,
    borderWidth: 1,
    borderColor: c.border,
    boxShadow: c.shadowRaised,
  },
}));
