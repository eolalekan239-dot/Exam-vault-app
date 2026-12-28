/**
 * Walking directions to a place, only ever along mapped paths, from one network: the shared
 * campus map's paths (students walked them, or School Vault admins drew them) joined with
 * OpenStreetMap's footpaths and roads.
 *
 * 1. The server's route (pgRouting) over the shared map's paths, and the phone's own over the
 *    joined network (from the copies saved on the phone, so it works offline): the shorter wins.
 *    The server doesn't know OpenStreetMap's walls and water, so its route is used only when the
 *    walk to and from its paths crosses none of them.
 * 2. Else no route: "Walking path not mapped yet", never a straight line.
 *
 * The server is asked again when the place changes, the shared map changes, or the student
 * strays more than 35 m from the route (at most every 20 seconds).
 */
import { useEffect, useMemo, useRef, useState } from 'react';

import { fetchRoute, type CommunityMap } from '@/services/campusMapping';
import type { LiveFix } from '@/hooks/use-live-location';
import {
  barrierList,
  buildGraph,
  joinNetworks,
  justThere,
  networkFromPaths,
  pickPlan,
  planWalk,
  routeProgress,
  type BarrierNetwork,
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
  osmBarriers,
  community,
  server = true,
  endSlack = 0,
}: {
  schoolId: string;
  destination: (GeoPoint & { id: string }) | null;
  fix: LiveFix | null;
  /** OpenStreetMap's walkable network for the campus. */
  osm: PathNetwork | null;
  /** OpenStreetMap's walls, fences and water for the campus. */
  osmBarriers?: BarrierNetwork | null;
  /** The shared campus map, from the server or the copy on the phone. */
  community: CommunityMap | undefined;
  /** Ask the server (off when campus mapping isn't set up, or the place moves). */
  server?: boolean;
  /** How near the place may be to a path for a wall between them not to count (metres): more for a friend's live location. */
  endSlack?: number;
}): WalkDirections {
  const communityPaths = community?.paths;
  const communityBarriers = community?.barriers;
  const barriers = useMemo(() => [...barrierList(osmBarriers), ...(communityBarriers ?? [])], [osmBarriers, communityBarriers]);
  const sharedNetwork = useMemo(
    () =>
      communityPaths?.length
        ? networkFromPaths(communityPaths.map((p) => ({ id: p.id, type: p.type, restricted: p.restricted, flagged: p.needsReview, from: p.from, to: p.to, points: p.points })))
        : null,
    [communityPaths],
  );
  const graph = useMemo(() => buildGraph(joinNetworks(osm, sharedNetwork, barriers), barriers), [osm, sharedNetwork, barriers]);

  const [answer, setAnswer] = useState<ServerAnswer | null>(null);
  const asking = useRef<string | null>(null);

  // The key changes with the place and with the shared map, so a new path is used at once.
  const key = destination ? `${schoolId}|${destination.id}|${destination.lat},${destination.lon}|${community?.savedAt ?? 0}` : null;
  const hasCommunityPaths = !!communityPaths?.length;
  const askServer = server && !!key && (hasCommunityPaths || !community);

  useEffect(() => {
    if (!askServer || !key || !destination || !fix) return;
    if (justThere(graph, fix, destination)) return;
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
  }, [askServer, key, destination, fix, schoolId, answer, graph]);

  if (!destination || !fix) return { plan: null, progress: null, asking: false };
  const onPhone = planWalk(graph, fix, destination, { endSlack });
  if (onPhone.kind === 'here') return { plan: onPhone, progress: null, asking: false };

  const current = answer && answer.key === key ? answer : null;
  const waiting = askServer && !current;
  const plan = pickPlan(graph, onPhone, current?.plan ?? null, current?.from ?? null, destination, endSlack);
  const progress = plan.kind === 'route' ? routeProgress(plan.route, fix) : null;
  // While the server's first answer is on its way, a route from the phone shows; "no route" waits for it.
  return { plan, progress, asking: waiting && plan.kind === 'none' };
}
