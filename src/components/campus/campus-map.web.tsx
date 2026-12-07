import { CampusPlot } from '@/components/campus/plot';
import type { CampusMapProps } from '@/components/campus/types';

/** The web has no map library here: the offline plan stands in, and places are added by location or coordinates. */
export const MAPS_READY = false;
export const CAN_PICK_ON_MAP = false;

export function CampusMap(props: CampusMapProps) {
  return <CampusPlot {...props} />;
}
