import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { BackHandler, Keyboard, Platform, ScrollView, Share, View, useWindowDimensions, type TextInputInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { CAN_PICK_ON_MAP, CampusMap, MAPS_READY } from '@/components/campus/campus-map';
import { DirectionsBar, DirectionsCard, type Trip } from '@/components/campus/directions';
import { PlaceForm, pointOf, type PlaceDraft, type Where } from '@/components/campus/place-form';
import { CampusDataRow, CampusSearchBar, DestinationRow, OsmCredit, SearchResults } from '@/components/campus/search';
import type { CampusMapHandle, MapPadding } from '@/components/campus/types';
import { Icon, type IconName } from '@/components/icon';
import { PressableScale } from '@/components/pressable-scale';
import { Backdrop, Screen, StackHeader } from '@/components/screen';
import { Sheet } from '@/components/sheet';
import { AppText } from '@/components/text';
import { Card, Chip, EmptyState, GhostButton, PrimaryButton, IconButton } from '@/components/ui';
import { MaxContentWidth, Radius, Spacing } from '@/constants/theme';
import { getInstitution, type Institution } from '@/data/institutions';
import { useActiveSchool } from '@/hooks/use-active-school';
import { useKeyboardHeight } from '@/hooks/use-keyboard-height';
import { useLiveLocation, type LocationAccess } from '@/hooks/use-live-location';
import { campusArea, ensureCampusData, useCampusData } from '@/services/campusData';
import { findCampus } from '@/services/campusLocate';
import { pickTextFile, shareJsonFile } from '@/services/sharing';
import { makeId, useStore } from '@/store/app-store';
import type { CampusCategory, CampusPin } from '@/store/types';
import { createStyles, useColors } from '@/theme';
import { CAMPUS_CATEGORIES, COMMON_PLACES, MAX_NAME, MAX_NOTE, campusFile, categoryInfo, newPlaces, parseCampusFile } from '@/utils/campus';
import { allDestinations, bestDestination, searchDestinations, type Destination, type SearchResult } from '@/utils/campus-places';
import { EMPTY_NETWORK, buildGraph, planWalk } from '@/utils/campus-route';
import { confirmAction } from '@/utils/confirm';
import { NIGERIA_REGION, distanceMeters, formatCoordinates, hasArrived, regionAround, regionFor, type GeoPoint } from '@/utils/geo';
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
  const styles = useStyles();
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const keyboard = useKeyboardHeight();
  const { data, dispatch } = useStore();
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
  const [barHeight, setBarHeight] = useState(0);

  // A place asked for from elsewhere, like SchoolVault AI's "Directions to the library". `go` is new
  // each time, so a map that's already open takes the new place too.
  const asked = useLocalSearchParams<{ q?: string; to?: string; walk?: string; go?: string }>();
  const [seenGo, setSeenGo] = useState<string>();
  const [request, setRequest] = useState<PlaceRequest | null>(null);
  const [gaveUp, setGaveUp] = useState<PlaceRequest | null>(null);
  const [askLocation, setAskLocation] = useState(false);
  if (asked.go !== seenGo) {
    setSeenGo(asked.go);
    if (asked.go) setRequest({ q: asked.q?.trim() ?? '', to: asked.to, walk: asked.walk === '1' });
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
  const destinations = allDestinations(pins, places);
  const graph = buildGraph(campusData?.network ?? EMPTY_NETWORK);

  // Where the student is going, and the way there from where they are now.
  const selected = selectedId ? destinations.find((d) => d.id === selectedId) : undefined;
  const selectedPin = selectedId ? pins.find((p) => p.id === selectedId) : undefined;
  const route = selected && fix ? planWalk(graph, fix, selected) : null;
  const arrived = !!selected && !!fix && hasArrived(distanceMeters(fix, selected), fix.accuracy);
  const trip: Trip | null = selected ? { destination: selected, route, arrived } : null;
  const isWalking = walking && !!trip;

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
  const counts = new Map<CampusCategory, number>();
  for (const d of destinations) counts.set(d.category, (counts.get(d.category) ?? 0) + 1);

  const typed = query.trim();
  const results = typed ? searchDestinations(typed, destinations, { near: fix, category }) : [];
  const own = byDistance(
    destinations.filter((d) => d.saved),
    fix,
  );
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
  const framed = useRef<{ id: string; withFix: boolean } | null>(null);
  useEffect(() => {
    if (!selected) {
      framed.current = null;
      return;
    }
    if (isWalking) return;
    const done = framed.current;
    if (done && done.id === selected.id && (done.withFix || !fix)) return;
    framed.current = { id: selected.id, withFix: !!fix };
    if (route && fix && distanceMeters(fix, selected) <= FRAME_ROUTE_WITHIN) map.current?.fit(route.points);
    else map.current?.focus(selected);
  }, [selected, fix, route, isWalking]);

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
      closeSearch();
      haptic.select();
    } else if (fullScreenBy === 'walk') {
      setFullScreenBy(null);
    }
  };

  const pickResult = (destination: Destination) => select(destination.id);

  const submitSearch = () => {
    if (results[0]) pickResult(results[0].destination);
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
    const points = trip?.route && !isWalking ? trip.route.points : null;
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
    const pin: CampusPin = { id: makeId(), name: destination.name.slice(0, MAX_NAME), category: destination.category, lat: round(destination.lat), lon: round(destination.lon) };
    dispatch({ type: 'saveCampusPin', schoolId: school.id, pin });
    haptic.success();
    // The saved place takes over from the map's: same way there, so the map stays as it is.
    framed.current = { id: pin.id, withFix: !!fix };
    setSelectedId(pin.id);
    setNotice(`Saved ${destination.name} to your places. Edit it to rename it or add a note.`);
  };

  const remove = async (pin: CampusPin) => {
    if (!(await confirmAction('Delete this place?', `${pin.name} will be removed from your ${short} map.`))) return;
    dispatch({ type: 'removeCampusPin', schoolId: school.id, id: pin.id });
    select(undefined);
  };

  const shareDestination = (destination: Destination) => {
    Share.share({
      message: `${destination.name}, ${short}\n${formatCoordinates(destination)}\nhttps://www.google.com/maps/search/?api=1&query=${destination.lat},${destination.lon}`,
    }).catch(() => {});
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
  const padding: MapPadding = fullScreen
    ? { top: searchBottom + Spacing.xs, right: 0, bottom: insets.bottom + Spacing.sm + (hasTrip ? barHeight + Spacing.md : 0), left: 0 }
    : NO_PADDING;
  const resultsTop = searchBottom + Spacing.xs;
  const resultsMax = Math.max(140, bodyHeight - resultsTop - keyboard - Spacing.sm);
  const markerCount = shownPins.length + categoryPlaces.length;

  return (
    <Backdrop>
      {/* No swipe back while the map fills the screen: the swipe is for moving the map. */}
      <Stack.Screen options={{ gestureEnabled: !fullScreen }} />
      <View style={[styles.flex, { paddingTop: fullScreen ? 0 : insets.top }]}>
        {fullScreen ? null : (
          <StackHeader
            title="Campus map"
            subtitle={`${short}${pins.length ? ` · ${pins.length} saved ${pins.length === 1 ? 'place' : 'places'}` : ''}`}
            right={<IconButton icon="plus" label="Add campus location" onPress={() => openAdd()} size={38} />}
          />
        )}
        <View style={fullScreen ? styles.bodyFull : [styles.body, { paddingBottom: insets.bottom }]} onLayout={(e) => setBodyHeight(e.nativeEvent.layout.height)}>
          <View
            style={fullScreen ? [styles.searchFloat, { top: insets.top + Spacing.sm, left: insets.left + Spacing.md, right: insets.right + Spacing.md }] : styles.searchRow}
            onLayout={(e) => setSearchBottom(e.nativeEvent.layout.y + e.nativeEvent.layout.height)}>
            {fullScreen ? <ExitButton onPress={exitFullScreen} /> : null}
            <CampusSearchBar
              ref={searchBox}
              value={query}
              placeholder={fullScreen ? 'Search campus' : 'Search buildings, halls, hostels…'}
              onChangeText={(text) => {
                setQuery(text);
                setSearching(true);
              }}
              onFocus={() => setSearching(true)}
              onBlur={() => {
                if (!query.trim()) setSearching(false);
              }}
              onSubmit={submitSearch}
              onClear={() => setQuery('')}
              style={[styles.flex, fullScreen && styles.raised]}
            />
          </View>

          {fullScreen ? null : (
            <ScrollView
              horizontal
              keyboardShouldPersistTaps="handled"
              showsHorizontalScrollIndicator={false}
              style={styles.chipStrip}
              contentContainerStyle={styles.chips}>
              <Chip label="All" selected={category === 'all'} onPress={() => pickCategory('all')} count={destinations.length} />
              {CAMPUS_CATEGORIES.map((c) => (
                <Chip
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

          <View style={fullScreen ? styles.mapFull : styles.mapBox}>
            <CampusMap
              ref={map}
              pins={shownPins}
              places={categoryPlaces}
              destination={selected ?? null}
              selectedId={selectedId}
              user={fix}
              route={route && !arrived ? route.points : null}
              routeKind={route?.kind}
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
            ) : (
              <>
                <View style={[styles.mapButtons, fullScreen && { top: searchBottom + Spacing.sm, right: insets.right + Spacing.md }]}>
                  {isWalking && !following ? (
                    <MapButton icon="navigate" label="Follow me again" selected onPress={recentre} />
                  ) : (
                    <MapButton icon="myLocation" label="Show where I am" onPress={showMe} />
                  )}
                  {!fullScreen && markerCount > 1 ? <MapButton icon="map" label="Show all places" onPress={showAll} /> : null}
                  {MAPS_READY ? <MapButton icon="layers" label={satellite ? 'Street map' : 'Satellite map'} selected={satellite} onPress={() => setSatellite((s) => !s)} /> : null}
                </View>
                {fullScreen ? null : (
                  <PressableScale scaleTo={0.94} onPress={enterFullScreen} accessibilityLabel="Full-screen map" hitSlop={4} style={styles.expand}>
                    <Icon name="expand" size={16} color={colors.accent} />
                    <AppText variant="smallStrong">Full screen</AppText>
                  </PressableScale>
                )}
              </>
            )}
          </View>

          {fullScreen ? null : (
            <ScrollView
              style={[styles.panelScroll, { maxHeight: Math.round(height * (destinations.length || trip ? 0.42 : 0.55)) }]}
              contentContainerStyle={styles.panel}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}>
              {notice ? <Notice text={notice} /> : null}

              {picking ? (
                <Card style={styles.card}>
                  <AppText variant="bodyStrong">Move the map until the cross is on the place</AppText>
                  <AppText variant="small">Pinch to zoom in close; the satellite view helps you spot buildings.</AppText>
                  <View style={styles.row}>
                    <GhostButton
                      label="Cancel"
                      onPress={() => {
                        setForm(picking);
                        setPicking(null);
                      }}
                      style={styles.flex}
                    />
                    <PrimaryButton label="Use this spot" icon="check" onPress={usePicked} style={styles.flex} />
                  </View>
                </Card>
              ) : trip ? (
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
                />
              ) : (
                <>
                  <LocationPrompt access={location.access} servicesOff={location.servicesOff} onAllow={location.request} onServices={location.enableServices} />
                  {!destinations.length && category === 'all' ? <EmptyCampus short={short} onAdd={openAdd} onImport={importMap} /> : null}
                  {listed.length ? (
                    <>
                      <AppText variant="caption">{category === 'all' ? 'Your places' : categoryInfo(category).label}</AppText>
                      {listed.slice(0, shown).map((r) => (
                        <DestinationRow key={r.destination.id} destination={r.destination} meters={r.meters} onPress={() => select(r.destination.id)} />
                      ))}
                      {listed.length > shown ? <Chip label={`Show more (${listed.length - shown})`} onPress={() => setShown((n) => n + LIST_PAGE * 2)} /> : null}
                    </>
                  ) : category !== 'all' ? (
                    <AppText variant="small">Nothing under {categoryInfo(category).label} yet. Search above, or add your own place.</AppText>
                  ) : destinations.length ? (
                    <AppText variant="small">Search above or pick a kind of place to get directions. Save the places you use most and they’ll show here.</AppText>
                  ) : null}
                  <CampusDataRow state={campus} loadHereLabel={loadHereLabel} onRetry={refresh} onLoadHere={loadHere} />
                  {destinations.length ? (
                    <View style={styles.row}>
                      {pins.length ? <GhostButton label="Share my places" icon="share" onPress={shareMap} style={styles.flex} /> : null}
                      <GhostButton label="Import" icon="download" onPress={importMap} style={styles.flex} />
                    </View>
                  ) : null}
                  {places.length ? <OsmCredit /> : null}
                </>
              )}
            </ScrollView>
          )}

          {fullScreen ? <View style={[styles.scrim, { height: insets.top }]} /> : null}

          {fullScreen && notice ? (
            <View style={[styles.noticeFloat, { top: searchBottom + Spacing.sm, left: insets.left + Spacing.md }]}>
              <Notice text={notice} />
            </View>
          ) : null}

          {fullScreen && trip && !picking ? (
            <View
              style={[styles.barFloat, { bottom: insets.bottom + Spacing.md, left: insets.left + Spacing.md, right: insets.right + Spacing.md }]}
              onLayout={(e) => setBarHeight(e.nativeEvent.layout.height)}>
              <DirectionsBar trip={trip} fix={fix} heading={location.heading} walking={isWalking} onWalk={toggleWalk} onClose={() => select(undefined)} />
            </View>
          ) : null}

          {showResults ? (
            <SearchResults
              query={query}
              results={results}
              mine={own.slice(0, 5)}
              data={campus}
              loadHereLabel={loadHereLabel}
              maxHeight={resultsMax}
              onPick={pickResult}
              onAdd={(name) => openAdd({ name: name.slice(0, MAX_NAME) })}
              onRetry={refresh}
              onLoadHere={loadHere}
              style={[styles.resultsFloat, { top: resultsTop }, fullScreen ? { left: insets.left + Spacing.md, right: insets.right + Spacing.md } : null]}
            />
          ) : null}
        </View>
      </View>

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
  const styles = useStyles();
  const colors = useColors();
  return (
    <PressableScale scaleTo={0.94} onPress={onPress} accessibilityLabel="Exit full screen" hitSlop={4} style={styles.exit}>
      <Icon name="collapse" size={18} color={colors.accent} />
      <AppText variant="smallStrong">Exit</AppText>
    </PressableScale>
  );
}

function Notice({ text }: { text: string }) {
  const styles = useStyles();
  const colors = useColors();
  return (
    <View style={styles.notice}>
      <Icon name="info" size={16} color={colors.accent} />
      <AppText variant="small" style={styles.flex}>
        {text}
      </AppText>
    </View>
  );
}

function MapButton({ icon, label, onPress, selected }: { icon: IconName; label: string; onPress: () => void; selected?: boolean }) {
  const styles = useStyles();
  const colors = useColors();
  return (
    <PressableScale scaleTo={0.9} onPress={onPress} accessibilityLabel={label} accessibilityState={{ selected }} hitSlop={4} style={[styles.mapButton, selected && styles.mapButtonOn]}>
      <Icon name={icon} size={20} color={selected ? colors.onAccent : colors.accent} />
    </PressableScale>
  );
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
  const styles = useStyles();
  const colors = useColors();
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
      <Icon name="myLocation" size={18} color={colors.accent} />
      <AppText variant="small" style={styles.flex}>
        {text}
      </AppText>
      {action ? <Chip label={action} onPress={onPress} /> : null}
    </View>
  );
}

function EmptyCampus({ short, onAdd, onImport }: { short: string; onAdd: (preset?: Partial<PlaceDraft>) => void; onImport: () => void }) {
  const styles = useStyles();
  return (
    <Card style={styles.card}>
      <AppText variant="caption">Your campus, your way</AppText>
      <AppText variant="heading">Map {short}</AppText>
      <AppText variant="small">
        Search finds the buildings OpenStreetMap knows on your campus. Pin your own places too: your faculty, exam halls, the library, your hostel and the
        admin offices. They stay on this phone, work offline, and you can share them with classmates.
      </AppText>
      <PrimaryButton label="Add campus location" icon="plus" onPress={() => onAdd()} />
      <View style={styles.wrap}>
        {COMMON_PLACES.slice(0, 6).map((place) => (
          <Chip key={place.name} label={place.name} icon={categoryInfo(place.category).icon} onPress={() => onAdd({ name: place.name, category: place.category })} />
        ))}
      </View>
      <GhostButton label="Import a classmate's map" icon="download" onPress={onImport} />
      {MAPS_READY ? (
        <AppText variant="small" style={styles.center}>
          Tip: press and hold on the map to drop a pin there.
        </AppText>
      ) : null}
    </Card>
  );
}

const useStyles = createStyles((c) => ({
  flex: { flex: 1 },
  center: { textAlign: 'center' },
  body: { flex: 1, gap: Spacing.sm, paddingTop: Spacing.xs, width: '100%', maxWidth: MaxContentWidth, alignSelf: 'center' },
  bodyFull: { flex: 1 },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, marginHorizontal: Spacing.lg },
  searchFloat: { position: 'absolute', flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, zIndex: 3 },
  raised: { boxShadow: c.shadowRaised },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  chipStrip: { flexGrow: 0 },
  chips: { gap: Spacing.sm, paddingHorizontal: Spacing.lg },
  mapBox: {
    flex: 1,
    minHeight: 220,
    marginHorizontal: Spacing.lg,
    borderRadius: Radius.lg,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surface,
  },
  mapFull: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: c.surface },
  mapButtons: { position: 'absolute', top: Spacing.sm, right: Spacing.sm, gap: Spacing.sm },
  mapButton: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.border,
    boxShadow: c.shadowCard,
  },
  mapButtonOn: { backgroundColor: c.accentFill, borderColor: c.accentFill },
  expand: {
    position: 'absolute',
    top: Spacing.sm,
    left: Spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 36,
    paddingHorizontal: Spacing.md,
    borderRadius: Radius.pill,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.border,
    boxShadow: c.shadowCard,
  },
  exit: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 48,
    paddingHorizontal: Spacing.md,
    borderRadius: Radius.pill,
    backgroundColor: c.surfaceRaised,
    borderWidth: 1,
    borderColor: c.border,
    boxShadow: c.shadowRaised,
  },
  cross: { position: 'absolute', top: '50%', left: '50%', width: 48, height: 48, marginLeft: -24, marginTop: -24, alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' },
  crossH: { position: 'absolute', width: 48, height: 3, borderRadius: 2, backgroundColor: c.accentFill, boxShadow: '0 0 2px rgba(0,0,0,0.6)' },
  crossV: { position: 'absolute', width: 3, height: 48, borderRadius: 2, backgroundColor: c.accentFill, boxShadow: '0 0 2px rgba(0,0,0,0.6)' },
  crossDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: '#FFFFFF', borderWidth: 2, borderColor: c.accentFill },
  panelScroll: { flexGrow: 0 },
  panel: { gap: Spacing.sm, paddingBottom: Spacing.sm, paddingHorizontal: Spacing.lg },
  notice: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, padding: Spacing.md, borderRadius: Radius.md, backgroundColor: c.accentSoft },
  noticeFloat: { position: 'absolute', right: 70, zIndex: 3 },
  prompt: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  card: { gap: Spacing.sm },
  scrim: { position: 'absolute', top: 0, left: 0, right: 0, backgroundColor: c.background, opacity: 0.85, zIndex: 2, pointerEvents: 'none' },
  barFloat: { position: 'absolute', zIndex: 3 },
  resultsFloat: { position: 'absolute', left: Spacing.lg, right: Spacing.lg, zIndex: 4 },
}));
