/**
 * Drawing on the shared campus map (School Vault admins): a path tapped point by point, or a
 * wall, fence, water, building or private area. These are the server's checks, made on the phone
 * first so the admin hears why before saving (the server still decides, with its own data).
 * Plain maths in a flat frame around the drawing, close enough at campus scale.
 */
import type { BarrierKind, PathType, RouteBarrier } from '@/utils/campus-route';
import { distanceMeters, type GeoPoint } from '@/utils/geo';
import { SNAP_DISTANCE, distanceToLine } from '@/utils/path-recorder';

/** The most points one drawing takes (the server's limit). */
export const DRAW_MAX_POINTS = 500;
/** A drawn path needs a point at least this often (metres), so it follows the ground. */
export const PATH_STRETCH = 150;
export const PATH_MIN = 10;
export const PATH_MAX = 5000;
/** A wall's or area's points are at most this far apart (metres). */
export const BARRIER_STRETCH = 1000;
/** Mostly along mapped paths already: this share of it within 6 m of them (as on the server). */
const MAPPED_SHARE = 0.85;
const MAPPED_WITHIN = 6;
/** Closer than this (metres) to a segment's end, two lines touch rather than cross. */
const TOUCH = 0.1;

export type PathDrawing = { for: 'path'; points: GeoPoint[]; type: PathType; restricted: boolean; note: string };
export type BarrierDrawing = { for: 'barrier'; points: GeoPoint[]; kind: BarrierKind; area: boolean; note: string };
export type Drawing = PathDrawing | BarrierDrawing;

/** Walls and fences are lines, buildings and private areas are areas, and water is either (a stream, or a pond). */
export const barrierIsArea = (kind: BarrierKind, area: boolean) => (kind === 'building' || kind === 'private' ? true : kind === 'water' ? area : false);

/** Whether a drawing is an area (its outline closes back to the first point). */
export const drawingIsArea = (drawing: Drawing) => drawing.for === 'barrier' && barrierIsArea(drawing.kind, drawing.area);

/** A mapped path, for checking a drawn one against it. */
export type CheckedPath = { points: GeoPoint[]; type: PathType; hidden?: boolean };

export type DrawCheck = {
  /** Why it can't be saved yet, in the server's words; null when it can. */
  problem: string | null;
  /** Worth knowing, though it can still be saved. */
  note: string | null;
  meters: number;
  /** An area's size (m²). */
  squareMeters: number | null;
  /** A path's ends: whether each joins a mapped path, and how many mapped paths it crosses. */
  joins: { start: boolean; end: boolean; crossings: number } | null;
};

type XY = { x: number; y: number };

/** A flat frame (metres east and north) around a point. */
function frameAt(origin: GeoPoint) {
  const ky = 111_320;
  const kx = ky * Math.cos((origin.lat * Math.PI) / 180);
  return (p: GeoPoint): XY => ({ x: (p.lon - origin.lon) * kx, y: (p.lat - origin.lat) * ky });
}

const length = (a: XY, b: XY) => Math.hypot(b.x - a.x, b.y - a.y);

/** Where segments ab and cd cross, as a share along ab; null when they don't (touching near an end isn't crossing). */
function crossing(a: XY, b: XY, c: XY, d: XY): number | null {
  const rx = b.x - a.x;
  const ry = b.y - a.y;
  const sx = d.x - c.x;
  const sy = d.y - c.y;
  const den = rx * sy - ry * sx;
  if (Math.abs(den) < 1e-9) return null;
  const t = ((c.x - a.x) * sy - (c.y - a.y) * sx) / den;
  const u = ((c.x - a.x) * ry - (c.y - a.y) * rx) / den;
  const ta = TOUCH / Math.max(length(a, b), 1e-6);
  const tc = TOUCH / Math.max(length(c, d), 1e-6);
  return t > ta && t < 1 - ta && u > tc && u < 1 - tc ? t : null;
}

/** Whether a line (or a ring, closed back to its start) crosses itself. */
function crossesItself(points: XY[], ring: boolean) {
  const n = points.length;
  const segments = ring ? n : n - 1;
  for (let i = 0; i < segments; i++) {
    const a = points[i];
    const b = points[(i + 1) % n];
    for (let j = i + 2; j < segments; j++) {
      if (ring && i === 0 && j === segments - 1) continue; // the first and last edges meet at the first corner
      if (crossing(a, b, points[j], points[(j + 1) % n]) !== null) return true;
    }
  }
  return false;
}

/** Whether a point is inside a ring (ray casting). */
function inside(p: XY, ring: XY[]) {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i];
    const b = ring[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) hit = !hit;
  }
  return hit;
}

/** A ring's area (m²). */
function areaOf(ring: XY[]) {
  let twice = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) twice += (ring[j].x + ring[i].x) * (ring[j].y - ring[i].y);
  return Math.abs(twice) / 2;
}

/** The items whose points come within `margin` metres of the drawing's bounding box (the rest can't touch it). */
function nearby<T extends { points: GeoPoint[] }>(items: T[], points: GeoPoint[], margin: number): T[] {
  if (!points.length) return [];
  const pad = margin / 111_320;
  const padLon = pad / Math.max(0.2, Math.cos((points[0].lat * Math.PI) / 180));
  let south = Infinity;
  let north = -Infinity;
  let west = Infinity;
  let east = -Infinity;
  for (const p of points) {
    south = Math.min(south, p.lat - pad);
    north = Math.max(north, p.lat + pad);
    west = Math.min(west, p.lon - padLon);
    east = Math.max(east, p.lon + padLon);
  }
  return items.filter((item) => {
    let s = Infinity;
    let n = -Infinity;
    let w = Infinity;
    let e = -Infinity;
    for (const p of item.points) {
      s = Math.min(s, p.lat);
      n = Math.max(n, p.lat);
      w = Math.min(w, p.lon);
      e = Math.max(e, p.lon);
    }
    return s <= north && n >= south && w <= east && e >= west;
  });
}

const lineMeters = (points: GeoPoint[]) => points.slice(1).reduce((total, p, i) => total + distanceMeters(points[i], p), 0);

/** Points along a line, one every `step` metres (and its corners). */
function along(points: XY[], step: number) {
  const out: XY[] = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1];
    const b = points[i];
    const n = Math.max(1, Math.ceil(length(a, b) / step));
    for (let k = 0; k < n; k++) out.push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n });
  }
  if (points.length) out.push(points[points.length - 1]);
  return out;
}

/** The first barrier a path crosses: a wall or fence it goes through, or water unless it's a bridge. */
function blockerOf(line: XY[], barriers: RouteBarrier[], to: (p: GeoPoint) => XY, bridge: boolean): BarrierKind | null {
  for (const barrier of barriers) {
    const blocks = barrier.kind === 'wall' || barrier.kind === 'fence' || (barrier.kind === 'water' && !bridge);
    if (!blocks || barrier.points.length < 2) continue;
    const shape = barrier.points.map(to);
    if (barrier.area) {
      // Water you'd wade through: any of the path inside it.
      if (shape.length >= 3 && along(line, 1).some((p) => inside(p, shape))) return barrier.kind;
      continue;
    }
    for (let i = 1; i < line.length; i++) for (let j = 1; j < shape.length; j++) if (crossing(line[i - 1], line[i], shape[j - 1], shape[j]) !== null) return barrier.kind;
  }
  return null;
}

const BLOCK_WORDS: Record<BarrierKind, string> = { wall: 'wall', fence: 'fence', water: 'water', building: 'building', private: 'private area' };

/**
 * A drawn path, checked as the server will check it: a point at least every 150 m, 10 m to 5 km
 * long, not crossing itself, not through a wall or fence the admins drew (or water, unless it's a
 * bridge), not already mapped, leading somewhere, and joined to the mapped paths (an end within
 * 10 m of one, or crossing one) unless the campus has none yet. Walls from OpenStreetMap only
 * get a note: the server doesn't know them, and there may be a gate.
 */
export function checkDrawnPath(drawing: PathDrawing, paths: CheckedPath[], barriers: RouteBarrier[], osmBarriers: RouteBarrier[] = []): DrawCheck {
  const { points, type } = drawing;
  const meters = lineMeters(points);
  const result = (problem: string | null, note: string | null = null, joins: DrawCheck['joins'] = null): DrawCheck => ({ problem, note, meters, squareMeters: null, joins });
  if (points.length < 2) return result('Tap at least 2 points on the map.');
  if (points.length > DRAW_MAX_POINTS) return result(`Tap at most ${DRAW_MAX_POINTS} points.`);
  for (let i = 1; i < points.length; i++) {
    if (distanceMeters(points[i - 1], points[i]) > PATH_STRETCH) return result('Add a point at least every 150 m, at each bend, so the path follows the ground.');
  }
  if (meters < PATH_MIN) return result('Draw at least 10 m of path.');
  if (meters > PATH_MAX) return result('That path is over 5 km. Draw it in shorter parts.');
  const to = frameAt(points[0]);
  const line = points.map(to);
  if (crossesItself(line, false)) return result('The path crosses itself. Draw it again without looping back.');
  const bridge = type === 'bridge';
  const blocker = blockerOf(line, nearby(barriers, points, 1), to, bridge);
  if (blocker === 'water') return result('The path crosses water. Draw the crossing as a Bridge path of its own.');
  if (blocker) return result(`The path crosses a ${BLOCK_WORDS[blocker]}. Draw it through the gate, or leave a gap in the ${BLOCK_WORDS[blocker]} where the gate is.`);

  // Whether the campus has mapped paths at all (then a new one must join them), and those near this one.
  const mapped = paths.some((p) => !p.hidden && p.points.length > 1);
  const open = nearby(
    paths.filter((p) => !p.hidden && p.points.length > 1),
    points,
    SNAP_DISTANCE + 1,
  );
  // Already mapped: nearly all of it within 6 m of mapped paths.
  if (open.length) {
    const samples = along(line, 2).map((p) => unflat(points[0], p));
    const near = samples.filter((s) => open.some((path) => distanceToLine(s, path.points).meters <= MAPPED_WITHIN)).length;
    if (samples.length && near / samples.length >= MAPPED_SHARE) return result('This path is already on the map.');
  }
  if (distanceMeters(points[0], points[points.length - 1]) <= SNAP_DISTANCE) return result('A path has to lead from one place to another: end it away from where it starts.');

  const ends = (point: GeoPoint) => open.some((path) => distanceToLine(point, path.points).meters <= SNAP_DISTANCE);
  const joins = { start: ends(points[0]), end: ends(points[points.length - 1]), crossings: bridge ? 0 : crossingsOf(line, open, to, meters) };
  if (mapped && !joins.start && !joins.end && !joins.crossings) {
    return result('Start or end the path on a mapped path (within 10 m), or cross one, so directions can use it.', null, joins);
  }
  const osm = blockerOf(line, nearby(osmBarriers, points, 1), to, bridge);
  const note = osm
    ? osm === 'water'
      ? 'It crosses water from OpenStreetMap. If it goes over it, make it a Bridge.'
      : `It crosses a ${BLOCK_WORDS[osm]} from OpenStreetMap. Check there’s a gate where it goes through.`
    : null;
  return result(null, note, joins);
}

/** Back from the flat frame to latitude and longitude. */
function unflat(origin: GeoPoint, p: XY): GeoPoint {
  const ky = 111_320;
  const kx = ky * Math.cos((origin.lat * Math.PI) / 180);
  return { lat: origin.lat + p.y / ky, lon: origin.lon + p.x / kx };
}

/** Mapped paths (not bridges) a drawn path crosses away from its ends, where the server joins them. */
function crossingsOf(line: XY[], paths: CheckedPath[], to: (p: GeoPoint) => XY, total: number) {
  let count = 0;
  for (const path of paths) {
    if (path.type === 'bridge') continue;
    const other = path.points.map(to);
    let at = 0;
    let crossed = false;
    for (let i = 1; i < line.length && !crossed; i++) {
      const segment = length(line[i - 1], line[i]);
      for (let j = 1; j < other.length; j++) {
        const t = crossing(line[i - 1], line[i], other[j - 1], other[j]);
        if (t === null) continue;
        const from = at + t * segment;
        if (from >= SNAP_DISTANCE && total - from >= SNAP_DISTANCE) {
          crossed = true;
          break;
        }
      }
      at += segment;
    }
    if (crossed) count += 1;
  }
  return count;
}

/**
 * A drawn wall, fence, water, building or private area, checked as the server will check it:
 * enough points, none over 1 km apart, and for an area a closed outline that doesn't cross itself,
 * between 4 m² and 4 km²; for a line, between 2 m and 10 km, not crossing itself.
 */
export function checkDrawnBarrier(drawing: BarrierDrawing): DrawCheck {
  const area = barrierIsArea(drawing.kind, drawing.area);
  const { points } = drawing;
  const meters = lineMeters(area && points.length > 2 ? [...points, points[0]] : points);
  const result = (problem: string | null, squareMeters: number | null = null): DrawCheck => ({ problem, note: null, meters, squareMeters, joins: null });
  if (points.length < (area ? 3 : 2)) return result(area ? 'An area needs at least 3 corners.' : 'Tap at least 2 points on the map.');
  if (points.length > DRAW_MAX_POINTS) return result(`Tap at most ${DRAW_MAX_POINTS} points.`);
  const ring = area ? [...points, points[0]] : points;
  for (let i = 1; i < ring.length; i++) {
    if (distanceMeters(ring[i - 1], ring[i]) > BARRIER_STRETCH) return result('Two of the points are over 1 km apart. Add points in between.');
  }
  const to = frameAt(points[0]);
  const flat = points.map(to);
  if (area) {
    const size = areaOf(flat);
    if (crossesItself(flat, true)) return result('The outline crosses itself. Tap the corners in order around the edge.', size);
    if (size < 4) return result('That area is too small. Zoom in and tap its corners.', size);
    if (size > 4_000_000) return result('That area is over 4 km². Draw smaller areas.', size);
    return result(null, size);
  }
  if (meters < 2) return result('Draw at least 2 m of it.');
  if (meters > 10_000) return result('That line is over 10 km. Draw it in shorter parts.');
  if (crossesItself(flat, false)) return result('The line crosses itself. Draw it again without looping back.');
  return result(null);
}

/** A line's length, or an area's outline and size. */
export function shapeSize(points: GeoPoint[], area: boolean): { meters: number; squareMeters: number | null } {
  if (!area || points.length < 3) return { meters: lineMeters(points), squareMeters: null };
  const to = frameAt(points[0]);
  return { meters: lineMeters([...points, points[0]]), squareMeters: areaOf(points.map(to)) };
}

/** An area's size in words: m² up to a tenth of a square kilometre, then km². */
export const areaText = (squareMeters: number) =>
  squareMeters >= 100_000 ? `${(squareMeters / 1_000_000).toFixed(2)} km²` : `${Math.max(1, Math.round(squareMeters))} m²`;

export const checkDrawing = (drawing: Drawing, paths: CheckedPath[], barriers: RouteBarrier[], osmBarriers: RouteBarrier[] = []) =>
  drawing.for === 'path' ? checkDrawnPath(drawing, paths, barriers, osmBarriers) : checkDrawnBarrier(drawing);
