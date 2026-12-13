/**
 * A drawn stand-in for a map thumbnail, for the web and for builds without a map key: the
 * campus plan's colours, a few paths and buildings laid out from the place's coordinates (so
 * each place looks a little different) and the pin in the middle. Decorative only.
 */
import { View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';

import { Icon } from '@/components/icon';
import type { CampusCategory } from '@/store/types';
import { createStyles, useTokens } from '@/theme';
import { alpha, placeColor } from '@/theme/tokens';
import { categoryInfo } from '@/utils/campus';

/** A steady pseudo-random sequence from a place's coordinates. */
function seeded(lat: number, lon: number) {
  let x = Math.abs(Math.floor(lat * 1e5) * 31 + Math.floor(lon * 1e5)) % 2147483647 || 7;
  return () => {
    x = (x * 16807) % 2147483647;
    return x / 2147483647;
  };
}

export function MapPlan({ lat, lon, category, height, style }: { lat: number; lon: number; category?: CampusCategory; height: number; style?: StyleProp<ViewStyle> }) {
  const { color, mapColor } = useTokens();
  const styles = useStyles();
  const next = seeded(lat, lon);
  const w = 320;
  const h = 140;
  const blocks = Array.from({ length: 7 }, () => ({ x: next() * (w - 60), y: next() * (h - 40), bw: 26 + next() * 44, bh: 16 + next() * 26 }));
  const bend = 30 + next() * 80;
  const pin = placeColor[category ?? 'other'];
  return (
    <View style={[styles.wrap, { height }, style]} aria-hidden>
      <Svg width="100%" height="100%" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="xMidYMid slice">
        <Rect x={0} y={0} width={w} height={h} fill={mapColor.ground} />
        <Rect x={w * 0.68} y={-10} width={120} height={70} rx={30} fill={mapColor.green} />
        {blocks.map((b, i) => (
          <Rect key={i} x={b.x} y={b.y} width={b.bw} height={b.bh} rx={4} fill={mapColor.building} stroke={mapColor.buildingStroke} strokeWidth={1} />
        ))}
        <Path d={`M -10 ${h * 0.62} C ${bend} ${h * 0.5}, ${w * 0.5} ${h * 0.75}, ${w + 10} ${h * 0.4}`} stroke={mapColor.path} strokeWidth={9} fill="none" strokeLinecap="round" />
        <Path d={`M ${w * 0.42} -10 L ${w * 0.5} ${h + 10}`} stroke={mapColor.path} strokeWidth={6} fill="none" strokeLinecap="round" />
        <Circle cx={w / 2} cy={h / 2} r={22} fill={alpha(pin, 0.22)} />
      </Svg>
      <View style={[styles.pin, { backgroundColor: pin }]}>
        <Icon name={categoryInfo(category ?? 'other').icon} size={14} color={color.white} />
      </View>
    </View>
  );
}

const useStyles = createStyles((_c, _scheme, { color }) => ({
  wrap: { width: '100%', overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  pin: {
    position: 'absolute',
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: color.white,
  },
}));
