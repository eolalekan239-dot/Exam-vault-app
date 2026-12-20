import type { Ref } from 'react';

import type { LiveFix } from '@/hooks/use-live-location';
import type { CampusPin } from '@/store/types';
import type { Destination } from '@/utils/campus-places';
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
  /** The way to walk along mapped paths, from the student's nearest path to the destination's. Never a straight line. */
  route: GeoPoint[] | null;
  /** Paths on the campus map students build together, drawn quietly under everything else. */
  paths?: MapPath[];
  selectedPathId?: number;
  /** The walk being recorded for the shared map. */
  recording?: GeoPoint[] | null;
  /** Other markers: map requests waiting for someone to map them. */
  marks?: MapMark[];
  initialRegion: MapRegion;
  satellite: boolean;
  /** The phone's own blue dot (needs location permission). */
  showsUser: boolean;
  /** Room taken by controls floating over the map, so fitted points stay clear of them. */
  padding?: MapPadding;
  onSelect(id: string | undefined): void;
  /** A shared map path was tapped (to rate or report it). */
  onPathPress?(id: number): void;
  onLongPress(point: GeoPoint): void;
  /** The student dragged the map (stop following them). */
  onPan?(): void;
};

/** A path on the shared campus map. */
export type MapPath = {
  id: number;
  points: GeoPoint[];
  /** Not open to everyone: dashed, and never routed along. */
  restricted: boolean;
  /** Reported wrong or blocked, waiting for an admin. */
  flagged: boolean;
};

/** A marker that isn't a place: a map request. */
export type MapMark = { id: string; point: GeoPoint; title: string; description?: string; color: string };
