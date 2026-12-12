import type { Ref } from 'react';

import type { LiveFix } from '@/hooks/use-live-location';
import type { CampusPin } from '@/store/types';
import type { Destination } from '@/utils/campus-places';
import type { RouteKind } from '@/utils/campus-route';
import type { GeoPoint, MapRegion } from '@/utils/geo';

export type CampusMapHandle = {
  /** Moves the map to a point, zooming in to campus level if it's further out. */
  focus(point: GeoPoint, delta?: number): void;
  /** Shows all the points. */
  fit(points: GeoPoint[]): void;
  /** Keeps a point (the walking student) in the middle, without changing the zoom. */
  follow(point: GeoPoint): void;
  /** The point under the centre of the map, where the picking cross is; null on the plan view. */
  centre(): GeoPoint | null;
  /** How many metres the map shows from top to bottom; null on the plan view. */
  span(): number | null;
};

export type MapPadding = { top: number; right: number; bottom: number; left: number };

export type CampusMapProps = {
  ref?: Ref<CampusMapHandle>;
  pins: CampusPin[];
  /** Places from the campus map data to show as markers too (a category the student picked). */
  places?: Destination[];
  /** Where the student is going, when it isn't one of their pins: it gets its own marker. */
  destination?: Destination | null;
  /** The destination marker's colour, when it isn't a kind of place (a friend's live location). */
  destinationColor?: string;
  selectedId?: string;
  user: LiveFix | null;
  /** The way to walk, from the student to the destination. */
  route: GeoPoint[] | null;
  /** Along the paths (a solid line), or the straight line (dashed). */
  routeKind?: RouteKind;
  initialRegion: MapRegion;
  satellite: boolean;
  /** The phone's own blue dot (needs location permission). */
  showsUser: boolean;
  /** Room taken by controls floating over the map, so fitted points stay clear of them. */
  padding?: MapPadding;
  onSelect(id: string | undefined): void;
  onLongPress(point: GeoPoint): void;
  /** The student dragged the map (stop following them). */
  onPan?(): void;
};
