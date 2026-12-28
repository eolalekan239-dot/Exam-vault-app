import type { MapColors } from '@/theme/tokens';
import type { BarrierKind } from '@/utils/campus-route';

/** A wall's, fence's, water's, building's or private area's colour on the map. */
export function barrierColor(kind: BarrierKind, mapColor: MapColors) {
  switch (kind) {
    case 'wall':
      return mapColor.barrierWall;
    case 'fence':
      return mapColor.barrierFence;
    case 'water':
      return mapColor.barrierWater;
    case 'building':
      return mapColor.barrierBuilding;
    default:
      return mapColor.barrierPrivate;
  }
}
