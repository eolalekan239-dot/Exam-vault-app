/**
 * A campus's named places and walkways from OpenStreetMap, through the public Overpass API,
 * saved on the phone: after the first download, search and walking directions work offline.
 *
 * Overpass servers are run by volunteers and are sometimes busy or down, so several are tried
 * in turn. The data is © OpenStreetMap contributors (Open Database Licence); the campus map
 * credits them wherever it shows it.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Directory, File, Paths } from 'expo-file-system';
import { useSyncExternalStore } from 'react';
import { Platform } from 'react-native';

import { placesFromOsm, refineCategory, type MapPlace, type OsmElement } from '@/utils/campus-places';
import { EMPTY_NETWORK, networkFromOsm, type PathNetwork } from '@/utils/campus-route';
import { distanceMeters, isValidPoint, type GeoPoint } from '@/utils/geo';

export const OVERPASS_SERVERS = [
  'https://overpass-api.de/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

const DATA_VERSION = 1;
/** How far around the campus's middle places and paths are loaded (metres), at least. */
export const CAMPUS_RADIUS = 1500;
const MAX_RADIUS = 4000;
/** Saved campus data older than this is refreshed when the map opens; the old data works meanwhile. */
export const STALE_AFTER = 30 * 24 * 3600_000;
/** How long one server gets to answer (ms). */
const SERVER_TIMEOUT = 45_000;

export type CampusData = {
  version: number;
  schoolId: string;
  centre: GeoPoint;
  radius: number;
  fetchedAt: number;
  places: MapPlace[];
  network: PathNetwork;
  /** The walkways couldn't be loaded with the places: directions use the shared campus map's paths only, until they are. */
  pathsMissing?: boolean;
};

export type CampusDataState =
  /** Nothing saved, and nothing loading (the map doesn't know where the campus is yet). */
  | { status: 'idle' }
  /** Downloading; `data` is what was saved before, still usable. */
  | { status: 'loading'; data?: CampusData }
  | { status: 'ready'; data: CampusData; stale: boolean }
  | { status: 'failed'; data?: CampusData; problem: string };

type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }) => Promise<Response>;

/* ------------------------------------------------------------ queries */

const PLACE_KEYS = '^(amenity|building|office|leisure|healthcare|shop|tourism)$';
const WALKABLE =
  '^(footway|path|pedestrian|steps|corridor|living_street|residential|service|unclassified|road|track|cycleway|tertiary|tertiary_link|secondary|secondary_link|primary|primary_link)$';

const at = (point: GeoPoint) => `${point.lat.toFixed(6)},${point.lon.toFixed(6)}`;

/** Named places within the radius, and anywhere on the campus grounds the middle is on. */
export function placesQuery(centre: GeoPoint, radius: number) {
  return `[out:json][timeout:40];
is_in(${at(centre)})->.inside;
area.inside[~"^(amenity|landuse)$"~"^(university|college|education)$"]->.campus;
(
  nwr(area.campus)[name][~"${PLACE_KEYS}"~"."];
  nwr(around:${radius},${at(centre)})[name][~"${PLACE_KEYS}"~"."];
);
out center tags qt 2000;`;
}

/** Everything a student can walk along within the radius: footpaths, walkways, steps and roads. */
export function pathsQuery(centre: GeoPoint, radius: number) {
  return `[out:json][timeout:50];
way(around:${radius},${at(centre)})[highway~"${WALKABLE}"][foot!~"^no$"][access!~"^no$"];
out skel qt;
>;
out skel qt;`;
}

/* ------------------------------------------------------------ downloading */

class OverpassError extends Error {
  readonly offline: boolean;
  constructor(message: string, offline: boolean) {
    super(message);
    this.name = 'OverpassError';
    this.offline = offline;
  }
}

/** Asks each server in turn until one answers in full. */
async function overpass(query: string, fetchImpl: Fetch, signal?: AbortSignal): Promise<OsmElement[]> {
  let offline = 0;
  for (const server of OVERPASS_SERVERS) {
    if (signal?.aborted) break;
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(), SERVER_TIMEOUT);
    const stop = () => timeout.abort();
    signal?.addEventListener('abort', stop);
    try {
      const response = await fetchImpl(server, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
        body: `data=${encodeURIComponent(query)}`,
        signal: timeout.signal,
      });
      if (!response.ok) continue;
      const json = (await response.json()) as { elements?: OsmElement[]; remark?: string };
      // A query that ran out of time or memory comes back with part of the answer and a remark.
      if (!Array.isArray(json.elements) || /error|timed out|out of memory/i.test(json.remark ?? '')) continue;
      return json.elements;
    } catch (error) {
      // A server that answers with an error page isn't JSON; no connection at all is a TypeError.
      if (error instanceof TypeError) offline++;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', stop);
    }
  }
  if (signal?.aborted) throw new OverpassError('Stopped.', false);
  throw offline === OVERPASS_SERVERS.length
    ? new OverpassError("You're offline. Campus places load when you're connected.", true)
    : new OverpassError("OpenStreetMap's map servers are busy. Try again in a minute.", false);
}

/** The campus's middle and how far around it to load: all the student's own places fit in. */
export function campusArea(centre: GeoPoint, pins: GeoPoint[] = []) {
  const furthest = pins.reduce((max, pin) => Math.max(max, distanceMeters(centre, pin)), 0);
  return { centre: { lat: Number(centre.lat.toFixed(6)), lon: Number(centre.lon.toFixed(6)) }, radius: Math.min(MAX_RADIUS, Math.max(CAMPUS_RADIUS, Math.round(furthest + 300))) };
}

/**
 * Downloads a campus's places, then its walkways. Places are what search needs, so a failure
 * there fails the download; without walkways, directions are straight lines (`pathsMissing`).
 */
export async function downloadCampusData(
  school: { id: string; name: string; acronym?: string },
  area: { centre: GeoPoint; radius: number },
  options: { fetch?: Fetch; signal?: AbortSignal; now?: number } = {},
): Promise<CampusData> {
  const fetchImpl = options.fetch ?? ((url, init) => globalThis.fetch(url, init));
  const placeElements = await overpass(placesQuery(area.centre, area.radius), fetchImpl, options.signal);
  const places = placesFromOsm(placeElements, school);
  let network = EMPTY_NETWORK;
  let pathsMissing = false;
  try {
    network = networkFromOsm(await overpass(pathsQuery(area.centre, area.radius), fetchImpl, options.signal));
  } catch (error) {
    if (options.signal?.aborted) throw error;
    pathsMissing = true;
  }
  return {
    version: DATA_VERSION,
    schoolId: school.id,
    centre: area.centre,
    radius: area.radius,
    fetchedAt: options.now ?? Date.now(),
    places,
    network,
    ...(pathsMissing ? { pathsMissing } : null),
  };
}

/* ------------------------------------------------------------ saving */

const useFiles = Platform.OS !== 'web';
const safe = (id: string) => id.replace(/[^\w.-]/g, '_');
const webKey = (schoolId: string) => `examvault:campus-data:${schoolId}`;

function dataFile(schoolId: string) {
  const dir = new Directory(Paths.document, 'campus');
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  return new File(dir, `${safe(schoolId)}.json`);
}

export async function saveCampusData(data: CampusData) {
  const text = JSON.stringify(data);
  try {
    if (useFiles) {
      const file = dataFile(data.schoolId);
      if (!file.exists) file.create();
      await file.write(text);
    } else {
      await AsyncStorage.setItem(webKey(data.schoolId), text);
    }
  } catch {
    // Not saved: it's downloaded again next time.
  }
}

/** The saved campus data, or null when there is none (or it's from an older version of the app). */
export async function loadCampusData(schoolId: string): Promise<CampusData | null> {
  try {
    let text: string | null;
    if (useFiles) {
      const file = dataFile(schoolId);
      text = file.exists ? await file.text() : null;
    } else {
      text = await AsyncStorage.getItem(webKey(schoolId));
    }
    if (!text) return null;
    const data = JSON.parse(text) as CampusData;
    if (data.version !== DATA_VERSION || data.schoolId !== schoolId || !Array.isArray(data.places) || !isValidPoint(data.centre)) return null;
    if (!data.network || !Array.isArray(data.network.coords) || !Array.isArray(data.network.ways)) data.network = EMPTY_NETWORK;
    // Places saved before banks, clinics, gates and the like had categories of their own.
    data.places = data.places.map((p) => {
      const category = refineCategory(p.category, p.kind);
      return category === p.category ? p : { ...p, category };
    });
    return data;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------ one load per school, shared by every screen */

const IDLE: CampusDataState = { status: 'idle' };
const states = new Map<string, CampusDataState>();
/** Reading what's saved, once per school per app run: later calls wait for the same read. */
const reads = new Map<string, Promise<void>>();
const running = new Map<string, AbortController>();
const listeners = new Set<() => void>();

function publish(schoolId: string, state: CampusDataState) {
  states.set(schoolId, state);
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getCampusData(schoolId: string): CampusDataState {
  return states.get(schoolId) ?? IDLE;
}

/** The campus data for a school, kept up to date while it loads. */
export function useCampusData(schoolId: string): CampusDataState {
  return useSyncExternalStore(
    subscribe,
    () => getCampusData(schoolId),
    () => getCampusData(schoolId),
  );
}

const dataOf = (state: CampusDataState) => (state.status === 'idle' ? undefined : state.data);

/**
 * Makes sure a school's campus data is on hand: reads what's saved (once per app run), and
 * downloads it when there's none, it's old, or `force` (the student asked, maybe for another
 * spot). Without an area it only reads what's saved.
 */
export async function ensureCampusData(
  school: { id: string; name: string; acronym?: string },
  area: { centre: GeoPoint; radius: number } | null,
  options: { force?: boolean; fetch?: Fetch; now?: number } = {},
): Promise<void> {
  const id = school.id;
  if (running.has(id)) return;
  const now = options.now ?? Date.now();
  let read = reads.get(id);
  if (!read) {
    read = loadCampusData(id).then((saved) => {
      if (saved && !running.has(id) && getCampusData(id).status === 'idle') publish(id, { status: 'ready', data: saved, stale: now - saved.fetchedAt > STALE_AFTER });
    });
    reads.set(id, read);
  }
  await read;
  const current = getCampusData(id);
  const saved = dataOf(current);
  const due = options.force || !saved || now - saved.fetchedAt > STALE_AFTER;
  if (!due || running.has(id)) return;
  // A failed try isn't repeated on its own: the student taps Try again.
  if (current.status === 'failed' && !options.force) return;
  // An old download is refreshed for the same spot; a first one needs to know where the campus is.
  const where = options.force ? area : (saved ? { centre: saved.centre, radius: saved.radius } : area);
  if (!where) return;
  const controller = new AbortController();
  running.set(id, controller);
  publish(id, { status: 'loading', data: saved });
  try {
    const data = await downloadCampusData(school, where, { fetch: options.fetch, signal: controller.signal, now });
    // Keep earlier walkways when only the new ones failed to load.
    const merged = data.pathsMissing && saved?.network.ways.length ? { ...data, network: saved.network } : data;
    await saveCampusData(merged);
    publish(id, { status: 'ready', data: merged, stale: false });
  } catch (error) {
    if (controller.signal.aborted) publish(id, saved ? { status: 'ready', data: saved, stale: now - saved.fetchedAt > STALE_AFTER } : IDLE);
    else publish(id, { status: 'failed', data: saved, problem: error instanceof Error ? error.message : 'Campus places could not be loaded.' });
  } finally {
    running.delete(id);
  }
}

/** Stops a download in progress. */
export function stopCampusData(schoolId: string) {
  running.get(schoolId)?.abort();
}

/** Forgets what's in memory (for tests). */
export function resetCampusData() {
  for (const controller of running.values()) controller.abort();
  running.clear();
  states.clear();
  reads.clear();
}
