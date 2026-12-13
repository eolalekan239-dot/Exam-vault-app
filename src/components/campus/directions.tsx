import { Platform, StyleSheet, View } from 'react-native';

import { Icon, type IconName } from '@/components/icon';
import { AppText } from '@/components/text';
import type { LiveFix, LocationAccess } from '@/hooks/use-live-location';
import { createStyles, useTokens } from '@/theme';
import { alpha, moduleAccent, radius, space } from '@/theme/tokens';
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
 * The place card in the map's bottom sheet: the place, the live walking time, distance and
 * heading in one row, a full-width Navigate button, and what else can be done with it.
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
        <View style={[styles.placeIcon, { backgroundColor: alpha(info.color, 0.18) }]}>
          <Icon name={info.icon} size={22} color={info.color} />
        </View>
        <View style={styles.flex}>
          <AppText variant="caption" color={color.textMuted} numberOfLines={1}>
            {destination.saved ? `Your place · ${info.one}` : `${destination.kind} · OpenStreetMap`}
          </AppText>
          <AppText variant="headline" numberOfLines={2}>
            {destination.name}
          </AppText>
        </View>
        <IconButton icon="close" label="Close directions" size={36} onPress={onClose} />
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
          label={walking ? (trip.arrived ? 'Done' : 'Stop') : 'Navigate'}
          icon={walking ? (trip.arrived ? 'check' : 'stop') : 'navigate'}
          variant={walking ? 'secondary' : 'primary'}
          accessibilityHint={walking ? undefined : 'Follows you on a full-screen map as you walk there'}
          onPress={onWalk}
          style={styles.flex}
        />
        <IconButton icon="expand" label="Full-screen map" size={52} onPress={onFullScreen} />
        <IconButton icon="share" label="Share place" size={52} onPress={onShare} />
      </View>
      {onSave || onEdit || onDelete ? (
        <View style={styles.more}>
          {onSave ? <Action icon="bookmark" label="Save to my places" onPress={onSave} /> : null}
          {onEdit ? <Action icon="edit" label="Edit" onPress={onEdit} /> : null}
          {onDelete ? <Action icon="trash" label="Delete" onPress={onDelete} danger /> : null}
        </View>
      ) : null}
    </View>
  );
}

function Action({ icon, label, onPress, danger }: { icon: IconName; label: string; onPress(): void; danger?: boolean }) {
  return <Button label={label} icon={icon} variant={danger ? 'danger' : 'ghost'} compact onPress={onPress} />;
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
 * The trip's telemetry: walking time, distance and which way to head (an arrow that turns with
 * the phone), or what's needed to work them out.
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
      <View style={[styles.stats, styles.arrived]}>
        <Icon name="checkCircle" size={22} color={color.success} />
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
  const minutes = walkMinutes(route.meters);
  const way = compassWord(bearing);
  return (
    <View style={styles.guide}>
      <View style={styles.stats}>
        <Stat icon="clock" value={`${minutes} min`} label="walk" />
        <View style={styles.statDivider} />
        <Stat icon="walk" value={formatDistance(route.meters)} label={route.kind === 'paths' ? 'by path' : 'away'} />
        <View style={styles.statDivider} />
        <View style={styles.stat} accessible accessibilityLabel={`Head ${way}`}>
          <View style={[styles.arrow, { transform: [{ rotate: `${Math.round(angle)}deg` }] }]}>
            <Icon name="arrowUp" size={14} color={color.white} />
          </View>
          <AppText variant="caption" color={color.textMuted} numberOfLines={1}>
            {way}
          </AppText>
        </View>
      </View>
      {heading !== null ? (
        <AppText variant="caption" color={color.textMuted}>
          Head {compassWord(bearing)}: it’s {turnHint(bearing, heading)}
        </AppText>
      ) : null}
      {fix.accuracy && fix.accuracy > 40 ? (
        <AppText variant="caption" color={color.warning}>
          GPS is rough here (within {Math.round(fix.accuracy)} m)
        </AppText>
      ) : null}
    </View>
  );
}

function Stat({ icon, value, label }: { icon: IconName; value: string; label: string }) {
  const { accents, color } = useTokens();
  const MAP = accents[moduleAccent.map];
  const styles = useStyles();
  return (
    <View style={styles.stat} accessible accessibilityLabel={`${value} ${label}`}>
      <View style={styles.statTop}>
        <Icon name={icon} size={15} color={MAP.fg} />
        <AppText variant="headline" tabular numberOfLines={1}>
          {value}
        </AppText>
      </View>
      <AppText variant="caption" color={color.textMuted} numberOfLines={1}>
        {label}
      </AppText>
    </View>
  );
}

const useStyles = createStyles((_c, _scheme, { color }) => ({
  flex: { flex: 1 },
  card: { gap: space.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  more: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  placeIcon: { width: 48, height: 48, borderRadius: radius.input, alignItems: 'center', justifyContent: 'center' },
  prompt: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md, borderRadius: radius.input, backgroundColor: color.card },
  guide: { gap: space.xs },
  stats: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingVertical: space.md,
    paddingHorizontal: space.sm,
    borderRadius: radius.input,
    backgroundColor: color.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: color.border,
  },
  arrived: { backgroundColor: alpha(color.success, 0.12), borderColor: alpha(color.success, 0.3) },
  stat: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space.xxs, minWidth: 0 },
  statTop: { flexDirection: 'row', alignItems: 'center', gap: space.xs, minHeight: 26 },
  statDivider: { width: StyleSheet.hairlineWidth, alignSelf: 'stretch', backgroundColor: color.borderStrong },
  arrow: { width: 26, height: 26, borderRadius: 13, alignItems: 'center', justifyContent: 'center', backgroundColor: color.primary },
  bar: {
    gap: space.md,
    padding: space.md,
    borderRadius: radius.card,
    backgroundColor: color.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: color.borderStrong,
  },
  tile: { width: 56, height: 56, borderRadius: radius.input, alignItems: 'center', justifyContent: 'center' },
  tileArrow: { backgroundColor: color.primary },
  tags: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  barButton: { alignSelf: 'stretch' },
}));
