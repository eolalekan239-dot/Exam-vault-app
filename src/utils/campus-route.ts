/**
 * Walking routes across a campus along its footpaths, walkways and roads (from OpenStreetMap),
 * worked out on the phone, so directions keep working offline once a campus's paths are saved.
 *
 * Where the paths can't help (none mapped, the student is off campus, or the mapped paths don't
 * join up), the route is the straight line, and says so.
 */
import type { OsmElement } from '@/utils/campus-places';
import { distanceMeters, isValidPoint, type GeoPoint } from '@/utils/geo';

/** A campus's walkable ways, compact enough to save: each node's coordinates, and each way as node numbers. */
export type PathNetwork = {
  /** lat, lon, lat, lon… */
  coords: number[];
  ways: number[][];
};

export const EMPTY_NETWORK: PathNetwork = { coords: [], ways: [] };

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

/**
 * The walkable network in an Overpass answer: ways with their nodes' coordinates (`out geom`),
 * or ways plus their nodes (`out skel; >; out skel;`). Ways that share a node join there.
 */
export function networkFromOsm(elements: OsmElement[]): PathNetwork {
  const nodePoints = new Map<number, GeoPoint>();
  for (const e of elements) {
    if (e.type === 'node' && isValidPoint({ lat: e.lat, lon: e.lon })) nodePoints.set(e.id, { lat: e.lat as number, lon: e.lon as number });
  }
  const index = new Map<string, number>();
  const coords: number[] = [];
  const numberOf = (key: string, point: GeoPoint) => {
    let i = index.get(key);
    if (i === undefined) {
      i = coords.length / 2;
      index.set(key, i);
      coords.push(round6(point.lat), round6(point.lon));
    }
    return i;
  };
  const ways: number[][] = [];
  for (const e of elements) {
    if (e.type !== 'way') continue;
    const length = e.nodes?.length ?? e.geometry?.length ?? 0;
    let way: number[] = [];
    for (let k = 0; k < length; k++) {
      const id = e.nodes?.[k];
      const point = e.geometry?.[k] ?? (id !== undefined ? nodePoints.get(id) : undefined);
      if (!point || !isValidPoint(point)) {
        // A node the answer left out: the way is cut there.
        if (way.length >= 2) ways.push(way);
        way = [];
        continue;
      }
      const i = numberOf(id !== undefined ? `n${id}` : `p${round6(point.lat)},${round6(point.lon)}`, point);
      if (way[way.length - 1] !== i) way.push(i);
    }
    if (way.length >= 2) ways.push(way);
  }
  return { coords, ways };
}

/* ------------------------------------------------------------ the graph */

const EARTH_RADIUS = 6_371_000;
const RAD = Math.PI / 180;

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
  /** For each node: neighbour, metres, neighbour, metres… */
  adjacency: number[][];
  /** Node pairs, one for each stretch of path. */
  segments: Int32Array;
};

/** The network as a graph to search, or null when it has no paths. */
export function buildGraph(network: PathNetwork): WalkGraph | null {
  const count = Math.floor(network.coords.length / 2);
  if (count < 2 || !network.ways.length) return null;
  let latSum = 0;
  let lonSum = 0;
  for (let i = 0; i < count; i++) {
    latSum += network.coords[2 * i];
    lonSum += network.coords[2 * i + 1];
  }
  const lat0 = latSum / count;
  const lon0 = lonSum / count;
  const ky = EARTH_RADIUS * RAD;
  const kx = ky * Math.cos(lat0 * RAD);
  const x = new Float64Array(count);
  const y = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    y[i] = (network.coords[2 * i] - lat0) * ky;
    x[i] = (network.coords[2 * i + 1] - lon0) * kx;
  }
  const adjacency: number[][] = Array.from({ length: count }, () => []);
  const segments: number[] = [];
  for (const way of network.ways) {
    for (let k = 1; k < way.length; k++) {
      const a = way[k - 1];
      const b = way[k];
      if (a === b || a < 0 || b < 0 || a >= count || b >= count) continue;
      const meters = Math.hypot(x[a] - x[b], y[a] - y[b]);
      adjacency[a].push(b, meters);
      adjacency[b].push(a, meters);
      segments.push(a, b);
    }
  }
  if (!segments.length) return null;
  return { count, x, y, lat0, lon0, ky, kx, adjacency, segments: Int32Array.from(segments) };
}

type Flat = { x: number; y: number };

const project = (graph: WalkGraph, point: GeoPoint): Flat => ({ x: (point.lon - graph.lon0) * graph.kx, y: (point.lat - graph.lat0) * graph.ky });
const unproject = (graph: WalkGraph, point: Flat): GeoPoint => ({ lat: round6(graph.lat0 + point.y / graph.ky), lon: round6(graph.lon0 + point.x / graph.kx) });

/** The nearest point on any path: which stretch (`segment`, from node a to b), how far along it (t), and how far away (d, metres). */
type Snap = Flat & { segment: number; a: number; b: number; t: number; d: number };

function snap(graph: WalkGraph, point: Flat): Snap | null {
  const { x: X, y: Y, segments } = graph;
  let best: Snap | null = null;
  let bestD2 = Infinity;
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
    if (d2 < bestD2) {
      bestD2 = d2;
      best = { x: px, y: py, segment: s, a, b, t, d: 0 };
    }
  }
  if (best) best.d = Math.sqrt(bestD2);
  return best;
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

/** The shortest way along the paths between two snapped points (A* search), as node numbers and metres. */
function shortest(graph: WalkGraph, from: Snap, to: Snap): { nodes: number[]; meters: number } | null {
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
  const done = new Uint8Array(count + 2);
  const queue = new Queue();
  cost[START] = 0;
  queue.push(START, estimate(START));

  const relax = (u: number, v: number, meters: number) => {
    const next = cost[u] + meters;
    if (!done[v] && next < cost[v]) {
      cost[v] = next;
      previous[v] = u;
      queue.push(v, next + estimate(v));
    }
  };

  while (queue.size) {
    const u = queue.pop();
    if (done[u]) continue;
    done[u] = 1;
    if (u === END) break;
    if (u === START) {
      relax(u, from.a, from.t * fromLength);
      relax(u, from.b, (1 - from.t) * fromLength);
      // Both ends on the same stretch of path: straight along it.
      if (from.segment === to.segment) relax(u, END, Math.abs(from.t - to.t) * fromLength);
      continue;
    }
    const near = adjacency[u];
    for (let k = 0; k < near.length; k += 2) relax(u, near[k], near[k + 1]);
    if (u === to.a) relax(u, END, to.t * toLength);
    if (u === to.b) relax(u, END, (1 - to.t) * toLength);
  }
  if (!Number.isFinite(cost[END])) return null;
  const nodes: number[] = [];
  for (let u = previous[END]; u !== START && u >= 0; u = previous[u]) nodes.push(u);
  return { nodes: nodes.reverse(), meters: cost[END] };
}

/* ------------------------------------------------------------ routes */

/** How far a place can be from the nearest path for the paths to be used (metres). */
export const MAX_OFF_PATH = 300;
/** Closer than this, the straight line is the way. */
const NEAR_ENOUGH = 40;

export type RouteKind = 'paths' | 'straight';

/**
 * Why a route is a straight line: the place is close; no paths are mapped here; the student or
 * the place is away from the mapped paths; or the paths don't join up between them.
 */
export type StraightReason = 'close' | 'no-paths' | 'off-paths' | 'no-way';

export type WalkRoute = { points: GeoPoint[]; meters: number; kind: RouteKind; reason?: StraightReason };

/**
 * The way to walk from one point to another: along the campus paths when they help, else the
 * straight line. `meters` is the whole walk, including the steps to and from the paths.
 */
export function planWalk(graph: WalkGraph | null, from: GeoPoint, to: GeoPoint): WalkRoute {
  const straight = distanceMeters(from, to);
  const line = (reason: StraightReason): WalkRoute => ({ points: [from, to], meters: straight, kind: 'straight', reason });
  if (straight < NEAR_ENOUGH) return line('close');
  if (!graph) return line('no-paths');
  const start = snap(graph, project(graph, from));
  const end = snap(graph, project(graph, to));
  if (!start || !end) return line('no-paths');
  if (start.d > MAX_OFF_PATH || end.d > MAX_OFF_PATH) return line('off-paths');
  const found = shortest(graph, start, end);
  if (!found) return line('no-way');
  const meters = start.d + found.meters + end.d;
  // Paths that only join up by a long way round are more likely gaps in the map than the way to go.
  if (meters > straight * 3 + 300) return line('no-way');
  const points: GeoPoint[] = [from, unproject(graph, start)];
  for (const node of found.nodes) points.push(unproject(graph, { x: graph.x[node], y: graph.y[node] }));
  points.push(unproject(graph, end), to);
  // Leave out repeated points (a snap that lands on a node).
  const route = points.filter((p, i) => i === 0 || p.lat !== points[i - 1].lat || p.lon !== points[i - 1].lon);
  return { points: route, meters, kind: 'paths' };
}

/** How far ahead along the route the arrow points: the next bend at least this far away (metres). */
const AIM_AHEAD = 15;

/** The point to head for now: the next bend of the route at least a few steps away, or the end. */
export function aimOf(route: WalkRoute, from: GeoPoint): GeoPoint {
  for (const point of route.points.slice(1)) if (distanceMeters(from, point) > AIM_AHEAD) return point;
  return route.points[route.points.length - 1];
}

/** What the walk is, in a few words: "along campus paths", "in a straight line (no paths mapped here)". */
export function routeNote(route: WalkRoute) {
  if (route.kind === 'paths') return 'Along campus paths and roads';
  switch (route.reason) {
    case 'close':
      return 'It’s just there';
    case 'no-paths':
      return 'Straight line: no campus paths are saved for this map yet';
    case 'off-paths':
      return 'Straight line: you or the place are away from the mapped paths';
    default:
      return 'Straight line: the mapped paths don’t join up here';
  }
}
