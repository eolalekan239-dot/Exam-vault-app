/**
 * Walking directions to a place, only ever along mapped paths:
 *
 * 1. the server's route (pgRouting) over the paths students walked and recorded;
 * 2. offline, the same paths from the copy saved on the phone;
 * 3. else OpenStreetMap's footpaths and roads for the campus;
 * 4. else no route: "Walking path not mapped yet", never a straight line.
 *
 * The server is asked again when the place changes, the shared map changes, or the student
 * strays more than 35 m from the route (at most every 20 seconds).
 */
import { useEffect, useMemo, useRef, useState } from 'react';

import { fetchRoute, type CommunityMap } from '@/services/campusMapping';
import type { LiveFix } from '@/hooks/use-live-location';
import {
  NEAR_ENOUGH,
  buildGraph,
  networkFromPaths,
  planWalk,
  routeProgress,
  type NoRouteReason,
  type PathNetwork,
  type RoutePlan,
  type RouteProgress,
} from '@/utils/campus-route';
import { distanceMeters, type GeoPoint } from '@/utils/geo';

/** How long to wait before asking the server again (ms). */
const ASK_EVERY = 20_000;
/** Further than this from the route (or the GPS's margin, if larger), it's worked out again. */
const OFF_ROUTE = 35;

export type WalkDirections = {
  /** The way there, why there's none, or "it's just there"; null until the phone knows where it is. */
  plan: RoutePlan | null;
  /** How far along the route the student is, and the next turn. */
  progress: RouteProgress | null;
  /** Waiting for the server's first answer. */
  asking: boolean;
};

type ServerAnswer = { key: string; from: GeoPoint; plan: RoutePlan | null; at: number };

export function useWalkRoute({
  schoolId,
  destination,
  fix,
  osm,
  community,
  server = true,
}: {
  schoolId: string;
  destination: (GeoPoint & { id: string }) | null;
  fix: LiveFix | null;
  /** OpenStreetMap's walkable network for the campus. */
  osm: PathNetwork | null;
  /** The shared campus map, from the server or the copy on the phone. */
  community: CommunityMap | undefined;
  /** Ask the server (off when campus mapping isn't set up). */
  server?: boolean;
}): WalkDirections {
  const communityPaths = community?.paths;
  const communityGraph = useMemo(
    () =>
      communityPaths?.length
        ? buildGraph(networkFromPaths(communityPaths.map((p) => ({ id: p.id, type: p.type, restricted: p.restricted, flagged: p.needsReview, from: p.from, to: p.to, points: p.points }))))
        : null,
    [communityPaths],
  );
  const osmGraph = useMemo(() => (osm ? buildGraph(osm) : null), [osm]);

  const [answer, setAnswer] = useState<ServerAnswer | null>(null);
  const asking = useRef<string | null>(null);

  // The key changes with the place and with the shared map, so a new path is used at once.
  const key = destination ? `${schoolId}|${destination.id}|${destination.lat},${destination.lon}|${community?.savedAt ?? 0}` : null;
  const hasCommunityPaths = !!communityPaths?.length;
  const askServer = server && !!key && (hasCommunityPaths || !community);

  useEffect(() => {
    if (!askServer || !key || !destination || !fix) return;
    if (distanceMeters(fix, destination) < NEAR_ENOUGH) return;
    const now = Date.now();
    const last = answer;
    let due = !last || last.key !== key;
    if (!due && last && now - last.at > ASK_EVERY) {
      if (!last.plan) due = true;
      else if (last.plan.kind === 'route') due = routeProgress(last.plan.route, fix).off > Math.max(OFF_ROUTE, fix.accuracy ?? 0);
      else if (last.plan.kind === 'none') due = distanceMeters(last.from, fix) > 50;
    }
    if (!due || asking.current === key) return;
    asking.current = key;
    const from = { lat: fix.lat, lon: fix.lon };
    fetchRoute(schoolId, from, destination)
      .then((plan) => setAnswer({ key, from, plan, at: Date.now() }))
      // Offline or the server isn't set up: the phone works it out instead; ask again later.
      .catch(() => setAnswer({ key, from, plan: null, at: Date.now() }))
      .finally(() => {
        if (asking.current === key) asking.current = null;
      });
  }, [askServer, key, destination, fix, schoolId, answer]);

  if (!destination || !fix) return { plan: null, progress: null, asking: false };
  const straight = distanceMeters(fix, destination);
  if (straight < NEAR_ENOUGH) return { plan: { kind: 'here', meters: straight }, progress: null, asking: false };

  const fromServer = answer && answer.key === key ? answer.plan : null;
  const waiting = askServer && (!answer || answer.key !== key);
  let plan: RoutePlan;
  if (fromServer?.kind === 'route') {
    plan = fromServer;
  } else {
    // The server's "no path" is newer than the copy on the phone: it wins over it.
    const onPhone = fromServer?.kind === 'none' ? null : planWalk(communityGraph, fix, destination, 'community');
    const viaOsm = planWalk(osmGraph, fix, destination, 'osm');
    if (onPhone?.kind === 'route') plan = onPhone;
    else if (viaOsm.kind === 'route') plan = viaOsm;
    else {
      const reason: NoRouteReason =
        fromServer?.kind === 'none'
          ? fromServer.reason
          : onPhone?.kind === 'none' && communityGraph
            ? onPhone.reason
            : viaOsm.kind === 'none' && osmGraph
              ? viaOsm.reason
              : 'no_paths';
      plan = { kind: 'none', reason, meters: straight };
    }
  }
  const progress = plan.kind === 'route' ? routeProgress(plan.route, fix) : null;
  // While the server's first answer is on its way, a route from the phone shows; "no route" waits for it.
  return { plan, progress, asking: waiting && plan.kind === 'none' };
}
