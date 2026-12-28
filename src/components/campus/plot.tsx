import { useImperativeHandle, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import type { CampusMapProps } from '@/components/campus/types';
import { Icon } from '@/components/icon';
import { AppText } from '@/components/text';
import type { CampusCategory } from '@/store/types';
import { createStyles, useTokens } from '@/theme';
import { alpha, radius, space } from '@/theme/tokens';
import { PressableScale } from '@/ui/pressable-scale';
import { categoryInfo } from '@/utils/campus';
import { distanceMeters, plotPoints, scaleBar, type GeoPoint } from '@/utils/geo';

type Spot = { x: number; y: number };

const GRID = [0.25, 0.5, 0.75];

/** The student shows on the plan when they're this close to one of the places, so a far-away phone doesn't shrink the campus to a dot. */
const NEARBY = 3000;

/**
 * A plan of the student's places, to scale and north up, drawn without map tiles: it works
 * offline, on the web, and in Android builds that have no Google Maps key.
 */
/** The most stretches of shared-map path the plan draws (each is a view of its own). */
const MAX_PATH_LINES = 400;

export function CampusPlot({ ref, pins, places, destination, destinationColor, selectedId, user, route, links, paths, recording, marks, padding, onSelect }: CampusMapProps) {
  const { color, mapColor } = useTokens();
  const styles = useStyles();
  const [size, setSize] = useState({ width: 0, height: 0 });

  useImperativeHandle(ref, () => ({ focus() {}, fit() {}, follow() {}, centre: () => null, span: () => null }), []);

  const spots: PlotSpot[] = [
    ...pins.map((pin) => ({ id: pin.id, name: pin.name, category: pin.category, lat: pin.lat, lon: pin.lon, faint: false })),
    ...(places ?? []).filter((p) => p.id !== destination?.id).map((p) => ({ ...p, faint: true })),
    ...(destination && !destination.saved ? [{ ...destination, faint: false, tint: destinationColor }] : []),
    ...(marks ?? []).map((m) => ({ id: m.id, name: m.title, category: 'other' as const, lat: m.point.lat, lon: m.point.lon, faint: false, tint: m.color })),
  ];
  // The walk being recorded: a line for each part the GPS followed, and the gaps between them.
  const walkLines = (recording?.lines ?? []).filter((line) => line.length > 0);
  const walk = walkLines.flat();
  const gaps = recording?.gaps ?? [];
  const gapPoints = gaps.flat();
  const here = user && (!spots.length || walk.length || spots.some((p) => distanceMeters(user, p) <= NEARBY)) ? user : null;
  const way = route && route.length > 1 ? route : [];
  // Shared-map paths: drawn when there aren't too many to draw as views.
  const pathLines = (paths ?? []).filter((p) => p.points.length > 1);
  const pathCount = pathLines.reduce((n, p) => n + p.points.length - 1, 0);
  const drawPaths = pathCount <= MAX_PATH_LINES ? pathLines : [];
  const pathPoints = drawPaths.flatMap((p) => p.points);
  // The walk to and from the paths, dotted: both ends of each, after the paths.
  const linkPairs = way.length ? (links ?? []) : [];
  const linkPoints = linkPairs.flat();
  const points: GeoPoint[] = [...spots, ...(here ? [here] : []), ...way, ...walk, ...gapPoints, ...pathPoints, ...linkPoints];
  // Room for the buttons floating over the plan (and, in full screen, the search and directions), so no place hides under them.
  const edge = { top: 56 + (padding?.top ?? 0), right: 60 + (padding?.right ?? 0), bottom: 40 + (padding?.bottom ?? 0), left: 36 + (padding?.left ?? 0) };
  const plotted = plotPoints(points, Math.max(1, size.width - edge.left - edge.right), Math.max(1, size.height - edge.top - edge.bottom), 0);
  const positions = plotted.positions.map((at) => ({ x: at.x + edge.left, y: at.y + edge.top }));
  const { metersPerPixel } = plotted;
  const me = here ? positions[spots.length] : null;
  const wayStart = spots.length + (here ? 1 : 0);
  const wayAt = positions.slice(wayStart, wayStart + way.length);
  // Each walk line's positions follow the route's, in order: where each one starts.
  const walkStart = wayStart + way.length;
  const lineStarts = walkLines.reduce<number[]>((list, line, i) => [...list, i ? list[i - 1] + walkLines[i - 1].length : walkStart], []);
  const walkAt = walkLines.map((line, i) => positions.slice(lineStarts[i], lineStarts[i] + line.length));
  const gapsStart = walkStart + walk.length;
  const gapAt = gaps.map((_, i) => ({ from: positions[gapsStart + 2 * i], to: positions[gapsStart + 2 * i + 1] }));
  // Each path's positions follow the gaps', in order: where each one starts.
  const pathsStart = gapsStart + gapPoints.length;
  const starts = drawPaths.reduce<number[]>((list, p, i) => [...list, i ? list[i - 1] + drawPaths[i - 1].points.length : pathsStart], []);
  const pathAt = drawPaths.map((p, i) => ({ path: p, at: positions.slice(starts[i], starts[i] + p.points.length) }));
  const linksStart = pathsStart + pathPoints.length;
  const linkAt = linkPairs.map((_, i) => ({ from: positions[linksStart + 2 * i], to: positions[linksStart + 2 * i + 1] }));
  const scale = scaleBar(metersPerPixel, size.width * 0.3);

  return (
    <View
      style={styles.plot}
      onLayout={(e) => setSize({ width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height })}
      accessibilityLabel={`Plan of ${spots.length} campus ${spots.length === 1 ? 'place' : 'places'}`}>
      <Pressable style={StyleSheet.absoluteFill} onPress={() => onSelect(undefined)} accessible={false} />
      {GRID.map((at) => (
        <View key={`v${at}`} style={[styles.gridV, { left: `${at * 100}%` }]} />
      ))}
      {GRID.map((at) => (
        <View key={`h${at}`} style={[styles.gridH, { top: `${at * 100}%` }]} />
      ))}
      {size.width ? (
        <>
          {pathAt.map(({ path, at }) =>
            at
              .slice(1)
              .map((to, i) => (
                <Line
                  key={`p${path.id}-${i}`}
                  from={at[i]}
                  to={to}
                  color={path.flagged ? mapColor.pathFlagged : path.restricted ? mapColor.pathRestricted : mapColor.pathOnTiles}
                  thin
                />
              )),
          )}
          {linkAt.map(({ from, to }, i) => (from && to ? <Dotted key={`l${i}`} from={from} to={to} color={mapColor.link} /> : null))}
          {wayAt.slice(1).map((to, i) => (
            <Line key={`r${i}`} from={wayAt[i]} to={to} color={mapColor.route} />
          ))}
          {walkAt.map((at, line) => at.slice(1).map((to, i) => <Line key={`w${line}-${i}`} from={at[i]} to={to} color={mapColor.recording} />))}
          {gapAt.map(({ from, to }, i) => (from && to ? <Dotted key={`g${i}`} from={from} to={to} color={mapColor.recording} /> : null))}
          {spots.map((spot, i) => (
            <PlotPin
              key={spot.id}
              spot={spot}
              at={positions[i]}
              width={size.width}
              selected={spot.id === selectedId}
              dim={spot.faint || (!!selectedId && spot.id !== selectedId)}
              onPress={() => onSelect(spot.id)}
            />
          ))}
          {me ? <View style={[styles.me, { left: me.x - 8, top: me.y - 8 }]} accessibilityLabel="You are here" /> : null}
          {points.length ? (
            <View style={[styles.scale, { bottom: 10 + (padding?.bottom ?? 0), left: 12 + (padding?.left ?? 0) }]}>
              <View style={[styles.scaleBar, { width: scale.pixels }]} />
              <AppText variant="caption" color={color.textMuted} tabular>
                {scale.label}
              </AppText>
            </View>
          ) : (
            <View style={styles.empty}>
              <Icon name="map" size={28} color={color.textMuted} />
              <AppText variant="caption" color={color.textMuted} style={styles.center}>
                Places you add or search for show here, to scale, with north up.
              </AppText>
            </View>
          )}
        </>
      ) : null}
      <View style={[styles.north, { bottom: 10 + (padding?.bottom ?? 0), right: 12 + (padding?.right ?? 0) }]}>
        <Icon name="arrowUp" size={14} color={color.textMuted} />
        <AppText variant="label" color={color.textMuted}>
          N
        </AppText>
      </View>
    </View>
  );
}

type PlotSpot = { id: string; name: string; category: CampusCategory; lat: number; lon: number; faint: boolean; tint?: string };

function PlotPin({ spot, at, width, selected, dim, onPress }: { spot: PlotSpot; at: Spot; width: number; selected: boolean; dim: boolean; onPress: () => void }) {
  const { color } = useTokens();
  const styles = useStyles();
  const info = categoryInfo(spot.category);
  const dot = selected ? 30 : 24;
  // On the right-hand side the name goes to the left of the pin, so it isn't cut off.
  const flip = at.x > width * 0.6;
  return (
    <PressableScale
      scaleTo={0.9}
      hitSlop={8}
      onPress={onPress}
      accessibilityLabel={`${spot.name}, ${info.one}`}
      accessibilityState={{ selected }}
      style={[
        styles.pin,
        flip ? { right: width - at.x - dot / 2, flexDirection: 'row-reverse' } : { left: at.x - dot / 2 },
        { top: at.y - dot / 2, opacity: dim ? 0.5 : 1, zIndex: selected ? 2 : 1 },
      ]}>
      <View style={[styles.dot, { width: dot, height: dot, borderRadius: dot / 2, backgroundColor: spot.tint ?? info.color }, selected && styles.dotSelected]}>
        <Icon name={info.icon} size={selected ? 16 : 13} color={color.white} />
      </View>
      <View style={[styles.label, selected && styles.labelSelected]}>
        <AppText variant={selected ? 'label' : 'caption'} color={color.text}>
          {spot.name}
        </AppText>
      </View>
    </PressableScale>
  );
}

/** A line between two spots: a bar, turned to the right angle. Thin and see-through for the shared map's paths. */
function Line({ from, to, color: tint, thin }: { from: Spot; to: Spot; color: string; thin?: boolean }) {
  const styles = useStyles();
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  const height = thin ? 3 : 5;
  return (
    <View
      style={[
        styles.line,
        {
          backgroundColor: tint,
          opacity: thin ? 0.7 : 1,
          width: length + (thin ? 0 : height),
          height,
          left: (from.x + to.x) / 2 - (length + (thin ? 0 : height)) / 2,
          top: (from.y + to.y) / 2 - height / 2,
          transform: [{ rotate: `${angle}rad` }],
        },
      ]}
    />
  );
}

/** A dotted line between two spots: where the GPS lost a walk, or the walk to and from the paths. */
function Dotted({ from, to, color: tint }: { from: Spot; to: Spot; color: string }) {
  const styles = useStyles();
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  // A dot every 9 px or so, at most 60 (each is a view of its own).
  const count = Math.min(60, Math.max(2, Math.floor(length / 9)));
  return (
    <>
      {Array.from({ length: count + 1 }, (_, i) => (
        <View
          key={i}
          style={[styles.dash, { backgroundColor: tint, left: from.x + ((to.x - from.x) * i) / count - DASH / 2, top: from.y + ((to.y - from.y) * i) / count - DASH / 2 }]}
        />
      ))}
    </>
  );
}

const DASH = 4;

const useStyles = createStyles((_c, _scheme, { color, mapColor }) => ({
  plot: { flex: 1, backgroundColor: mapColor.ground, overflow: 'hidden' },
  gridV: { position: 'absolute', top: 0, bottom: 0, width: StyleSheet.hairlineWidth, backgroundColor: color.border, pointerEvents: 'none' },
  gridH: { position: 'absolute', left: 0, right: 0, height: StyleSheet.hairlineWidth, backgroundColor: color.border, pointerEvents: 'none' },
  pin: { position: 'absolute', flexDirection: 'row', alignItems: 'center', gap: space.xs, maxWidth: 170 },
  dot: { alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: color.white },
  dotSelected: { borderColor: color.accentLight, boxShadow: `0 0 0 4px ${mapColor.youHalo}` },
  label: { flexShrink: 1, paddingHorizontal: space.sm, paddingVertical: space.xxs, borderRadius: radius.pill, backgroundColor: alpha(color.surface, 0.82) },
  labelSelected: { backgroundColor: color.card, boxShadow: `0px 2px 8px ${alpha(color.black, 0.18)}` },
  me: {
    position: 'absolute',
    width: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: mapColor.you,
    borderWidth: 3,
    borderColor: color.white,
    boxShadow: `0 0 0 6px ${mapColor.youHalo}`,
    pointerEvents: 'none',
  },
  line: { position: 'absolute', borderRadius: radius.pill, pointerEvents: 'none' },
  dash: { position: 'absolute', width: DASH, height: DASH, borderRadius: DASH / 2, pointerEvents: 'none' },
  north: { position: 'absolute', alignItems: 'center', pointerEvents: 'none' },
  scale: { position: 'absolute', gap: space.xxs, pointerEvents: 'none' },
  scaleBar: { height: 4, borderRadius: 2, backgroundColor: color.textMuted },
  empty: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center', gap: space.sm, padding: space.xxl, pointerEvents: 'none' },
  center: { textAlign: 'center' },
}));
