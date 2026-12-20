/**
 * Walking routes across a campus, worked out on the phone: along the paths students walked and
 * recorded for School Vault's shared campus map (from the copy saved on the phone, so directions
 * keep working offline), or along OpenStreetMap's footpaths, walkways and roads.
 *
 * A route only ever follows mapped paths. When no mapped path joins the two points there is no
 * route, and the app says so ("Walking path not mapped yet") rather than drawing a straight line.
 * The few metres from the student to the nearest path, and from the path to the place, are
 * counted and named in the steps but never drawn.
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
};

/** A campus's walkable ways, compact enough to save: each node's coordinates, and each way as node numbers. */
export type PathNetwork = {
  /** lat, lon, lat, lon… */
  coords: number[];
  ways: number[][];
  /** What each way is (the same order as `ways`): only for the shared campus map's paths. */
  info?: WayInfo[];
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
  /** For each node: neighbour, metres, way, neighbour, metres, way… */
  adjacency: number[][];
  /** Node pairs, one for each stretch of path. */
  segments: Int32Array;
  /** The way each stretch belongs to. */
  segmentWay: Int32Array;
  info: WayInfo[];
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
  return { count, x, y, lat0, lon0, ky, kx, adjacency, segments: Int32Array.from(segments), segmentWay: Int32Array.from(segmentWay), info: network.info ?? [] };
}

type Flat = { x: number; y: number };

const project = (graph: WalkGraph, point: GeoPoint): Flat => ({ x: (point.lon - graph.lon0) * graph.kx, y: (point.lat - graph.lat0) * graph.ky });
const unproject = (graph: WalkGraph, point: Flat): GeoPoint => ({ lat: round6(graph.lat0 + point.y / graph.ky), lon: round6(graph.lon0 + point.x / graph.kx) });

/** The nearest point on any path: which stretch (from node a to b, on `way`), how far along it (t), and how far away (d, metres). */
type Snap = Flat & { segment: number; way: number; a: number; b: number; t: number; d: number };

function snap(graph: WalkGraph, point: Flat): Snap | null {
  const { x: X, y: Y, segments, segmentWay } = graph;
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
      best = { x: px, y: py, segment: s, way: segmentWay[s / 2], a, b, t, d: 0 };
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
/** Closer than this, the place is just there: no route needed. */
export const NEAR_ENOUGH = 40;

/** Where a route came from: paths students recorded for the shared campus map, or OpenStreetMap's. */
export type RouteSource = 'community' | 'osm';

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

/** Why there's no route: nothing mapped; the start or the place is too far from the paths; the paths don't join. */
export type NoRouteReason = 'no_paths' | 'start_far' | 'end_far' | 'not_connected';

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

/**
 * The way to walk from one point to another along the network's paths, or why there is none.
 * `meters` on a route is along the paths only; the gaps to and from them are kept apart.
 */
export function planWalk(graph: WalkGraph | null, from: GeoPoint, to: GeoPoint, source: RouteSource): RoutePlan {
  const straight = distanceMeters(from, to);
  if (straight < NEAR_ENOUGH) return { kind: 'here', meters: straight };
  if (!graph) return { kind: 'none', reason: 'no_paths', meters: straight };
  const start = snap(graph, project(graph, from));
  const end = snap(graph, project(graph, to));
  if (!start || !end) return { kind: 'none', reason: 'no_paths', meters: straight };
  if (start.d > MAX_GAP) return { kind: 'none', reason: 'start_far', meters: straight };
  if (end.d > MAX_GAP) return { kind: 'none', reason: 'end_far', meters: straight };
  const found = shortest(graph, start, end);
  if (!found) return { kind: 'none', reason: 'not_connected', meters: straight };

  // The points along the way, each stretch between them on one way; stretches on the same way make one leg.
  const flat: Flat[] = [start, ...found.nodes.map((n) => ({ x: graph.x[n], y: graph.y[n] })), end];
  const legs: RouteLeg[] = [];
  let lastWay = -1;
  for (let i = 1; i < flat.length; i++) {
    const way = found.ways[i - 1];
    const meters = Math.hypot(flat[i].x - flat[i - 1].x, flat[i].y - flat[i - 1].y);
    if (meters < 0.01) continue;
    const point = unproject(graph, flat[i]);
    const last = legs[legs.length - 1];
    if (last && way === lastWay) {
      last.points.push(point);
      last.meters += meters;
      continue;
    }
    const info = graph.info[way];
    legs.push({ pathId: info?.pathId, type: info?.type, flagged: info?.flagged || undefined, meters, points: [unproject(graph, flat[i - 1]), point] });
    lastWay = way;
  }
  return { kind: 'route', route: makeRoute(source, legs, { startGap: start.d, endGap: end.d, straight }) };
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
    default:
      return 'The mapped walking paths don’t join up between you and this place yet.';
  }
}

/** Where a route came from, in a few words. */
export function routeSourceText(route: WalkRoute) {
  return route.source === 'community' ? 'Along paths students walked and mapped' : 'Along OpenStreetMap paths and roads';
}
