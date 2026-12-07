/**
 * Distances, directions and map framing for the campus map. Plain maths, so it works offline
 * and the same on every platform.
 */

export type GeoPoint = { lat: number; lon: number };

/** What the map shows: a centre and how many degrees of latitude and longitude fit on screen. */
export type MapRegion = { latitude: number; longitude: number; latitudeDelta: number; longitudeDelta: number };

const EARTH_RADIUS = 6_371_000;
const rad = (degrees: number) => (degrees * Math.PI) / 180;
const deg = (radians: number) => (radians * 180) / Math.PI;

/** About a kilometre across: a campus, or a good part of one. */
export const CAMPUS_DELTA = 0.012;

/** Most of Nigeria, for when we don't know where the school is yet. */
export const NIGERIA_REGION: MapRegion = { latitude: 9.08, longitude: 8.68, latitudeDelta: 11, longitudeDelta: 11 };

/** An easy walking pace, in metres a second (about 4.7 km/h). */
export const WALK_SPEED = 1.3;

/** Distance in metres over the earth's surface (haversine). */
export function distanceMeters(a: GeoPoint, b: GeoPoint) {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Compass bearing from a to b, in degrees: 0 is north, 90 east, 180 south, 270 west. */
export function bearingDegrees(a: GeoPoint, b: GeoPoint) {
  const lat1 = rad(a.lat);
  const lat2 = rad(b.lat);
  const dLon = rad(b.lon - a.lon);
  const y = Math.sin(dLon) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return (deg(Math.atan2(y, x)) + 360) % 360;
}

const DIRECTIONS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'] as const;

/** The nearest of the eight compass directions: "north-east". */
export function compassWord(bearing: number) {
  const normal = ((bearing % 360) + 360) % 360;
  return DIRECTIONS[Math.round(normal / 45) % 8];
}

/** Where a bearing lies from the way the phone is facing, from -180 (left) to 180 (right). */
export function relativeAngle(bearing: number, heading: number) {
  return ((((bearing - heading + 180) % 360) + 360) % 360) - 180;
}

/** A plain-words turn: "straight ahead", "to your left", "behind you". */
export function turnHint(bearing: number, heading: number) {
  const angle = relativeAngle(bearing, heading);
  const size = Math.abs(angle);
  const side = angle < 0 ? 'left' : 'right';
  if (size <= 20) return 'straight ahead';
  if (size <= 60) return `slightly to your ${side}`;
  if (size <= 135) return `to your ${side}`;
  return 'behind you';
}

/** Minutes to walk a distance at an easy pace; at least one. */
export function walkMinutes(meters: number) {
  return Math.max(1, Math.round(meters / WALK_SPEED / 60));
}

/** "40 m", "350 m", "1.2 km", "14 km". */
export function formatDistance(meters: number) {
  if (meters < 100) return `${Math.max(5, Math.round(meters / 5) * 5)} m`;
  if (meters < 995) return `${Math.round(meters / 10) * 10} m`;
  const km = meters / 1000;
  return `${km < 9.95 ? km.toFixed(1).replace(/\.0$/, '') : Math.round(km)} km`;
}

/** Close enough to say "you're there": 20 m, or the GPS's own margin up to 50 m. */
export function hasArrived(meters: number, accuracy?: number | null) {
  return meters <= Math.max(20, Math.min(accuracy ?? 0, 50));
}

/** Roughly Nigeria's borders, to throw away a place search that landed in another country. */
export function inNigeria(point: GeoPoint) {
  return point.lat >= 4 && point.lat <= 14 && point.lon >= 2.6 && point.lon <= 14.7;
}

export function isValidPoint(point: Partial<GeoPoint> | null | undefined): point is GeoPoint {
  return (
    !!point &&
    typeof point.lat === 'number' &&
    typeof point.lon === 'number' &&
    Number.isFinite(point.lat) &&
    Number.isFinite(point.lon) &&
    Math.abs(point.lat) <= 90 &&
    Math.abs(point.lon) <= 180
  );
}

/** Reads typed coordinates like "6.5158, 3.3896" or "6.5158 3.3896" (latitude first). */
export function parseCoordinates(text: string): GeoPoint | null {
  const parts = text.trim().split(/[\s,;]+/).filter(Boolean);
  if (parts.length !== 2) return null;
  const [lat, lon] = parts.map(Number);
  const point = { lat, lon };
  return isValidPoint(point) ? point : null;
}

/** "6.51580, 3.38960": five decimals is about a metre. */
export function formatCoordinates(point: GeoPoint) {
  return `${point.lat.toFixed(5)}, ${point.lon.toFixed(5)}`;
}

/** A region around one point. */
export function regionAround(point: GeoPoint, delta = CAMPUS_DELTA): MapRegion {
  return { latitude: point.lat, longitude: point.lon, latitudeDelta: delta, longitudeDelta: delta };
}

/** A region that shows every point with some room around them, or null for none. */
export function regionFor(points: GeoPoint[], minDelta = 0.005): MapRegion | null {
  if (!points.length) return null;
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLon = Infinity;
  let maxLon = -Infinity;
  for (const p of points) {
    minLat = Math.min(minLat, p.lat);
    maxLat = Math.max(maxLat, p.lat);
    minLon = Math.min(minLon, p.lon);
    maxLon = Math.max(maxLon, p.lon);
  }
  return {
    latitude: (minLat + maxLat) / 2,
    longitude: (minLon + maxLon) / 2,
    latitudeDelta: Math.max(minDelta, (maxLat - minLat) * 1.5),
    longitudeDelta: Math.max(minDelta, (maxLon - minLon) * 1.5),
  };
}

/**
 * Lays points out in a width × height box, north up and to scale, for the offline plan of the
 * campus. Returns each point's position in pixels and how many metres one pixel stands for.
 * The box shows at least `minSpan` metres across its shorter side, so one point isn't a blur.
 */
export function plotPoints(points: GeoPoint[], width: number, height: number, pad = 24, minSpan = 150) {
  const innerW = Math.max(1, width - pad * 2);
  const innerH = Math.max(1, height - pad * 2);
  if (!points.length) return { positions: [] as { x: number; y: number }[], metersPerPixel: minSpan / Math.min(innerW, innerH) };
  const lat0 = rad(points.reduce((sum, p) => sum + p.lat, 0) / points.length);
  const xs = points.map((p) => rad(p.lon) * Math.cos(lat0) * EARTH_RADIUS);
  const ys = points.map((p) => rad(p.lat) * EARTH_RADIUS);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const metersPerPixel = Math.max((maxX - minX) / innerW, (maxY - minY) / innerH, minSpan / Math.min(innerW, innerH));
  const cx = (minX + maxX) / 2;
  const cy = (minY + maxY) / 2;
  return {
    positions: xs.map((x, i) => ({ x: width / 2 + (x - cx) / metersPerPixel, y: height / 2 - (ys[i] - cy) / metersPerPixel })),
    metersPerPixel,
  };
}

const SCALE_STEPS = [5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10_000, 20_000, 50_000];

/** The longest round distance whose bar fits in `maxPixels`, for a scale bar. */
export function scaleBar(metersPerPixel: number, maxPixels: number) {
  let meters = SCALE_STEPS[0];
  for (const step of SCALE_STEPS) if (step / metersPerPixel <= maxPixels) meters = step;
  return { meters, pixels: meters / metersPerPixel, label: meters >= 1000 ? `${meters / 1000} km` : `${meters} m` };
}
