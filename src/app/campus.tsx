import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Platform, ScrollView, Share, View, useWindowDimensions } from 'react-native';

import { CAN_PICK_ON_MAP, CampusMap, MAPS_READY } from '@/components/campus/campus-map';
import type { CampusMapHandle } from '@/components/campus/types';
import { Icon, type IconName } from '@/components/icon';
import { PressableScale } from '@/components/pressable-scale';
import { Screen, StackHeader } from '@/components/screen';
import { Sheet } from '@/components/sheet';
import { AppText } from '@/components/text';
import { Card, Chip, EmptyState, GhostButton, GoldButton, IconButton, TextField } from '@/components/ui';
import { Radius, Spacing } from '@/constants/theme';
import { getInstitution, type Institution } from '@/data/institutions';
import { useActiveSchool } from '@/hooks/use-active-school';
import { useLiveLocation, type LiveFix, type LocationAccess } from '@/hooks/use-live-location';
import { findCampus } from '@/services/campusLocate';
import { pickTextFile, shareJsonFile } from '@/services/sharing';
import { makeId, useStore } from '@/store/app-store';
import type { CampusCategory, CampusPin } from '@/store/types';
import { createStyles, useColors } from '@/theme';
import { CAMPUS_CATEGORIES, COMMON_PLACES, MAX_NAME, MAX_NOTE, campusFile, categoryInfo, matchesPin, newPlaces, parseCampusFile } from '@/utils/campus';
import { confirmAction } from '@/utils/confirm';
import {
  NIGERIA_REGION,
  bearingDegrees,
  compassWord,
  distanceMeters,
  formatCoordinates,
  formatDistance,
  hasArrived,
  parseCoordinates,
  regionAround,
  regionFor,
  relativeAngle,
  turnHint,
  walkMinutes,
  type GeoPoint,
} from '@/utils/geo';
import { haptic } from '@/utils/haptics';

/** Where a new place goes: where the phone is, a spot picked on the map, typed coordinates, or where it already is. */
type Where = 'here' | 'picked' | 'typed' | 'saved';

type PlaceDraft = { id?: string; name: string; category: CampusCategory; note: string; where: Where; point?: GeoPoint; typed: string };

function pointOf(draft: PlaceDraft, here: GeoPoint | null): GeoPoint | null {
  if (draft.where === 'here') return here;
  if (draft.where === 'typed') return parseCoordinates(draft.typed);
  return draft.point ?? null;
}

/** About 10 cm: plenty for a campus, and it keeps the saved data small. */
const round = (n: number) => Math.round(n * 1e6) / 1e6;

const LIST_PAGE = 6;

/**
 * The campus map for the active school (or `?school=<id>`): the student's own places, by
 * category, with live GPS, distance and walking directions. Places are saved on the phone, so
 * the plan, distances and directions work offline; only the map's background needs data.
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
  const { height } = useWindowDimensions();
  const { data, dispatch } = useStore();
  const pins = data.campusPins[school.id] ?? [];
  const centre = data.campusCenters[school.id];
  const short = school.acronym || school.name;

  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<CampusCategory | 'all'>('all');
  const [selectedId, setSelectedId] = useState<string>();
  const [walking, setWalking] = useState(false);
  const [satellite, setSatellite] = useState(false);
  const [form, setForm] = useState<PlaceDraft | null>(null);
  /** The form, parked while the student moves the map under the cross. */
  const [picking, setPicking] = useState<PlaceDraft | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [shown, setShown] = useState(LIST_PAGE);
  const [lookupDone, setLookupDone] = useState(false);
  const [initialRegion] = useState(() => regionFor(pins) ?? (centre ? regionAround(centre) : NIGERIA_REGION));

  const map = useRef<CampusMapHandle>(null);
  const location = useLiveLocation({ compass: !!selectedId });
  const fix = location.fix;

  const visible = pins.filter((p) => (category === 'all' || p.category === category) && matchesPin(p, query));
  const selected = pins.find((p) => p.id === selectedId);
  const meters = selected && fix ? distanceMeters(fix, selected) : null;
  const arrived = walking && meters !== null && hasArrived(meters, fix?.accuracy);
  const route: [GeoPoint, GeoPoint] | null = walking && selected && fix && !arrived ? [fix, selected] : null;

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

  // Walking: show both ends of the way once the phone knows where it is.
  const walkFitted = useRef(false);
  useEffect(() => {
    if (!walking) {
      walkFitted.current = false;
      return;
    }
    if (walkFitted.current || !fix || !selected) return;
    walkFitted.current = true;
    map.current?.fit([fix, selected]);
  }, [walking, fix, selected]);

  // A buzz on arrival.
  const wasArrived = useRef(false);
  useEffect(() => {
    if (arrived && !wasArrived.current) haptic.success();
    wasArrived.current = arrived;
  }, [arrived]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 6000);
    return () => clearTimeout(timer);
  }, [notice]);

  const select = (id: string | undefined, focus = false) => {
    setSelectedId(id);
    setWalking(false);
    const pin = id ? pins.find((p) => p.id === id) : undefined;
    if (pin && focus) map.current?.focus(pin);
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

  const openAdd = (preset: Partial<PlaceDraft> = {}) => {
    haptic.tap();
    setNotice(null);
    const where: Where = location.access !== 'unavailable' ? 'here' : CAN_PICK_ON_MAP ? 'picked' : 'typed';
    setForm({ name: '', category: 'other', note: '', typed: '', where, ...preset });
  };

  const openEdit = (pin: CampusPin) =>
    setForm({ id: pin.id, name: pin.name, category: pin.category, note: pin.note ?? '', typed: '', where: 'saved', point: { lat: pin.lat, lon: pin.lon } });

  const pickOnMap = (draft: PlaceDraft) => {
    setForm(null);
    setPicking(draft);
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
    // Make sure the new place isn't hidden by a filter or the search.
    if (category !== 'all' && category !== pin.category) setCategory('all');
    if (!matchesPin(pin, query)) setQuery('');
    map.current?.focus(pin);
  };

  const remove = async (pin: CampusPin) => {
    if (!(await confirmAction('Delete this place?', `${pin.name} will be removed from your ${short} map.`))) return;
    dispatch({ type: 'removeCampusPin', schoolId: school.id, id: pin.id });
    setSelectedId(undefined);
    setWalking(false);
  };

  const sharePlace = (pin: CampusPin) => {
    Share.share({
      message: `${pin.name}, ${short}\n${formatCoordinates(pin)}\nhttps://www.google.com/maps/search/?api=1&query=${pin.lat},${pin.lon}`,
    }).catch(() => {});
  };

  const shareMap = async () => {
    const outcome = await shareJsonFile(`ExamVault ${short} campus map`, campusFile(school.id, school.name, pins), `Share the ${short} campus map`);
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

  const listed = visible
    .map((pin) => ({ pin, meters: fix ? distanceMeters(fix, pin) : null }))
    .sort((a, b) => (a.meters !== null && b.meters !== null ? a.meters - b.meters : a.pin.name.localeCompare(b.pin.name)));

  return (
    <Screen
      scroll={false}
      header={
        <StackHeader
          title="Campus map"
          subtitle={`${short}${pins.length ? ` · ${pins.length} ${pins.length === 1 ? 'place' : 'places'}` : ''}`}
          right={<IconButton icon="plus" label="Add campus location" onPress={() => openAdd()} size={38} />}
        />
      }>
      <View style={styles.body}>
        {pins.length ? (
          <>
            <TextField icon="search" placeholder="Search your places" value={query} onChangeText={setQuery} returnKeyType="search" accessibilityLabel="Search campus places" />
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.chipStrip} contentContainerStyle={styles.chips}>
              <Chip label="All" selected={category === 'all'} onPress={() => setCategory('all')} count={pins.length} />
              {CAMPUS_CATEGORIES.map((c) => (
                <Chip
                  key={c.value}
                  label={c.label}
                  icon={c.icon}
                  selected={category === c.value}
                  onPress={() => setCategory(category === c.value ? 'all' : c.value)}
                  count={pins.filter((p) => p.category === c.value).length}
                />
              ))}
            </ScrollView>
          </>
        ) : null}

        <View style={styles.mapBox}>
          <CampusMap
            ref={map}
            pins={visible}
            selectedId={selectedId}
            user={fix}
            route={route}
            initialRegion={initialRegion}
            satellite={satellite}
            showsUser={location.access === 'granted'}
            onSelect={(id) => select(id)}
            onLongPress={(point) => {
              if (!picking) openAdd({ where: 'picked', point });
            }}
          />
          {picking ? (
            <View style={styles.cross}>
              <View style={styles.crossH} />
              <View style={styles.crossV} />
              <View style={styles.crossDot} />
            </View>
          ) : (
            <View style={styles.mapButtons}>
              <MapButton icon="myLocation" label="Show where I am" onPress={showMe} />
              {pins.length > 1 ? <MapButton icon="map" label="Show all places" onPress={() => map.current?.fit(visible.length ? visible : pins)} /> : null}
              {MAPS_READY ? <MapButton icon="layers" label={satellite ? 'Street map' : 'Satellite map'} selected={satellite} onPress={() => setSatellite((s) => !s)} /> : null}
            </View>
          )}
        </View>

        <ScrollView
          style={[styles.panelScroll, { maxHeight: Math.round(height * (pins.length ? 0.42 : 0.55)) }]}
          contentContainerStyle={styles.panel}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}>
          {notice ? (
            <View style={styles.notice}>
              <Icon name="info" size={16} color={colors.gold} />
              <AppText variant="small" style={styles.flex}>
                {notice}
              </AppText>
            </View>
          ) : null}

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
                <GoldButton label="Use this spot" icon="check" onPress={usePicked} style={styles.flex} />
              </View>
            </Card>
          ) : selected ? (
            <PlaceCard
              pin={selected}
              fix={fix}
              heading={location.heading}
              access={location.access}
              walking={walking}
              arrived={arrived}
              onClose={() => select(undefined)}
              onWalk={() => {
                haptic.tap();
                if (!walking && location.access !== 'granted') location.request();
                setWalking((w) => !w);
              }}
              onAllow={location.request}
              onEdit={() => openEdit(selected)}
              onShare={() => sharePlace(selected)}
              onDelete={() => remove(selected)}
            />
          ) : (
            <>
              <LocationPrompt access={location.access} servicesOff={location.servicesOff} onAllow={location.request} onServices={location.enableServices} />
              {pins.length ? (
                <>
                  {listed.length ? (
                    listed.slice(0, shown).map(({ pin, meters: m }) => <PlaceRow key={pin.id} pin={pin} meters={m} onPress={() => select(pin.id, true)} />)
                  ) : (
                    <AppText variant="small">No places match that.</AppText>
                  )}
                  {listed.length > shown ? <Chip label={`Show more (${listed.length - shown})`} onPress={() => setShown((n) => n + LIST_PAGE * 2)} /> : null}
                  <View style={styles.row}>
                    <GhostButton label="Share this map" icon="share" onPress={shareMap} style={styles.flex} />
                    <GhostButton label="Import" icon="download" onPress={importMap} style={styles.flex} />
                  </View>
                </>
              ) : (
                <EmptyCampus short={short} onAdd={openAdd} onImport={importMap} />
              )}
            </>
          )}
        </ScrollView>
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
    </Screen>
  );
}

function MapButton({ icon, label, onPress, selected }: { icon: IconName; label: string; onPress: () => void; selected?: boolean }) {
  const styles = useStyles();
  const colors = useColors();
  return (
    <PressableScale scaleTo={0.9} onPress={onPress} accessibilityLabel={label} accessibilityState={{ selected }} hitSlop={4} style={[styles.mapButton, selected && styles.mapButtonOn]}>
      <Icon name={icon} size={20} color={selected ? colors.onGold : colors.gold} />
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
    text = 'Allow location to see how far each place is and which way to walk.';
    action = 'Allow';
  } else if (access === 'blocked') {
    text =
      Platform.OS === 'web'
        ? 'Location is blocked for this site. Allow it in your browser to see distances.'
        : 'Location is off for ExamVault. Turn it on in your phone’s settings to see distances and directions.';
    action = Platform.OS === 'web' ? undefined : 'Settings';
  } else {
    return null;
  }
  return (
    <View style={styles.prompt}>
      <Icon name="myLocation" size={18} color={colors.gold} />
      <AppText variant="small" style={styles.flex}>
        {text}
      </AppText>
      {action ? <Chip label={action} onPress={onPress} /> : null}
    </View>
  );
}

function PlaceRow({ pin, meters, onPress }: { pin: CampusPin; meters: number | null; onPress: () => void }) {
  const styles = useStyles();
  const colors = useColors();
  const info = categoryInfo(pin.category);
  return (
    <PressableScale
      highlight
      onPress={onPress}
      accessibilityLabel={`${pin.name}, ${info.one}${meters !== null ? `, ${formatDistance(meters)} away` : ''}`}
      style={styles.placeRow}>
      <View style={[styles.placeIcon, { backgroundColor: info.color }]}>
        <Icon name={info.icon} size={16} color="#FFFFFF" />
      </View>
      <View style={styles.flex}>
        <AppText variant="bodyStrong" numberOfLines={1}>
          {pin.name}
        </AppText>
        <AppText variant="small" numberOfLines={1}>
          {pin.note || info.one}
        </AppText>
      </View>
      {meters !== null ? (
        <AppText variant="smallStrong" color={colors.gold}>
          {formatDistance(meters)}
        </AppText>
      ) : null}
      <Icon name="chevronRight" size={16} color={colors.textMuted} />
    </PressableScale>
  );
}

function PlaceCard({
  pin,
  fix,
  heading,
  access,
  walking,
  arrived,
  onClose,
  onWalk,
  onAllow,
  onEdit,
  onShare,
  onDelete,
}: {
  pin: CampusPin;
  fix: LiveFix | null;
  heading: number | null;
  access: LocationAccess;
  walking: boolean;
  arrived: boolean;
  onClose: () => void;
  onWalk: () => void;
  onAllow: () => void;
  onEdit: () => void;
  onShare: () => void;
  onDelete: () => void;
}) {
  const styles = useStyles();
  const colors = useColors();
  const info = categoryInfo(pin.category);
  return (
    <Card style={styles.card}>
      <View style={styles.row}>
        <View style={[styles.placeIcon, styles.placeIconLarge, { backgroundColor: info.color }]}>
          <Icon name={info.icon} size={20} color="#FFFFFF" />
        </View>
        <View style={styles.flex}>
          <AppText variant="heading" numberOfLines={2}>
            {pin.name}
          </AppText>
          <AppText variant="small">{info.one}</AppText>
        </View>
        <IconButton icon="close" label="Close place" onPress={onClose} size={34} />
      </View>
      {pin.note ? <AppText variant="small">{pin.note}</AppText> : null}
      <Guidance pin={pin} fix={fix} heading={heading} access={access} arrived={arrived} onAllow={onAllow} />
      {walking && !arrived ? (
        <AppText variant="small" color={colors.textMuted}>
          The gold line is the straight way there. Follow the paths and roads, and check the distance as you go.
        </AppText>
      ) : null}
      <View style={styles.row}>
        <GoldButton label={walking ? (arrived ? 'Done' : 'Stop') : 'Walk here'} icon={walking ? 'stop' : 'walk'} onPress={onWalk} style={styles.flex} />
        <IconButton icon="edit" label="Edit place" onPress={onEdit} />
        <IconButton icon="share" label="Share place" onPress={onShare} />
        <IconButton icon="trash" label="Delete place" onPress={onDelete} color={colors.danger} />
      </View>
    </Card>
  );
}

/** How far the place is and which way, turning with the phone when the compass is available. */
function Guidance({
  pin,
  fix,
  heading,
  access,
  arrived,
  onAllow,
}: {
  pin: CampusPin;
  fix: LiveFix | null;
  heading: number | null;
  access: LocationAccess;
  arrived: boolean;
  onAllow: () => void;
}) {
  const styles = useStyles();
  const colors = useColors();
  if (!fix) {
    return (
      <View style={styles.prompt}>
        <Icon name="myLocation" size={18} color={colors.gold} />
        <AppText variant="small" style={styles.flex}>
          {access === 'granted'
            ? 'Finding where you are…'
            : access === 'unavailable'
              ? 'Location isn’t available here, so distances can’t be shown.'
              : 'Allow location to see how far it is and which way to walk.'}
        </AppText>
        {access === 'undetermined' || (access === 'blocked' && Platform.OS !== 'web') ? (
          <Chip label={access === 'blocked' ? 'Settings' : 'Allow'} onPress={onAllow} />
        ) : null}
      </View>
    );
  }
  const meters = distanceMeters(fix, pin);
  if (arrived || hasArrived(meters, fix.accuracy)) {
    return (
      <View style={styles.prompt}>
        <Icon name="checkCircle" size={22} color={colors.success} />
        <AppText variant="bodyStrong" color={colors.success} style={styles.flex}>
          You’re here
        </AppText>
      </View>
    );
  }
  const bearing = bearingDegrees(fix, pin);
  // With the compass the arrow turns with the phone; without it, it points as on the map (north up).
  const angle = heading === null ? bearing : relativeAngle(bearing, heading);
  return (
    <View style={styles.guide}>
      <View style={[styles.arrow, { transform: [{ rotate: `${Math.round(angle)}deg` }] }]} accessibilityLabel={`Head ${compassWord(bearing)}`}>
        <Icon name="arrowUp" size={24} color={colors.onGold} />
      </View>
      <View style={styles.flex}>
        <AppText variant="heading">
          {formatDistance(meters)}
          <AppText variant="small">{`  ·  about ${walkMinutes(meters)} min walk`}</AppText>
        </AppText>
        <AppText variant="small">
          Head {compassWord(bearing)}
          {heading !== null ? `: it’s ${turnHint(bearing, heading)}` : ''}
        </AppText>
        {fix.accuracy && fix.accuracy > 40 ? (
          <AppText variant="small" color={colors.textMuted}>
            GPS is rough here (within {Math.round(fix.accuracy)} m)
          </AppText>
        ) : null}
      </View>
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
        Pin your faculty, exam halls, the library, your hostel and the admin offices. They stay on this phone, work offline, and you can share them with
        classmates.
      </AppText>
      <GoldButton label="Add campus location" icon="plus" onPress={() => onAdd()} />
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

function PlaceForm({
  draft,
  fix,
  access,
  onChange,
  onAllow,
  onPick,
  onSave,
}: {
  draft: PlaceDraft;
  fix: LiveFix | null;
  access: LocationAccess;
  onChange: (draft: PlaceDraft) => void;
  onAllow: () => void;
  onPick?: () => void;
  onSave: () => void;
}) {
  const styles = useStyles();
  const colors = useColors();
  const set = (patch: Partial<PlaceDraft>) => onChange({ ...draft, ...patch });
  const point = pointOf(draft, fix);
  const ready = !!draft.name.trim() && !!point;

  let whereText: string;
  if (draft.where === 'here') {
    whereText = fix
      ? `Where you are now: ${formatCoordinates(fix)}${fix.accuracy ? ` (within ${Math.round(fix.accuracy)} m)` : ''}. Stand at the entrance for the best pin.`
      : access === 'granted'
        ? 'Finding where you are…'
        : access === 'unavailable'
          ? 'Location isn’t available here. Pick the spot or type its coordinates.'
          : 'Allow location to pin where you are standing.';
  } else if (draft.where === 'typed') {
    whereText = point ? `That's ${formatCoordinates(point)}.` : 'Type the latitude, then the longitude, like 6.5158, 3.3896 (from any maps app).';
  } else {
    whereText = point ? `${draft.where === 'saved' ? 'Where it is now' : 'The spot you picked'}: ${formatCoordinates(point)}.` : 'Pick the spot on the map.';
  }

  return (
    <>
      <ScrollView style={styles.form} contentContainerStyle={styles.formContent} keyboardShouldPersistTaps="handled">
        {!draft.id ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
            {COMMON_PLACES.map((place) => (
              <Chip key={place.name} label={place.name} selected={draft.name === place.name} onPress={() => set({ name: place.name, category: place.category })} />
            ))}
          </ScrollView>
        ) : null}
        <TextField
          placeholder="Name, like Faculty of Science or LT 1"
          value={draft.name}
          onChangeText={(name) => set({ name })}
          maxLength={MAX_NAME}
          accessibilityLabel="Place name"
        />
        <AppText variant="caption">Kind of place</AppText>
        <View style={styles.wrap}>
          {CAMPUS_CATEGORIES.map((c) => (
            <Chip key={c.value} label={c.label} icon={c.icon} selected={draft.category === c.value} onPress={() => set({ category: c.value })} />
          ))}
        </View>
        <AppText variant="caption">Where is it?</AppText>
        <View style={styles.wrap}>
          {draft.id ? <Chip label="Leave it where it is" selected={draft.where === 'saved'} onPress={() => set({ where: 'saved' })} /> : null}
          {access !== 'unavailable' ? <Chip label="Where I am now" icon="myLocation" selected={draft.where === 'here'} onPress={() => set({ where: 'here' })} /> : null}
          {draft.where === 'picked' ? <Chip label="The spot I picked" icon="pin" selected onPress={() => {}} /> : null}
          <Chip label="Type coordinates" selected={draft.where === 'typed'} onPress={() => set({ where: 'typed' })} />
        </View>
        <AppText variant="small" color={point ? colors.text : colors.textMuted}>
          {whereText}
        </AppText>
        {draft.where === 'here' && !fix && (access === 'undetermined' || (access === 'blocked' && Platform.OS !== 'web')) ? (
          <GhostButton label={access === 'blocked' ? 'Open settings' : 'Allow location'} icon="myLocation" onPress={onAllow} />
        ) : null}
        {draft.where === 'typed' ? (
          <TextField
            placeholder="6.5158, 3.3896"
            value={draft.typed}
            onChangeText={(typed) => set({ typed })}
            keyboardType="numbers-and-punctuation"
            autoCorrect={false}
            accessibilityLabel="Coordinates: latitude, longitude"
          />
        ) : null}
        {onPick ? <GhostButton label={draft.where === 'picked' ? 'Pick again on the map' : 'Pick the spot on the map'} icon="map" onPress={onPick} /> : null}
        <TextField
          placeholder="Note: floor, landmark, opening hours (optional)"
          value={draft.note}
          onChangeText={(note) => set({ note })}
          maxLength={MAX_NOTE}
          multiline
          inputStyle={styles.noteInput}
          accessibilityLabel="Note"
        />
      </ScrollView>
      <GoldButton label={draft.id ? 'Save changes' : 'Save place'} icon="check" disabled={!ready} onPress={onSave} style={styles.save} />
    </>
  );
}

const useStyles = createStyles((c) => ({
  flex: { flex: 1 },
  center: { textAlign: 'center' },
  body: { flex: 1, gap: Spacing.sm, paddingTop: Spacing.xs },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  chipStrip: { flexGrow: 0 },
  chips: { gap: Spacing.sm },
  mapBox: { flex: 1, minHeight: 220, borderRadius: Radius.lg, overflow: 'hidden', borderWidth: 1, borderColor: c.border, backgroundColor: c.surface },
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
  mapButtonOn: { backgroundColor: c.goldFill, borderColor: c.goldFill },
  cross: { position: 'absolute', top: '50%', left: '50%', width: 48, height: 48, marginLeft: -24, marginTop: -24, alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' },
  crossH: { position: 'absolute', width: 48, height: 3, borderRadius: 2, backgroundColor: c.goldFill, boxShadow: '0 0 2px rgba(0,0,0,0.6)' },
  crossV: { position: 'absolute', width: 3, height: 48, borderRadius: 2, backgroundColor: c.goldFill, boxShadow: '0 0 2px rgba(0,0,0,0.6)' },
  crossDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: '#FFFFFF', borderWidth: 2, borderColor: c.goldFill },
  panelScroll: { flexGrow: 0 },
  panel: { gap: Spacing.sm, paddingBottom: Spacing.sm },
  notice: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, padding: Spacing.md, borderRadius: Radius.md, backgroundColor: c.goldSoft },
  prompt: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  card: { gap: Spacing.sm },
  placeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    padding: Spacing.md,
    borderRadius: Radius.md,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.border,
  },
  placeIcon: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  placeIconLarge: { width: 44, height: 44, borderRadius: 22 },
  guide: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  arrow: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: c.goldFill },
  form: { flexGrow: 0 },
  formContent: { gap: Spacing.md, paddingBottom: Spacing.sm },
  noteInput: { minHeight: 64, textAlignVertical: 'top' },
  save: { marginTop: Spacing.sm },
}));
