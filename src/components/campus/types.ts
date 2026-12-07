import type { Ref } from 'react';

import type { LiveFix } from '@/hooks/use-live-location';
import type { CampusPin } from '@/store/types';
import type { GeoPoint, MapRegion } from '@/utils/geo';

export type CampusMapHandle = {
  /** Moves the map to a point, zooming in to campus level if it's further out. */
  focus(point: GeoPoint, delta?: number): void;
  /** Shows all the points. */
  fit(points: GeoPoint[]): void;
  /** The point under the centre of the map, where the picking cross is; null on the plan view. */
  centre(): GeoPoint | null;
};

export type CampusMapProps = {
  ref?: Ref<CampusMapHandle>;
  pins: CampusPin[];
  selectedId?: string;
  user: LiveFix | null;
  /** A straight line from the student to the place they're walking to. */
  route: [GeoPoint, GeoPoint] | null;
  initialRegion: MapRegion;
  satellite: boolean;
  /** The phone's own blue dot (needs location permission). */
  showsUser: boolean;
  onSelect(id: string | undefined): void;
  onLongPress(point: GeoPoint): void;
};
