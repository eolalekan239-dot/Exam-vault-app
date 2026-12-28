/**
 * Walking routes across a campus, worked out on the phone along one network: the paths students
 * walked and recorded, or School Vault admins drew, for the shared campus map (from the copy saved
 * on the phone, so directions keep working offline), and OpenStreetMap's footpaths, walkways and
 * roads, joined where they cross or come within 10 m of each other.
 *
 * A route only ever follows mapped paths. When no mapped path joins the two points there is no
 * route, and the app says so ("Walking path not mapped yet") rather than drawing a straight line.
 * The few metres from the student to the nearest path, and from the path to the place, are
 * counted and named in the steps, and drawn only as a thin dotted line. They never cross a wall,
 * a fence or water, or go into a building or a private area: the nearest path that can be reached
 * without that is used, or the app says what's in the way.
 */
import type { OsmElement } from '@/utils/campus-places';
import { WALK_SPEED, bearingDegrees, compassWord, distanceMeters, isValidPoint, type GeoPoint } from '@/utils/geo';

/** What a path students recorded is: the kinds the shared campus map knows. */
export type PathType = 'walkway' | 'footpath' | 'road' | 'stairs' | 'bridge';

export const PATH_TYPES: PathType[] = ['walkway', 'footpath', 'road', 'stairs', 'bridge'];

/** What one way of a network is, for paths from the shared campus map. */
export type WayInfo = {
  /** The shared map's id for the path (campus_paths.id). */
  pathId?: number;
  type?: PathType;
  /** Students reported it wrong or blocked, and an admin hasn't checked it yet. */
  flagged?: boolean;
  /** A few metres joining a shared-map path to an OpenStreetMap way: walked as part of the path next to it. */
  link?: boolean;
};

/** A campus's walkable ways, compact enough to save: each node's coordinates, and each way as node numbers. */
export type PathNetwork = {
  /** lat, lon, lat, lon… */
  coords: number[];
  ways: number[][];
  /** What each way is (the same order as `ways`): only for the shared campus map's paths. */
  info?: WayInfo[];
  /** OpenStreetMap ways that are bridges or tunnels (their numbers in `ways`): paths that cross them pass over or under, so they aren't joined there. */
  layered?: number[];
};

export const EMPTY_NETWORK: PathNetwork = { coords: [], ways: [] };

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

/** Numbers points as they're first seen by key, writing each one's coordinates (to 6 places) once. */
function numbering(coords: number[]) {
  const index = new Map<string, number>();
  return (key: string, point: GeoPoint) => {
    let i = index.get(key);
    if (i === undefined) {
      i = coords.length / 2;
      index.set(key, i);
      coords.push(round6(point.lat), round6(point.lon));
    }
    return i;
  };
}

/** An OpenStreetMap node by id, or a point given with the way (`out geom`), as a key and a point. */
const pointKey = (id: number | undefined, point: GeoPoint) => (id !== undefined ? `n${id}` : `p${round6(point.lat)},${round6(point.lon)}`);

/* ------------------------------------------------------------ walls, fences and water */

/** What can stand between a student and a path: a wall or fence, water, a building or a private area. */
export type BarrierKind = 'wall' | 'fence' | 'water' | 'building' | 'private';

export const BARRIER_KINDS: BarrierKind[] = ['wall', 'fence', 'water', 'building', 'private'];

/** A campus's walls, fences and water from OpenStreetMap, compact enough to save. */
export type BarrierNetwork = {
  /** lat, lon, lat, lon… */
  coords: number[];
  /** Each one as node numbers: a line, or an area (a pond, a lake) whose last node is its first. */
  ways: number[][];
  /** What each one is (the same order as `ways`). */
  kinds: BarrierKind[];
  /** Which of them are areas (their numbers in `ways`). */
  areas?: number[];
};

export const EMPTY_BARRIERS: BarrierNetwork = { coords: [], ways: [], kinds: [] };

/** A wall, fence, stretch of water, building or private area, as directions need it. */
export type RouteBarrier = {
  kind: BarrierKind;
  /** An area (a pond, a building): the walk to a path mustn't go into it. A line (a wall, a stream): it mustn't cross it. */
  area: boolean;
  points: GeoPoint[];
};

/** OpenStreetMap keys that make a way something in the way, not something to walk along. */
const NOT_WALKWAY = ['barrier', 'waterway', 'natural'];

/**
 * The walkable network in an Overpass answer: ways with their nodes' coordinates (`out geom`),
 * or ways plus their nodes (`out skel; >; out skel;`). Ways that share a node join there. A way
 * that comes with nothing but its id (`out ids`) is a bridge or a tunnel: it's listed in
 * `layered`, so paths that cross it aren't joined to it. Walls, fences and water are left out.
 */
export function networkFromOsm(elements: OsmElement[]): PathNetwork {
  const nodePoints = new Map<number, GeoPoint>();
  const layeredIds = new Set<number>();
  for (const e of elements) {
    if (e.type === 'node' && isValidPoint({ lat: e.lat, lon: e.lon })) nodePoints.set(e.id, { lat: e.lat as number, lon: e.lon as number });
    else if (e.type === 'way' && !e.nodes?.length && !e.geometry?.length && !e.tags) layeredIds.add(e.id);
  }
  const coords: number[] = [];
  const numberOf = numbering(coords);
  const ways: number[][] = [];
  const layered: number[] = [];
  for (const e of elements) {
    if (e.type !== 'way') continue;
    const tags = e.tags;
    if (tags && !tags.highway && NOT_WALKWAY.some((key) => key in tags)) continue;
    const overOrUnder = layeredIds.has(e.id);
    const keep = (way: number[]) => {
      if (way.length < 2) return;
      if (overOrUnder) layered.push(ways.length);
      ways.push(way);
    };
    const length = e.nodes?.length ?? e.geometry?.length ?? 0;
    let way: number[] = [];
    for (let k = 0; k < length; k++) {
      const id = e.nodes?.[k];
      const point = e.geometry?.[k] ?? (id !== undefined ? nodePoints.get(id) : undefined);
      if (!point || !isValidPoint(point)) {
        // A node the answer left out: the way is cut there.
        keep(way);
        way = [];
        continue;
      }
      const i = numberOf(pointKey(id, point), point);
      if (way[way.length - 1] !== i) way.push(i);
    }
    keep(way);
  }
  return layered.length ? { coords, ways, layered } : { coords, ways };
}

/** What an OpenStreetMap way is in the way of walking, from its tags: a wall or fence, or water; null for anything else. */
export function barrierKindOf(tags: Record<string, string> | undefined): BarrierKind | null {
  if (!tags || tags.highway) return null;
  const barrier = tags.barrier ?? '';
  if (/^(wall|city_wall|retaining_wall)$/.test(barrier)) return 'wall';
  if (barrier === 'fence') return 'fence';
  // A stream in a culvert runs under the ground: it's walked over.
  if (/^(river|stream|canal)$/.test(tags.waterway ?? '')) return /^(yes|culvert)$/.test(tags.tunnel ?? '') ? null : 'water';
  if (/^(water|coastline)$/.test(tags.natural ?? '')) return 'water';
  return null;
}

/**
 * The walls, fences and water in an Overpass answer (ways with their tags, and their nodes):
 * rivers, streams, canals and the shore as lines, and ponds and lakes drawn as one closed way
 * (natural=water) as areas.
 */
export function barriersFromOsm(elements: OsmElement[]): BarrierNetwork {
  const nodePoints = new Map<number, GeoPoint>();
  for (const e of elements) {
    if (e.type === 'node' && isValidPoint({ lat: e.lat, lon: e.lon })) nodePoints.set(e.id, { lat: e.lat as number, lon: e.lon as number });
  }
  const coords: number[] = [];
  const numberOf = numbering(coords);
  const ways: number[][] = [];
  const kinds: BarrierKind[] = [];
  const areas: number[] = [];
  for (const e of elements) {
    if (e.type !== 'way') continue;
    const kind = barrierKindOf(e.tags);
    if (!kind) continue;
    const keep = (way: number[], area: boolean) => {
      if (way.length < 2) return;
      if (area) areas.push(ways.length);
      ways.push(way);
      kinds.push(kind);
    };
    const length = e.nodes?.length ?? e.geometry?.length ?? 0;
    let way: number[] = [];
    let whole = true;
    for (let k = 0; k < length; k++) {
      const id = e.nodes?.[k];
      const point = e.geometry?.[k] ?? (id !== undefined ? nodePoints.get(id) : undefined);
      if (!point || !isValidPoint(point)) {
        // A node the answer left out: the line is cut there, and an area is only its edges.
        whole = false;
        keep(way, false);
        way = [];
        continue;
      }
      const i = numberOf(pointKey(id, point), point);
      if (way[way.length - 1] !== i) way.push(i);
    }
    const closed = whole && way.length >= 4 && way[0] === way[way.length - 1];
    keep(way, closed && kind === 'water' && e.tags?.natural === 'water');
  }
  return areas.length ? { coords, ways, kinds, areas } : { coords, ways, kinds };
}

/** Saved walls, fences and water as a list, for directions. */
export function barrierList(network: BarrierNetwork | null | undefined): RouteBarrier[] {
  if (!network || !Array.isArray(network.ways) || !Array.isArray(network.coords) || !Array.isArray(network.kinds)) return [];
  const areas = new Set(Array.isArray(network.areas) ? network.areas : []);
  const list: RouteBarrier[] = [];
  network.ways.forEach((way, i) => {
    const kind = network.kinds[i];
    if (!BARRIER_KINDS.includes(kind) || !Array.isArray(way)) return;
    const points = way.map((n) => ({ lat: network.coords[2 * n], lon: network.coords[2 * n + 1] })).filter(isValidPoint);
    if (points.length === way.length && points.length >= 2) list.push({ kind, area: areas.has(i), points });
  });
  return list;
}

/** A path from the shared campus map, as routing needs it. */
export type RoutablePath = {
  id: number;
  type: PathType;
  restricted: boolean;
  flagged: boolean;
  /** Its two junctions (campus_nodes ids): paths that share one join there. */
  from: number;
  to: number;
  points: GeoPoint[];
};

/**
 * The shared campus map's walkable network: every path that isn't restricted, joined at the
 * junctions they share, the same network the server routes on.
 */
export function networkFromPaths(paths: RoutablePath[]): PathNetwork {
  const index = new Map<string, number>();
  const coords: number[] = [];
  const numberOf = (key: string, point: GeoPoint) => {
    let i = index.get(key);
    if (i === undefined) {
      i = coords.length / 2;
      index.set(key, i);
      coords.push(point.lat, point.lon);
    }
    return i;
  };
  const ways: number[][] = [];
  const info: WayInfo[] = [];
  for (const path of paths) {
    if (path.restricted || path.points.length < 2 || !path.points.every(isValidPoint)) continue;
    const last = path.points.length - 1;
    const way = path.points.map((point, k) => numberOf(k === 0 ? `n${path.from}` : k === last ? `n${path.to}` : `p${path.id}:${k}`, point));
    ways.push(way);
    info.push({ pathId: path.id, type: path.type, flagged: path.flagged });
  }
  return { coords, ways, info };
}

/* ------------------------------------------------------------ flat metres, and a grid to search them */

const EARTH_RADIUS = 6_371_000;
const RAD = Math.PI / 180;

/** Metres east (x) and north (y) of a middle point: flat enough at campus scale. */
type Frame = { lat0: number; lon0: number; kx: number; ky: number };

/** A flat frame around the middle of some points (lat, lon, lat, lon…). */
function frameOf(coords: number[]): Frame {
  const count = Math.floor(coords.length / 2);
  let latSum = 0;
  let lonSum = 0;
  for (let i = 0; i < count; i++) {
    latSum += coords[2 * i];
    lonSum += coords[2 * i + 1];
  }
  const lat0 = count ? latSum / count : 0;
  const lon0 = count ? lonSum / count : 0;
  const ky = EARTH_RADIUS * RAD;
  return { lat0, lon0, ky, kx: ky * Math.cos(lat0 * RAD) };
}

/** How wide each square of the search grid is (metres). */
const CELL = 40;
const cellKey = (ix: number, iy: number) => (ix + 50_000) * 100_000 + (iy + 50_000);

/** Items (stretches of path, edges of walls) filed in squares CELL metres across, to find the ones near a spot quickly. */
class Grid {
  private readonly cells = new Map<number, number[]>();
  private readonly marks: Int32Array;
  private round = 0;

  constructor(items: number) {
    this.marks = new Int32Array(items);
  }

  private put(item: number, ix: number, iy: number) {
    const key = cellKey(ix, iy);
    const list = this.cells.get(key);
    if (list) list.push(item);
    else this.cells.set(key, [item]);
  }

  /** Files a straight stretch (flat metres) in every square it passes through. */
  add(item: number, ax: number, ay: number, bx: number, by: number) {
    let ix = Math.floor(ax / CELL);
    let iy = Math.floor(ay / CELL);
    const endX = Math.floor(bx / CELL);
    const endY = Math.floor(by / CELL);
    let left = Math.abs(endX - ix) + Math.abs(endY - iy);
    // A point far off by mistake would file it in a vast number of squares: it's left out.
    if (left > 2_500) return;
    const dx = bx - ax;
    const dy = by - ay;
    // How far along the stretch (0 to 1) it next goes into a new column or row, and how far one square is.
    let nextX = dx ? (dx > 0 ? (ix + 1) * CELL - ax : ax - ix * CELL) / Math.abs(dx) : Infinity;
    let nextY = dy ? (dy > 0 ? (iy + 1) * CELL - ay : ay - iy * CELL) / Math.abs(dy) : Infinity;
    const acrossX = dx ? CELL / Math.abs(dx) : Infinity;
    const acrossY = dy ? CELL / Math.abs(dy) : Infinity;
    this.put(item, ix, iy);
    while (left-- > 0 && (ix !== endX || iy !== endY)) {
      if (nextX < nextY) {
        nextX += acrossX;
        ix += dx > 0 ? 1 : -1;
      } else {
        nextY += acrossY;
        iy += dy > 0 ? 1 : -1;
      }
      this.put(item, ix, iy);
    }
    if (ix !== endX || iy !== endY) this.put(item, endX, endY);
  }

  /** Calls `visit` once for each item filed in the squares a box touches, until it returns true; returns whether one did. */
  search(x0: number, y0: number, x1: number, y1: number, visit: (item: number) => boolean | void): boolean {
    const round = ++this.round;
    const lastX = Math.floor(x1 / CELL);
    const lastY = Math.floor(y1 / CELL);
    for (let ix = Math.floor(x0 / CELL); ix <= lastX; ix++) {
      for (let iy = Math.floor(y0 / CELL); iy <= lastY; iy++) {
        const list = this.cells.get(cellKey(ix, iy));
        if (!list) continue;
        for (const item of list) {
          if (this.marks[item] === round) continue;
          this.marks[item] = round;
          if (visit(item) === true) return true;
        }
      }
    }
    return false;
  }
}

/** Where two straight stretches cross (flat metres): how far along each (0 to 1), and the point; null when they don't. */
function intersect(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number) {
  const rx = bx - ax;
  const ry = by - ay;
  const sx = dx - cx;
  const sy = dy - cy;
  const across = rx * sy - ry * sx;
  if (Math.abs(across) < 1e-9) return null;
  const wx = cx - ax;
  const wy = cy - ay;
  const t = (wx * sy - wy * sx) / across;
  const u = (wx * ry - wy * rx) / across;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  return { t, u, x: ax + t * rx, y: ay + t * ry };
}

/* ------------------------------------------------------------ walls and water in the way */

/** Closer than this, two points are one junction, and a walk this short needs no checking (metres). */
const SAME_POINT = 0.5;
/** A walk that ends this close to a wall (metres) touches it, as at a gate, rather than crossing it. */
const TOUCH = 0.1;

/** The walls, fences, water, buildings and private areas near a campus, in flat metres, to check the walk to a path against. */
type BarrierIndex = {
  x: Float64Array;
  y: Float64Array;
  /** Pairs of corners: one pair for each stretch of wall, or edge of an area. */
  edges: Int32Array;
  /** The barrier each stretch belongs to. */
  owner: Int32Array;
  /** For each barrier: whether it's an area, and its corners (from `start` up to `end`). */
  area: Uint8Array;
  start: Int32Array;
  end: Int32Array;
  grid: Grid;
};

function indexBarriers(barriers: RouteBarrier[], frame: Frame): BarrierIndex | null {
  const xs: number[] = [];
  const ys: number[] = [];
  const edges: number[] = [];
  const owner: number[] = [];
  const area: number[] = [];
  const start: number[] = [];
  const end: number[] = [];
  for (const barrier of barriers) {
    if (!barrier || !BARRIER_KINDS.includes(barrier.kind) || !Array.isArray(barrier.points)) continue;
    const isArea = barrier.area === true;
    let points = barrier.points.filter(isValidPoint);
    if (points.length !== barrier.points.length) continue;
    const last = points[points.length - 1];
    if (isArea && points.length > 1 && last.lat === points[0].lat && last.lon === points[0].lon) points = points.slice(0, -1);
    if (points.length < (isArea ? 3 : 2)) continue;
    const o = start.length;
    const first = xs.length;
    for (const point of points) {
      xs.push((point.lon - frame.lon0) * frame.kx);
      ys.push((point.lat - frame.lat0) * frame.ky);
    }
    const after = xs.length;
    for (let i = first + 1; i < after; i++) {
      edges.push(i - 1, i);
      owner.push(o);
    }
    if (isArea) {
      edges.push(after - 1, first);
      owner.push(o);
    }
    area.push(isArea ? 1 : 0);
    start.push(first);
    end.push(after);
  }
  if (!owner.length) return null;
  const grid = new Grid(owner.length);
  for (let e = 0; e < owner.length; e++) grid.add(e, xs[edges[2 * e]], ys[edges[2 * e]], xs[edges[2 * e + 1]], ys[edges[2 * e + 1]]);
  return {
    x: Float64Array.from(xs),
    y: Float64Array.from(ys),
    edges: Int32Array.from(edges),
    owner: Int32Array.from(owner),
    area: Uint8Array.from(area),
    start: Int32Array.from(start),
    end: Int32Array.from(end),
    grid,
  };
}

/** Whether a point (flat metres) is inside one of the areas. */
function inArea(index: BarrierIndex, o: number, px: number, py: number) {
  const { x: X, y: Y } = index;
  const last = index.end[o];
  let inside = false;
  for (let i = index.start[o], j = last - 1; i < last; j = i++) {
    if (Y[i] > py !== Y[j] > py && px < ((X[j] - X[i]) * (py - Y[i])) / (Y[j] - Y[i]) + X[i]) inside = !inside;
  }
  return inside;
}

/**
 * Whether a short straight walk (flat metres) is clear: it crosses no wall, fence or stretch of
 * water, and goes into no pond, building or private area, unless it starts or ends inside that
 * one (a student in a building walks out of it). The same rule as on the server
 * (campus_clear_line).
 */
function lineClear(index: BarrierIndex | null, ax: number, ay: number, bx: number, by: number): boolean {
  if (!index) return true;
  const dx = bx - ax;
  const dy = by - ay;
  const length = Math.hypot(dx, dy);
  if (length < SAME_POINT) return true;
  const { x: X, y: Y, edges, owner, area } = index;
  const startsOrEndsIn = new Map<number, boolean>();
  const blocked = index.grid.search(Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by), (e) => {
    const p = edges[2 * e];
    const q = edges[2 * e + 1];
    const ex = X[q] - X[p];
    const ey = Y[q] - Y[p];
    const across = dx * ey - dy * ex;
    // Along a wall, not across it.
    if (Math.abs(across) < 1e-12) return false;
    const wx = X[p] - ax;
    const wy = Y[p] - ay;
    const u = (wx * dy - wy * dx) / across;
    if (u < 0 || u > 1) return false;
    const along = ((wx * ey - wy * ex) / across) * length;
    if (along <= TOUCH || along >= length - TOUCH) return false;
    const o = owner[e];
    if (!area[o]) return true;
    let inside = startsOrEndsIn.get(o);
    if (inside === undefined) {
      inside = inArea(index, o, ax, ay) || inArea(index, o, bx, by);
      startsOrEndsIn.set(o, inside);
    }
    return !inside;
  });
  return !blocked;
}

/* ------------------------------------------------------------ one network */

/** How close the end of a path must come to another path to join it (metres), as on the server. */
export const JOIN_DISTANCE = 10;

/**
 * One network from the shared campus map's paths and OpenStreetMap's ways, so one route can use
 * both. They're joined wherever a shared-map path crosses an OpenStreetMap way, and wherever the
 * end of one comes within 10 m of the other with no wall, fence, water or building in between;
 * never at a bridge or a tunnel, which pass over or under (a shared-map bridge, or an
 * OpenStreetMap way in `layered`). OpenStreetMap's own ways stay joined only where OpenStreetMap
 * joins them, and the shared map's paths where the server joined them.
 */
export function joinNetworks(osm: PathNetwork | null | undefined, shared: PathNetwork | null | undefined, barriers: RouteBarrier[] = []): PathNetwork {
  const a = shared?.ways.length ? shared : null;
  const b = osm?.ways.length ? osm : null;
  if (!a || !b) return a ?? b ?? EMPTY_NETWORK;
  const offset = a.coords.length / 2;
  const firstOsm = a.ways.length;
  const coords = [...a.coords, ...b.coords];
  const ways = [...a.ways, ...b.ways.map((way) => way.map((n) => n + offset))];
  const info: WayInfo[] = [...a.ways.map((_, w) => a.info?.[w] ?? {}), ...b.ways.map(() => ({}))];
  const overOrUnder = new Set((b.layered ?? []).map((w) => w + firstOsm));

  const frame = frameOf(coords);
  const x: number[] = [];
  const y: number[] = [];
  for (let i = 0; i < coords.length / 2; i++) {
    y.push((coords[2 * i] - frame.lat0) * frame.ky);
    x.push((coords[2 * i + 1] - frame.lon0) * frame.kx);
  }
  const walls = indexBarriers(barriers, frame);

  /** Every stretch of some ways, filed in a grid: its way, and where in the way it starts. */
  const fileStretches = (from: number, to: number) => {
    const way: number[] = [];
    const at: number[] = [];
    for (let w = from; w < to; w++) {
      if (overOrUnder.has(w)) continue;
      for (let k = 1; k < ways[w].length; k++) {
        way.push(w);
        at.push(k - 1);
      }
    }
    const grid = new Grid(way.length);
    way.forEach((w, s) => {
      const p = ways[w][at[s]];
      const q = ways[w][at[s] + 1];
      grid.add(s, x[p], y[p], x[q], y[q]);
    });
    return { grid, way, at };
  };
  const sharedStretches = fileStretches(0, firstOsm);
  const osmStretches = fileStretches(firstOsm, ways.length);

  /** Nodes to add inside stretches: for each way, by where the stretch starts in it, how far along (0 to 1). */
  const cuts = new Map<number, Map<number, { t: number; node: number }[]>>();
  const cut = (w: number, k: number, t: number, node: number) => {
    let inWay = cuts.get(w);
    if (!inWay) {
      inWay = new Map();
      cuts.set(w, inWay);
    }
    const list = inWay.get(k);
    if (list) list.push({ t, node });
    else inWay.set(k, [{ t, node }]);
  };
  const links: number[][] = [];
  const linked = new Set<string>();
  const link = (p: number, q: number) => {
    const key = p < q ? `${p}:${q}` : `${q}:${p}`;
    if (p === q || linked.has(key)) return;
    linked.add(key);
    links.push([p, q]);
  };
  const addNode = (px: number, py: number) => {
    const i = x.length;
    coords.push(round6(frame.lat0 + py / frame.ky), round6(frame.lon0 + px / frame.kx));
    x.push(px);
    y.push(py);
    return i;
  };
  /** A stretch's own end at a point, when it's that close; else -1. */
  const endAt = (w: number, k: number, px: number, py: number) => {
    const p = ways[w][k];
    const q = ways[w][k + 1];
    if (Math.hypot(x[p] - px, y[p] - py) < SAME_POINT) return p;
    if (Math.hypot(x[q] - px, y[q] - py) < SAME_POINT) return q;
    return -1;
  };
  /** Makes two stretches pass through one junction at a point on both. */
  const meet = (wa: number, ka: number, ta: number, wb: number, kb: number, tb: number, px: number, py: number) => {
    const na = endAt(wa, ka, px, py);
    const nb = endAt(wb, kb, px, py);
    if (na >= 0 && nb >= 0) link(na, nb);
    else if (na >= 0) cut(wb, kb, tb, na);
    else if (nb >= 0) cut(wa, ka, ta, nb);
    else {
      const node = addNode(px, py);
      cut(wa, ka, ta, node);
      cut(wb, kb, tb, node);
    }
  };

  // Where a shared-map path crosses an OpenStreetMap way: one junction on both (a bridge passes over).
  const crossings = new Map<string, Flat[]>();
  for (let w = 0; w < firstOsm; w++) {
    if (info[w].type === 'bridge') continue;
    const way = ways[w];
    for (let k = 1; k < way.length; k++) {
      const p = way[k - 1];
      const q = way[k];
      osmStretches.grid.search(Math.min(x[p], x[q]), Math.min(y[p], y[q]), Math.max(x[p], x[q]), Math.max(y[p], y[q]), (s) => {
        const wb = osmStretches.way[s];
        const kb = osmStretches.at[s];
        const r = ways[wb][kb];
        const u = ways[wb][kb + 1];
        const hit = intersect(x[p], y[p], x[q], y[q], x[r], y[r], x[u], y[u]);
        if (!hit) return;
        // The same crossing, found again at a bend of either path.
        const key = `${w}:${wb}`;
        const seen = crossings.get(key);
        if (seen?.some((c) => Math.hypot(c.x - hit.x, c.y - hit.y) < 1)) return;
        if (seen) seen.push(hit);
        else crossings.set(key, [hit]);
        meet(w, k - 1, hit.t, wb, kb, hit.u, hit.x, hit.y);
      });
    }
  }

  /** Joins a path's end to the nearest stretch on the other side within 10 m that it can walk straight to. */
  const joinEnd = (node: number, other: typeof osmStretches) => {
    const px = x[node];
    const py = y[node];
    const near: { w: number; k: number; t: number; x: number; y: number; d: number }[] = [];
    other.grid.search(px - JOIN_DISTANCE, py - JOIN_DISTANCE, px + JOIN_DISTANCE, py + JOIN_DISTANCE, (s) => {
      const w = other.way[s];
      const k = other.at[s];
      const p = ways[w][k];
      const q = ways[w][k + 1];
      const dx = x[q] - x[p];
      const dy = y[q] - y[p];
      const len2 = dx * dx + dy * dy;
      let t = len2 ? ((px - x[p]) * dx + (py - y[p]) * dy) / len2 : 0;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const qx = x[p] + t * dx;
      const qy = y[p] + t * dy;
      const d = Math.hypot(px - qx, py - qy);
      if (d <= JOIN_DISTANCE) near.push({ w, k, t, x: qx, y: qy, d });
    });
    near.sort((m, n) => m.d - n.d);
    for (const spot of near) {
      if (spot.d >= SAME_POINT && !lineClear(walls, px, py, spot.x, spot.y)) continue;
      const end = endAt(spot.w, spot.k, spot.x, spot.y);
      if (end >= 0) link(node, end);
      else if (spot.d < SAME_POINT) cut(spot.w, spot.k, spot.t, node);
      else {
        const onIt = addNode(spot.x, spot.y);
        cut(spot.w, spot.k, spot.t, onIt);
        link(node, onIt);
      }
      return;
    }
  };

  // The ends of the shared map's paths, near an OpenStreetMap way.
  const sharedEnds = new Set<number>();
  for (let w = 0; w < firstOsm; w++) {
    sharedEnds.add(ways[w][0]);
    sharedEnds.add(ways[w][ways[w].length - 1]);
  }
  for (const node of sharedEnds) joinEnd(node, osmStretches);

  // OpenStreetMap's dead ends (a way's end no other way shares), near a shared-map path.
  const degree = new Map<number, number>();
  for (let w = firstOsm; w < ways.length; w++) {
    const way = ways[w];
    way.forEach((n, k) => degree.set(n, (degree.get(n) ?? 0) + (k === 0 || k === way.length - 1 ? 1 : 2)));
  }
  for (let w = firstOsm; w < ways.length; w++) {
    if (overOrUnder.has(w)) continue;
    const way = ways[w];
    for (const n of [way[0], way[way.length - 1]]) if (degree.get(n) === 1) joinEnd(n, sharedStretches);
  }

  const joined = ways.map((way, w) => {
    const inWay = cuts.get(w);
    if (!inWay) return way;
    const out = [way[0]];
    for (let k = 1; k < way.length; k++) {
      const here = inWay.get(k - 1);
      if (here) {
        here.sort((m, n) => m.t - n.t);
        for (const c of here) if (out[out.length - 1] !== c.node) out.push(c.node);
      }
      if (out[out.length - 1] !== way[k]) out.push(way[k]);
    }
    return out;
  });
  return { coords, ways: [...joined, ...links], info: [...info, ...links.map(() => ({ link: true }))] };
}

/* ------------------------------------------------------------ the graph */

export type WalkGraph = {
  count: number;
  /** Metres east (x) and north (y) of the network's middle: flat enough at campus scale. */
  x: Float64Array;
  y: Float64Array;
  lat0: number;
  lon0: number;
  /** Metres per degree of latitude and of longitude here. */
  ky: number;
  kx: number;
  /** For each node: neighbour, metres, way, neighbour, metres, way… */
  adjacency: number[][];
  /** Node pairs, one for each stretch of path. */
  segments: Int32Array;
  /** The way each stretch belongs to. */
  segmentWay: Int32Array;
  info: WayInfo[];
  /** The walls, fences, water, buildings and private areas the walk to a path mustn't cross. */
  barriers: BarrierIndex | null;
};

/** The network as a graph to search, or null when it has no paths. `barriers` are what the walk to a path mustn't cross. */
export function buildGraph(network: PathNetwork, barriers: RouteBarrier[] = []): WalkGraph | null {
  const count = Math.floor(network.coords.length / 2);
  if (count < 2 || !network.ways.length) return null;
  const frame = frameOf(network.coords);
  const { lat0, lon0, kx, ky } = frame;
  const x = new Float64Array(count);
  const y = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    y[i] = (network.coords[2 * i] - lat0) * ky;
    x[i] = (network.coords[2 * i + 1] - lon0) * kx;
  }
  const adjacency: number[][] = Array.from({ length: count }, () => []);
  const segments: number[] = [];
  const segmentWay: number[] = [];
  network.ways.forEach((way, w) => {
    for (let k = 1; k < way.length; k++) {
      const a = way[k - 1];
      const b = way[k];
      if (a === b || a < 0 || b < 0 || a >= count || b >= count) continue;
      const meters = Math.hypot(x[a] - x[b], y[a] - y[b]);
      adjacency[a].push(b, meters, w);
      adjacency[b].push(a, meters, w);
      segments.push(a, b);
      segmentWay.push(w);
    }
  });
  if (!segments.length) return null;
  return {
    count,
    x,
    y,
    lat0,
    lon0,
    ky,
    kx,
    adjacency,
    segments: Int32Array.from(segments),
    segmentWay: Int32Array.from(segmentWay),
    info: network.info ?? [],
    barriers: indexBarriers(barriers, frame),
  };
}

type Flat = { x: number; y: number };

const project = (graph: WalkGraph, point: GeoPoint): Flat => ({ x: (point.lon - graph.lon0) * graph.kx, y: (point.lat - graph.lat0) * graph.ky });
const unproject = (graph: WalkGraph, point: Flat): GeoPoint => ({ lat: round6(graph.lat0 + point.y / graph.ky), lon: round6(graph.lon0 + point.x / graph.kx) });

/** The nearest point on a stretch of path: which stretch (from node a to b, on `way`), how far along it (t), and how far away (d, metres). */
type Snap = Flat & { segment: number; way: number; a: number; b: number; t: number; d: number };

/** The nearest point on each stretch of path within `within` metres of a point, nearest first. */
function candidates(graph: WalkGraph, point: Flat, within: number): Snap[] {
  const { x: X, y: Y, segments, segmentWay } = graph;
  const limit = within * within;
  const found: Snap[] = [];
  for (let s = 0; s < segments.length; s += 2) {
    const a = segments[s];
    const b = segments[s + 1];
    const ax = X[a];
    const ay = Y[a];
    const dx = X[b] - ax;
    const dy = Y[b] - ay;
    const len2 = dx * dx + dy * dy;
    let t = len2 ? ((point.x - ax) * dx + (point.y - ay) * dy) / len2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const px = ax + t * dx;
    const py = ay + t * dy;
    const d2 = (point.x - px) ** 2 + (point.y - py) ** 2;
    if (d2 <= limit) found.push({ x: px, y: py, segment: s, way: segmentWay[s / 2], a, b, t, d: Math.sqrt(d2) });
  }
  return found.sort((p, q) => p.d - q.d);
}

/**
 * Where a point joins the network: the nearest stretch of path it can walk straight to (within
 * `slack` metres a wall in between doesn't count); 'far' when no path is within 75 m, 'blocked'
 * when every one is across a wall, a fence, water or a building.
 */
function reach(graph: WalkGraph, point: Flat, slack: number): Snap | 'far' | 'blocked' {
  const near = candidates(graph, point, MAX_GAP);
  if (!near.length) return 'far';
  for (const spot of near) {
    if (spot.d <= slack || lineClear(graph.barriers, point.x, point.y, spot.x, spot.y)) return spot;
  }
  return 'blocked';
}

/** A small binary heap of (priority, node). */
class Queue {
  private nodes: number[] = [];
  private keys: number[] = [];

  get size() {
    return this.nodes.length;
  }

  push(node: number, priority: number) {
    const { nodes, keys } = this;
    let i = nodes.length;
    nodes.push(node);
    keys.push(priority);
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (keys[parent] <= priority) break;
      nodes[i] = nodes[parent];
      keys[i] = keys[parent];
      i = parent;
    }
    nodes[i] = node;
    keys[i] = priority;
  }

  pop(): number {
    const { nodes, keys } = this;
    const top = nodes[0];
    const lastNode = nodes.pop() as number;
    const lastKey = keys.pop() as number;
    const size = nodes.length;
    if (size) {
      let i = 0;
      for (;;) {
        const left = 2 * i + 1;
        if (left >= size) break;
        const right = left + 1;
        const child = right < size && keys[right] < keys[left] ? right : left;
        if (keys[child] >= lastKey) break;
        nodes[i] = nodes[child];
        keys[i] = keys[child];
        i = child;
      }
      nodes[i] = lastNode;
      keys[i] = lastKey;
    }
    return top;
  }
}

/**
 * The shortest way along the paths between two snapped points (A* search): the nodes in order,
 * the way taken to reach each one and the last stretch's way, and the metres.
 */
function shortest(graph: WalkGraph, from: Snap, to: Snap): { nodes: number[]; ways: number[]; meters: number } | null {
  const { count, x: X, y: Y, adjacency } = graph;
  const START = count;
  const END = count + 1;
  const segmentLength = (s: Snap) => Math.hypot(X[s.b] - X[s.a], Y[s.b] - Y[s.a]);
  const fromLength = segmentLength(from);
  const toLength = segmentLength(to);
  const px = (u: number) => (u === START ? from.x : u === END ? to.x : X[u]);
  const py = (u: number) => (u === START ? from.y : u === END ? to.y : Y[u]);
  const estimate = (u: number) => Math.hypot(px(u) - to.x, py(u) - to.y);

  const cost = new Float64Array(count + 2).fill(Infinity);
  const previous = new Int32Array(count + 2).fill(-1);
  /** The way taken to reach each node. */
  const via = new Int32Array(count + 2).fill(-1);
  const done = new Uint8Array(count + 2);
  const queue = new Queue();
  cost[START] = 0;
  queue.push(START, estimate(START));

  const relax = (u: number, v: number, meters: number, way: number) => {
    const next = cost[u] + meters;
    if (!done[v] && next < cost[v]) {
      cost[v] = next;
      previous[v] = u;
      via[v] = way;
      queue.push(v, next + estimate(v));
    }
  };

  while (queue.size) {
    const u = queue.pop();
    if (done[u]) continue;
    done[u] = 1;
    if (u === END) break;
    if (u === START) {
      relax(u, from.a, from.t * fromLength, from.way);
      relax(u, from.b, (1 - from.t) * fromLength, from.way);
      // Both ends on the same stretch of path: straight along it.
      if (from.segment === to.segment) relax(u, END, Math.abs(from.t - to.t) * fromLength, from.way);
      continue;
    }
    const near = adjacency[u];
    for (let k = 0; k < near.length; k += 3) relax(u, near[k], near[k + 1], near[k + 2]);
    if (u === to.a) relax(u, END, to.t * toLength, to.way);
    if (u === to.b) relax(u, END, (1 - to.t) * toLength, to.way);
  }
  if (!Number.isFinite(cost[END])) return null;
  const nodes: number[] = [];
  const ways: number[] = [via[END]];
  for (let u = previous[END]; u !== START && u >= 0; u = previous[u]) {
    nodes.push(u);
    ways.push(via[u]);
  }
  // ways[i] is the way into nodes[i] (the first from the start); the last is the way into the end.
  return { nodes: nodes.reverse(), ways: ways.reverse(), meters: cost[END] };
}

/* ------------------------------------------------------------ routes */

/** How far the start or the place can be from the nearest mapped path for the paths to be used (metres), as on the server. */
export const MAX_GAP = 75;
/** Closer than this, the place is just there: no route needed (unless a wall or water is in between). */
export const NEAR_ENOUGH = 40;
/**
 * The walk from the student to a path this short isn't checked for walls and water (metres), as
 * on the server: GPS can put someone a few metres on the wrong side of a wall.
 */
export const START_SLACK = 15;

/** Where a route came from: the shared campus map's paths, OpenStreetMap's, or both. */
export type RouteSource = 'community' | 'osm' | 'mixed';

/** One stretch of a route along one path, in walking order. */
export type RouteLeg = {
  /** The shared map's path, when the route follows one. */
  pathId?: number;
  type?: PathType;
  flagged?: boolean;
  meters: number;
  points: GeoPoint[];
};

export type Turn = 'start' | 'straight' | 'slight_left' | 'slight_right' | 'left' | 'right' | 'sharp_left' | 'sharp_right' | 'arrive';

/** One instruction: what to do where the step starts, and how far it goes. */
export type RouteStep = {
  turn: Turn;
  type?: PathType;
  meters: number;
  /** How far along the route the step starts (metres from its start). */
  at: number;
  point: GeoPoint;
  /** For the first step: the compass bearing to head off on. */
  bearing?: number;
};

export type WalkRoute = {
  source: RouteSource;
  legs: RouteLeg[];
  /** The whole line along the paths, in walking order. */
  points: GeoPoint[];
  /** Along the paths. */
  meters: number;
  /** From the start to the first path, and from the last path to the place: walked, never drawn. */
  startGap: number;
  endGap: number;
  /** As the crow flies, for comparison. */
  straight: number;
  steps: RouteStep[];
  /** Walking time, all of it (stairs are slower). */
  seconds: number;
  /** Much longer than the straight line: a shorter path is probably not mapped yet. */
  detour: boolean;
};

/**
 * Why there's no route: nothing mapped; the start or the place is too far from the paths; the
 * paths near it are all across a wall, a fence, water or a building; the paths don't join.
 */
export type NoRouteReason = 'no_paths' | 'start_far' | 'end_far' | 'start_blocked' | 'end_blocked' | 'not_connected';

export const NO_ROUTE_REASONS: NoRouteReason[] = ['no_paths', 'start_far', 'end_far', 'start_blocked', 'end_blocked', 'not_connected'];

export type RoutePlan =
  /** The place is just there. */
  | { kind: 'here'; meters: number }
  | { kind: 'route'; route: WalkRoute }
  /** No mapped path joins the two: `meters` is the straight distance, only to say how far it is. */
  | { kind: 'none'; reason: NoRouteReason; meters: number };

const STAIRS_SPEED = 0.6;

const speedOf = (type?: PathType) => (type === 'stairs' ? STAIRS_SPEED : WALK_SPEED);

/** Metres along a line of points. */
export function lineMeters(points: GeoPoint[]) {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += distanceMeters(points[i - 1], points[i]);
  return total;
}

/** The point `meters` along a line from its start (or from its end, `fromEnd`), for a bearing. */
function pointAlong(points: GeoPoint[], meters: number, fromEnd = false): GeoPoint {
  const line = fromEnd ? [...points].reverse() : points;
  let left = meters;
  for (let i = 1; i < line.length; i++) {
    const step = distanceMeters(line[i - 1], line[i]);
    if (step >= left) return line[i];
    left -= step;
  }
  return line[line.length - 1];
}

const LOOK = 12;

/** Which way a leg leaves its start, and which way it arrives at its end (degrees). */
const leaving = (leg: RouteLeg) => bearingDegrees(leg.points[0], pointAlong(leg.points, LOOK));
const arriving = (leg: RouteLeg) => bearingDegrees(pointAlong(leg.points, LOOK, true), leg.points[leg.points.length - 1]);

function turnOf(inBearing: number, outBearing: number): Turn {
  const angle = ((((outBearing - inBearing + 180) % 360) + 360) % 360) - 180;
  const size = Math.abs(angle);
  const side = angle < 0 ? 'left' : 'right';
  if (size < 30) return 'straight';
  if (size < 60) return side === 'left' ? 'slight_left' : 'slight_right';
  if (size < 135) return side;
  return side === 'left' ? 'sharp_left' : 'sharp_right';
}

/** Bends closer than this to either end of the path, or to the bend before, are left in one step. */
const MIN_STEP = 10;

/**
 * A leg cut at its own corners: where the path itself turns left or right (60° or more), judged
 * over LOOK metres either side so small GPS wiggles don't count. Each piece keeps the leg's path
 * and kind.
 */
function splitAtBends(leg: RouteLeg): RouteLeg[] {
  const { points } = leg;
  if (points.length < 3) return [leg];
  const line = lineMeters(points);
  if (line <= 0) return [leg];
  const pieces: RouteLeg[] = [];
  let start = 0;
  let startAlong = 0;
  let along = 0;
  for (let i = 1; i < points.length - 1; i++) {
    along += distanceMeters(points[i - 1], points[i]);
    if (along - startAlong < MIN_STEP || line - along < MIN_STEP) continue;
    const before = bearingDegrees(pointAlong(points.slice(start, i + 1), LOOK, true), points[i]);
    const after = bearingDegrees(points[i], pointAlong(points.slice(i), LOOK));
    const turn = turnOf(before, after);
    if (turn === 'straight' || turn === 'slight_left' || turn === 'slight_right') continue;
    const part = points.slice(start, i + 1);
    pieces.push({ ...leg, points: part, meters: (leg.meters * lineMeters(part)) / line });
    start = i;
    startAlong = along;
  }
  if (!pieces.length) return [leg];
  const rest = points.slice(start);
  pieces.push({ ...leg, points: rest, meters: (leg.meters * lineMeters(rest)) / line });
  return pieces;
}

/**
 * Turn-by-turn steps from the legs: a new step where the path changes kind or turns by 30° or
 * more at a junction, or by 60° or more at a corner of its own; stretches that carry
 * straight on along the same kind of path are one step.
 */
export function stepsOf(legs: RouteLeg[]): RouteStep[] {
  const steps: RouteStep[] = [];
  let at = 0;
  legs.flatMap(splitAtBends).forEach((leg, i, pieces) => {
    if (leg.points.length < 2) return;
    const previous = i > 0 ? pieces[i - 1] : null;
    const turn: Turn = previous ? turnOf(arriving(previous), leaving(leg)) : 'start';
    const last = steps[steps.length - 1];
    if (last && turn === 'straight' && last.type === leg.type) {
      last.meters += leg.meters;
    } else {
      steps.push({ turn, type: leg.type, meters: leg.meters, at, point: leg.points[0], ...(turn === 'start' ? { bearing: leaving(leg) } : null) });
    }
    at += leg.meters;
  });
  const end = legs[legs.length - 1]?.points;
  if (end?.length) steps.push({ turn: 'arrive', meters: 0, at, point: end[end.length - 1] });
  return steps;
}

/** A route from its legs (in walking order). */
export function makeRoute(source: RouteSource, legs: RouteLeg[], gaps: { startGap: number; endGap: number; straight: number }): WalkRoute {
  const kept = legs.filter((leg) => leg.points.length >= 2);
  const points: GeoPoint[] = [];
  for (const leg of kept) {
    for (const point of leg.points) {
      const last = points[points.length - 1];
      if (!last || last.lat !== point.lat || last.lon !== point.lon) points.push(point);
    }
  }
  const meters = kept.reduce((sum, leg) => sum + leg.meters, 0);
  const seconds = kept.reduce((sum, leg) => sum + leg.meters / speedOf(leg.type), 0) + (gaps.startGap + gaps.endGap) / WALK_SPEED;
  const total = meters + gaps.startGap + gaps.endGap;
  return {
    source,
    legs: kept,
    points,
    meters,
    startGap: gaps.startGap,
    endGap: gaps.endGap,
    straight: gaps.straight,
    steps: stepsOf(kept),
    seconds,
    detour: total > gaps.straight * 2.5 + 200,
  };
}

export type PlanOptions = {
  /**
   * How near the place may be to a path for a wall or water between them not to count (metres):
   * 0 for a fixed place (the default), more for a friend's live location, which GPS can put a
   * few metres on the wrong side.
   */
  endSlack?: number;
};

/** Whether a straight walk between two points crosses no wall, fence or water, and goes into no building or private area (unless it starts or ends inside one). */
export function clearBetween(graph: WalkGraph | null, from: GeoPoint, to: GeoPoint) {
  if (!graph?.barriers) return true;
  const a = project(graph, from);
  const b = project(graph, to);
  return lineClear(graph.barriers, a.x, a.y, b.x, b.y);
}

/** Whether the place is just there: under 40 m away, with no wall, fence or water in between (or nearer than GPS can tell). */
export function justThere(graph: WalkGraph | null, from: GeoPoint, to: GeoPoint) {
  const straight = distanceMeters(from, to);
  if (straight >= NEAR_ENOUGH) return false;
  return straight <= START_SLACK || clearBetween(graph, from, to);
}

/**
 * Whether a route's walk to its first path, and from its last path to the place, are clear of
 * the walls and water the phone knows: for a route from the server, which knows only the ones
 * School Vault admins drew, not OpenStreetMap's.
 */
export function endsClear(graph: WalkGraph | null, route: WalkRoute, from: GeoPoint, to: GeoPoint, endSlack = 0) {
  const first = route.points[0];
  const last = route.points[route.points.length - 1];
  if (!first || !last) return true;
  return (route.startGap <= START_SLACK || clearBetween(graph, from, first)) && (route.endGap <= endSlack || clearBetween(graph, last, to));
}

/**
 * The way to walk from one point to another along the network's paths, or why there is none.
 * `meters` on a route is along the paths only; the gaps to and from them are kept apart. Each
 * end joins the nearest path it can walk straight to without crossing a wall, a fence or water
 * or going into a building (within 15 m of the start, where GPS can be that far off, it isn't
 * checked).
 */
export function planWalk(graph: WalkGraph | null, from: GeoPoint, to: GeoPoint, options: PlanOptions = {}): RoutePlan {
  const straight = distanceMeters(from, to);
  if (justThere(graph, from, to)) return { kind: 'here', meters: straight };
  if (!graph) return { kind: 'none', reason: 'no_paths', meters: straight };
  const start = reach(graph, project(graph, from), START_SLACK);
  if (start === 'far' || start === 'blocked') return { kind: 'none', reason: start === 'far' ? 'start_far' : 'start_blocked', meters: straight };
  const end = reach(graph, project(graph, to), Math.max(0, options.endSlack ?? 0));
  if (end === 'far' || end === 'blocked') return { kind: 'none', reason: end === 'far' ? 'end_far' : 'end_blocked', meters: straight };
  const found = shortest(graph, start, end);
  if (!found) return { kind: 'none', reason: 'not_connected', meters: straight };

  // The points along the way, each stretch between them on one way; stretches on the same way make
  // one leg. A link between a shared-map path and an OpenStreetMap way is part of the leg next to it.
  const flat: Flat[] = [start, ...found.nodes.map((n) => ({ x: graph.x[n], y: graph.y[n] })), end];
  const legs: RouteLeg[] = [];
  let lastWay = -1;
  let lead: { points: GeoPoint[]; meters: number } | null = null;
  for (let i = 1; i < flat.length; i++) {
    const way = found.ways[i - 1];
    const meters = Math.hypot(flat[i].x - flat[i - 1].x, flat[i].y - flat[i - 1].y);
    if (meters < 0.01) continue;
    const point = unproject(graph, flat[i]);
    const last = legs[legs.length - 1];
    const info = graph.info[way];
    if (info?.link) {
      if (last) {
        last.points.push(point);
        last.meters += meters;
      } else if (lead) {
        lead.points.push(point);
        lead.meters += meters;
      } else {
        lead = { points: [unproject(graph, flat[i - 1]), point], meters };
      }
      continue;
    }
    if (last && way === lastWay) {
      last.points.push(point);
      last.meters += meters;
      continue;
    }
    legs.push({
      pathId: info?.pathId,
      type: info?.type,
      flagged: info?.flagged || undefined,
      meters: meters + (lead?.meters ?? 0),
      points: [...(lead?.points ?? [unproject(graph, flat[i - 1])]), point],
    });
    lead = null;
    lastWay = way;
  }
  if (lead) legs.push({ meters: lead.meters, points: lead.points });
  const shared = legs.some((leg) => leg.pathId !== undefined);
  const osm = legs.some((leg) => leg.pathId === undefined);
  const source: RouteSource = shared && osm ? 'mixed' : shared ? 'community' : 'osm';
  return { kind: 'route', route: makeRoute(source, legs, { startGap: start.d, endGap: end.d, straight }) };
}

/** All of a route, the walks to and from its paths included (metres). */
const totalOf = (route: WalkRoute) => route.meters + route.startGap + route.endGap;

/**
 * The way to show, from the phone's plan (over both maps joined) and the server's (over the shared
 * map, asked from `serverFrom`): the shorter route, where the phone's must be more than a metre
 * shorter to win. The server knows only the walls School Vault admins drew, not OpenStreetMap's,
 * so its route is used only when the walk to and from its paths is clear of the ones the phone
 * knows. With no route, the phone's reason comes first: it knows both maps.
 */
export function pickPlan(
  graph: WalkGraph | null,
  onPhone: RoutePlan,
  fromServer: RoutePlan | null,
  serverFrom: GeoPoint | null,
  to: GeoPoint,
  endSlack = 0,
): RoutePlan {
  if (onPhone.kind === 'here') return onPhone;
  const server = fromServer?.kind === 'route' && serverFrom && endsClear(graph, fromServer.route, serverFrom, to, endSlack) ? fromServer : null;
  if (server && onPhone.kind === 'route') return totalOf(onPhone.route) < totalOf(server.route) - 1 ? onPhone : server;
  if (server) return server;
  if (onPhone.kind === 'route') return onPhone;
  const reason: NoRouteReason = graph ? onPhone.reason : fromServer?.kind === 'none' ? fromServer.reason : 'no_paths';
  return { kind: 'none', reason, meters: onPhone.meters };
}

/* ------------------------------------------------------------ following a route */

export type RouteProgress = {
  /** How far the student is from the route line (metres). */
  off: number;
  /** How far along the route they are (metres from its start). */
  along: number;
  /** Metres left, the last gap to the place included. */
  remaining: number;
  /** Seconds of walking left. */
  seconds: number;
  /** The step they're on, and the next one (the turn to make). */
  step: number;
  next: RouteStep | null;
  /** Metres to the next step. */
  toNext: number;
};

/** Where the student is along a route: how far along, how far off it, and the next turn. */
export function routeProgress(route: WalkRoute, here: GeoPoint): RouteProgress {
  const { points } = route;
  const lat0 = points[0]?.lat ?? here.lat;
  const ky = EARTH_RADIUS * RAD;
  const kx = ky * Math.cos(lat0 * RAD);
  const fx = (p: GeoPoint) => (p.lon - (points[0]?.lon ?? here.lon)) * kx;
  const fy = (p: GeoPoint) => (p.lat - lat0) * ky;
  const hx = fx(here);
  const hy = fy(here);
  let best = { d2: Infinity, along: 0 };
  let walked = 0;
  for (let i = 1; i < points.length; i++) {
    const ax = fx(points[i - 1]);
    const ay = fy(points[i - 1]);
    const dx = fx(points[i]) - ax;
    const dy = fy(points[i]) - ay;
    const len2 = dx * dx + dy * dy;
    const len = Math.sqrt(len2);
    let t = len2 ? ((hx - ax) * dx + (hy - ay) * dy) / len2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const d2 = (hx - (ax + t * dx)) ** 2 + (hy - (ay + t * dy)) ** 2;
    if (d2 < best.d2) best = { d2, along: walked + t * len };
    walked += len;
  }
  // The lengths of the line and of the legs differ a little (flat maths): scale to the legs'.
  const along = walked > 0 ? (best.along / walked) * route.meters : 0;
  const off = points.length > 1 ? Math.sqrt(best.d2) : distanceMeters(here, points[0] ?? here);
  const remaining = Math.max(0, route.meters - along) + route.endGap + (off > 15 ? off : 0);
  const share = route.meters + route.startGap + route.endGap > 0 ? remaining / (route.meters + route.startGap + route.endGap) : 0;
  let step = 0;
  route.steps.forEach((s, i) => {
    if (s.turn !== 'arrive' && s.at <= along + 1) step = i;
  });
  const next = route.steps[step + 1] ?? null;
  return { off, along, remaining, seconds: route.seconds * share, step, next, toNext: next ? Math.max(0, next.at - along) : 0 };
}

/** How far ahead along the route the arrow points: the next bend at least this far away (metres). */
const AIM_AHEAD = 15;

/** The point to head for now: the route's next bend a few steps ahead, or its start when the student isn't on it yet. */
export function aimOf(route: WalkRoute, here: GeoPoint): GeoPoint {
  const { points } = route;
  if (!points.length) return here;
  const progress = routeProgress(route, here);
  if (progress.off > 25 && progress.along < 1) return points[0];
  const line = lineMeters(points);
  let walked = 0;
  for (let i = 1; i < points.length; i++) {
    walked += distanceMeters(points[i - 1], points[i]);
    const ahead = line > 0 ? (walked / line) * route.meters : 0;
    if (ahead > progress.along && distanceMeters(here, points[i]) > AIM_AHEAD) return points[i];
  }
  return points[points.length - 1];
}

/* ------------------------------------------------------------ words */

const ALONG: Record<PathType, string> = {
  walkway: 'along the walkway',
  footpath: 'along the footpath',
  road: 'along the road',
  stairs: 'up or down the stairs',
  bridge: 'over the bridge',
};

const ONTO: Record<PathType, string> = {
  walkway: 'onto the walkway',
  footpath: 'onto the footpath',
  road: 'onto the road',
  stairs: 'and take the stairs',
  bridge: 'and cross the bridge',
};

const TURN_WORDS: Record<Exclude<Turn, 'start' | 'straight' | 'arrive'>, string> = {
  slight_left: 'Bear left',
  slight_right: 'Bear right',
  left: 'Turn left',
  right: 'Turn right',
  sharp_left: 'Turn sharp left',
  sharp_right: 'Turn sharp right',
};

/** A step in words: "Head north-east along the walkway", "Turn left onto the footpath", "Arrive at the Main Library". */
export function stepText(step: RouteStep, destination?: string) {
  if (step.turn === 'arrive') return destination ? `Arrive at ${destination}` : 'Arrive';
  if (step.turn === 'start') {
    const way = compassWord(step.bearing ?? 0);
    if (step.type === 'stairs') return `Take the stairs, heading ${way}`;
    if (step.type === 'bridge') return `Cross the bridge, heading ${way}`;
    return `Head ${way} ${step.type ? ALONG[step.type] : 'along the path'}`;
  }
  if (step.turn === 'straight') {
    if (step.type === 'stairs') return 'Take the stairs';
    if (step.type === 'bridge') return 'Cross the bridge';
    return `Carry on ${step.type ? ALONG[step.type] : 'along the path'}`;
  }
  return `${TURN_WORDS[step.turn]} ${step.type ? ONTO[step.type] : 'onto the next path'}`;
}

/** The icon for a step's turn, as an arrow angle in degrees (0 is straight up). */
export function turnAngle(turn: Turn) {
  switch (turn) {
    case 'slight_left':
      return -40;
    case 'slight_right':
      return 40;
    case 'left':
      return -90;
    case 'right':
      return 90;
    case 'sharp_left':
      return -135;
    case 'sharp_right':
      return 135;
    default:
      return 0;
  }
}

/** Why there's no route, in words. */
export function noRouteText(reason: NoRouteReason) {
  switch (reason) {
    case 'no_paths':
      return 'No walking paths are mapped on this campus yet.';
    case 'start_far':
      return 'You’re more than 75 m from any mapped walking path.';
    case 'end_far':
      return 'No mapped walking path passes within 75 m of this place.';
    case 'start_blocked':
      return 'The mapped paths near you are on the other side of a wall, a fence, water or a building.';
    case 'end_blocked':
      return 'The mapped paths near this place are on the other side of a wall, a fence, water or a building.';
    default:
      return 'The mapped walking paths don’t join up between you and this place yet.';
  }
}

/** Where a route came from, in a few words. */
export function routeSourceText(route: WalkRoute) {
  switch (route.source) {
    case 'community':
      return 'Along mapped campus paths';
    case 'mixed':
      return 'Along mapped campus paths and OpenStreetMap roads';
    default:
      return 'Along OpenStreetMap paths and roads';
  }
}

/** Whether a route uses OpenStreetMap's data, which must then be credited. */
export const routeUsesOsm = (route: WalkRoute) => route.source !== 'community';

/** Where a route came from, in two or three words, for the tag over the directions. */
export function routeSourceLabel(route: WalkRoute) {
  switch (route.source) {
    case 'community':
      return 'Mapped campus paths';
    case 'mixed':
      return 'Campus paths and OpenStreetMap';
    default:
      return 'OpenStreetMap paths';
  }
}

/** Shorter than this (metres), the walk to or from a path isn't drawn: it hides under the blue dot or the pin. */
const LINK_MIN = 3;

/**
 * The parts of the walk a route leaves off, as [from, to] pairs to draw thin and dotted, because
 * they aren't mapped paths: from where the student is to the first path (until they're on their
 * way along it), and from the last path to the place.
 */
export function walkLinks(route: WalkRoute, from: GeoPoint | null, to: GeoPoint, progress: RouteProgress | null): [GeoPoint, GeoPoint][] {
  const links: [GeoPoint, GeoPoint][] = [];
  const first = route.points[0];
  const last = route.points[route.points.length - 1];
  if (from && first && (progress?.along ?? 0) < LINK_MIN && distanceMeters(from, first) >= LINK_MIN) links.push([{ lat: from.lat, lon: from.lon }, first]);
  if (last && distanceMeters(last, to) >= LINK_MIN) links.push([last, { lat: to.lat, lon: to.lon }]);
  return links;
}
