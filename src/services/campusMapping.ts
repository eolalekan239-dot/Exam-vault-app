/**
 * The campus map students build together: places they pin, paths they walk and record, their
 * ratings of how accurate both are, and map requests posted in the Suggestions & App Reports
 * room. Every change goes through the server's functions (supabase/migrations/
 * 20261220120000_campus_mapping.sql), which check it; walking directions are worked out there
 * with pgRouting.
 *
 * A copy of each campus's map is kept on the phone, so the map and walking directions keep
 * working offline. Nothing here makes up a place or a path: what's shown is what students
 * mapped.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Directory, File, Paths } from 'expo-file-system';
import { useSyncExternalStore } from 'react';
import { Platform } from 'react-native';

import { SocialError, getSupabase, requireSupabase, toSocialError, type SocialErrorKind } from '@/services/social/client';
import type { CampusCategory } from '@/store/types';
import { CAMPUS_CATEGORIES } from '@/utils/campus';
import {
  BARRIER_KINDS,
  NEAR_ENOUGH,
  NO_ROUTE_REASONS,
  PATH_TYPES,
  makeRoute,
  type BarrierKind,
  type NoRouteReason,
  type PathType,
  type RouteLeg,
  type RoutePlan,
} from '@/utils/campus-route';
import { distanceMeters, isValidPoint, type GeoPoint } from '@/utils/geo';

/* ------------------------------------------------------------ what the server sends */

export type CommunityPlace = {
  id: string;
  name: string;
  kind: CampusCategory;
  note: string;
  lat: number;
  lon: number;
  /** Students confirmed it (or an admin did), and nobody has flagged it since. */
  verified: boolean;
  /** Rated wrong by several students: waiting for an admin to check it. */
  needsReview: boolean;
  /** 0 to 1: how many of its ratings say it's right (starts at 0.5). */
  accuracy: number;
  reviews: number;
  /** The signed-in student added it. */
  mine: boolean;
  /** The signed-in student's own rating: true (right), false (wrong) or null (not rated). */
  myReview: boolean | null;
  updatedAt: string;
};

export type CommunityPath = {
  id: number;
  type: PathType;
  /** Walked and recorded by a student, or drawn on the map by a School Vault admin. */
  source: 'walked' | 'drawn';
  /** Not open to everyone (staff only, locked at night…): shown on the map, never routed along. */
  restricted: boolean;
  restriction: string;
  meters: number;
  /** Its two junctions: paths that share one join there. */
  from: number;
  to: number;
  points: GeoPoint[];
  verified: boolean;
  needsReview: boolean;
  accuracy: number;
  reviews: number;
  mine: boolean;
  myReview: boolean | null;
  updatedAt: string;
};

/** A wall, fence, stretch of water, building or private area a School Vault admin drew: directions never walk across it to reach a path. */
export type MapBarrier = {
  id: number;
  kind: BarrierKind;
  /** An area (a building, a pond, a private compound), not a line (a wall, a fence, a stream). */
  area: boolean;
  note: string;
  /** A line's points, or an area's outline (without its closing point). */
  points: GeoPoint[];
};

export type MapRequestKind = 'missing_place' | 'missing_path' | 'wrong_place' | 'wrong_path' | 'blocked_path';
export type MapRequestStatus = 'open' | 'claimed' | 'mapped' | 'closed';

/** A missing or wrong place or path a student reported, for others to claim and map. */
export type MapRequest = {
  id: string;
  schoolId: string;
  kind: MapRequestKind;
  name: string;
  note: string;
  point: GeoPoint;
  /** For a missing path: where it leads. */
  to: GeoPoint | null;
  placeId: string | null;
  pathId: number | null;
  status: MapRequestStatus;
  mine: boolean;
  claimedByMe: boolean;
  claimedAt: string | null;
  createdAt: string;
};

export type MapStatusLabel = 'not_started' | 'getting_started' | 'partly_mapped' | 'well_mapped' | 'complete';

/** How complete a campus's map is, from its verified places, how much of its paths join up, and its ratings. */
export type MapStatus = {
  label: MapStatusLabel;
  /** 0 to 100. */
  score: number;
  places: number;
  verifiedPlaces: number;
  paths: number;
  verifiedPaths: number;
  pathKm: number;
  /** How much of the path network is one connected whole (0 to 1). */
  connectedShare: number;
  /** The average accuracy of the rated places and paths, or null before any rating. */
  accuracy: number | null;
  ratings: number;
  openRequests: number;
  targets: { verifiedPlaces: number; pathKm: number; ratings: number };
};

export type CommunityMap = {
  schoolId: string;
  places: CommunityPlace[];
  paths: CommunityPath[];
  /** Walls, fences, water, buildings and private areas admins drew (none before the server's routing update). */
  barriers: MapBarrier[];
  /** Whether the server has the admin drawing tools (they came with its routing update, with `barriers`). */
  drawable: boolean;
  requests: MapRequest[];
  status: MapStatus;
  /** When this copy came from the server (ms). */
  savedAt: number;
};

export const EMPTY_STATUS: MapStatus = {
  label: 'not_started',
  score: 0,
  places: 0,
  verifiedPlaces: 0,
  paths: 0,
  verifiedPaths: 0,
  pathKm: 0,
  connectedShare: 0,
  accuracy: null,
  ratings: 0,
  openRequests: 0,
  targets: { verifiedPlaces: 15, pathKm: 2, ratings: 10 },
};

export const STATUS_WORDS: Record<MapStatusLabel, string> = {
  not_started: 'Not started',
  getting_started: 'Getting started',
  partly_mapped: 'Partly mapped',
  well_mapped: 'Well mapped',
  complete: 'Complete',
};

export const REQUEST_WORDS: Record<MapRequestKind, { title: string; short: string }> = {
  missing_place: { title: 'Missing place', short: 'Place to add' },
  missing_path: { title: 'Missing path', short: 'Path to record' },
  wrong_place: { title: 'Wrong place', short: 'Place to check' },
  wrong_path: { title: 'Wrong path', short: 'Path to check' },
  blocked_path: { title: 'Blocked path', short: 'Path to check' },
};

/* ------------------------------------------------------------ reading it safely */

type Json = Record<string, unknown>;

const isObject = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const num = (v: unknown, fallback = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() && Number.isFinite(Number(v)) ? Number(v) : fallback);
const text = (v: unknown) => (typeof v === 'string' ? v : '');
const yes = (v: unknown) => v === true;
const maybeBool = (v: unknown) => (typeof v === 'boolean' ? v : null);

const KINDS = new Set<string>(CAMPUS_CATEGORIES.map((c) => c.value));
const TYPES = new Set<string>(PATH_TYPES);
const BARRIERS = new Set<string>(BARRIER_KINDS);
const REQUEST_KINDS = new Set<string>(Object.keys(REQUEST_WORDS));
const STATUS_LABELS = new Set<string>(Object.keys(STATUS_WORDS));

/** [[lat, lon], …] → points, or null when any of them isn't a real point. */
function readCoords(v: unknown): GeoPoint[] | null {
  if (!Array.isArray(v)) return null;
  const points: GeoPoint[] = [];
  for (const pair of v) {
    if (!Array.isArray(pair)) return null;
    const point = { lat: num(pair[0], NaN), lon: num(pair[1], NaN) };
    if (!isValidPoint(point)) return null;
    points.push(point);
  }
  return points;
}

export function readPlace(v: unknown): CommunityPlace | null {
  if (!isObject(v)) return null;
  const id = text(v.id);
  const point = { lat: num(v.lat, NaN), lon: num(v.lon, NaN) };
  if (!id || !text(v.name) || !isValidPoint(point)) return null;
  return {
    id,
    name: text(v.name),
    kind: (KINDS.has(text(v.kind)) ? text(v.kind) : 'other') as CampusCategory,
    note: text(v.note),
    lat: point.lat,
    lon: point.lon,
    verified: yes(v.verified),
    needsReview: yes(v.needs_review),
    accuracy: num(v.accuracy, 0.5),
    reviews: num(v.reviews),
    mine: yes(v.mine),
    myReview: maybeBool(v.my_review),
    updatedAt: text(v.updated_at),
  };
}

export function readPath(v: unknown): CommunityPath | null {
  if (!isObject(v)) return null;
  const id = num(v.id, NaN);
  const points = readCoords(v.coords);
  if (!Number.isFinite(id) || !points || points.length < 2) return null;
  return {
    id,
    type: (TYPES.has(text(v.type)) ? text(v.type) : 'footpath') as PathType,
    // Before the server's routing update every path was walked.
    source: v.source === 'drawn' ? 'drawn' : 'walked',
    restricted: yes(v.restricted),
    restriction: text(v.restriction),
    meters: num(v.meters),
    from: num(v.from, NaN),
    to: num(v.to, NaN),
    points,
    verified: yes(v.verified),
    needsReview: yes(v.needs_review),
    accuracy: num(v.accuracy, 0.5),
    reviews: num(v.reviews),
    mine: yes(v.mine),
    myReview: maybeBool(v.my_review),
    updatedAt: text(v.updated_at),
  };
}

export function readBarrier(v: unknown): MapBarrier | null {
  if (!isObject(v)) return null;
  const id = num(v.id, NaN);
  const points = readCoords(v.coords);
  const kind = text(v.kind);
  const area = yes(v.area);
  if (!Number.isFinite(id) || !BARRIERS.has(kind) || !points || points.length < (area ? 3 : 2)) return null;
  return { id, kind: kind as BarrierKind, area, note: text(v.note), points };
}

export function readRequest(v: unknown): MapRequest | null {
  if (!isObject(v)) return null;
  const id = text(v.id);
  const point = { lat: num(v.lat, NaN), lon: num(v.lon, NaN) };
  const to = { lat: num(v.to_lat, NaN), lon: num(v.to_lon, NaN) };
  if (!id || !REQUEST_KINDS.has(text(v.kind)) || !isValidPoint(point)) return null;
  const status = text(v.status);
  return {
    id,
    schoolId: text(v.school_id),
    kind: text(v.kind) as MapRequestKind,
    name: text(v.name),
    note: text(v.note),
    point,
    to: isValidPoint(to) ? to : null,
    placeId: text(v.place_id) || null,
    pathId: Number.isFinite(num(v.path_id, NaN)) ? num(v.path_id) : null,
    status: (['open', 'claimed', 'mapped', 'closed'].includes(status) ? status : 'open') as MapRequestStatus,
    mine: yes(v.mine),
    claimedByMe: yes(v.claimed_by_me),
    claimedAt: text(v.claimed_at) || null,
    createdAt: text(v.created_at),
  };
}

export function readStatus(v: unknown): MapStatus {
  if (!isObject(v)) return EMPTY_STATUS;
  const targets = isObject(v.targets) ? v.targets : {};
  return {
    label: (STATUS_LABELS.has(text(v.status)) ? text(v.status) : 'not_started') as MapStatusLabel,
    score: num(v.score),
    places: num(v.places),
    verifiedPlaces: num(v.verified_places),
    paths: num(v.paths),
    verifiedPaths: num(v.verified_paths),
    pathKm: num(v.path_km),
    connectedShare: num(v.connected_share),
    accuracy: v.accuracy === null || v.accuracy === undefined ? null : num(v.accuracy, 0),
    ratings: num(v.ratings),
    openRequests: num(v.open_requests),
    targets: {
      verifiedPlaces: num(targets.verified_places, 15),
      pathKm: num(targets.path_km, 2),
      ratings: num(targets.ratings, 10),
    },
  };
}

const list = <T,>(v: unknown, read: (item: unknown) => T | null): T[] => (Array.isArray(v) ? v.map(read).filter((x): x is T => x !== null) : []);

export function readMap(v: unknown, schoolId: string, now = Date.now()): CommunityMap {
  const data = isObject(v) ? v : {};
  return {
    schoolId,
    places: list(data.places, readPlace),
    paths: list(data.paths, readPath),
    barriers: list(data.barriers, readBarrier),
    drawable: Array.isArray(data.barriers),
    requests: list(data.requests, readRequest),
    status: readStatus(data.status),
    savedAt: now,
  };
}

/* ------------------------------------------------------------ errors */

/** An error from the map's server functions, with the reason it gave (`hint`: signed_out, already_mapped, gps_rough…). */
export class MapError extends SocialError {
  constructor(
    kind: SocialErrorKind,
    message: string,
    readonly hint?: string,
  ) {
    super(kind, message);
    this.name = 'MapError';
  }
}

/** Reasons the server gives in words a student can act on: its own message is shown. */
const HINT_KINDS: Record<string, SocialErrorKind> = {
  signed_out: 'signed_out',
  no_profile: 'not_allowed',
  school: 'invalid',
  rate_limited: 'rate_limited',
  name: 'invalid',
  kind: 'invalid',
  note: 'invalid',
  point: 'invalid',
  points: 'invalid',
  path_type: 'invalid',
  already_mapped: 'taken',
  gone: 'invalid',
  not_owner: 'not_allowed',
  gps_gap: 'invalid',
  too_short: 'invalid',
  too_long: 'invalid',
  not_walked: 'invalid',
  gps_rough: 'invalid',
  loop: 'invalid',
  own_entry: 'not_allowed',
  done: 'invalid',
  taken: 'taken',
  not_near: 'invalid',
  not_claimer: 'not_allowed',
  not_reporter: 'not_allowed',
  // Drawing on the map (admins only).
  not_admin: 'not_allowed',
  long_stretch: 'invalid',
  length: 'invalid',
  self_cross: 'invalid',
  not_joined: 'invalid',
  crosses_barrier: 'invalid',
  size: 'invalid',
};

export function toMapError(error: unknown, fallback?: string): MapError {
  if (error instanceof MapError) return error;
  const e = (isObject(error) ? error : {}) as { code?: string; message?: string; hint?: string };
  const hint = typeof e.hint === 'string' ? e.hint : undefined;
  if (hint && HINT_KINDS[hint] && typeof e.message === 'string' && e.message.length < 200) {
    return new MapError(HINT_KINDS[hint], e.message, hint);
  }
  const plain = toSocialError(error, fallback);
  return new MapError(plain.kind, plain.message);
}

async function call<T>(fn: string, args: Record<string, unknown>, fallback: string): Promise<T> {
  const sb = requireSupabase();
  let result: { data: unknown; error: unknown };
  try {
    result = await sb.rpc(fn, args);
  } catch (error) {
    throw toMapError(error, fallback);
  }
  if (result.error) throw toMapError(result.error, fallback);
  return result.data as T;
}

/* ------------------------------------------------------------ reading the map */

/** A campus's places, paths, open requests and how complete its map is. */
export async function fetchCommunityMap(schoolId: string): Promise<CommunityMap> {
  const data = await call<unknown>('campus_map_data', { school: schoolId }, 'The campus map could not be loaded.');
  return readMap(data, schoolId);
}

/** How complete a campus's map is. */
export async function fetchMapStatus(schoolId: string): Promise<MapStatus> {
  return readStatus(await call<unknown>('campus_map_status', { school: schoolId }, 'The campus map could not be loaded.'));
}

/**
 * Walking directions along the paths students mapped, worked out by the server (pgRouting):
 * a route, or why there's none. Never a straight line.
 */
export async function fetchRoute(schoolId: string, from: GeoPoint, to: GeoPoint): Promise<RoutePlan> {
  const straight = distanceMeters(from, to);
  if (straight < NEAR_ENOUGH) return { kind: 'here', meters: straight };
  const data = await call<unknown>(
    'campus_route',
    { school: schoolId, from_lat: from.lat, from_lon: from.lon, to_lat: to.lat, to_lon: to.lon },
    'Walking directions could not be loaded.',
  );
  return readRoute(data, straight);
}

const REASONS = new Set<string>(NO_ROUTE_REASONS);

export function readRoute(v: unknown, straight: number): RoutePlan {
  const data = isObject(v) ? v : {};
  if (data.status === 'ok' && Array.isArray(data.edges)) {
    const legs: RouteLeg[] = [];
    for (const edge of data.edges) {
      if (!isObject(edge)) continue;
      const points = readCoords(edge.coords);
      if (!points || points.length < 2) continue;
      const pathId = num(edge.path_id, NaN);
      legs.push({
        pathId: Number.isFinite(pathId) ? pathId : undefined,
        type: TYPES.has(text(edge.type)) ? (text(edge.type) as PathType) : undefined,
        flagged: yes(edge.flagged) || undefined,
        meters: num(edge.meters),
        points,
      });
    }
    if (legs.length) {
      return {
        kind: 'route',
        route: makeRoute('community', legs, { startGap: num(data.start_gap), endGap: num(data.end_gap), straight: num(data.straight, straight) }),
      };
    }
  }
  const reason = text(data.reason);
  return { kind: 'none', reason: (REASONS.has(reason) ? reason : 'not_connected') as NoRouteReason, meters: num(data.straight, straight) };
}

/* ------------------------------------------------------------ changing the map (signed in) */

export type PlaceInput = {
  schoolId: string;
  name: string;
  kind: CampusCategory;
  point: GeoPoint;
  note?: string;
  /** Changing a place the student added. */
  placeId?: string;
  /** The map request this place answers. */
  requestId?: string;
};

export async function savePlace(input: PlaceInput): Promise<CommunityPlace> {
  const data = await call<unknown>(
    'campus_place_save',
    {
      school: input.schoolId,
      name: input.name.trim(),
      kind: input.kind,
      lat: input.point.lat,
      lon: input.point.lon,
      note: (input.note ?? '').trim(),
      place: input.placeId ?? null,
      report: input.requestId ?? null,
    },
    'The place could not be saved.',
  );
  const place = readPlace(data);
  if (!place) throw new MapError('unknown', 'The place could not be saved.');
  await refreshCommunityMap(input.schoolId);
  return place;
}

export async function deletePlace(schoolId: string, placeId: string) {
  await call<unknown>('campus_place_delete', { place: placeId }, 'The place could not be removed.');
  await refreshCommunityMap(schoolId);
}

export type PathInput = {
  schoolId: string;
  points: GeoPoint[];
  type: PathType;
  restricted: boolean;
  restrictionNote?: string;
  /** The walk's typical GPS accuracy (metres). */
  accuracy: number;
  /** How long the walk took, and how many GPS fixes it had: the server checks it was walked. */
  seconds: number;
  fixes: number;
  requestId?: string;
};

export type PathResult = {
  ids: number[];
  meters: number;
  /** Whether each end joined a mapped path ('joined') or started a new junction ('new'). */
  start: 'joined' | 'new';
  end: 'joined' | 'new';
  /** Mapped paths it crossed and joined along the way. */
  joined: number;
  requestMapped: boolean;
};

export async function submitPath(input: PathInput): Promise<PathResult> {
  const data = await call<unknown>(
    'campus_path_submit',
    {
      school: input.schoolId,
      points: roundPoints(input.points),
      path_type: input.type,
      restricted: input.restricted,
      restriction_note: (input.restrictionNote ?? '').trim(),
      gps_accuracy: Math.round(input.accuracy * 10) / 10,
      seconds: Math.round(input.seconds),
      fixes: input.fixes,
      report: input.requestId ?? null,
    },
    'The path could not be added.',
  );
  await refreshCommunityMap(input.schoolId);
  return readPathResult(data);
}

function readPathResult(data: unknown): PathResult {
  const v = isObject(data) ? data : {};
  return {
    ids: Array.isArray(v.ids) ? v.ids.map((id) => num(id)).filter((id) => id > 0) : [],
    meters: num(v.meters),
    start: v.start === 'joined' ? 'joined' : 'new',
    end: v.end === 'joined' ? 'joined' : 'new',
    joined: num(v.joined),
    requestMapped: yes(v.report_mapped),
  };
}

const roundPoints = (points: GeoPoint[]) => points.map((p) => [Math.round(p.lat * 1e7) / 1e7, Math.round(p.lon * 1e7) / 1e7]);

export async function hidePath(schoolId: string, pathId: number) {
  await call<unknown>('campus_path_hide', { path: pathId }, 'The path could not be removed.');
  await refreshCommunityMap(schoolId);
}

/* ------------------------------------------------------------ drawing on the map (admins only) */

export type DrawPathInput = {
  schoolId: string;
  /** The points tapped on the map, in order: at least one every 150 m, at each bend. */
  points: GeoPoint[];
  type: PathType;
  restricted: boolean;
  restrictionNote?: string;
};

/**
 * Draws a path on the map from points tapped on it (School Vault admins only, checked on the
 * server). It must start or end on a mapped path, or cross one, unless it's the campus's first;
 * it can't cross a wall, a fence or water (a bridge can cross water). It's joined to the paths it
 * meets, like a walked one.
 */
export async function drawPath(input: DrawPathInput): Promise<PathResult> {
  const data = await call<unknown>(
    'campus_path_draw',
    {
      school: input.schoolId,
      points: roundPoints(input.points),
      path_type: input.type,
      restricted: input.restricted,
      restriction_note: (input.restrictionNote ?? '').trim(),
    },
    'The path could not be added.',
  );
  await refreshCommunityMap(input.schoolId);
  return readPathResult(data);
}

export type BarrierInput = {
  schoolId: string;
  kind: BarrierKind;
  /** A line's points, or an area's corners (at least three; it's closed for you). */
  points: GeoPoint[];
  /** Walls and fences are lines and buildings and private areas are areas, whatever this says; water can be either. */
  area: boolean;
  note?: string;
};

/** Adds a wall, fence, stretch of water, building or private area (School Vault admins only): directions won't walk across it to reach a path. */
export async function addBarrier(input: BarrierInput): Promise<MapBarrier> {
  const data = await call<unknown>(
    'campus_barrier_add',
    { school: input.schoolId, kind: input.kind, points: roundPoints(input.points), area: input.area, note: (input.note ?? '').trim() },
    'It could not be added to the map.',
  );
  const barrier = readBarrier(data);
  if (!barrier) throw new MapError('unknown', 'It could not be added to the map.');
  await refreshCommunityMap(input.schoolId);
  return barrier;
}

/** Takes a wall, fence, stretch of water, building or private area off the map (School Vault admins only). */
export async function hideBarrier(schoolId: string, barrierId: number) {
  await call<unknown>('campus_barrier_hide', { barrier: barrierId }, 'It could not be removed.');
  await refreshCommunityMap(schoolId);
}

/** Rates places and paths as right or wrong. Returns how many ratings were saved (the student's own entries are skipped). */
export async function rateMap(input: { schoolId: string; accurate: boolean; placeIds?: string[]; pathIds?: number[]; note?: string }) {
  const data = await call<unknown>(
    'map_review_submit',
    {
      school: input.schoolId,
      accurate: input.accurate,
      place_ids: input.placeIds ?? [],
      path_ids: input.pathIds ?? [],
      note: (input.note ?? '').trim(),
    },
    'Your rating could not be saved.',
  );
  const v = isObject(data) ? data : {};
  await refreshCommunityMap(input.schoolId);
  return { saved: num(v.saved), skippedOwn: num(v.skipped_own) };
}

export type RequestInput = {
  schoolId: string;
  kind: MapRequestKind;
  point: GeoPoint;
  name?: string;
  note?: string;
  to?: GeoPoint | null;
  placeId?: string;
  pathId?: number;
  /** The school's name, for the post in the Suggestions room. */
  label?: string;
};

/** Reports a missing or wrong place or path; it's posted in the Suggestions & App Reports room for others to claim. */
export async function createRequest(input: RequestInput): Promise<MapRequest & { messageId: string | null }> {
  const data = await call<unknown>(
    'map_report_create',
    {
      school: input.schoolId,
      kind: input.kind,
      lat: input.point.lat,
      lon: input.point.lon,
      name: (input.name ?? '').trim(),
      note: (input.note ?? '').trim(),
      to_lat: input.to?.lat ?? null,
      to_lon: input.to?.lon ?? null,
      place: input.placeId ?? null,
      path: input.pathId ?? null,
      label: (input.label ?? '').trim(),
    },
    'Your report could not be sent.',
  );
  const request = readRequest(data);
  if (!request) throw new MapError('unknown', 'Your report could not be sent.');
  await refreshCommunityMap(input.schoolId);
  return { ...request, messageId: isObject(data) && typeof data.message_id === 'string' ? data.message_id : null };
}

/** Takes on a map request: other students see someone is mapping it (for three days). */
export async function claimRequest(schoolId: string, requestId: string) {
  const request = readRequest(await call<unknown>('map_report_claim', { report: requestId }, 'The request could not be claimed.'));
  await refreshCommunityMap(schoolId);
  return request;
}

/** 'mapped': the place or path near the request is on the map now; 'release': let someone else take it; 'close': no longer needed. */
export async function resolveRequest(schoolId: string, requestId: string, outcome: 'mapped' | 'release' | 'close', answer?: { placeId?: string; pathId?: number }) {
  const request = readRequest(
    await call<unknown>(
      'map_report_resolve',
      { report: requestId, outcome, place: answer?.placeId ?? null, path: answer?.pathId ?? null },
      'The request could not be updated.',
    ),
  );
  await refreshCommunityMap(schoolId);
  return request;
}

/** One map request, by id (for a post in the Suggestions room). */
export async function fetchRequest(requestId: string): Promise<MapRequest | null> {
  const sb = getSupabase();
  if (!sb) return null;
  const { data, error } = await sb
    .from('map_reports')
    .select('id, school_id, kind, name, note, lat, lon, to_lat, to_lon, place_id, path_id, status, claimed_at, created_at')
    .eq('id', requestId)
    .maybeSingle();
  if (error) throw toMapError(error);
  return data ? readRequest(data) : null;
}

/* ------------------------------------------------------------ admins */

export type ReviewItem =
  | { what: 'place'; schoolId: string; place: CommunityPlace; notes: string[] }
  | { what: 'path'; schoolId: string; path: CommunityPath; notes: string[] };

/** Places and paths students flagged as wrong, for an admin to check (admins only). */
export async function fetchReviewQueue(schoolId?: string): Promise<ReviewItem[]> {
  const data = await call<unknown>('map_review_queue', { school: schoolId ?? null }, 'The review list could not be loaded.');
  const v = isObject(data) ? data : {};
  const notesOf = (item: unknown) => (isObject(item) && Array.isArray(item.notes) ? item.notes.filter((n): n is string => typeof n === 'string' && !!n.trim()) : []);
  const items: ReviewItem[] = [];
  for (const raw of Array.isArray(v.places) ? v.places : []) {
    const place = readPlace(raw);
    if (place && isObject(raw)) items.push({ what: 'place', schoolId: text(raw.school_id), place, notes: notesOf(raw) });
  }
  for (const raw of Array.isArray(v.paths) ? v.paths : []) {
    const path = readPath(raw);
    if (path && isObject(raw)) items.push({ what: 'path', schoolId: text(raw.school_id), path, notes: notesOf(raw) });
  }
  return items;
}

/** 'keep': it's right (clears the flag); 'hide': take it off the map; 'restore': put it back. Admins only. */
export async function reviewAction(action: 'keep' | 'hide' | 'restore', target: { placeId?: string; pathId?: number }) {
  await call<unknown>('map_admin_action', { action, place: target.placeId ?? null, path: target.pathId ?? null }, 'That could not be saved.');
}

/* ------------------------------------------------------------ the copy on the phone, shared by every screen */

const DATA_VERSION = 1;
/** A saved copy older than this is refreshed when a map screen opens (ms); the old one is used meanwhile. */
const FRESH_FOR = 5 * 60_000;

export type CommunityMapState =
  /** Campus mapping isn't switched on in this build, or the server doesn't have it yet. */
  | { status: 'off'; reason: 'not_configured' | 'not_ready' }
  | { status: 'idle' }
  | { status: 'loading'; data?: CommunityMap }
  | { status: 'ready'; data: CommunityMap }
  /** Couldn't load (offline…): `data` is the saved copy, if any. */
  | { status: 'failed'; data?: CommunityMap; problem: string };

const useFiles = Platform.OS !== 'web';
const safe = (id: string) => id.replace(/[^\w.-]/g, '_');
const webKey = (schoolId: string) => `schoolvault:community-map:${schoolId}`;

function mapFile(schoolId: string) {
  const dir = new Directory(Paths.document, 'campus');
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  return new File(dir, `${safe(schoolId)}.community.json`);
}

async function saveCopy(map: CommunityMap) {
  const body = JSON.stringify({ version: DATA_VERSION, ...map });
  try {
    if (useFiles) {
      const file = mapFile(map.schoolId);
      if (!file.exists) file.create();
      await file.write(body);
    } else {
      await AsyncStorage.setItem(webKey(map.schoolId), body);
    }
  } catch {
    // Not saved: it's loaded again next time.
  }
}

async function loadCopy(schoolId: string): Promise<CommunityMap | null> {
  try {
    let body: string | null;
    if (useFiles) {
      const file = mapFile(schoolId);
      body = file.exists ? await file.text() : null;
    } else {
      body = await AsyncStorage.getItem(webKey(schoolId));
    }
    if (!body) return null;
    const saved = JSON.parse(body) as CommunityMap & { version?: number };
    if (saved.version !== DATA_VERSION || saved.schoolId !== schoolId || !Array.isArray(saved.places) || !Array.isArray(saved.paths)) return null;
    return {
      schoolId,
      places: saved.places.filter((p) => isValidPoint(p)),
      paths: saved.paths
        .filter((p) => Array.isArray(p.points) && p.points.length >= 2 && p.points.every(isValidPoint))
        .map((p) => (p.source === 'drawn' || p.source === 'walked' ? p : { ...p, source: 'walked' as const })),
      // A copy saved before the routing update has none; it's loaded again within minutes.
      barriers: Array.isArray(saved.barriers)
        ? saved.barriers.filter((b) => BARRIERS.has(b?.kind) && Array.isArray(b.points) && b.points.length >= (b.area ? 3 : 2) && b.points.every(isValidPoint))
        : [],
      drawable: saved.drawable === true,
      requests: Array.isArray(saved.requests) ? saved.requests : [],
      status: saved.status ?? EMPTY_STATUS,
      savedAt: typeof saved.savedAt === 'number' ? saved.savedAt : 0,
    };
  } catch {
    return null;
  }
}

const IDLE: CommunityMapState = { status: 'idle' };
const OFF: CommunityMapState = { status: 'off', reason: 'not_configured' };
const states = new Map<string, CommunityMapState>();
const reads = new Map<string, Promise<void>>();
/** Loads on their way, with the order they started in. */
const loads = new Map<string, { done: Promise<void>; order: number }>();
/** Counts calls and loads, so a forced load can tell one that started too early to have a change. */
let order = 0;
const listeners = new Set<() => void>();

function publish(schoolId: string, state: CommunityMapState) {
  states.set(schoolId, state);
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getCommunityMap(schoolId: string): CommunityMapState {
  if (!getSupabase()) return OFF;
  return states.get(schoolId) ?? IDLE;
}

/** The shared campus map for a school, kept up to date while it loads. */
export function useCommunityMap(schoolId: string): CommunityMapState {
  return useSyncExternalStore(
    subscribe,
    () => getCommunityMap(schoolId),
    () => getCommunityMap(schoolId),
  );
}

/** The map in a state, if there is one. */
export function mapOf(state: CommunityMapState): CommunityMap | undefined {
  return state.status === 'ready' || state.status === 'loading' || state.status === 'failed' ? state.data : undefined;
}

/**
 * Makes sure a school's shared map is on hand: reads the saved copy (once per app run), then
 * loads it from the server when it's old or `force`.
 */
export function ensureCommunityMap(schoolId: string, options: { force?: boolean; now?: number } = {}): Promise<void> {
  return ensure(schoolId, options, ++order);
}

async function ensure(schoolId: string, options: { force?: boolean; now?: number }, asked: number): Promise<void> {
  if (!schoolId || !getSupabase()) return;
  let read = reads.get(schoolId);
  if (!read) {
    read = loadCopy(schoolId).then((saved) => {
      if (saved && getCommunityMap(schoolId).status === 'idle') publish(schoolId, { status: 'ready', data: saved });
    });
    reads.set(schoolId, read);
  }
  await read;
  const pending = loads.get(schoolId);
  if (pending) {
    // A forced load follows a change: one that started before it was asked for may not have it.
    if (!options.force || pending.order > asked) return pending.done;
    await pending.done;
    return ensure(schoolId, options, asked);
  }
  const current = getCommunityMap(schoolId);
  if (current.status === 'off' && current.reason === 'not_ready' && !options.force) return;
  const saved = mapOf(current);
  const now = options.now ?? Date.now();
  if (!options.force && saved && now - saved.savedAt < FRESH_FOR) return;
  const load = (async () => {
    publish(schoolId, { status: 'loading', data: saved });
    try {
      const map = await fetchCommunityMap(schoolId);
      await saveCopy(map);
      publish(schoolId, { status: 'ready', data: map });
    } catch (error) {
      const problem = toMapError(error);
      if (problem.kind === 'not_ready' || problem.kind === 'not_configured') publish(schoolId, { status: 'off', reason: problem.kind === 'not_ready' ? 'not_ready' : 'not_configured' });
      else publish(schoolId, { status: 'failed', data: saved, problem: problem.message });
    } finally {
      loads.delete(schoolId);
    }
  })();
  loads.set(schoolId, { done: load, order: ++order });
  return load;
}

/** Loads the map again after a change, so every screen shows it. */
export function refreshCommunityMap(schoolId: string) {
  return ensureCommunityMap(schoolId, { force: true });
}

/** Forgets what's in memory (for tests and sign-out). */
export function resetCommunityMaps() {
  states.clear();
  reads.clear();
  loads.clear();
  listeners.forEach((listener) => listener());
}
