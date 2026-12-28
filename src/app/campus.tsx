import { Stack, router, useLocalSearchParams } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useRef, useState } from 'react';
import { BackHandler, Keyboard, Platform, ScrollView, View, useWindowDimensions, type LayoutChangeEvent, type TextInputInstance } from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { CAN_PICK_ON_MAP, CampusMap, MAPS_READY } from '@/components/campus/campus-map';
import { AccuracyPrompt, MapStatusCard, ReportForm, type ReportDraft } from '@/components/campus/community';
import { DirectionsBar, DirectionsCard, routeOf, type Trip } from '@/components/campus/directions';
import { PlaceForm, pointOf, type PlaceDraft, type Where } from '@/components/campus/place-form';
import { CampusDataRow, CampusSearchBar, DestinationRow, OsmCredit, SearchResults } from '@/components/campus/search';
import type { CampusMapHandle, MapPadding, MapPath } from '@/components/campus/types';
import { Icon, type IconName } from '@/components/icon';
import { Backdrop, Screen, StackHeader } from '@/components/screen';
import { Sheet } from '@/components/sheet';
import { useShareSheet } from '@/components/share/share-sheet';
import { AppText } from '@/components/text';
import { EmptyState } from '@/components/ui';
import { getInstitution, type Institution } from '@/data/institutions';
import { useActiveSchool } from '@/hooks/use-active-school';
import { useCampusAiSearch } from '@/hooks/use-campus-ai-search';
import { useKeyboardHeight } from '@/hooks/use-keyboard-height';
import { useKeyboardInset } from '@/hooks/use-keyboard-inset';
import { useLiveLocation, type LocationAccess } from '@/hooks/use-live-location';
import { useWalkRoute } from '@/hooks/use-walk-route';
import { useWorkspace } from '@/hooks/use-workspace';
import { campusArea, ensureCampusData, useCampusData } from '@/services/campusData';
import { EMPTY_STATUS, createRequest, ensureCommunityMap, mapOf, toMapError, useCommunityMap, type MapRequestKind } from '@/services/campusMapping';
import { findCampus } from '@/services/campusLocate';
import { placeDraft } from '@/services/share/drafts';
import { pickTextFile, shareJsonFile } from '@/services/sharing';
import { makeId, useStore } from '@/store/app-store';
import { useSocial } from '@/store/social-store';
import type { CampusCategory, CampusPin } from '@/store/types';
import { createStyles, useMotion, useTokens } from '@/theme';
import { panelIn, panelOut, timing } from '@/theme/motion';
import { alpha, moduleAccent, radius, size, softShadow, space } from '@/theme/tokens';
import { Button, IconButton } from '@/ui/button';
import { Chip } from '@/ui/chip';
import { OnCard } from '@/ui/on-card';
import { PressableScale } from '@/ui/pressable-scale';
import { CAMPUS_CATEGORIES, COMMON_PLACES, MAX_NAME, MAX_NOTE, campusFile, categoryInfo, newPlaces, parseCampusFile } from '@/utils/campus';
import { allDestinations, bestDestination, type Destination, type SearchResult } from '@/utils/campus-places';
import { smartSearch, suggestPlaces, topSearched, wantsAi } from '@/utils/campus-search';
import { walkLinks, type WalkRoute } from '@/utils/campus-route';
import { confirmAction } from '@/utils/confirm';
import { NIGERIA_REGION, distanceMeters, hasArrived, isValidPoint, regionAround, regionFor, type GeoPoint } from '@/utils/geo';
import { haptic } from '@/utils/haptics';

/** About 10 cm: plenty for a campus, and it keeps the saved data small. */
const round = (n: number) => Math.round(n * 1e6) / 1e6;

const LIST_PAGE = 6;
/** How many places of a chosen kind show on the map at once (the nearest). */
const CATEGORY_MARKERS = 60;
/** A place further than this is off campus: the map shows the place rather than the whole way there. */
const FRAME_ROUTE_WITHIN = 5000;
/** How close the map zooms in for walking (degrees of latitude on screen). */
const WALK_DELTA = 0.005;
/** "Load around the map's middle" needs the map zoomed in to about a town (metres top to bottom). */
const LOAD_SPAN = 25_000;
/** The student's places within this of the spot are covered when loading campus data around it. */
const LOAD_AROUND = 4000;
const NO_PADDING: MapPadding = { top: 0, right: 0, bottom: 0, left: 0 };
/** How long a place asked for waits for the campus's places before it's searched for instead. */
const REQUEST_WAIT = 4000;

/** A place asked for from elsewhere: a name (`q`), or the place's id (`to`), and whether to walk there. */
type PlaceRequest = { q: string; to?: string; walk: boolean };

/**
 * A place shared in a chat, opened on the map without saving it first. When the student already
 * has it among their places (same name, within 25 m), that saved place stands in for it.
 */
function sharedDestination(asked: { lat?: string; lon?: string; name?: string; cat?: string; share?: string }, pins: CampusPin[]): Destination | null {
  const point = { lat: Number(asked.lat), lon: Number(asked.lon) };
  const name = asked.name?.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);
  if (!name || !asked.lat || !asked.lon || !isValidPoint(point)) return null;
  const own = pins.find((p) => (asked.share && p.sourceShareId === asked.share) || (p.name.toLowerCase() === name.toLowerCase() && distanceMeters(p, point) <= 25));
  if (own) return { id: own.id, name: own.name, category: own.category, kind: categoryInfo(own.category).one, lat: own.lat, lon: own.lon, note: own.note, saved: true };
  const category = CAMPUS_CATEGORIES.find((c) => c.value === asked.cat)?.value ?? 'other';
  return { id: `shared-${asked.share ?? 'place'}`, name, category, kind: `${categoryInfo(category).one} · shared with you`, lat: point.lat, lon: point.lon, saved: false };
}

/** The leg of a route the student is on (or the first along a shared-map path): what a "blocked path" report is about. */
function legNear(route: WalkRoute | null, along: number) {
  if (!route) return null;
  let walked = 0;
  for (const leg of route.legs) {
    walked += leg.meters;
    if (walked >= along && leg.pathId !== undefined) return leg;
  }
  return route.legs.find((leg) => leg.pathId !== undefined) ?? null;
}

/** The place among them nearest to all the others: the campus's middle, not thrown off by a hostel in town. */
function middleOf(points: GeoPoint[]): GeoPoint | null {
  if (!points.length) return null;
  let best = points[0];
  let bestTotal = Infinity;
  for (const p of points.slice(0, 80)) {
    let total = 0;
    for (const q of points) total += distanceMeters(p, q);
    if (total < bestTotal) {
      bestTotal = total;
      best = p;
    }
  }
  return { lat: best.lat, lon: best.lon };
}

/** Nearest first when the phone knows where it is; else the student's own places first, then by name. */
function byDistance(list: Destination[], from: GeoPoint | null): SearchResult[] {
  return list
    .map((destination) => ({ destination, score: 0, meters: from ? distanceMeters(from, destination) : null }))
    .sort((a, b) =>
      a.meters !== null && b.meters !== null
        ? a.meters - b.meters
        : Number(b.destination.saved) - Number(a.destination.saved) || a.destination.name.localeCompare(b.destination.name),
    );
}

/**
 * The campus map for the active school (or `?school=<id>`): one search across the campus's
 * buildings, faculties, departments, halls, libraries and hostels (from OpenStreetMap, saved on
 * the phone) and the student's own places, with the way there drawn from their live position,
 * the walking distance and time, and a full-screen mode for walking.
 */
export default function CampusScreen() {
  const { school: schoolParam } = useLocalSearchParams<{ school?: string }>();
  const active = useActiveSchool();
  const school = getInstitution(schoolParam) ?? active;
  if (!school) {
    return (
      <Screen header={<StackHeader title="Campus map" />}>
        <EmptyState
          icon="map"
          title="Choose your school first"
          body="Your campus map follows your school: its faculties, exam halls, library and hostels."
          action="Find your school"
          onAction={() => router.navigate('/school-hub')}
        />
      </Screen>
    );
  }
  // A new school starts a fresh map (its own places, centre and selection).
  return <CampusMapScreen key={school.id} school={school} />;
}

function CampusMapScreen({ school }: { school: Institution }) {
  const { accents, color, scheme } = useTokens();
  const MAP = accents[moduleAccent.map];
  const styles = useStyles();
  const motion = useMotion();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const keyboard = useKeyboardHeight();
  const keyboardInset = useKeyboardInset();
  const { data, dispatch } = useStore();
  const shareSheet = useShareSheet();
  const pins = data.campusPins[school.id] ?? [];
  const centre = data.campusCenters[school.id];
  const short = school.acronym || school.name;

  const [query, setQuery] = useState('');
  /** The search results are open over the map. */
  const [searching, setSearching] = useState(false);
  const [category, setCategory] = useState<CampusCategory | 'all'>('all');
  const [selectedId, setSelectedId] = useState<string>();
  const [walking, setWalking] = useState(false);
  /** While walking, the map keeps the student in the middle until they move it themselves. */
  const [following, setFollowing] = useState(false);
  /** Full screen, and what turned it on: walking turns it off again when the walk ends. */
  const [fullScreenBy, setFullScreenBy] = useState<'button' | 'walk' | null>(null);
  const [satellite, setSatellite] = useState(false);
  const [form, setForm] = useState<PlaceDraft | null>(null);
  /** The form, parked while the student moves the map under the cross. */
  const [picking, setPicking] = useState<PlaceDraft | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [shown, setShown] = useState(LIST_PAGE);
  const [lookupDone, setLookupDone] = useState(false);
  const [initialRegion] = useState(() => regionFor(pins) ?? (centre ? regionAround(centre) : NIGERIA_REGION));
  // Sizes of the floating pieces, so the results stop above the keyboard and the map keeps clear of them.
  const [bodyHeight, setBodyHeight] = useState(0);
  const [searchBottom, setSearchBottom] = useState(0);
  /** Where the floating search (and the kinds of place under it) end: the map keeps its focus below. */
  const [topBottom, setTopBottom] = useState(0);
  const [barHeight, setBarHeight] = useState(0);
  /** The floating window's height, so the map keeps the place and the way there above it. */
  const [panelHeight, setPanelHeight] = useState(0);
  const [sheetOpen, setSheetOpen] = useState(true);

  // A place asked for from elsewhere, like SchoolVault AI's "Directions to the library", or a place
  // shared in a chat (its point: lat, lon, name, cat, and the share's id). `go` is new each time,
  // so a map that's already open takes the new place too.
  const asked = useLocalSearchParams<{ q?: string; to?: string; walk?: string; go?: string; lat?: string; lon?: string; name?: string; cat?: string; share?: string }>();
  const sharedPlace = sharedDestination(asked, pins);
  const [seenGo, setSeenGo] = useState<string>();
  const [request, setRequest] = useState<PlaceRequest | null>(null);
  const [gaveUp, setGaveUp] = useState<PlaceRequest | null>(null);
  const [askLocation, setAskLocation] = useState(false);
  if (asked.go !== seenGo) {
    setSeenGo(asked.go);
    if (asked.go) setRequest({ q: asked.q?.trim() ?? '', to: sharedPlace?.id ?? asked.to, walk: asked.walk === '1' });
  }

  const map = useRef<CampusMapHandle>(null);
  const searchBox = useRef<TextInputInstance>(null);
  const location = useLiveLocation({ compass: !!selectedId });
  const fix = location.fix;
  const fullScreen = fullScreenBy !== null;

  // The campus's buildings and walkways from OpenStreetMap, saved on the phone.
  const campus = useCampusData(school.id);
  const campusData = campus.status === 'idle' ? undefined : campus.data;
  const places = campusData?.places ?? [];
  // The campus map students build together: their places, paths and ratings (saved on the phone too).
  const social = useSocial();
  const communityState = useCommunityMap(school.id);
  const community = mapOf(communityState);
  const communityPlaces = community?.places ?? [];
  const all = allDestinations(pins, places, communityPlaces);
  const destinations = sharedPlace && !sharedPlace.saved ? [sharedPlace, ...all] : all;
  const mapPaths: MapPath[] = (community?.paths ?? []).map((p) => ({ id: p.id, points: p.points, restricted: p.restricted, flagged: p.needsReview }));

  // Where the student is going, and the way there along mapped paths from where they are now.
  const selected = selectedId ? destinations.find((d) => d.id === selectedId) : undefined;
  const selectedPin = selectedId ? pins.find((p) => p.id === selectedId) : undefined;
  const directions = useWalkRoute({
    schoolId: school.id,
    destination: selected ?? null,
    fix,
    osm: campusData?.network ?? null,
    osmBarriers: campusData?.barriers ?? null,
    community,
    server: communityState.status !== 'off',
  });
  const arrived = !!selected && !!fix && hasArrived(distanceMeters(fix, selected), fix.accuracy);
  const trip: Trip | null = selected ? { destination: selected, plan: directions.plan, progress: directions.progress, asking: directions.asking, arrived } : null;
  const route = routeOf(trip);
  // The walk to the first path and from the last one, drawn thin and dotted.
  const routeLinks = route && selected && !arrived ? walkLinks(route, fix, selected, directions.progress) : null;
  const isWalking = walking && !!trip;
  const [report, setReport] = useState<ReportDraft | null>(null);
  const [reportBusy, setReportBusy] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);
  const mappingOn = communityState.status !== 'off';

  // The shared-map paths the way there used, kept for the trip: rated together on arrival (when the
  // route itself is gone because the place is just there). A route along OpenStreetMap alone has none.
  const routePathKey = route && route.source !== 'osm' ? route.legs.map((leg) => leg.pathId ?? '').join(',') : '';
  const [tripPaths, setTripPaths] = useState<{ id: string; key: string; paths: number[] } | null>(null);
  if (selected && routePathKey && (tripPaths?.id !== selected.id || tripPaths.key !== routePathKey)) {
    const ids = routePathKey
      .split(',')
      .map(Number)
      .filter((id) => Number.isFinite(id) && id > 0);
    const before = tripPaths?.id === selected.id ? tripPaths.paths : [];
    setTripPaths({ id: selected.id, key: routePathKey, paths: [...new Set([...before, ...ids])] });
  }
  const walkedPaths = selected && tripPaths?.id === selected.id ? tripPaths.paths : [];

  // The list waits for the place window to finish dropping away before it shows again.
  const placeOpen = !!selected;
  const [listReady, setListReady] = useState(true);
  const [hadPlace, setHadPlace] = useState(placeOpen);
  if (hadPlace !== placeOpen) {
    setHadPlace(placeOpen);
    if (placeOpen) setListReady(false);
  }
  useEffect(() => {
    if (placeOpen || listReady) return;
    const timer = setTimeout(() => setListReady(true), motion === 'reduced' ? timing.reduced : timing.base);
    return () => clearTimeout(timer);
  }, [placeOpen, listReady, motion]);
  const showList = !placeOpen && listReady;

  /** The floating window's height (changes under 24 pt are ignored, so the map doesn't twitch as its text updates). */
  const measureWindow = (e: LayoutChangeEvent) => {
    const next = Math.round(e.nativeEvent.layout.height);
    setPanelHeight((old) => (Math.abs(old - next) > 24 ? next : old));
  };

  // What the map shows: the student's places (of the chosen kind) and, for a chosen kind, the campus's.
  const near = fix ?? campusData?.centre ?? centre ?? null;
  const shownPins = pins.filter((p) => category === 'all' || p.category === category || p.id === selectedId);
  const categoryPlaces =
    category === 'all'
      ? []
      : byDistance(
          destinations.filter((d) => !d.saved && d.category === category),
          near,
        )
          .slice(0, CATEGORY_MARKERS)
          .map((r) => r.destination);
  // With no kind picked, the shared map's places still show (they're few, and checked by classmates).
  const communityMarkers = category === 'all' ? destinations.filter((d) => d.community && d.id !== selectedId).slice(0, CATEGORY_MARKERS) : [];
  const counts = new Map<CampusCategory, number>();
  for (const d of destinations) counts.set(d.category, (counts.get(d.category) ?? 0) + 1);

  // The search finds places by name, kind, related words ("eat" finds the cafeteria), short
  // forms and near spellings; SchoolVault AI looks too when nothing is named like the search.
  const typed = query.trim();
  const results = typed ? smartSearch(typed, destinations, { near: fix, category }) : [];
  const own = byDistance(
    destinations.filter((d) => d.saved),
    fix,
  );
  const { workspace } = useWorkspace();
  const campusAi = useCampusAiSearch({
    school,
    query: typed,
    destinations,
    auto: destinations.length > 0 && campus.status !== 'loading' && wantsAi(typed, results),
  });
  const aiPicks =
    campusAi.search.phase === 'done'
      ? campusAi.search.picks
          .filter((p) => category === 'all' || p.destination.category === category)
          .map((p) => ({ ...p, meters: fix ? distanceMeters(fix, p.destination) : null }))
      : [];
  // Before anything is typed: the places looked for most here, and places suggested for the
  // student's workspace and department (nearest to them, or to the middle of the campus).
  const top = typed ? [] : topSearched(data.campusSearches[school.id], destinations, fix);
  const suggested = typed
    ? []
    : suggestPlaces(destinations, { near, workspace, department: data.profile.department })
        .filter((s) => !top.some((t) => t.destination.id === s.destination.id))
        .map((s) => (fix ? s : { ...s, meters: null }));
  const listed =
    category === 'all'
      ? own
      : byDistance(
          destinations.filter((d) => d.category === category),
          fix,
        );
  const showResults = searching && !picking;

  // The place asked for, once the campus's places are on hand: chosen, and walked to if asked.
  if (request) {
    const found =
      (request.to ? destinations.find((d) => d.id === request.to) : undefined) ?? (request.q ? bestDestination(request.q, destinations, near) : undefined);
    if (found) {
      setRequest(null);
      setSelectedId(found.id);
      setSearching(false);
      setWalking(request.walk);
      setFollowing(request.walk);
      if (request.walk) {
        if (!fullScreenBy) setFullScreenBy('walk');
        setAskLocation(true);
      } else if (fullScreenBy === 'walk') {
        setFullScreenBy(null);
      }
    } else if (campus.status === 'ready' || campus.status === 'failed' || gaveUp === request) {
      // Not one of the campus's places by that name: search for it, to pick the right one.
      setRequest(null);
      setQuery(request.q);
      setSearching(!!request.q);
    }
  }

  // Campus places that don't come (nothing saved, and nowhere to load them from yet), or are
  // slow to download: search for the place instead, and the results fill in as they arrive.
  useEffect(() => {
    if (!request) return;
    const timer = setTimeout(() => setGaveUp(request), REQUEST_WAIT);
    return () => clearTimeout(timer);
  }, [request]);

  // Walking there needs to know where the student is: ask, if the phone hasn't been asked yet.
  // (Turned down for good, the directions card has the button to the phone's settings.)
  useEffect(() => {
    if (!askLocation || location.access === 'checking') return;
    const timer = setTimeout(() => {
      setAskLocation(false);
      if (location.access === 'undetermined') void location.request();
    }, 0);
    return () => clearTimeout(timer);
  }, [askLocation, location]);

  // Load the campus data around the student's places (or the campus found from the school's name).
  const middle = middleOf(pins) ?? centre ?? null;
  const area = middle ? campusArea(middle, pins.filter((p) => distanceMeters(middle, p) <= LOAD_AROUND)) : null;
  useEffect(() => {
    void ensureCampusData(school, area);
  }, [school, area]);
  useEffect(() => {
    void ensureCommunityMap(school.id);
  }, [school.id]);

  // Find the campus once from the school's name, so an empty map opens in the right town.
  const canLookUp = !pins.length && !centre && Platform.OS !== 'web' && (Platform.OS === 'ios' || location.access === 'granted');
  useEffect(() => {
    if (!canLookUp) return;
    let live = true;
    findCampus(school).then((point) => {
      if (!live) return;
      if (point) dispatch({ type: 'campusCenter', schoolId: school.id, point });
      setLookupDone(true);
    });
    return () => {
      live = false;
    };
  }, [canLookUp, school, dispatch]);

  // Move the map once to where the campus is, as soon as we know: the school's centre, else the phone.
  const placed = useRef(pins.length > 0 || !!centre);
  useEffect(() => {
    if (placed.current) return;
    const target = centre ?? (lookupDone || Platform.OS === 'web' ? fix : null);
    if (!target) return;
    placed.current = true;
    map.current?.focus(target);
  }, [centre, fix, lookupDone]);

  // "Show where I am", pressed before the first GPS fix.
  const locateNext = useRef(false);
  useEffect(() => {
    if (!fix || !locateNext.current) return;
    locateNext.current = false;
    map.current?.focus(fix);
  }, [fix]);

  // A new destination: show the whole way there (once the phone knows where it is), or the place.
  // The place window's height counts too: once it has risen, the map frames the place (or the way
  // there) again in the space above it, so the window never covers the place or the student.
  const framed = useRef<{ id: string; withFix: boolean; panel: number; routed: boolean } | null>(null);
  useEffect(() => {
    if (!selected) {
      framed.current = null;
      return;
    }
    if (isWalking) return;
    const done = framed.current;
    if (done && done.id === selected.id && (done.withFix || !fix) && done.panel === panelHeight && (done.routed || !route)) return;
    framed.current = { id: selected.id, withFix: !!fix, panel: panelHeight, routed: !!route };
    // The student, the place, and the way between them along the paths (when there is one).
    if (fix && distanceMeters(fix, selected) <= FRAME_ROUTE_WITHIN) map.current?.fit([fix, selected, ...(route?.points ?? [])]);
    else map.current?.focus(selected);
  }, [selected, fix, route, isWalking, panelHeight]);

  // Walking: the map keeps the student in the middle as they go.
  useEffect(() => {
    if (isWalking && following && fix) map.current?.follow(fix);
  }, [isWalking, following, fix]);

  // A buzz on arrival.
  const wasArrived = useRef(false);
  useEffect(() => {
    const now = isWalking && arrived;
    if (now && !wasArrived.current) haptic.success();
    wasArrived.current = now;
  }, [isWalking, arrived]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 6000);
    return () => clearTimeout(timer);
  }, [notice]);

  // Android's back button closes the search results, then full screen, before leaving the map.
  useEffect(() => {
    if (!fullScreen && !searching) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (searching) setSearching(false);
      else setFullScreenBy(null);
      return true;
    });
    return () => subscription.remove();
  }, [fullScreen, searching]);

  const closeSearch = () => {
    setSearching(false);
    Keyboard.dismiss();
  };

  const select = (id: string | undefined) => {
    setSelectedId(id);
    setWalking(false);
    setFollowing(false);
    if (id) {
      setSheetOpen(true);
      closeSearch();
      haptic.select();
    } else if (fullScreenBy === 'walk') {
      setFullScreenBy(null);
    }
  };

  /** A place picked in the search: it counts towards the student's top searches here. */
  const pickResult = (destination: Destination) => {
    dispatch({ type: 'campusSearched', schoolId: school.id, placeId: destination.id, name: destination.name });
    select(destination.id);
  };

  const submitSearch = () => {
    const best = results[0]?.destination ?? aiPicks[0]?.destination;
    if (best) pickResult(best);
  };

  const onMapSelect = (id: string | undefined) => {
    if (searching) {
      closeSearch();
      if (!id) return;
    }
    // A stray tap on the map while walking keeps the way.
    if (!id && isWalking) return;
    select(id);
  };

  const pickCategory = (next: CampusCategory | 'all') => {
    setCategory(next);
    setShown(LIST_PAGE);
    if (next === 'all' || trip) return;
    const points: GeoPoint[] = [
      ...pins.filter((p) => p.category === next),
      ...byDistance(
        destinations.filter((d) => !d.saved && d.category === next),
        near,
      )
        .slice(0, CATEGORY_MARKERS)
        .map((r) => r.destination),
    ];
    if (points.length) map.current?.fit(points);
  };

  const showMe = async () => {
    haptic.tap();
    if (location.servicesOff) return location.enableServices();
    if (location.access !== 'granted') {
      locateNext.current = true;
      await location.request();
      return;
    }
    if (fix) map.current?.focus(fix);
    else {
      locateNext.current = true;
      setNotice('Finding where you are…');
    }
  };

  const recentre = () => {
    haptic.tap();
    setFollowing(true);
    if (fix) map.current?.focus(fix, WALK_DELTA);
  };

  const showAll = () => {
    const points: GeoPoint[] = [...shownPins, ...categoryPlaces];
    map.current?.fit(points.length ? points : pins);
  };

  /** After the map changes size, show the way there again (unless it's following the student). */
  const reframeSoon = () => {
    const points = trip && fix && !isWalking ? [fix, trip.destination, ...(route?.points ?? [])] : null;
    if (points) setTimeout(() => map.current?.fit(points), 350);
  };

  const enterFullScreen = () => {
    haptic.tap();
    closeSearch();
    setFullScreenBy('button');
    reframeSoon();
  };

  const exitFullScreen = () => {
    haptic.tap();
    closeSearch();
    setFullScreenBy(null);
    reframeSoon();
  };

  const toggleWalk = () => {
    if (isWalking) {
      setWalking(false);
      setFollowing(false);
      if (fullScreenBy === 'walk') setFullScreenBy(null);
      return;
    }
    if (location.access !== 'granted') void location.request();
    closeSearch();
    setWalking(true);
    setFollowing(true);
    if (!fullScreen) setFullScreenBy('walk');
    const start = fix;
    // Zoom in to walking level once the map has grown to full screen.
    if (start) setTimeout(() => map.current?.focus(start, WALK_DELTA), 350);
  };

  const openAdd = (preset: Partial<PlaceDraft> = {}) => {
    haptic.tap();
    setNotice(null);
    closeSearch();
    const where: Where = location.access !== 'unavailable' ? 'here' : CAN_PICK_ON_MAP ? 'picked' : 'typed';
    setForm({ name: '', category: 'other', note: '', typed: '', where, ...preset });
  };

  const openEdit = (pin: CampusPin) =>
    setForm({ id: pin.id, name: pin.name, category: pin.category, note: pin.note ?? '', typed: '', where: 'saved', point: { lat: pin.lat, lon: pin.lon } });

  const pickOnMap = (draft: PlaceDraft) => {
    setForm(null);
    setPicking(draft);
    setSheetOpen(true);
    // The cross sits in the middle of the map as laid out on the normal screen.
    setFullScreenBy(null);
    const start = draft.point ?? fix;
    if (start) map.current?.focus(start, 0.004);
  };

  const usePicked = () => {
    const point = map.current?.centre();
    if (!picking || !point) return;
    haptic.select();
    setForm({ ...picking, where: 'picked', point });
    setPicking(null);
  };

  const save = (draft: PlaceDraft) => {
    const point = pointOf(draft, fix);
    const name = draft.name.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);
    if (!point || !name) return;
    const note = draft.note.trim().slice(0, MAX_NOTE);
    const pin: CampusPin = { id: draft.id ?? makeId(), name, category: draft.category, lat: round(point.lat), lon: round(point.lon), ...(note ? { note } : null) };
    dispatch({ type: 'saveCampusPin', schoolId: school.id, pin });
    haptic.success();
    setForm(null);
    setSelectedId(pin.id);
    setWalking(false);
    setFollowing(false);
    // Make sure the new place isn't hidden by a filter.
    if (category !== 'all' && category !== pin.category) setCategory('all');
    if (!draft.id) map.current?.focus(pin);
  };

  /** Keeps a place from the campus data as one of the student's own, in one tap. */
  const keep = (destination: Destination) => {
    const fromShare = destination.id === sharedPlace?.id && asked.share ? { sourceShareId: asked.share } : null;
    const pin: CampusPin = {
      id: makeId(),
      name: destination.name.slice(0, MAX_NAME),
      category: destination.category,
      lat: round(destination.lat),
      lon: round(destination.lon),
      ...(destination.note ? { note: destination.note.slice(0, MAX_NOTE) } : null),
      ...fromShare,
    };
    dispatch({ type: 'saveCampusPin', schoolId: school.id, pin });
    haptic.success();
    // The saved place takes over from the map's: same way there, so the map stays as it is.
    framed.current = { id: pin.id, withFix: !!fix, panel: panelHeight, routed: !!route };
    setSelectedId(pin.id);
    setNotice(`Saved ${destination.name} to your places. Edit it to rename it or add a note.`);
  };

  const remove = async (pin: CampusPin) => {
    if (!(await confirmAction('Delete this place?', `${pin.name} will be removed from your ${short} map.`))) return;
    dispatch({ type: 'removeCampusPin', schoolId: school.id, id: pin.id });
    select(undefined);
  };

  /** The Share sheet: to friends and rooms, the feed, or other apps (with a map link). */
  const shareDestination = (destination: Destination) => {
    shareSheet.open({ draft: placeDraft(destination, { id: school.id, name: school.name }) });
  };

  const shareMap = async () => {
    const outcome = await shareJsonFile(`SchoolVault ${short} campus map`, campusFile(school.id, school.name, pins), `Share the ${short} campus map`);
    if (outcome === 'downloaded') setNotice('Saved the campus map file. Send it to classmates so they can import it.');
    else if (outcome === 'unavailable') setNotice("Sharing files isn't available on this phone.");
    else if (outcome === 'failed') setNotice("The campus map couldn't be shared. Try again.");
  };

  const importMap = async () => {
    const picked = await pickTextFile();
    if (!picked) return;
    const parsed = picked.text === undefined ? { places: [], error: "That file couldn't be opened." } : parseCampusFile(picked.text);
    if (parsed.error) return setNotice(parsed.error);
    let target = school;
    const fileSchool = 'schoolId' in parsed ? getInstitution(parsed.schoolId) : undefined;
    if (fileSchool && fileSchool.id !== school.id) {
      const other = fileSchool.acronym || fileSchool.name;
      if (!(await confirmAction(`This map is for ${other}`, `Add its ${parsed.places.length} places to the ${other} campus map?`, 'Add places', false))) return;
      target = fileSchool;
    }
    const existing = data.campusPins[target.id] ?? [];
    const fresh = newPlaces(existing, parsed.places);
    for (const place of fresh) dispatch({ type: 'saveCampusPin', schoolId: target.id, pin: { ...place, id: makeId() } });
    haptic.success();
    if (target.id !== school.id) {
      router.setParams({ school: target.id });
      return;
    }
    setNotice(
      fresh.length
        ? `Added ${fresh.length} ${fresh.length === 1 ? 'place' : 'places'} to your ${short} map.`
        : 'Every place in that file is already on your map.',
    );
    if (fresh.length) map.current?.fit([...existing, ...fresh]);
  };

  const signIn = () => router.push({ pathname: '/social/account', params: { next: 'back' } });

  /** Map your campus: to record the path to a place, or to map the campus. */
  const openMapping = (to?: Destination) => {
    haptic.tap();
    if (to) router.push({ pathname: '/map-your-campus', params: { school: school.id, mode: 'record', to: to.name, lat: String(to.lat), lon: String(to.lon) } });
    else router.push({ pathname: '/map-your-campus', params: { school: school.id } });
  };

  /** A report about the place picked or the way there, for the Suggestions & App Reports room. */
  const reportFor = (kind: MapRequestKind): ReportDraft | null => {
    if (!selected) return null;
    const name = selected.name;
    const place = { lat: selected.lat, lon: selected.lon };
    if (kind === 'wrong_place') return { kind, name, note: '', point: place, to: null, placeId: selected.community?.placeId, about: `${name}, where it is on the map` };
    if (kind === 'blocked_path' || kind === 'wrong_path') {
      const leg = legNear(route, directions.progress?.along ?? 0);
      return { kind, name: '', note: '', point: leg?.points[0] ?? (fix ? { lat: fix.lat, lon: fix.lon } : place), to: null, pathId: leg?.pathId, about: `The mapped path on the way to ${name}` };
    }
    return { kind: 'missing_path', name, note: '', point: fix ? { lat: fix.lat, lon: fix.lon } : null, to: place, about: fix ? `From where you are to ${name}` : undefined };
  };
  const reportKinds: MapRequestKind[] = selected
    ? ['missing_path', ...(selected.community ? (['wrong_place'] as const) : []), ...(route && route.source !== 'osm' ? (['blocked_path', 'wrong_path'] as const) : [])]
    : [];
  const openReport = () => {
    haptic.tap();
    setReportError(null);
    setReport(reportFor(trip?.plan?.kind !== 'none' && selected?.community ? 'wrong_place' : 'missing_path'));
  };
  const sendReport = async () => {
    if (!report?.point) return;
    setReportBusy(true);
    setReportError(null);
    try {
      await createRequest({
        schoolId: school.id,
        kind: report.kind,
        point: report.point,
        name: report.name,
        note: report.note,
        to: report.to,
        placeId: report.placeId,
        pathId: report.pathId,
        label: short,
      });
      haptic.success();
      setReport(null);
      setNotice('Posted in the Suggestions & App Reports room. A classmate can claim it and map it.');
    } catch (e) {
      setReportError(toMapError(e).message);
    } finally {
      setReportBusy(false);
    }
  };

  /** "Was this right?" on a shared-map place, and on arrival for the place and the paths walked. */
  const ratingFor = (t: Trip) => {
    if (!mappingOn) return undefined;
    const place = t.destination.community;
    const pathIds = t.arrived ? walkedPaths : [];
    if (!place && !pathIds.length) return undefined;
    return (
      <AccuracyPrompt
        key={`${t.destination.id}-${t.arrived}`}
        target={{
          schoolId: school.id,
          placeIds: place ? [place.placeId] : [],
          pathIds,
          mine: !!place?.mine && !pathIds.length,
          myReview: pathIds.length ? null : (place?.myReview ?? null),
        }}
        question={t.arrived ? 'You’re here. Was the map right?' : 'Is this place in the right spot?'}
        signedIn={!!social.userId}
        onSignIn={signIn}
      />
    );
  };

  const loadHereLabel = MAPS_READY ? 'Load around map centre' : 'Load around me';

  /** Loads the campus data around the middle of the map (or where the student is, on the plan view). */
  const loadHere = async () => {
    let spot: GeoPoint | null;
    if (MAPS_READY) {
      const span = map.current?.span() ?? null;
      if (span !== null && span > LOAD_SPAN) {
        setNotice('Zoom the map in on your campus, then load again.');
        return;
      }
      spot = map.current?.centre() ?? null;
    } else {
      spot = fix;
      if (!spot) {
        if (location.access !== 'granted') await location.request();
        setNotice('Loading around you needs your location: allow it while you’re on campus, then try again.');
        return;
      }
    }
    if (!spot) return;
    const where = spot;
    void ensureCampusData(
      school,
      campusArea(
        where,
        pins.filter((p) => distanceMeters(where, p) <= LOAD_AROUND),
      ),
      { force: true },
    );
  };

  /** Loads the campus data again for the same spot (or for the campus, the first time). */
  const refresh = () => {
    const where = campusData ? { centre: campusData.centre, radius: campusData.radius } : area;
    if (!where) {
      void loadHere();
      return;
    }
    void ensureCampusData(school, where, { force: true });
  };

  const hasTrip = !!trip;
  // The map is bright (its standard tiles stay light in dark mode too); satellite and the drawn plan
  // in dark mode are dark.
  const mapIsLight = MAPS_READY ? !satellite : scheme === 'light';
  // Room taken by what floats over the map, so a place or route it shows stays in view. None while
  // picking a spot: the cross is in the middle of the whole map.
  // Out of full screen the map is a floating box, as it was first built: under the search and the
  // chips, above the window, with the page around it. It keeps at least MIN_MAP_BOX of height: on a
  // short screen the window overlaps its bottom instead.
  const boxTop = topBottom + space.xs;
  const wantBottom = insets.bottom + space.md + (panelHeight ? panelHeight + space.sm : 0);
  const boxBottom = Math.max(insets.bottom + space.md, bodyHeight ? Math.min(wantBottom, bodyHeight - boxTop - MIN_MAP_BOX) : wantBottom);
  const boxRect = { top: boxTop, left: insets.left + space.md, right: insets.right + space.md, bottom: boxBottom };
  const padding: MapPadding = picking
    ? NO_PADDING
    : fullScreen
      ? { top: topBottom + space.xs, right: 0, bottom: insets.bottom + space.sm + (hasTrip ? barHeight + space.md : 0), left: 0 }
      : { top: space.xs, right: 0, bottom: Math.max(0, wantBottom - boxBottom), left: 0 };
  const resultsTop = searchBottom + space.xs;
  const resultsMax = Math.max(140, bodyHeight - resultsTop - keyboard - space.sm);
  // Typing in the place window (a note on the map's accuracy): it rises above the keyboard and stays
  // clear of the search bar. The search at the top keeps it where it is.
  const windowLifted = keyboardInset.open && !searching;
  const windowMax = Math.round(windowLifted ? Math.max(160, Math.min(height * 0.5, height - keyboardInset.inset - topBottom - space.xl)) : height * 0.5);
  const markerCount = shownPins.length + categoryPlaces.length;
  const side = { paddingLeft: insets.left + space.md, paddingRight: insets.right + space.md };
  const goBack = () => (router.canGoBack() ? router.back() : router.replace('/'));

  return (
    <Backdrop>
      {/* No swipe back while the map fills the screen: the swipe is for moving the map. */}
      <Stack.Screen options={{ gestureEnabled: !fullScreen }} />
      <View style={styles.flex} onLayout={(e) => setBodyHeight(e.nativeEvent.layout.height)}>
        {/* Full screen, the map fills the screen and search and controls float over it. Otherwise
            it sits in its own rounded box, with a soft shadow on light. */}
        {fullScreen ? null : <View style={[styles.mapBoxShadow, boxRect]} pointerEvents="none" />}
        <View style={fullScreen ? styles.mapFull : [styles.mapFull, styles.mapBox, boxRect]}>
          <CampusMap
            ref={map}
            pins={shownPins}
            places={communityMarkers.length ? [...categoryPlaces, ...communityMarkers] : categoryPlaces}
            destination={selected ?? null}
            selectedId={selectedId}
            user={fix}
            route={route && !arrived ? route.points : null}
            links={routeLinks ?? undefined}
            paths={mapPaths}
            initialRegion={initialRegion}
            satellite={satellite}
            showsUser={location.access === 'granted'}
            padding={padding}
            onSelect={onMapSelect}
            onLongPress={(point) => {
              if (!picking) openAdd({ where: 'picked', point });
            }}
            onPan={() => {
              if (isWalking && following) setFollowing(false);
            }}
          />
          {picking ? (
            <View style={styles.cross}>
              <View style={styles.crossH} />
              <View style={styles.crossV} />
              <View style={styles.crossDot} />
            </View>
          ) : null}
        </View>

        {/* Full screen, the status bar sits on the map: its icons turn dark over the bright map, light
            over satellite. Otherwise it sits on the page. */}
        <StatusBar style={fullScreen ? (mapIsLight ? 'dark' : 'light') : scheme === 'dark' ? 'light' : 'dark'} />

        <View style={[styles.top, { paddingTop: insets.top + space.sm }]} pointerEvents="box-none" onLayout={(e) => setTopBottom(e.nativeEvent.layout.height)}>
          <View style={[styles.searchRow, side]} onLayout={(e) => setSearchBottom(e.nativeEvent.layout.y + e.nativeEvent.layout.height)}>
            {fullScreen ? <ExitButton onPress={exitFullScreen} /> : null}
            <CampusSearchBar
              ref={searchBox}
              value={query}
              placeholder="Search or describe a place"
              onChangeText={(text) => {
                setQuery(text);
                setSearching(true);
              }}
              // The search stays open while the student scrolls its suggestions (which hides the
              // keyboard) or taps one: the map, back, or picking a place closes it.
              onFocus={() => setSearching(true)}
              onSubmit={submitSearch}
              leading={
                fullScreen ? undefined : (
                  <PressableScale
                    scaleTo={0.9}
                    onPress={searching ? closeSearch : goBack}
                    accessibilityLabel={searching ? 'Close search' : 'Back'}
                    hitSlop={8}
                    style={styles.back}>
                    <Icon name="back" size={20} color={color.text} />
                  </PressableScale>
                )
              }
              style={styles.flex}
            />
            {fullScreen || picking ? null : <IconButton icon="plus" label="Add campus location" variant="primary" size={52} onPress={() => openAdd()} />}
          </View>
          {fullScreen || picking ? null : (
            <ScrollView
              horizontal
              keyboardShouldPersistTaps="handled"
              showsHorizontalScrollIndicator={false}
              style={styles.chipStrip}
              contentContainerStyle={[styles.chips, side]}>
              <Chip accent={moduleAccent.map} label="All" icon="filter" selected={category === 'all'} onPress={() => pickCategory('all')} count={destinations.length} />
              {CAMPUS_CATEGORIES.map((c) => (
                <Chip
                  accent={moduleAccent.map}
                  key={c.value}
                  label={c.label}
                  icon={c.icon}
                  selected={category === c.value}
                  onPress={() => pickCategory(category === c.value ? 'all' : c.value)}
                  count={counts.get(c.value) ?? 0}
                />
              ))}
            </ScrollView>
          )}
        </View>

        {picking ? null : (
          <View
            style={[
              styles.mapButtons,
              fullScreen ? { top: topBottom + space.sm, right: insets.right + space.md } : { top: boxTop + space.sm, right: insets.right + space.md + space.sm },
            ]}>
            {isWalking && !following ? (
              <MapButton icon="navigate" label="Follow me again" selected onPress={recentre} />
            ) : (
              <MapButton icon="myLocation" label="Show where I am" onPress={showMe} />
            )}
            {!fullScreen && markerCount > 1 ? <MapButton icon="map" label="Show all places" onPress={showAll} /> : null}
            {MAPS_READY ? <MapButton icon="layers" label={satellite ? 'Street map' : 'Satellite map'} selected={satellite} onPress={() => setSatellite((on) => !on)} /> : null}
            {fullScreen ? null : <MapButton icon="expand" label="Full-screen map" onPress={enterFullScreen} />}
          </View>
        )}

        {fullScreen ? null : (
          <View
            style={[styles.windowWrap, { left: insets.left + space.md, right: insets.right + space.md, bottom: windowLifted ? keyboardInset.inset + space.sm : insets.bottom + space.md }]}
            pointerEvents="box-none">
            {trip && !picking ? (
              // The place window, as the map was first built: it rises on a gentle spring when a place
              // is picked, and drops back down when it's closed or the map is tapped.
              <Animated.View key="place" entering={panelIn(motion)} exiting={panelOut(motion)} style={styles.window} onLayout={measureWindow}>
                <OnCard>
                  <ScrollView
                    style={{ maxHeight: windowMax }}
                    contentContainerStyle={styles.panel}
                    keyboardShouldPersistTaps="handled"
                    showsVerticalScrollIndicator={false}>
                    {notice ? <Notice text={notice} /> : null}
                    <DirectionsCard
                      trip={trip}
                      fix={fix}
                      heading={location.heading}
                      access={location.access}
                      walking={isWalking}
                      onClose={() => select(undefined)}
                      onWalk={toggleWalk}
                      onFullScreen={enterFullScreen}
                      onAllow={location.request}
                      onSave={trip.destination.saved ? undefined : () => keep(trip.destination)}
                      onShare={() => shareDestination(trip.destination)}
                      onEdit={selectedPin ? () => openEdit(selectedPin) : undefined}
                      onDelete={selectedPin ? () => remove(selectedPin) : undefined}
                      onRecordPath={mappingOn ? () => openMapping(trip.destination) : undefined}
                      onReport={mappingOn ? openReport : undefined}
                      rating={ratingFor(trip)}
                    />
                  </ScrollView>
                </OnCard>
              </Animated.View>
            ) : showList || picking ? (
              <View style={styles.window} onLayout={measureWindow}>
                <OnCard>
                  {picking ? (
                    <View style={[styles.card, styles.panel]}>
                      {notice ? <Notice text={notice} /> : null}
                      <AppText variant="headline">Move the map until the cross is on the place</AppText>
                      <AppText variant="caption" color={color.textMuted}>
                        Pinch to zoom in close; the satellite view helps you spot buildings.
                      </AppText>
                      <View style={styles.row}>
                        <Button
                          label="Cancel"
                          variant="secondary"
                          onPress={() => {
                            setForm(picking);
                            setPicking(null);
                          }}
                          style={styles.flex}
                        />
                        <Button label="Use this spot" icon="check" onPress={usePicked} style={styles.flex} />
                      </View>
                    </View>
                  ) : (
                    <>
                      <PressableScale
                        scaleTo={1}
                        onPress={() => setSheetOpen((open) => !open)}
                        accessibilityLabel={sheetOpen ? 'Shrink the list' : 'Show the list'}
                        accessibilityState={{ expanded: sheetOpen }}
                        style={styles.grabberHit}>
                        <View style={styles.grabber} />
                      </PressableScale>
                      {sheetOpen ? (
                        <ScrollView
                          style={{ maxHeight: Math.round(height * (destinations.length ? 0.38 : 0.5)) }}
                          contentContainerStyle={[styles.panel, styles.underGrabber]}
                          keyboardShouldPersistTaps="handled"
                          showsVerticalScrollIndicator={false}>
                          {notice ? <Notice text={notice} /> : null}
                          <LocationPrompt access={location.access} servicesOff={location.servicesOff} onAllow={location.request} onServices={location.enableServices} />
                          {!destinations.length && category === 'all' ? (
                            <EmptyCampus short={short} onAdd={openAdd} onImport={importMap} onMapping={mappingOn ? () => openMapping() : undefined} />
                          ) : null}
                          {listed.length ? (
                            <>
                              <View style={styles.listHead}>
                                <AppText variant="label" color={color.textMuted}>
                                  {category === 'all' ? 'Your places' : categoryInfo(category).label}
                                </AppText>
                                <AppText variant="caption" color={color.textFaint} tabular>
                                  {listed.length} {listed.length === 1 ? 'place' : 'places'}
                                  {fix ? ' · nearest first' : ''}
                                </AppText>
                              </View>
                              {listed.slice(0, shown).map((r) => (
                                <DestinationRow key={r.destination.id} destination={r.destination} meters={r.meters} onPress={() => select(r.destination.id)} />
                              ))}
                              {listed.length > shown ? (
                                <Button label={`Show more (${listed.length - shown})`} variant="ghost" compact onPress={() => setShown((n) => n + LIST_PAGE * 2)} />
                              ) : null}
                            </>
                          ) : category !== 'all' ? (
                            <AppText variant="caption" color={color.textMuted}>
                              Nothing under {categoryInfo(category).label} yet. Search above, or add your own place.
                            </AppText>
                          ) : destinations.length ? (
                            <AppText variant="caption" color={color.textMuted}>
                              Search above or pick a kind of place to get directions. Save the places you use most and they’ll show here.
                            </AppText>
                          ) : null}
                          {mappingOn ? <MapStatusCard status={community?.status ?? EMPTY_STATUS} title={`Map ${short} with classmates`} onPress={() => openMapping()} /> : null}
                          <CampusDataRow state={campus} loadHereLabel={loadHereLabel} onRetry={refresh} onLoadHere={loadHere} />
                          {destinations.length ? (
                            <View style={styles.row}>
                              {pins.length ? <Button label="Share my places" icon="share" variant="secondary" compact onPress={shareMap} /> : null}
                              <Button label="Import" icon="download" variant="secondary" compact onPress={importMap} />
                            </View>
                          ) : null}
                          {places.length ? <OsmCredit /> : null}
                        </ScrollView>
                      ) : (
                        <PressableScale onPress={() => setSheetOpen(true)} accessibilityLabel="Show the list" style={styles.peek}>
                          <Icon name="map" size={18} color={MAP.fg} />
                          <AppText variant="label" style={styles.flex}>
                            {`${short} · ${destinations.length} ${destinations.length === 1 ? 'place' : 'places'}`}
                          </AppText>
                          <Icon name="chevronUp" size={18} color={color.textMuted} />
                        </PressableScale>
                      )}
                    </>
                  )}
                </OnCard>
              </View>
            ) : null}
          </View>
        )}

        {fullScreen && notice ? (
          <View style={[styles.noticeFloat, { top: topBottom + space.sm, left: insets.left + space.md }]}>
            <Notice text={notice} />
          </View>
        ) : null}

        {fullScreen && trip && !picking ? (
          <View
            style={[styles.barFloat, { bottom: insets.bottom + space.md, left: insets.left + space.md, right: insets.right + space.md }]}
            onLayout={(e) => setBarHeight(e.nativeEvent.layout.height)}>
            <DirectionsBar
              trip={trip}
              fix={fix}
              heading={location.heading}
              walking={isWalking}
              onWalk={toggleWalk}
              onClose={() => select(undefined)}
              onRecordPath={mappingOn ? () => openMapping(trip.destination) : undefined}
            />
          </View>
        ) : null}

        {showResults ? (
          <SearchResults
            query={query}
            results={results}
            mine={own.slice(0, 5)}
            top={top}
            suggested={suggested}
            ai={{
              search: campusAi.search,
              picks: aiPicks,
              ready: campusAi.ready,
              loaded: campusAi.loaded,
              onAsk: campusAi.ask,
              onSetUp: () => router.push('/ai-settings'),
            }}
            kinds={CAMPUS_CATEGORIES.flatMap((c) => (counts.get(c.value) ? [{ value: c.value, label: c.label, count: counts.get(c.value) ?? 0 }] : []))}
            onExample={(text) => {
              setQuery(text);
              setSearching(true);
            }}
            onBrowse={(kind) => {
              closeSearch();
              pickCategory(kind);
            }}
            data={campus}
            loadHereLabel={loadHereLabel}
            maxHeight={resultsMax}
            onPick={pickResult}
            onAdd={(name) => openAdd({ name: name.slice(0, MAX_NAME) })}
            onRetry={refresh}
            onLoadHere={loadHere}
            style={[styles.resultsFloat, { top: resultsTop, left: insets.left + space.md, right: insets.right + space.md }]}
          />
        ) : null}
      </View>

      <Sheet visible={!!report} onClose={() => setReport(null)} title="Report a map problem">
        {report ? (
          <ReportForm
            draft={report}
            kinds={reportKinds}
            fix={fix}
            busy={reportBusy}
            error={reportError}
            signedIn={!!social.userId}
            onChange={(next) => setReport(next.kind !== report.kind ? (reportFor(next.kind) ?? next) : next)}
            onSubmit={sendReport}
            onSignIn={() => {
              setReport(null);
              signIn();
            }}
          />
        ) : null}
      </Sheet>

      <Sheet visible={!!form} onClose={() => setForm(null)} title={form?.id ? 'Edit place' : 'Add campus location'}>
        {form ? (
          <PlaceForm
            draft={form}
            fix={fix}
            access={location.access}
            onChange={setForm}
            onAllow={location.request}
            onPick={CAN_PICK_ON_MAP ? () => pickOnMap(form) : undefined}
            onSave={() => save(form)}
          />
        ) : null}
      </Sheet>
    </Backdrop>
  );
}

/** The floating button that takes the map out of full screen. */
function ExitButton({ onPress }: { onPress: () => void }) {
  const { accents } = useTokens();
  const MAP = accents[moduleAccent.map];
  const styles = useStyles();
  return (
    <PressableScale scaleTo={0.94} onPress={onPress} accessibilityLabel="Exit full screen" hitSlop={4} style={styles.exit}>
      <Icon name="collapse" size={18} color={MAP.fg} />
      <AppText variant="label">Exit</AppText>
    </PressableScale>
  );
}

function Notice({ text }: { text: string }) {
  const { accents, color } = useTokens();
  const MAP = accents[moduleAccent.map];
  const styles = useStyles();
  return (
    <View style={styles.notice}>
      <Icon name="info" size={16} color={MAP.fg} />
      <AppText variant="caption" color={color.text} style={styles.flex}>
        {text}
      </AppText>
    </View>
  );
}

function MapButton({ icon, label, onPress, selected }: { icon: IconName; label: string; onPress: () => void; selected?: boolean }) {
  return <IconButton icon={icon} label={label} variant={selected ? 'primary' : 'glass'} onPress={onPress} />;
}

function LocationPrompt({
  access,
  servicesOff,
  onAllow,
  onServices,
}: {
  access: LocationAccess;
  servicesOff: boolean;
  onAllow: () => void;
  onServices: () => void;
}) {
  const { accents, color } = useTokens();
  const MAP = accents[moduleAccent.map];
  const styles = useStyles();
  let text: string;
  let action: string | undefined;
  let onPress = onAllow;
  if (servicesOff) {
    text = "Your phone's location is off. Turn it on to see where you are on the map.";
    action = 'Turn on';
    onPress = onServices;
  } else if (access === 'undetermined') {
    text = 'Allow location to see the way to each place, how far it is and how long the walk takes.';
    action = 'Allow';
  } else if (access === 'blocked') {
    text =
      Platform.OS === 'web'
        ? 'Location is blocked for this site. Allow it in your browser to see distances.'
        : 'Location is off for SchoolVault. Turn it on in your phone’s settings to see distances and directions.';
    action = Platform.OS === 'web' ? undefined : 'Settings';
  } else {
    return null;
  }
  return (
    <View style={styles.prompt}>
      <Icon name="myLocation" size={18} color={MAP.fg} />
      <AppText variant="caption" color={color.textMuted} style={styles.flex}>
        {text}
      </AppText>
      {action ? <Chip accent={moduleAccent.map} label={action} onPress={onPress} /> : null}
    </View>
  );
}

function EmptyCampus({
  short,
  onAdd,
  onImport,
  onMapping,
}: {
  short: string;
  onAdd: (preset?: Partial<PlaceDraft>) => void;
  onImport: () => void;
  onMapping?: () => void;
}) {
  const { accents, color } = useTokens();
  const MAP = accents[moduleAccent.map];
  const styles = useStyles();
  return (
    <View style={styles.card}>
      <AppText variant="caption" color={MAP.fg}>
        Your campus, your way
      </AppText>
      <AppText variant="title">Map {short}</AppText>
      <AppText variant="caption" color={color.textMuted}>
        Search finds the buildings OpenStreetMap knows on your campus. Pin your own places too: your faculty, exam halls, the library, your hostel and the
        admin offices. They stay on this phone, work offline, and you can share them with classmates.
      </AppText>
      <Button label="Add campus location" icon="plus" onPress={() => onAdd()} />
      <View style={styles.wrap}>
        {COMMON_PLACES.slice(0, 6).map((place) => (
          <Chip accent={moduleAccent.map} key={place.name} label={place.name} icon={categoryInfo(place.category).icon} onPress={() => onAdd({ name: place.name, category: place.category })} />
        ))}
      </View>
      {onMapping ? <Button label="Map your campus with classmates" icon="paths" variant="secondary" onPress={onMapping} /> : null}
      <Button label="Import a classmate's map" icon="download" variant="ghost" onPress={onImport} />
      {MAPS_READY ? (
        <AppText variant="caption" color={color.textFaint} style={styles.center}>
          Tip: press and hold on the map to drop a pin there.
        </AppText>
      ) : null}
    </View>
  );
}

const CROSS = 48;
/** The boxed map is never shorter than this: on a short screen the window overlaps its bottom. */
const MIN_MAP_BOX = 200;

const useStyles = createStyles((_c, scheme, { accents, color, mapColor }) => {
  const MAP = accents[moduleAccent.map];
  return {
    flex: { flex: 1 },
    center: { textAlign: 'center' },
    row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
    wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
    mapFull: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: mapColor.ground },
    // The floating box: 18 pt corners, no outline. Its shadow sits on a view of its own behind it,
    // as the corners clip what's inside.
    mapBox: { borderRadius: radius.card, overflow: 'hidden' },
    mapBoxShadow: { position: 'absolute', borderRadius: radius.card, backgroundColor: mapColor.ground, ...softShadow(scheme) },
    top: { position: 'absolute', top: 0, left: 0, right: 0, gap: space.sm, zIndex: 3 },
    searchRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, width: '100%', maxWidth: size.maxContent, alignSelf: 'center' },
    back: { width: 32, height: 32, marginLeft: -space.xs, alignItems: 'center', justifyContent: 'center' },
    chipStrip: { flexGrow: 0 },
    chips: { gap: space.sm },
    mapButtons: { position: 'absolute', gap: space.sm, zIndex: 2 },
    exit: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.sm,
      height: 52,
      paddingHorizontal: space.lg,
      borderRadius: radius.button + 2,
      backgroundColor: color.card,
      ...softShadow(scheme),
    },
    cross: { position: 'absolute', top: '50%', left: '50%', width: CROSS, height: CROSS, marginLeft: -CROSS / 2, marginTop: -CROSS / 2, alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' },
    crossH: { position: 'absolute', width: 48, height: 3, borderRadius: 2, backgroundColor: color.primary, boxShadow: `0 0 2px ${alpha(color.black, 0.6)}` },
    crossV: { position: 'absolute', width: 3, height: 48, borderRadius: 2, backgroundColor: color.primary, boxShadow: `0 0 2px ${alpha(color.black, 0.6)}` },
    crossDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: color.white, borderWidth: 2, borderColor: color.primary },
    // The window floats over the map like a card: no outline, a soft shadow on light, 18 pt corners.
    windowWrap: { position: 'absolute', alignItems: 'center', zIndex: 3 },
    window: {
      width: '100%',
      maxWidth: size.maxContent,
      paddingHorizontal: space.lg,
      paddingBottom: space.xs,
      borderRadius: radius.card,
      backgroundColor: color.card,
      ...softShadow(scheme),
    },
    grabberHit: { alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center', height: 22 },
    grabber: { width: 36, height: 4, borderRadius: 2, backgroundColor: color.borderStrong },
    peek: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: size.touch, paddingBottom: space.xs },
    panel: { gap: space.md, paddingTop: space.lg, paddingBottom: space.md },
    underGrabber: { paddingTop: space.xs },
    listHead: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: space.sm },
    notice: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.sm,
      padding: space.md,
      borderRadius: radius.input,
      backgroundColor: alpha(MAP.solid, 0.12),
    },
    // Over the full-screen map the notice sits on a small card of its own.
    noticeFloat: { position: 'absolute', right: 70, zIndex: 3, borderRadius: radius.input, backgroundColor: color.card, ...softShadow(scheme) },
    prompt: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md, borderRadius: radius.input, backgroundColor: color.fill },
    card: { gap: space.md },
    barFloat: { position: 'absolute', zIndex: 3 },
    resultsFloat: { position: 'absolute', zIndex: 4, maxWidth: size.maxContent, alignSelf: 'center' },
  };
});
