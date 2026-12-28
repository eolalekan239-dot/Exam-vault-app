/**
 * Map your campus: the campus map students build together. Drop a pin on a building (where you
 * stand, or on the map), record a path by walking it, rate what classmates added, and claim map
 * requests from the Suggestions & App Reports room. Directions on the Campus Map follow only the
 * paths mapped here (or OpenStreetMap's walkways), never a made-up straight line. School Vault
 * admins can also draw paths point by point, and the walls, fences, water, buildings and private
 * areas directions must go around.
 *
 * Params: `school` (else the active school); `mode` 'record' with `to`, `lat`, `lon` (record the
 * path to a place) or 'pin' (add a place); `request` (a map request to show); `go` (new each time).
 */
import { Stack, router, useLocalSearchParams, usePreventRemove } from 'expo-router';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { BackHandler, ScrollView, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { CAN_PICK_ON_MAP, CampusMap, MAPS_READY } from '@/components/campus/campus-map';
import { barrierColor } from '@/components/campus/barrier-color';
import { AccuracyPrompt, MapStatusCard, ReportForm, RequestRow, type ReportDraft } from '@/components/campus/community';
import { BARRIER_WORDS, DrawForm, DrawPanel, barrierEffect, barrierName } from '@/components/campus/draw-panel';
import { PlaceForm, pointOf, type PlaceDraft } from '@/components/campus/place-form';
import { PATH_WORDS, PathForm, RecorderPanel, type PathDraft } from '@/components/campus/recorder';
import type { CampusMapHandle, MapBarrierShape, MapMark, MapPath } from '@/components/campus/types';
import { Icon, type IconName } from '@/components/icon';
import { Backdrop, Screen, StackHeader } from '@/components/screen';
import { Sheet } from '@/components/sheet';
import { AppText } from '@/components/text';
import { EmptyState } from '@/components/ui';
import { getInstitution, type Institution } from '@/data/institutions';
import { useActiveSchool } from '@/hooks/use-active-school';
import { useIsAppAdmin } from '@/hooks/use-app-admin';
import { useKeyboardInset } from '@/hooks/use-keyboard-inset';
import { useLiveLocation } from '@/hooks/use-live-location';
import { usePathRecorder, type PathRecorder } from '@/hooks/use-path-recorder';
import { useCampusData } from '@/services/campusData';
import {
  EMPTY_STATUS,
  REQUEST_WORDS,
  addBarrier,
  claimRequest,
  createRequest,
  deletePlace,
  drawPath,
  ensureCommunityMap,
  fetchRequest,
  hideBarrier,
  hidePath,
  mapOf,
  resolveRequest,
  savePlace,
  submitPath,
  toMapError,
  useCommunityMap,
  type CommunityPath,
  type CommunityPlace,
  type MapBarrier,
  type MapRequest,
  type MapRequestKind,
  type PathResult,
} from '@/services/campusMapping';
import { useStore } from '@/store/app-store';
import { useSocial } from '@/store/social-store';
import { createStyles, useTokens } from '@/theme';
import { alpha, moduleAccent, radius, size, softShadow, space } from '@/theme/tokens';
import { StatusPill } from '@/ui/badges';
import { Button, IconButton } from '@/ui/button';
import { OnCard } from '@/ui/on-card';
import { SkeletonCard } from '@/ui/skeleton';
import { categoryInfo } from '@/utils/campus';
import { DRAW_MAX_POINTS, areaText, barrierIsArea, checkDrawing, drawingIsArea, shapeSize, type BarrierDrawing, type Drawing, type PathDrawing } from '@/utils/campus-draw';
import { COMMUNITY_PREFIX, communityDestination } from '@/utils/campus-places';
import { barrierList } from '@/utils/campus-route';
import { confirmAction } from '@/utils/confirm';
import { NIGERIA_REGION, distanceMeters, formatDistance, isValidPoint, regionAround, regionFor, type GeoPoint, type MapRegion } from '@/utils/geo';
import { haptic } from '@/utils/haptics';
import { checkParts, previewJoins, walkMeters, type RecordedWalk } from '@/utils/path-recorder';

type Mode = 'home' | 'pick' | 'record' | 'review' | 'draw';
type Selection = { kind: 'place'; id: string } | { kind: 'path'; id: number } | { kind: 'request'; id: string } | { kind: 'barrier'; id: number } | null;
/** Where a path being recorded should lead. */
type Target = { name: string; point: GeoPoint };
/** A form parked while the student moves the map under the cross. */
type Picking = { for: 'place'; draft: PlaceDraft } | { for: 'report'; draft: ReportDraft; kinds: MapRequestKind[] };

const REQUEST_PREFIX = 'req:';
/** A wall or area the admins drew, on the map (OpenStreetMap's can't be tapped). */
const BARRIER_PREFIX = 'barrier:';
const TARGET_ID = 'target';
const REQUESTS_PAGE = 4;
const NOTICE_FOR = 7000;
/** How close the map zooms in to pick a spot or show one (degrees of latitude on screen). */
const PICK_DELTA = 0.004;
/** How close it zooms in while a path is recorded. */
const WALK_DELTA = 0.003;
/** A missing place is pinned from where the student stands only when they're this close to the report (metres). */
const NEAR_REQUEST = 150;

const isRequestId = (v?: string) => !!v && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const isPathRequest = (kind: MapRequestKind) => kind === 'missing_path' || kind === 'wrong_path' || kind === 'blocked_path';
const NEW_PATH: PathDraft = { type: 'footpath', restricted: false, note: '' };
const NEW_DRAWN_PATH: PathDrawing = { for: 'path', points: [], type: 'footpath', restricted: false, note: '' };
const NEW_BARRIER: BarrierDrawing = { for: 'barrier', points: [], kind: 'wall', area: false, note: '' };
/** A point this close to the last one (metres) is the same spot: the map wasn't moved. */
const SAME_SPOT = 1;
/** An area's corner this close to the first one (metres) would close the outline, which closes by itself. */
const CLOSES_AT = 3;
const DRAW_NOT_READY = 'The School Vault server doesn’t have the drawing tools yet. They come with its campus routing update.';

type Asked = { mode?: string; to?: string; lat?: string; lon?: string; request?: string; go?: string };

/** The place a path should lead to, from the link (`to`, `lat`, `lon`). */
function goalOf(asked: Asked): Target | null {
  const point = { lat: Number(asked.lat), lon: Number(asked.lon) };
  if (!asked.lat || !asked.lon || !isValidPoint(point)) return null;
  return { name: (asked.to ?? '').replace(/\s+/g, ' ').trim().slice(0, 80) || 'the place', point };
}

/** What the student hears after adding a path: whether its ends joined the mapped paths. */
function pathNotice(result: PathResult, forRequest: boolean) {
  const ends = [result.start, result.end].filter((end) => end === 'joined').length;
  const joins =
    ends === 2
      ? 'Both ends join the mapped paths, so directions can use it now.'
      : ends === 1
        ? 'One end joins the mapped paths; the other is a new junction for the next path to join.'
        : 'It doesn’t touch the mapped paths yet: record a path that joins it so directions can reach it.';
  const crossed = result.joined ? ` It crosses ${result.joined} mapped ${result.joined === 1 ? 'path' : 'paths'} and joins them there.` : '';
  const request = forRequest ? (result.requestMapped ? ' The map request is marked as mapped.' : ' The map request stays open: this path is over 150 m from it.') : '';
  return `Added a ${formatDistance(result.meters)} path. ${joins}${crossed}${request}`;
}

/** What the student hears after adding a walk the GPS lost part of the way, as several paths. */
function partsNotice(results: PathResult[], forRequest: boolean) {
  const meters = results.reduce((total, r) => total + r.meters, 0);
  const mapped = results.some((r) => r.requestMapped);
  const request = forRequest ? (mapped ? ' The map request is marked as mapped.' : ' The map request stays open: these paths are over 150 m from it.') : '';
  return `Added ${results.length} paths (${formatDistance(meters)} in all). Where the GPS lost you isn’t on the map: walk that stretch again so the paths join.${request}`;
}

export default function MapYourCampusScreen() {
  const { school: schoolParam } = useLocalSearchParams<{ school?: string }>();
  const active = useActiveSchool();
  const school = getInstitution(schoolParam) ?? active;
  if (!school) {
    return (
      <Screen header={<StackHeader title="Map your campus" />}>
        <EmptyState
          icon="paths"
          title="Choose your school first"
          body="The campus map students build follows your school: its gates, faculties, lecture theatres, hostels and the paths between them."
          action="Find your school"
          onAction={() => router.navigate('/school-hub')}
        />
      </Screen>
    );
  }
  // A new school starts afresh: its own map, selection and walk.
  return <Mapping key={school.id} school={school} />;
}

function Mapping({ school }: { school: Institution }) {
  const { accents, color, mapColor } = useTokens();
  const MAP = accents[moduleAccent.map];
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  // A note typed in the panel (on a place's or path's accuracy) keeps the panel above the keyboard.
  const keyboard = useKeyboardInset();
  const { data } = useStore();
  const social = useSocial();
  const admin = useIsAppAdmin();
  const short = school.acronym || school.name;

  // The shared map: places, paths and open map requests (a copy is kept on the phone).
  const state = useCommunityMap(school.id);
  const community = mapOf(state);
  const places = community?.places ?? [];
  const paths = community?.paths ?? [];
  const adminBarriers = community?.barriers ?? [];
  const requests = (community?.requests ?? []).filter((r) => r.status === 'open' || r.status === 'claimed');
  useEffect(() => {
    void ensureCommunityMap(school.id);
  }, [school.id]);
  const campus = useCampusData(school.id);
  const centre = data.campusCenters[school.id] ?? (campus.status === 'idle' ? undefined : campus.data?.centre);
  /** Walls, fences and water from OpenStreetMap (shown to admins, and checked when they draw). */
  const osmBarriers = barrierList(campus.status === 'idle' ? undefined : campus.data?.barriers);

  const location = useLiveLocation();
  const fix = location.fix;
  const recorder = usePathRecorder();
  const map = useRef<CampusMapHandle>(null);

  const [mode, setMode] = useState<Mode>('home');
  const [selection, setSelection] = useState<Selection>(null);
  const [target, setTarget] = useState<Target | null>(null);
  /** The map request the place or path being added answers. */
  const [requestId, setRequestId] = useState<string | null>(null);
  const [form, setForm] = useState<PlaceDraft | null>(null);
  const [formBusy, setFormBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [picking, setPicking] = useState<Picking | null>(null);
  const [report, setReport] = useState<ReportDraft | null>(null);
  const [reportKinds, setReportKinds] = useState<MapRequestKind[]>([]);
  const [reportBusy, setReportBusy] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);
  const [walk, setWalk] = useState<RecordedWalk | null>(null);
  const [pathDraft, setPathDraft] = useState<PathDraft>(NEW_PATH);
  const [pathBusy, setPathBusy] = useState(false);
  const [pathError, setPathError] = useState<string | null>(null);
  const [busyRequest, setBusyRequest] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [satellite, setSatellite] = useState(false);
  const [following, setFollowing] = useState(true);
  const [shownRequests, setShownRequests] = useState(REQUESTS_PAGE);
  /** A request opened from the Suggestions room that isn't open any more (mapped or closed). */
  const [linked, setLinked] = useState<MapRequest | null>(null);
  const [pendingRequest, setPendingRequest] = useState<string | null>(null);
  /** Where the map should move next (a new object each time, so the same spot can be shown again). */
  const [focus, setFocus] = useState<{ point: GeoPoint; delta?: number } | null>(null);
  const [leaving, setLeaving] = useState(false);
  /** What an admin is drawing on the map, and whether its form is open. */
  const [drawing, setDrawing] = useState<Drawing | null>(null);
  const [drawForm, setDrawForm] = useState(false);
  const [drawBusy, setDrawBusy] = useState(false);
  const [drawError, setDrawError] = useState<string | null>(null);

  // Signed in with a School Vault account: adding, rating and reporting have a classmate behind them.
  const signedIn = social.configured && !!social.userId;
  const needsProfile = signedIn && social.profileChecked && !social.profile;
  const canEdit = signedIn && !needsProfile;
  /** School Vault admins draw paths, walls and areas on the real map (not the plan view), once the server can take them. */
  const canDraw = admin && canEdit && CAN_PICK_ON_MAP && !!community?.drawable;
  const signIn = () => router.push({ pathname: '/social/account', params: { next: 'back' } });
  /** True when the student can change the map; otherwise sends them to sign in (or finish their profile). */
  const ensureAccount = () => {
    if (!signedIn) {
      signIn();
      return false;
    }
    if (needsProfile) {
      router.push('/social/profile-edit');
      return false;
    }
    return true;
  };

  // What the link asked for: record the path to a place, add a place, or show a map request.
  const asked = useLocalSearchParams<Asked>();
  const askKey = [asked.go, asked.mode, asked.request, asked.lat, asked.lon].join('|');
  const [seen, setSeen] = useState<string | null>(null);
  if (askKey !== seen) {
    setSeen(askKey);
    if (asked.mode === 'record') {
      setTarget(goalOf(asked));
      setSelection(null);
      setMode('record');
    } else if (asked.mode === 'pin' && canEdit) {
      setForm({ name: '', category: 'other', note: '', typed: '', where: 'here' });
    }
    if (isRequestId(asked.request)) setPendingRequest(asked.request ?? null);
  }

  // The first view: the place the path leads to, else the mapped campus, else the school's centre.
  const [start] = useState(() => {
    const goal = goalOf(asked);
    if (goal) return { region: regionAround(goal.point), placed: true };
    const known: GeoPoint[] = [...places, ...paths.map((p) => p.points[0])];
    const region: MapRegion | null = regionFor(known) ?? (centre ? regionAround(centre) : null);
    return { region: region ?? NIGERIA_REGION, placed: !!region };
  });
  const placed = useRef(start.placed);
  const firstPlace = places[0];
  const firstPath = paths[0];
  useEffect(() => {
    if (placed.current) return;
    const spot = firstPlace ?? firstPath?.points[0] ?? centre ?? fix;
    if (!spot) return;
    placed.current = true;
    map.current?.focus(spot);
  }, [firstPlace, firstPath, centre, fix]);

  useEffect(() => {
    if (focus) map.current?.focus(focus.point, focus.delta);
  }, [focus]);

  // A request from the Suggestions room: selected once the map has it, else looked up on its own.
  const listedPending = pendingRequest ? requests.find((r) => r.id === pendingRequest) : undefined;
  if (listedPending) {
    setPendingRequest(null);
    setSelection({ kind: 'request', id: listedPending.id });
    setFocus({ point: listedPending.point, delta: PICK_DELTA });
  }
  const mapLoading = state.status === 'idle' || (state.status === 'loading' && !community);
  useEffect(() => {
    if (!pendingRequest || mapLoading) return;
    let live = true;
    fetchRequest(pendingRequest)
      .then((found) => {
        if (!live) return;
        setPendingRequest(null);
        if (!found) {
          setNotice('That map request isn’t there any more.');
          return;
        }
        if (found.schoolId !== school.id) {
          // Another school's request (the room is shared by every school): open that school's
          // map, which starts afresh and shows the request from the same link.
          const other = getInstitution(found.schoolId);
          if (other) router.setParams({ school: other.id });
          else setNotice('That map request is for a school this app doesn’t list.');
          return;
        }
        setLinked(found);
        setSelection({ kind: 'request', id: found.id });
        setFocus({ point: found.point, delta: PICK_DELTA });
      })
      .catch((e: unknown) => {
        if (!live) return;
        setPendingRequest(null);
        setNotice(toMapError(e, 'That map request couldn’t be loaded.').message);
      });
    return () => {
      live = false;
    };
  }, [pendingRequest, mapLoading, school.id]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_FOR);
    return () => clearTimeout(timer);
  }, [notice]);

  // Recording: the map keeps the student in the middle until they move it themselves.
  const recording = mode === 'record' && recorder.state === 'recording';
  useEffect(() => {
    if (recording && following && fix) map.current?.follow(fix);
  }, [recording, following, fix]);
  /** The recorder, with Start also zooming in on the student and following them. */
  const walkRecorder: PathRecorder = {
    ...recorder,
    start: async () => {
      setFollowing(true);
      if (fix) map.current?.focus(fix, WALK_DELTA);
      await recorder.start();
    },
  };

  // Leaving with a walk or a drawing that isn't added yet asks first.
  const drawn = mode === 'draw' && !!drawing && drawing.points.length > 1;
  const unsaved = ((recorder.state === 'recording' || recorder.state === 'paused') && recorder.kept > 1) || (mode === 'review' && !!walk) || drawn;
  usePreventRemove(unsaved && !leaving, ({ repeat }) => {
    const [title, text] = drawn
      ? ['Discard this drawing?', 'What you drew won’t be added to the campus map.']
      : ['Discard this walk?', 'The path you recorded won’t be added to the campus map.'];
    confirmAction(title, text, 'Discard').then((ok) => {
      if (!ok) return;
      setLeaving(true);
      recorder.reset();
      repeat();
    });
  });

  const selectedPlace = selection?.kind === 'place' ? places.find((p) => p.id === selection.id) : undefined;
  const selectedPath = selection?.kind === 'path' ? paths.find((p) => p.id === selection.id) : undefined;
  const selectedRequest =
    selection?.kind === 'request' ? (requests.find((r) => r.id === selection.id) ?? (linked?.id === selection.id ? linked : undefined)) : undefined;
  const selectedBarrier = selection?.kind === 'barrier' ? adminBarriers.find((b) => b.id === selection.id) : undefined;

  // Android's back button closes what's open before leaving the screen.
  const backCloses = mode === 'pick' || mode === 'draw' || (mode === 'record' && (recorder.state === 'idle' || recorder.state === 'starting')) || (mode === 'home' && !!selection);
  useEffect(() => {
    if (!backCloses) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (mode === 'pick') cancelPick();
      else if (mode === 'draw') void stopDrawing();
      else if (mode === 'record') leaveRecording();
      else setSelection(null);
      return true;
    });
    return () => subscription.remove();
  });

  /* ------------------------------------------------------------ what the map shows */

  const away = (point: GeoPoint) => (fix ? distanceMeters(fix, point) : null);
  const placeMarkers = places.map(communityDestination);
  const mapPaths: MapPath[] = paths.map((p) => ({ id: p.id, points: p.points, restricted: p.restricted, flagged: p.needsReview }));
  // Admins see the walls, fences, water, buildings and private areas directions go around: the
  // ones admins drew (tap one to remove it) and OpenStreetMap's.
  const mapBarriers: MapBarrierShape[] | undefined = admin
    ? [
        ...osmBarriers.map((b, i) => ({ id: `osm:${i}`, kind: b.kind, area: b.area, points: b.points, removable: false })),
        ...adminBarriers.map((b) => ({ id: `${BARRIER_PREFIX}${b.id}`, kind: b.kind, area: b.area, points: b.points, removable: true })),
      ]
    : undefined;
  const requestMark = (r: MapRequest): MapMark => ({
    id: `${REQUEST_PREFIX}${r.id}`,
    point: r.point,
    title: r.name ? `${REQUEST_WORDS[r.kind].title}: ${r.name}` : REQUEST_WORDS[r.kind].title,
    description: r.status === 'claimed' ? 'Someone is mapping it' : r.status === 'open' ? 'Waiting for someone to map it' : 'Done',
    color: accents.amber.solid,
  });
  const marks: MapMark[] = [
    ...(mode === 'home' ? requests.map(requestMark) : []),
    ...(mode === 'home' && linked && !requests.some((r) => r.id === linked.id) ? [requestMark(linked)] : []),
    ...(target && mode !== 'home' ? [{ id: TARGET_ID, point: target.point, title: target.name, description: 'Where this path should lead', color: MAP.solid }] : []),
  ];
  const selectedMapId = selection?.kind === 'place' ? `${COMMUNITY_PREFIX}${selection.id}` : selection?.kind === 'request' ? `${REQUEST_PREFIX}${selection.id}` : undefined;
  const walked =
    mode === 'record'
      ? { lines: recorder.lines, gaps: recorder.gaps }
      : mode === 'review' && walk
        ? { lines: walk.parts.map((part) => part.points), gaps: walk.gaps }
        : null;
  const sortedRequests = [...requests].sort((a, b) =>
    fix ? distanceMeters(fix, a.point) - distanceMeters(fix, b.point) : Date.parse(b.createdAt) - Date.parse(a.createdAt),
  );

  const onMapSelect = (id: string | undefined) => {
    if (mode !== 'home') return;
    if (!id) {
      setSelection(null);
      return;
    }
    if (id.startsWith(COMMUNITY_PREFIX)) setSelection({ kind: 'place', id: id.slice(COMMUNITY_PREFIX.length) });
    else if (id.startsWith(REQUEST_PREFIX)) setSelection({ kind: 'request', id: id.slice(REQUEST_PREFIX.length) });
    else return;
    haptic.select();
  };

  const onPathPress = (id: number) => {
    if (mode !== 'home') return;
    haptic.select();
    setSelection({ kind: 'path', id });
  };

  const onBarrierPress = (id: string) => {
    const barrierId = Number(id.startsWith(BARRIER_PREFIX) ? id.slice(BARRIER_PREFIX.length) : NaN);
    if (mode !== 'home' || !Number.isInteger(barrierId)) return;
    haptic.select();
    setSelection({ kind: 'barrier', id: barrierId });
  };

  const showMe = async () => {
    haptic.tap();
    if (location.servicesOff) return location.enableServices();
    if (location.access !== 'granted') {
      await location.request();
      return;
    }
    if (fix) map.current?.focus(fix, recording ? WALK_DELTA : undefined);
    else setNotice('Finding where you are…');
    if (recording) setFollowing(true);
  };

  const showAll = () => {
    const points: GeoPoint[] = [...places, ...paths.flatMap((p) => [p.points[0], p.points[p.points.length - 1]]), ...requests.map((r) => r.point)];
    if (points.length) map.current?.fit(points);
  };

  /* ------------------------------------------------------------ places */

  const openAdd = (preset: Partial<PlaceDraft> = {}, forRequest: string | null = null) => {
    if (!ensureAccount()) return;
    haptic.tap();
    setFormError(null);
    setRequestId(forRequest);
    setSelection(null);
    const where = location.access !== 'unavailable' ? 'here' : 'picked';
    setForm({ name: '', category: 'other', note: '', typed: '', where, ...preset });
  };

  const openEdit = (place: CommunityPlace) => {
    if (!ensureAccount()) return;
    setFormError(null);
    setRequestId(null);
    setForm({ id: place.id, name: place.name, category: place.kind, note: place.note, typed: '', where: 'saved', point: { lat: place.lat, lon: place.lon } });
  };

  const saveForm = async () => {
    if (!form || formBusy) return;
    const point = pointOf(form, fix);
    if (!point) return;
    setFormBusy(true);
    setFormError(null);
    try {
      const saved = await savePlace({
        schoolId: school.id,
        name: form.name.replace(/\s+/g, ' ').trim(),
        kind: form.category,
        point,
        note: form.note,
        placeId: form.id,
        requestId: requestId ?? undefined,
      });
      haptic.success();
      setNotice(form.id ? `Saved your changes to ${saved.name}.` : `Added ${saved.name} to the ${short} campus map. Classmates’ ratings verify it.`);
      setForm(null);
      setRequestId(null);
      setSelection({ kind: 'place', id: saved.id });
      setFocus({ point: saved, delta: PICK_DELTA });
    } catch (e) {
      setFormError(toMapError(e).message);
    } finally {
      setFormBusy(false);
    }
  };

  const removePlace = async (place: CommunityPlace) => {
    if (working || !(await confirmAction('Remove this place?', `${place.name} will be taken off the ${short} campus map for everyone.`, 'Remove'))) return;
    setWorking(true);
    try {
      await deletePlace(school.id, place.id);
      haptic.success();
      setSelection(null);
      setNotice(`Removed ${place.name} from the campus map.`);
    } catch (e) {
      setNotice(toMapError(e).message);
    } finally {
      setWorking(false);
    }
  };

  /** Walking directions on the Campus Map, along the mapped paths. */
  const directionsTo = (place: CommunityPlace) => {
    haptic.tap();
    router.dismissTo({ pathname: '/campus', params: { school: school.id, to: `${COMMUNITY_PREFIX}${place.id}`, q: place.name, go: String(Date.now()) } });
  };

  /* ------------------------------------------------------------ picking a spot on the map */

  const pickOnMap = (next: Picking) => {
    haptic.tap();
    setPicking(next);
    if (next.for === 'place') setForm(null);
    else setReport(null);
    setMode('pick');
    const spot = next.draft.point ?? fix;
    if (spot) map.current?.focus(spot, PICK_DELTA);
  };

  const usePicked = () => {
    const point = map.current?.centre();
    if (!picking || !point) return;
    haptic.select();
    if (picking.for === 'place') setForm({ ...picking.draft, where: 'picked', point });
    else {
      setReportKinds(picking.kinds);
      setReport({ ...picking.draft, point, about: undefined });
    }
    setPicking(null);
    setMode('home');
  };

  function cancelPick() {
    if (picking?.for === 'place') setForm(picking.draft);
    else if (picking) {
      setReportKinds(picking.kinds);
      setReport(picking.draft);
    }
    setPicking(null);
    setMode('home');
  }

  /* ------------------------------------------------------------ recording a path */

  const startRecording = (goal: Target | null = null, forRequest: string | null = null) => {
    if (!ensureAccount()) return;
    haptic.tap();
    setSelection(null);
    setTarget(goal);
    setRequestId(forRequest);
    setMode('record');
  };

  function leaveRecording() {
    recorder.reset();
    setTarget(null);
    setRequestId(null);
    setMode('home');
  }

  const cancelWalk = async () => {
    const started = recorder.state === 'recording' || recorder.state === 'paused';
    if (started && recorder.kept > 1 && !(await confirmAction('Discard this walk?', 'The path you recorded so far won’t be added to the map.', 'Discard'))) return;
    leaveRecording();
  };

  const finishWalk = () => {
    const done = recorder.finish();
    haptic.tap();
    setWalk(done);
    setPathDraft(NEW_PATH);
    setPathError(null);
    setMode('review');
    const points = done.parts.flatMap((part) => part.points);
    if (points.length > 1) map.current?.fit(points);
  };

  const discardWalk = async () => {
    if (pathBusy || !(await confirmAction('Discard this walk?', 'The path you recorded won’t be added to the campus map.', 'Discard'))) return;
    setWalk(null);
    leaveRecording();
  };

  const recordAgain = () => {
    recorder.reset();
    setWalk(null);
    setMode('record');
  };

  /** Adds the walk to the map: one path for each part the GPS followed (never the stretch it missed). */
  const sendWalk = async () => {
    if (!walk || pathBusy || !ensureAccount()) return;
    const parts = checkParts(walk).send;
    if (!parts.length) return;
    setPathBusy(true);
    setPathError(null);
    const results: PathResult[] = [];
    try {
      for (const part of parts) {
        results.push(
          await submitPath({
            schoolId: school.id,
            points: part.points,
            type: pathDraft.type,
            restricted: pathDraft.restricted,
            restrictionNote: pathDraft.restricted ? pathDraft.note : '',
            accuracy: part.accuracy ?? 99,
            seconds: part.seconds,
            fixes: part.fixes,
            requestId: requestId ?? undefined,
          }),
        );
      }
      haptic.success();
      setNotice(results.length === 1 ? pathNotice(results[0], !!requestId) : partsNotice(results, !!requestId));
      setWalk(null);
      leaveRecording();
      const first = results[0]?.ids[0];
      if (first) setSelection({ kind: 'path', id: first });
    } catch (e) {
      // Parts already added stay on the map: only the rest is left to send again.
      if (results.length) {
        const sent = new Set(parts.slice(0, results.length));
        setWalk({ ...walk, parts: walk.parts.filter((part) => !sent.has(part)) });
        setNotice(`Added ${results.length} of the ${parts.length} paths. The rest didn’t go: see below.`);
      }
      setPathError(toMapError(e).message);
    } finally {
      setPathBusy(false);
    }
  };

  const removePath = async (path: CommunityPath) => {
    if (working || !(await confirmAction('Remove this path?', 'It will be taken off the campus map, and directions stop using it.', 'Remove'))) return;
    setWorking(true);
    try {
      await hidePath(school.id, path.id);
      haptic.success();
      setSelection(null);
      setNotice('Removed the path from the campus map.');
    } catch (e) {
      setNotice(toMapError(e).message);
    } finally {
      setWorking(false);
    }
  };

  /* ------------------------------------------------------------ drawing on the map (admins) */

  const drawCheck = drawing ? checkDrawing(drawing, paths, adminBarriers, osmBarriers) : null;

  const startDrawing = (next: Drawing) => {
    if (!ensureAccount() || !canDraw) return;
    haptic.tap();
    setSelection(null);
    setDrawing(next);
    setDrawForm(false);
    setDrawError(null);
    setMode('draw');
    if (fix) map.current?.focus(fix, PICK_DELTA);
  };

  /** Adds a point to the drawing: the one under the cross, or where the map was tapped. */
  const addPoint = (point: GeoPoint | null | undefined) => {
    if (!drawing || !point || drawForm) return;
    const points = drawing.points;
    const last = points[points.length - 1];
    if (last && distanceMeters(last, point) < SAME_SPOT) {
      setNotice('That’s the same spot as the last point: move the map first.');
      return;
    }
    if (drawingIsArea(drawing) && points.length >= 3 && distanceMeters(points[0], point) < CLOSES_AT) {
      setNotice('The outline closes back to the first corner by itself: tap Done.');
      return;
    }
    if (points.length >= DRAW_MAX_POINTS) return;
    haptic.select();
    setDrawing({ ...drawing, points: [...points, { lat: point.lat, lon: point.lon }] });
  };

  const undoPoint = () => {
    if (!drawing?.points.length) return;
    haptic.tap();
    setDrawing({ ...drawing, points: drawing.points.slice(0, -1) });
  };

  const clearDrawing = async () => {
    if (!drawing?.points.length) return;
    if (drawing.points.length > 2 && !(await confirmAction('Clear the drawing?', 'All its points go, and you start it again.', 'Clear'))) return;
    setDrawing({ ...drawing, points: [] });
  };

  function endDrawing() {
    setDrawForm(false);
    setDrawing(null);
    setDrawError(null);
    setMode('home');
  }

  async function stopDrawing() {
    if (drawing && drawing.points.length > 1 && !(await confirmAction('Stop drawing?', 'What you drew won’t be added to the campus map.', 'Discard'))) return;
    endDrawing();
  }

  const saveDrawing = async () => {
    if (!drawing || drawBusy || !ensureAccount()) return;
    const problem = checkDrawing(drawing, paths, adminBarriers, osmBarriers).problem;
    if (problem) {
      setDrawError(problem);
      return;
    }
    setDrawBusy(true);
    setDrawError(null);
    try {
      if (drawing.for === 'path') {
        const added = await drawPath({
          schoolId: school.id,
          points: drawing.points,
          type: drawing.type,
          restricted: drawing.restricted,
          restrictionNote: drawing.restricted ? drawing.note : '',
        });
        haptic.success();
        endDrawing();
        setNotice(pathNotice(added, false));
        const first = added.ids[0];
        if (first) setSelection({ kind: 'path', id: first });
      } else {
        const added = await addBarrier({ schoolId: school.id, kind: drawing.kind, points: drawing.points, area: barrierIsArea(drawing.kind, drawing.area), note: drawing.note });
        haptic.success();
        endDrawing();
        setNotice(`Added the ${barrierName(added.kind, added.area)} to the map. Directions now go around it to reach the paths.`);
        setSelection({ kind: 'barrier', id: added.id });
      }
    } catch (e) {
      const failed = toMapError(e);
      setDrawError(failed.kind === 'not_ready' ? DRAW_NOT_READY : failed.message);
    } finally {
      setDrawBusy(false);
    }
  };

  const removeBarrier = async (barrier: MapBarrier) => {
    const name = barrierName(barrier.kind, barrier.area);
    if (working || !(await confirmAction(`Remove this ${name}?`, 'Directions will be free to cross it again.', 'Remove'))) return;
    setWorking(true);
    try {
      await hideBarrier(school.id, barrier.id);
      haptic.success();
      setSelection(null);
      setNotice(`Removed the ${name} from the map.`);
    } catch (e) {
      setNotice(toMapError(e).message);
    } finally {
      setWorking(false);
    }
  };

  /* ------------------------------------------------------------ reports and map requests */

  const openReport = (draft: ReportDraft, kinds: MapRequestKind[]) => {
    if (!ensureAccount()) return;
    haptic.tap();
    setReportError(null);
    setReportKinds(kinds);
    setReport(draft);
  };

  const reportMissing = () =>
    openReport({ kind: 'missing_place', name: '', note: '', point: fix ? { lat: fix.lat, lon: fix.lon } : null, to: null }, ['missing_place', 'missing_path']);

  const reportPlace = (place: CommunityPlace) =>
    openReport(
      { kind: 'wrong_place', name: place.name, note: '', point: { lat: place.lat, lon: place.lon }, to: null, placeId: place.id, about: `${place.name}, where it is on the map` },
      ['wrong_place'],
    );

  const reportPath = (path: CommunityPath) =>
    openReport(
      { kind: 'blocked_path', name: '', note: '', point: path.points[Math.floor(path.points.length / 2)], to: null, pathId: path.id, about: 'This mapped path' },
      ['blocked_path', 'wrong_path'],
    );

  const sendReport = async () => {
    if (!report?.point || reportBusy || !ensureAccount()) return;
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
      setSelection(null);
      setNotice('Posted in the Suggestions & App Reports room. A classmate can claim it and map it.');
    } catch (e) {
      setReportError(toMapError(e).message);
    } finally {
      setReportBusy(false);
    }
  };

  const claim = async (request: MapRequest) => {
    if (busyRequest || !ensureAccount()) return;
    setBusyRequest(request.id);
    try {
      await claimRequest(school.id, request.id);
      haptic.success();
      setNotice('It’s yours for 3 days: classmates see someone is mapping it.');
    } catch (e) {
      setNotice(toMapError(e).message);
    } finally {
      setBusyRequest(null);
    }
  };

  const resolve = async (request: MapRequest, outcome: 'release' | 'close') => {
    if (busyRequest || !ensureAccount()) return;
    if (outcome === 'close' && !(await confirmAction('Close this request?', 'Close it when the place or path isn’t needed any more.', 'Close it', false))) return;
    setBusyRequest(request.id);
    try {
      await resolveRequest(school.id, request.id, outcome);
      haptic.success();
      if (outcome === 'close') setSelection(null);
      setNotice(outcome === 'release' ? 'Let go: someone else can map it now.' : 'Closed. Thanks for keeping the list tidy.');
    } catch (e) {
      setNotice(toMapError(e).message);
    } finally {
      setBusyRequest(null);
    }
  };

  /** Starts mapping a request: the pin for a place, the walk for a path. */
  const mapRequest = (request: MapRequest) => {
    if (isPathRequest(request.kind)) {
      startRecording(request.to ? { name: request.name || 'where the path leads', point: request.to } : null, request.id);
      setFocus({ point: request.point, delta: WALK_DELTA });
      return;
    }
    const near = !!fix && distanceMeters(fix, request.point) <= NEAR_REQUEST;
    openAdd(near ? { name: request.name, where: 'here' } : { name: request.name, where: 'picked', point: request.point }, request.id);
  };

  const showRequest = (request: MapRequest) => {
    haptic.select();
    setSelection({ kind: 'request', id: request.id });
    setFocus({ point: request.point, delta: PICK_DELTA });
  };

  /* ------------------------------------------------------------ the panel under the map */

  const openHelp = () => router.push({ pathname: '/help/[id]', params: { id: 'map-your-campus' } });

  const ratingFor = (what: { placeIds?: string[]; pathIds?: number[]; mine: boolean; myReview: boolean | null }, question: string) => (
    <AccuracyPrompt
      key={`${what.placeIds?.join(',') ?? ''}-${what.pathIds?.join(',') ?? ''}`}
      target={{ schoolId: school.id, ...what }}
      question={question}
      signedIn={canEdit}
      onSignIn={() => void ensureAccount()}
    />
  );

  const body = (): ReactNode => {
    if (state.status === 'off') {
      return state.reason === 'not_configured' ? (
        <Message
          icon="offline"
          title="Campus mapping is off in this version"
          text="It needs School Vault’s online features, which aren’t switched on in this copy of the app. Your own places on the Campus Map still work."
        />
      ) : (
        <Message
          icon="paths"
          title="Campus mapping isn’t switched on yet"
          text="The School Vault server doesn’t have the shared campus map yet. It appears here as soon as it’s updated."
          action={{ label: 'Try again', icon: 'refresh', onPress: () => void ensureCommunityMap(school.id, { force: true }) }}
        />
      );
    }

    if (mode === 'pick') {
      return (
        <View style={styles.block}>
          <AppText variant="headline">Move the map until the cross is on the spot</AppText>
          <AppText variant="caption" color={color.textMuted}>
            {picking?.for === 'place'
              ? 'Put the cross on the building’s main entrance. Pinch to zoom in close; the satellite view helps you spot buildings.'
              : 'Put the cross where the place is, or where the path starts. Pinch to zoom in close.'}
          </AppText>
          <View style={styles.row}>
            <Button label="Cancel" variant="secondary" onPress={cancelPick} style={styles.flex} />
            <Button label="Use this spot" icon="check" onPress={usePicked} style={styles.flex} />
          </View>
        </View>
      );
    }

    if (mode === 'draw' && drawing && drawCheck) {
      if (!canDraw) {
        return (
          <Message
            icon="lock"
            title="Drawing is for School Vault admins"
            text="Sign in with an admin account to draw paths, walls and areas. Anyone with an account can record a path by walking it."
            action={{ label: 'Back', icon: 'back', onPress: endDrawing }}
          />
        );
      }
      return (
        <DrawPanel
          drawing={drawing}
          check={drawCheck}
          onChange={setDrawing}
          onAdd={() => addPoint(map.current?.centre())}
          onUndo={undoPoint}
          onClear={() => void clearDrawing()}
          onDone={() => {
            haptic.tap();
            setDrawError(null);
            setDrawForm(true);
          }}
          onCancel={() => void stopDrawing()}
        />
      );
    }

    if (mode === 'record' || mode === 'review') {
      if (!canEdit) {
        return (
          <AccountGate
            needsProfile={needsProfile}
            onAccount={() => void ensureAccount()}
            onCancel={leaveRecording}
            text="Recording paths needs a free School Vault account, so every path on the map has a classmate behind it."
          />
        );
      }
      if (mode === 'review') {
        return (
          <Message
            icon="paths"
            title="Check the line you walked"
            text={
              !walk
                ? 'Describe the path below.'
                : walk.gaps.length
                  ? `${formatDistance(walkMeters(walk))} recorded. The red lines on the map are your walk; the dotted line is where the GPS lost you, which isn’t saved. Describe it below, then add it.`
                  : `${formatDistance(walkMeters(walk))} recorded. The red line on the map is your walk: describe it below, then add it.`
            }
          />
        );
      }
      return <RecorderPanel recorder={walkRecorder} target={target?.name} onFinish={finishWalk} onCancel={() => void cancelWalk()} />;
    }

    if (selectedPlace) {
      const place = selectedPlace;
      const info = categoryInfo(place.kind);
      const meters = away(place);
      return (
        <View style={styles.block}>
          <Head
            icon={info.icon}
            tint={info.color}
            title={place.name}
            subtitle={[info.one, meters !== null ? `${formatDistance(meters)} away` : null].filter(Boolean).join(' · ')}
            onClose={() => setSelection(null)}
          />
          <Standing verified={place.verified} needsReview={place.needsReview} mine={place.mine} accuracy={place.accuracy} reviews={place.reviews} />
          {place.note ? (
            <AppText variant="caption" color={color.textMuted}>
              {place.note}
            </AppText>
          ) : null}
          {ratingFor({ placeIds: [place.id], mine: place.mine, myReview: place.myReview }, 'Is this place in the right spot?')}
          <View style={styles.row}>
            <Button label="Directions" icon="directions" compact onPress={() => directionsTo(place)} style={styles.fill} />
            <Button label="Report a problem" icon="flag" variant="secondary" compact onPress={() => reportPlace(place)} style={styles.fill} />
          </View>
          {place.mine ? (
            <View style={styles.row}>
              <Button label="Edit" icon="edit" variant="ghost" compact onPress={() => openEdit(place)} style={styles.flex} />
              <Button label="Remove" icon="trash" variant="ghost" compact loading={working} onPress={() => void removePlace(place)} style={styles.flex} />
            </View>
          ) : null}
        </View>
      );
    }

    if (selectedPath) {
      const path = selectedPath;
      const words = PATH_WORDS[path.type];
      return (
        <View style={styles.block}>
          <Head
            icon={words.icon}
            tint={path.restricted ? color.danger : MAP.solid}
            title={words.label}
            subtitle={[formatDistance(path.meters), path.restricted ? 'Restricted' : 'Open to everyone', path.source === 'drawn' ? 'Drawn by an admin' : null].filter(Boolean).join(' · ')}
            onClose={() => setSelection(null)}
          />
          <Standing verified={path.verified} needsReview={path.needsReview} mine={path.mine} accuracy={path.accuracy} reviews={path.reviews} />
          {path.restricted ? (
            <AppText variant="caption" color={color.textMuted}>
              {path.restriction ? `${path.restriction}. ` : ''}Directions never send anyone along a restricted path.
            </AppText>
          ) : null}
          {ratingFor({ pathIds: [path.id], mine: path.mine, myReview: path.myReview }, 'Is this path really there, and can you walk it?')}
          <View style={styles.row}>
            <Button label="Report a problem" icon="flag" variant="secondary" compact onPress={() => reportPath(path)} style={styles.flex} />
            {path.mine ? <Button label="Remove" icon="trash" variant="ghost" compact loading={working} onPress={() => void removePath(path)} style={styles.flex} /> : null}
          </View>
        </View>
      );
    }

    if (selectedBarrier) {
      const barrier = selectedBarrier;
      const name = barrierName(barrier.kind, barrier.area);
      const size = shapeSize(barrier.points, barrier.area);
      return (
        <View style={styles.block}>
          <Head
            icon={BARRIER_WORDS[barrier.kind].icon}
            tint={barrierColor(barrier.kind, mapColor)}
            title={name.charAt(0).toUpperCase() + name.slice(1)}
            subtitle={`${size.squareMeters !== null ? areaText(size.squareMeters) : formatDistance(size.meters)} · Drawn by a School Vault admin`}
            onClose={() => setSelection(null)}
          />
          {barrier.note ? (
            <AppText variant="caption" color={color.textMuted}>
              {barrier.note}
            </AppText>
          ) : null}
          <AppText variant="caption" color={color.textMuted}>
            {barrierEffect(barrier.kind)}
          </AppText>
          {admin ? <Button label="Remove" icon="trash" variant="secondary" compact loading={working} onPress={() => void removeBarrier(barrier)} /> : null}
        </View>
      );
    }

    if (selectedRequest) {
      const request = selectedRequest;
      const done = request.status === 'mapped' || request.status === 'closed';
      return (
        <View style={styles.block}>
          <Head
            icon={isPathRequest(request.kind) ? 'paths' : 'pinAdd'}
            tint={accents.amber.solid}
            title="Map request"
            subtitle="From the Suggestions & App Reports room"
            onClose={() => setSelection(null)}
          />
          {done ? (
            <AppText variant="caption" color={color.textMuted}>
              {request.status === 'mapped' ? 'Already mapped. Thanks to the classmate who did it.' : 'This request was closed.'}
            </AppText>
          ) : null}
          <RequestRow
            request={request}
            meters={away(request.point)}
            busy={busyRequest === request.id}
            onClaim={done ? undefined : () => void claim(request)}
            onMap={done ? undefined : () => mapRequest(request)}
            onRelease={done ? undefined : () => void resolve(request, 'release')}
            onClose={done ? undefined : () => void resolve(request, 'close')}
          />
        </View>
      );
    }

    // Nothing picked: how complete the map is, what to do, and the requests waiting nearby.
    const status = community?.status ?? EMPTY_STATUS;
    return (
      <View style={styles.block}>
        {social.configured && !canEdit ? (
          <AccountGate needsProfile={needsProfile} onAccount={() => void ensureAccount()} text="Anyone can look at the map. Adding places and paths, rating and reporting need a free School Vault account." />
        ) : null}
        {mapLoading ? <SkeletonCard lines={2} /> : <MapStatusCard status={status} title={`${short} campus map`} />}
        {state.status === 'failed' ? (
          <Message
            icon="offline"
            title={community ? 'Showing the copy saved on this phone' : 'The campus map didn’t load'}
            text={state.problem}
            action={{ label: 'Try again', icon: 'refresh', onPress: () => void ensureCommunityMap(school.id, { force: true }) }}
          />
        ) : null}
        <View style={styles.row}>
          <Button label="Drop a pin" icon="pinAdd" tight onPress={() => openAdd()} style={styles.flex} />
          <Button label="Record a path" icon="record" variant="secondary" tight onPress={() => startRecording()} style={styles.flex} />
        </View>
        <Button label="Report a missing place or path" icon="megaphone" variant="ghost" compact onPress={reportMissing} />
        {sortedRequests.length ? (
          <>
            <View style={styles.listHead}>
              <AppText variant="label" color={color.textMuted}>
                Map requests
              </AppText>
              <AppText variant="caption" color={color.textFaint} tabular>
                {sortedRequests.length} open{fix ? ' · nearest first' : ''}
              </AppText>
            </View>
            {sortedRequests.slice(0, shownRequests).map((request) => (
              <RequestRow
                key={request.id}
                request={request}
                meters={away(request.point)}
                busy={busyRequest === request.id}
                onShow={() => showRequest(request)}
                onClaim={() => void claim(request)}
                onMap={() => mapRequest(request)}
                onRelease={() => void resolve(request, 'release')}
                onClose={() => void resolve(request, 'close')}
              />
            ))}
            {sortedRequests.length > shownRequests ? (
              <Button label={`Show more (${sortedRequests.length - shownRequests})`} variant="ghost" compact onPress={() => setShownRequests((n) => n + REQUESTS_PAGE * 2)} />
            ) : null}
          </>
        ) : null}
        <HowItWorks />
        {admin ? (
          <View style={styles.gate}>
            <AppText variant="label">Admin tools</AppText>
            {canDraw ? (
              <>
                <AppText variant="caption" color={color.textMuted}>
                  Draw a path from the satellite view, or a wall, fence, water, building or private area that directions must go around.
                </AppText>
                <Button label="Draw a path" icon="draw" variant="secondary" compact onPress={() => startDrawing(NEW_DRAWN_PATH)} />
                <Button label="Draw a wall or area" icon="wall" variant="secondary" compact onPress={() => startDrawing(NEW_BARRIER)} />
              </>
            ) : !CAN_PICK_ON_MAP ? (
              <AppText variant="caption" color={color.textMuted}>
                Drawing paths, walls and areas works in the School Vault app on a phone.
              </AppText>
            ) : community && !community.drawable ? (
              <AppText variant="caption" color={color.textMuted}>
                Drawing paths, walls and areas arrives with the School Vault server’s campus routing update.
              </AppText>
            ) : null}
            <Button label="Review flagged places and paths" icon="flagged" variant="ghost" compact onPress={() => router.push('/admin/map-review')} />
          </View>
        ) : null}
      </View>
    );
  };

  const check = walk ? checkParts(walk) : null;
  const joins = check ? check.send.map((part) => previewJoins(part.points, paths)) : [];

  return (
    <Backdrop>
      {/* No swipe back while a walk is being recorded: it asks first. */}
      <Stack.Screen options={{ gestureEnabled: !unsaved }} />
      <View style={[styles.flex, { paddingTop: insets.top }]}>
        <StackHeader title="Map your campus" subtitle={short} right={<IconButton icon="info" label="How campus mapping works" size={40} onPress={openHelp} />} />
        <View style={[styles.mapArea, { paddingLeft: insets.left + space.md, paddingRight: insets.right + space.md }]}>
          <View style={styles.mapShadow}>
            <View style={styles.mapBox}>
              <CampusMap
                ref={map}
                pins={[]}
                places={placeMarkers}
                selectedId={selectedMapId}
                user={fix}
                route={null}
                paths={mapPaths}
                selectedPathId={selection?.kind === 'path' ? selection.id : undefined}
                recording={walked}
                marks={marks}
                barriers={mapBarriers}
                drawing={mode === 'draw' && drawing ? { points: drawing.points, area: drawingIsArea(drawing) } : null}
                initialRegion={start.region}
                satellite={satellite}
                showsUser={location.access === 'granted'}
                onSelect={onMapSelect}
                // While drawing, a tap on a mapped path or a wall adds a point there instead of opening it.
                onPathPress={mode === 'home' ? onPathPress : undefined}
                onBarrierPress={mode === 'home' ? onBarrierPress : undefined}
                onMapPress={mode === 'draw' ? addPoint : undefined}
                onLongPress={(point) => {
                  if (mode === 'home') openAdd({ where: 'picked', point });
                  else if (mode === 'draw') addPoint(point);
                }}
                onPan={() => {
                  if (recording && following) setFollowing(false);
                }}
              />
              {mode === 'pick' || mode === 'draw' ? (
                <View style={styles.cross} pointerEvents="none">
                  <View style={styles.crossH} />
                  <View style={styles.crossV} />
                  <View style={styles.crossDot} />
                </View>
              ) : null}
              <View style={styles.mapButtons}>
                {recording && !following ? (
                  <IconButton icon="navigate" label="Follow me again" variant="primary" onPress={() => void showMe()} />
                ) : (
                  <IconButton icon="myLocation" label="Show where I am" variant="glass" onPress={() => void showMe()} />
                )}
                {MAPS_READY ? (
                  <IconButton icon="layers" label={satellite ? 'Street map' : 'Satellite map'} variant={satellite ? 'primary' : 'glass'} onPress={() => setSatellite((on) => !on)} />
                ) : null}
                {mode === 'home' && places.length + paths.length + requests.length > 1 ? (
                  <IconButton icon="map" label="Show the whole campus map" variant="glass" onPress={showAll} />
                ) : null}
              </View>
            </View>
          </View>
        </View>
        <View
          style={[
            styles.panelArea,
            { paddingLeft: insets.left + space.md, paddingRight: insets.right + space.md, paddingBottom: keyboard.open ? keyboard.inset + space.sm : insets.bottom + space.md },
          ]}>
          <View style={styles.panelCard}>
            <OnCard>
              <ScrollView
                style={{ maxHeight: Math.round(keyboard.open ? Math.max(160, (height - keyboard.inset) * 0.55) : height * 0.48) }}
                contentContainerStyle={styles.panel}
                keyboardShouldPersistTaps="handled"
                showsVerticalScrollIndicator={false}>
                {notice ? <Notice text={notice} /> : null}
                {body()}
              </ScrollView>
            </OnCard>
          </View>
        </View>
      </View>

      <Sheet visible={!!form} onClose={() => setForm(null)} title={form?.id ? 'Edit place' : 'Add a place to the campus map'}>
        {form ? (
          <PlaceForm
            draft={form}
            fix={fix}
            access={location.access}
            onChange={setForm}
            onAllow={location.request}
            onPick={CAN_PICK_ON_MAP ? () => pickOnMap({ for: 'place', draft: form }) : undefined}
            onSave={() => void saveForm()}
            shared={{ school: short }}
            busy={formBusy}
            error={formError}
          />
        ) : null}
      </Sheet>

      <Sheet visible={!!report} onClose={() => setReport(null)} title="Report to the Suggestions room">
        {report ? (
          <ReportForm
            draft={report}
            kinds={reportKinds}
            fix={fix}
            busy={reportBusy}
            error={reportError}
            signedIn={canEdit}
            onChange={setReport}
            onPick={CAN_PICK_ON_MAP ? () => pickOnMap({ for: 'report', draft: report, kinds: reportKinds }) : undefined}
            onSubmit={() => void sendReport()}
            onSignIn={() => {
              setReport(null);
              void ensureAccount();
            }}
          />
        ) : null}
      </Sheet>

      <Sheet visible={mode === 'review' && !!walk && canEdit} onClose={() => void discardWalk()} title="Add this path">
        {walk && check ? (
          <PathForm
            walk={walk}
            check={check}
            joins={joins}
            draft={pathDraft}
            busy={pathBusy}
            error={pathError}
            onChange={setPathDraft}
            onSubmit={() => void sendWalk()}
            onRetry={recordAgain}
            onDiscard={() => void discardWalk()}
          />
        ) : null}
      </Sheet>

      <Sheet
        visible={mode === 'draw' && drawForm && !!drawing && canDraw}
        onClose={() => setDrawForm(false)}
        title={drawing?.for === 'barrier' ? `Add this ${barrierName(drawing.kind, drawingIsArea(drawing))}` : 'Add this path'}>
        {drawing && drawCheck ? (
          <DrawForm
            drawing={drawing}
            check={drawCheck}
            busy={drawBusy}
            error={drawError}
            onChange={setDrawing}
            onSubmit={() => void saveDrawing()}
            onBack={() => setDrawForm(false)}
          />
        ) : null}
      </Sheet>
    </Backdrop>
  );
}

/** A selected place, path or request: its icon, name and what it is, with a close button. */
function Head({ icon, tint, title, subtitle, onClose }: { icon: IconName; tint: string; title: string; subtitle: string; onClose: () => void }) {
  const { color } = useTokens();
  const styles = useStyles();
  return (
    <View style={styles.row}>
      <View style={[styles.headIcon, { backgroundColor: alpha(tint, 0.16) }]}>
        <Icon name={icon} size={20} color={tint} />
      </View>
      <View style={styles.flex}>
        <AppText variant="headline" accessibilityRole="header">
          {title}
        </AppText>
        <AppText variant="caption" color={color.textMuted}>
          {subtitle}
        </AppText>
      </View>
      <IconButton icon="close" label="Close" size={36} variant="ghost" onPress={onClose} />
    </View>
  );
}

/** Whether classmates have verified it, flagged it, or not rated it yet. */
function Standing({ verified, needsReview, mine, accuracy, reviews }: { verified: boolean; needsReview: boolean; mine: boolean; accuracy: number; reviews: number }) {
  const { color } = useTokens();
  const styles = useStyles();
  return (
    <View style={styles.block}>
      <View style={styles.wrap}>
        {needsReview ? (
          <StatusPill label="Flagged for review" tone="warning" icon="flagged" />
        ) : verified ? (
          <StatusPill label="Verified" tone="success" icon="verified" />
        ) : (
          <StatusPill label="Not verified yet" tone="neutral" />
        )}
        {mine ? <StatusPill label="Added by you" tone="accent" /> : null}
      </View>
      <AppText variant="caption" color={color.textMuted}>
        {reviews ? `${Math.round(accuracy * 100)}% of ${reviews} ${reviews === 1 ? 'rating says' : 'ratings say'} it’s right.` : 'No ratings yet.'}
      </AppText>
    </View>
  );
}

/** Asks the student to sign in (or finish their campus profile) before they change the map. */
function AccountGate({ needsProfile, text, onAccount, onCancel }: { needsProfile: boolean; text: string; onAccount: () => void; onCancel?: () => void }) {
  const { accents, color } = useTokens();
  const MAP = accents[moduleAccent.map];
  const styles = useStyles();
  return (
    <View style={styles.gate}>
      <View style={styles.row}>
        <Icon name="lock" size={18} color={MAP.fg} />
        <AppText variant="caption" color={color.textMuted} style={styles.flex}>
          {needsProfile ? 'Finish setting up your campus profile first, so classmates know who mapped what.' : text}
        </AppText>
      </View>
      <View style={styles.row}>
        {onCancel ? <Button label="Back" variant="secondary" compact onPress={onCancel} style={styles.flex} /> : null}
        <Button label={needsProfile ? 'Set up profile' : 'Sign in'} icon={needsProfile ? 'person' : 'login'} compact onPress={onAccount} style={styles.flex} />
      </View>
    </View>
  );
}

function Message({ icon, title, text, action }: { icon: IconName; title: string; text: string; action?: { label: string; icon: IconName; onPress: () => void } }) {
  const { accents, color } = useTokens();
  const MAP = accents[moduleAccent.map];
  const styles = useStyles();
  return (
    <View style={styles.gate}>
      <View style={styles.row}>
        <Icon name={icon} size={18} color={MAP.fg} />
        <AppText variant="label" style={styles.flex}>
          {title}
        </AppText>
      </View>
      <AppText variant="caption" color={color.textMuted}>
        {text}
      </AppText>
      {action ? <Button label={action.label} icon={action.icon} variant="secondary" compact onPress={action.onPress} /> : null}
    </View>
  );
}

function Notice({ text }: { text: string }) {
  const { accents, color } = useTokens();
  const MAP = accents[moduleAccent.map];
  const styles = useStyles();
  return (
    <View style={[styles.notice, { backgroundColor: alpha(MAP.solid, 0.12) }]} accessibilityLiveRegion="polite">
      <Icon name="info" size={16} color={MAP.fg} />
      <AppText variant="caption" color={color.text} style={styles.flex}>
        {text}
      </AppText>
    </View>
  );
}

const STEPS: { icon: IconName; text: string }[] = [
  { icon: 'pinAdd', text: 'Drop a pin at a building’s main entrance while you stand there, or pick the spot on the map.' },
  { icon: 'record', text: 'Record a path by walking it with School Vault open. Paths that meet within 10 m join up, and directions follow them.' },
  { icon: 'thumbsUp', text: 'Rate what classmates add. Ratings verify places and paths; ones rated wrong go to an admin to check.' },
  { icon: 'megaphone', text: 'Report what’s missing. It’s posted in the Suggestions & App Reports room for a classmate to claim.' },
];

function HowItWorks() {
  const { accents, color } = useTokens();
  const MAP = accents[moduleAccent.map];
  const styles = useStyles();
  return (
    <View style={styles.gate}>
      <AppText variant="label">How it works</AppText>
      {STEPS.map((step) => (
        <View key={step.icon} style={styles.step}>
          <Icon name={step.icon} size={16} color={MAP.fg} />
          <AppText variant="caption" color={color.textMuted} style={styles.flex}>
            {step.text}
          </AppText>
        </View>
      ))}
    </View>
  );
}

const CROSS = 48;

const useStyles = createStyles((_c, scheme, { color, mapColor }) => ({
  flex: { flex: 1 },
  // Share the spare room, each from its label's width, so neither label is cut off.
  fill: { flexGrow: 1, flexShrink: 1, flexBasis: 'auto' },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  block: { gap: space.md },
  // The map in its own rounded box: the shadow sits on the outer view, as the corners clip the inner one.
  mapArea: { flex: 1, minHeight: 220, paddingTop: space.xs, paddingBottom: space.sm },
  mapShadow: { flex: 1, borderRadius: radius.card, backgroundColor: mapColor.ground, ...softShadow(scheme) },
  mapBox: { flex: 1, borderRadius: radius.card, overflow: 'hidden', backgroundColor: mapColor.ground },
  mapButtons: { position: 'absolute', top: space.sm, right: space.sm, gap: space.sm },
  cross: { position: 'absolute', top: '50%', left: '50%', width: CROSS, height: CROSS, marginLeft: -CROSS / 2, marginTop: -CROSS / 2, alignItems: 'center', justifyContent: 'center' },
  crossH: { position: 'absolute', width: CROSS, height: 3, borderRadius: 2, backgroundColor: color.primary, boxShadow: `0 0 2px ${alpha(color.black, 0.6)}` },
  crossV: { position: 'absolute', width: 3, height: CROSS, borderRadius: 2, backgroundColor: color.primary, boxShadow: `0 0 2px ${alpha(color.black, 0.6)}` },
  crossDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: color.white, borderWidth: 2, borderColor: color.primary },
  panelArea: { alignItems: 'center' },
  panelCard: {
    width: '100%',
    maxWidth: size.maxContent,
    paddingHorizontal: space.lg,
    borderRadius: radius.card,
    backgroundColor: color.card,
    ...softShadow(scheme),
  },
  panel: { gap: space.md, paddingTop: space.lg, paddingBottom: space.lg },
  listHead: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: space.sm },
  headIcon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  gate: { gap: space.sm, padding: space.md, borderRadius: radius.input, backgroundColor: color.fill },
  step: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  notice: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md, borderRadius: radius.input },
}));
