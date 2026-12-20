/**
 * Turning a walk into a path for the shared campus map: which GPS fixes to keep, simplifying
 * the line, and the same checks the server makes before it accepts a path (so the student
 * hears why before sending it). Plain maths, the same on every platform.
 */
import { distanceMeters, type GeoPoint } from '@/utils/geo';

export type RecordedFix = GeoPoint & {
  /** The GPS's own margin (metres), when it says. */
  accuracy: number | null;
  /** When it was taken (ms). */
  at: number;
};

/** Fixes rougher than this are left out of a path (metres). */
export const MAX_FIX_ACCURACY = 30;
/** Faster than a jog: a GPS jump, not a step (metres a second). */
const MAX_SPEED = 4;
/** Closer than this to the last kept fix, the student hasn't really moved (metres). */
const MIN_STEP = 1.5;
/** How far a simplified line may stray from the walk (metres). */
export const SIMPLIFY_TOLERANCE = 3;
/** Simplified points are never further apart than this (the server refuses gaps over 400 m). */
const MAX_SEGMENT = 200;
/** The server takes at most this many points for a path. */
export const MAX_POINTS = 2000;
/** The ends of a new path join a mapped path within this distance (metres), as on the server. */
export const SNAP_DISTANCE = 10;

export const MIN_PATH = 10;
export const MAX_PATH = 5000;
/** The server's limit for the walk's typical GPS margin (metres). */
export const MAX_WALK_ACCURACY = 35;

export type FixVerdict = 'keep' | 'rough' | 'jump' | 'still';

/** Whether a new fix belongs in the walk: it's rough, a jump, or the student hasn't moved. */
export function judgeFix(last: RecordedFix | null, fix: RecordedFix): FixVerdict {
  if (fix.accuracy === null || fix.accuracy > MAX_FIX_ACCURACY) return 'rough';
  if (!last) return 'keep';
  const meters = distanceMeters(last, fix);
  if (meters < MIN_STEP) return 'still';
  const seconds = Math.max(0.5, (fix.at - last.at) / 1000);
  // A jump: further than the GPS margins explain, faster than anyone walks.
  if (meters > Math.max(15, fix.accuracy) && meters / seconds > MAX_SPEED) return 'jump';
  return 'keep';
}

/** Metres along a line. */
export function trackMeters(points: GeoPoint[]) {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += distanceMeters(points[i - 1], points[i]);
  return total;
}

/** The middle value of the fixes' GPS margins, or null when none says. */
export function typicalAccuracy(fixes: RecordedFix[]) {
  const values = fixes.map((f) => f.accuracy).filter((a): a is number => a !== null && Number.isFinite(a)).sort((a, b) => a - b);
  if (!values.length) return null;
  const middle = Math.floor(values.length / 2);
  return values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2;
}

/**
 * The walk as a simpler line (Douglas–Peucker): bends that matter kept, GPS wobble along a
 * straight stretch dropped. Long straight stretches keep a point every 200 m.
 */
export function simplifyTrack(points: GeoPoint[], tolerance = SIMPLIFY_TOLERANCE): GeoPoint[] {
  if (points.length <= 2) return points.slice();
  const lat0 = points[0].lat;
  const ky = 111_320;
  const kx = ky * Math.cos((lat0 * Math.PI) / 180);
  const x = points.map((p) => (p.lon - points[0].lon) * kx);
  const y = points.map((p) => (p.lat - lat0) * ky);
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [first, last] = stack.pop() as [number, number];
    const dx = x[last] - x[first];
    const dy = y[last] - y[first];
    const len2 = dx * dx + dy * dy;
    let worst = -1;
    let worstAt = -1;
    for (let i = first + 1; i < last; i++) {
      // Distance to the stretch itself, so a walk that doubles back keeps its far end.
      let t = len2 ? ((x[i] - x[first]) * dx + (y[i] - y[first]) * dy) / len2 : 0;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const d = Math.hypot(x[i] - (x[first] + t * dx), y[i] - (y[first] + t * dy));
      if (d > worst) {
        worst = d;
        worstAt = i;
      }
    }
    if (worst > tolerance && worstAt > 0) {
      keep[worstAt] = 1;
      stack.push([first, worstAt], [worstAt, last]);
    }
  }
  // Long straight stretches: put back a point every MAX_SEGMENT metres.
  const out: GeoPoint[] = [points[0]];
  let since = 0;
  for (let i = 1; i < points.length; i++) {
    since += distanceMeters(points[i - 1], points[i]);
    if (keep[i] || since >= MAX_SEGMENT) {
      out.push(points[i]);
      since = 0;
    }
  }
  return out;
}

export type WalkProblem = 'too_short' | 'too_long' | 'not_walked' | 'gps_rough' | 'gps_gap' | 'too_many';

export const WALK_PROBLEMS: Record<WalkProblem, string> = {
  too_short: `Walk at least ${MIN_PATH} m to add a path.`,
  too_long: 'That’s over 5 km. Record it in shorter parts.',
  not_walked: 'This doesn’t look like it was walked: it went too fast, or the GPS dropped out. Record it again on foot.',
  gps_rough: 'The GPS was too rough on this walk. Record it again in the open, away from tall buildings.',
  gps_gap: 'The GPS lost you part of the way. Record that stretch again.',
  too_many: 'That walk is too long to send in one go. Record it in shorter parts.',
};

export type Walk = {
  /** The simplified line to send. */
  points: GeoPoint[];
  meters: number;
  /** Time spent recording, pauses left out. */
  seconds: number;
  /** GPS fixes received while walking (rough ones left out). */
  fixes: number;
  /** The walk's typical GPS margin (metres). */
  accuracy: number | null;
};

/** The server's checks, made on the phone first: a problem, or null when the walk can be sent. */
export function checkWalk(walk: Walk): WalkProblem | null {
  if (walk.points.length < 2 || walk.meters < MIN_PATH) return 'too_short';
  if (walk.meters > MAX_PATH) return 'too_long';
  if (walk.points.length > MAX_POINTS) return 'too_many';
  for (let i = 1; i < walk.points.length; i++) if (distanceMeters(walk.points[i - 1], walk.points[i]) > 400) return 'gps_gap';
  if (walk.seconds < walk.meters / 3.5 || walk.fixes < Math.max(3, Math.ceil(walk.meters / 40))) return 'not_walked';
  if (walk.accuracy === null || walk.accuracy > MAX_WALK_ACCURACY) return 'gps_rough';
  return null;
}

/** How far a point is from a line (metres), and the nearest point on it. */
export function distanceToLine(point: GeoPoint, line: GeoPoint[]) {
  if (!line.length) return { meters: Infinity, at: point };
  if (line.length === 1) return { meters: distanceMeters(point, line[0]), at: line[0] };
  const ky = 111_320;
  const kx = ky * Math.cos((point.lat * Math.PI) / 180);
  let best = { meters: Infinity, at: line[0] };
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1];
    const b = line[i];
    const ax = (a.lon - point.lon) * kx;
    const ay = (a.lat - point.lat) * ky;
    const dx = (b.lon - a.lon) * kx;
    const dy = (b.lat - a.lat) * ky;
    const len2 = dx * dx + dy * dy;
    let t = len2 ? -(ax * dx + ay * dy) / len2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const meters = Math.hypot(ax + t * dx, ay + t * dy);
    if (meters < best.meters) best = { meters, at: { lat: a.lat + t * (b.lat - a.lat), lon: a.lon + t * (b.lon - a.lon) } };
  }
  return best;
}

export type EndJoin = { joins: boolean; meters: number };

/** Whether each end of a walk will join a mapped path (within 10 m), as the server will join it. */
export function previewJoins(points: GeoPoint[], paths: { points: GeoPoint[]; hidden?: boolean }[]): { start: EndJoin; end: EndJoin } {
  const nearest = (point: GeoPoint) => {
    let meters = Infinity;
    for (const path of paths) {
      if (path.hidden) continue;
      meters = Math.min(meters, distanceToLine(point, path.points).meters);
    }
    return { joins: meters <= SNAP_DISTANCE, meters };
  };
  if (points.length < 2) return { start: { joins: false, meters: Infinity }, end: { joins: false, meters: Infinity } };
  return { start: nearest(points[0]), end: nearest(points[points.length - 1]) };
}
