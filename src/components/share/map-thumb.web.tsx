import type { StyleProp, ViewStyle } from 'react-native';

import { MapPlan } from '@/components/share/map-plan';
import type { CampusCategory } from '@/store/types';

/** The web has no map library here: the drawn plan stands in for the map thumbnail. */
export function MapThumb({ lat, lon, category, height = 120, style }: { lat: number; lon: number; category?: CampusCategory; height?: number; style?: StyleProp<ViewStyle> }) {
  return <MapPlan lat={lat} lon={lon} category={category} height={height} style={style} />;
}
