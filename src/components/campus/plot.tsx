import { useImperativeHandle, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import type { CampusMapProps } from '@/components/campus/types';
import { Icon } from '@/components/icon';
import { PressableScale } from '@/components/pressable-scale';
import { AppText } from '@/components/text';
import { Radius } from '@/constants/theme';
import type { CampusPin } from '@/store/types';
import { createStyles, useColors } from '@/theme';
import { categoryInfo } from '@/utils/campus';
import { distanceMeters, plotPoints, scaleBar } from '@/utils/geo';

type Spot = { x: number; y: number };

const GRID = [0.25, 0.5, 0.75];

/** The student shows on the plan when they're this close to one of the places, so a far-away phone doesn't shrink the campus to a dot. */
const NEARBY = 3000;

/**
 * A plan of the student's places, to scale and north up, drawn without map tiles: it works
 * offline, on the web, and in Android builds that have no Google Maps key.
 */
export function CampusPlot({ ref, pins, selectedId, user, route, onSelect }: CampusMapProps) {
  const styles = useStyles();
  const colors = useColors();
  const [size, setSize] = useState({ width: 0, height: 0 });

  useImperativeHandle(ref, () => ({ focus() {}, fit() {}, centre: () => null }), []);

  const here = user && (!pins.length || pins.some((p) => distanceMeters(user, p) <= NEARBY)) ? user : null;
  const points = here ? [...pins, here] : pins;
  const { positions, metersPerPixel } = plotPoints(points, size.width, size.height, 48);
  const me = here ? positions[pins.length] : null;
  const target = route ? positions[pins.findIndex((p) => p.id === selectedId)] : undefined;
  const scale = scaleBar(metersPerPixel, size.width * 0.3);

  return (
    <View
      style={styles.plot}
      onLayout={(e) => setSize({ width: e.nativeEvent.layout.width, height: e.nativeEvent.layout.height })}
      accessibilityLabel={`Plan of ${pins.length} campus ${pins.length === 1 ? 'place' : 'places'}`}>
      <Pressable style={StyleSheet.absoluteFill} onPress={() => onSelect(undefined)} accessible={false} />
      {GRID.map((at) => (
        <View key={`v${at}`} style={[styles.gridV, { left: `${at * 100}%` }]} />
      ))}
      {GRID.map((at) => (
        <View key={`h${at}`} style={[styles.gridH, { top: `${at * 100}%` }]} />
      ))}
      {size.width ? (
        <>
          {me && target ? <Line from={me} to={target} color={colors.goldFill} /> : null}
          {pins.map((pin, i) => (
            <PlotPin
              key={pin.id}
              pin={pin}
              at={positions[i]}
              width={size.width}
              selected={pin.id === selectedId}
              dim={!!selectedId && pin.id !== selectedId}
              onPress={() => onSelect(pin.id)}
            />
          ))}
          {me ? <View style={[styles.me, { left: me.x - 8, top: me.y - 8 }]} accessibilityLabel="You are here" /> : null}
          {points.length ? (
            <View style={styles.scale}>
              <View style={[styles.scaleBar, { width: scale.pixels }]} />
              <AppText variant="small" color={colors.textMuted}>
                {scale.label}
              </AppText>
            </View>
          ) : (
            <View style={styles.empty}>
              <Icon name="map" size={28} color={colors.textMuted} />
              <AppText variant="small" style={styles.center}>
                Places you add show here, to scale, with north up.
              </AppText>
            </View>
          )}
        </>
      ) : null}
      <View style={styles.north}>
        <Icon name="arrowUp" size={14} color={colors.textMuted} />
        <AppText variant="smallStrong" color={colors.textMuted}>
          N
        </AppText>
      </View>
    </View>
  );
}

function PlotPin({ pin, at, width, selected, dim, onPress }: { pin: CampusPin; at: Spot; width: number; selected: boolean; dim: boolean; onPress: () => void }) {
  const styles = useStyles();
  const colors = useColors();
  const info = categoryInfo(pin.category);
  // On the right-hand side the name goes to the left of the dot, so it isn't cut off.
  const flip = at.x > width * 0.6;
  return (
    <PressableScale
      scaleTo={0.9}
      hitSlop={8}
      onPress={onPress}
      accessibilityLabel={`${pin.name}, ${info.one}`}
      style={[
        styles.pin,
        flip ? { right: width - at.x - 9, flexDirection: 'row-reverse' } : { left: at.x - 9 },
        { top: at.y - 9, opacity: dim ? 0.5 : 1, zIndex: selected ? 2 : 1 },
      ]}>
      <View style={[styles.dot, { backgroundColor: info.color }, selected && { borderColor: colors.goldFill, transform: [{ scale: 1.3 }] }]} />
      <AppText variant={selected ? 'smallStrong' : 'small'} color={colors.text} numberOfLines={1} style={styles.label}>
        {pin.name}
      </AppText>
    </PressableScale>
  );
}

/** A straight line between two spots: a thin bar, turned to the right angle. */
function Line({ from, to, color }: { from: Spot; to: Spot; color: string }) {
  const styles = useStyles();
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  return (
    <View
      style={[
        styles.line,
        { backgroundColor: color, width: length, left: (from.x + to.x) / 2 - length / 2, top: (from.y + to.y) / 2 - 1.5, transform: [{ rotate: `${angle}rad` }] },
      ]}
    />
  );
}

const useStyles = createStyles((c) => ({
  plot: { flex: 1, backgroundColor: c.surface, overflow: 'hidden' },
  gridV: { position: 'absolute', top: 0, bottom: 0, width: StyleSheet.hairlineWidth, backgroundColor: c.border, pointerEvents: 'none' },
  gridH: { position: 'absolute', left: 0, right: 0, height: StyleSheet.hairlineWidth, backgroundColor: c.border, pointerEvents: 'none' },
  pin: { position: 'absolute', flexDirection: 'row', alignItems: 'center', gap: 4, maxWidth: 150 },
  dot: { width: 18, height: 18, borderRadius: 9, borderWidth: 2, borderColor: '#FFFFFF' },
  label: { flexShrink: 1, textShadowColor: c.surface, textShadowRadius: 3 },
  me: { position: 'absolute', width: 16, height: 16, borderRadius: 8, backgroundColor: '#2F80ED', borderWidth: 3, borderColor: '#FFFFFF', boxShadow: '0 0 0 6px rgba(47,128,237,0.25)', pointerEvents: 'none' },
  line: { position: 'absolute', height: 3, borderRadius: Radius.pill, pointerEvents: 'none' },
  north: { position: 'absolute', top: 10, left: 10, alignItems: 'center', pointerEvents: 'none' },
  scale: { position: 'absolute', left: 12, bottom: 10, gap: 2, pointerEvents: 'none' },
  scaleBar: { height: 4, borderRadius: 2, backgroundColor: c.textMuted },
  empty: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center', gap: 8, padding: 32, pointerEvents: 'none' },
  center: { textAlign: 'center' },
}));
