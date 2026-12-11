import type { ReactNode, Ref } from 'react';
import { ScrollView, StyleSheet, View, type StyleProp, type TextInputInstance, type ViewStyle } from 'react-native';

import { Icon } from '@/components/icon';
import { AppText } from '@/components/text';
import type { CampusDataState } from '@/services/campusData';
import { accents, alpha, color, moduleAccent, radius, space } from '@/theme/tokens';
import { Chip } from '@/ui/chip';
import { ThinkingIndicator } from '@/ui/glow-mark';
import { PressableScale } from '@/ui/pressable-scale';
import { SearchBar } from '@/ui/search-bar';
import { categoryInfo } from '@/utils/campus';
import { OSM_ATTRIBUTION, OSM_COPYRIGHT_URL, type Destination, type SearchResult } from '@/utils/campus-places';
import { formatDistance } from '@/utils/geo';
import { openPortal } from '@/utils/portal';

/** The campus map and places are green. */
const MAP = accents[moduleAccent.map];

/** The search box floating at the top of the campus map, with a button before it (back or exit). */
export function CampusSearchBar({
  ref,
  value,
  placeholder,
  onChangeText,
  onFocus,
  onBlur,
  onSubmit,
  leading,
  style,
}: {
  ref?: Ref<TextInputInstance>;
  value: string;
  placeholder: string;
  onChangeText(text: string): void;
  onFocus(): void;
  onBlur(): void;
  /** The keyboard's search key: go to the best match. */
  onSubmit(): void;
  leading?: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <SearchBar
      ref={ref}
      variant="floating"
      value={value}
      placeholder={placeholder}
      onChangeText={onChangeText}
      onFocus={onFocus}
      onBlur={onBlur}
      onSubmitEditing={onSubmit}
      maxLength={80}
      accessibilityLabel="Search campus places"
      leading={leading}
      style={style}
    />
  );
}

/** One place in a list: what it is, and how far away (in a straight line) when the phone knows. */
export function DestinationRow({ destination, meters, onPress, flat }: { destination: Destination; meters: number | null; onPress(): void; flat?: boolean }) {
  const info = categoryInfo(destination.category);
  const about = destination.saved ? `Your place · ${destination.note || info.one}` : destination.kind;
  return (
    <PressableScale
      highlight
      onPress={onPress}
      accessibilityLabel={`${destination.name}, ${destination.saved ? 'your place, ' : ''}${destination.kind}${meters !== null ? `, ${formatDistance(meters)} away` : ''}`}
      style={[styles.row, !flat && styles.rowCard]}>
      <View style={[styles.icon, { backgroundColor: alpha(info.color, 0.18) }]}>
        <Icon name={info.icon} size={18} color={info.color} />
      </View>
      <View style={styles.flex}>
        <AppText variant="label" numberOfLines={1}>
          {destination.name}
        </AppText>
        <AppText variant="caption" color={color.textMuted} numberOfLines={1}>
          {about}
        </AppText>
      </View>
      {meters !== null ? (
        <AppText variant="label" color={MAP.fg} tabular>
          {formatDistance(meters)}
        </AppText>
      ) : null}
      <Icon name="directions" size={18} color={MAP.fg} />
    </PressableScale>
  );
}

/**
 * The search results, shown over the map while the student types: every matching building,
 * hall, hostel or office from the campus map data, and their own places.
 */
export function SearchResults({
  query,
  results,
  mine,
  data,
  loadHereLabel,
  maxHeight,
  onPick,
  onAdd,
  onRetry,
  onLoadHere,
  style,
}: {
  query: string;
  results: SearchResult[];
  /** The student's own places, nearest first, shown before they type. */
  mine: SearchResult[];
  data: CampusDataState;
  loadHereLabel: string;
  maxHeight: number;
  onPick(destination: Destination): void;
  onAdd(name: string): void;
  onRetry(): void;
  onLoadHere(): void;
  style?: StyleProp<ViewStyle>;
}) {
  const typed = query.trim();
  const shown = typed ? results : mine;
  const fromMap = shown.some((r) => !r.destination.saved);
  return (
    <View style={[styles.results, { maxHeight }, style]}>
      <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={styles.resultsContent} showsVerticalScrollIndicator={false}>
        {!typed ? (
          <AppText variant="caption" color={color.textMuted} style={styles.hint}>
            Search buildings, faculties, departments, exam and ICT halls, libraries, hostels and offices.
          </AppText>
        ) : null}
        {!typed && mine.length ? (
          <AppText variant="label" color={color.textMuted} style={styles.hint}>
            Your places
          </AppText>
        ) : null}
        {shown.map((result) => (
          <DestinationRow key={result.destination.id} destination={result.destination} meters={result.meters} onPress={() => onPick(result.destination)} flat />
        ))}
        {typed && !results.length ? (
          <View style={styles.none}>
            <AppText variant="caption" color={color.textMuted}>
              Nothing on your campus map matches “{typed}”.
            </AppText>
            <View style={styles.wrap}>
              <Chip accent={moduleAccent.map} label={`Add “${typed.length > 24 ? `${typed.slice(0, 24)}…` : typed}” as a place`} icon="plus" onPress={() => onAdd(typed)} />
            </View>
          </View>
        ) : null}
        {data.status !== 'ready' || (typed && !results.length) ? (
          <View style={styles.pad}>
            <CampusDataRow state={data} loadHereLabel={loadHereLabel} onRetry={onRetry} onLoadHere={onLoadHere} />
          </View>
        ) : null}
        {fromMap ? <OsmCredit /> : null}
      </ScrollView>
    </View>
  );
}

/** Where the campus places come from, and whether they're loading, saved or failed to load. */
export function CampusDataRow({
  state,
  loadHereLabel,
  onRetry,
  onLoadHere,
}: {
  state: CampusDataState;
  /** "Load around me" or "Load around the map's middle". */
  loadHereLabel: string;
  onRetry(): void;
  onLoadHere(): void;
}) {
  if (state.status === 'loading') {
    return (
      <View style={styles.status}>
        <ThinkingIndicator size={22} showLabel={false} label="Loading the campus" style={styles.loading} />
        <AppText variant="caption" color={color.textMuted} style={styles.flex}>
          Loading the campus’s buildings and walkways from OpenStreetMap…
        </AppText>
      </View>
    );
  }
  if (state.status === 'failed') {
    return (
      <View style={styles.status}>
        <Icon name="info" size={18} color={color.danger} />
        <AppText variant="caption" color={color.textMuted} style={styles.flex}>
          {state.problem}
          {state.data ? ' The places saved earlier still work.' : ''}
        </AppText>
        <Chip accent={moduleAccent.map} label="Try again" icon="retry" onPress={onRetry} />
      </View>
    );
  }
  if (state.status === 'idle') {
    return (
      <View style={styles.statusColumn}>
        <View style={styles.status}>
          <Icon name="map" size={18} color={MAP.fg} />
          <AppText variant="caption" color={color.textMuted} style={styles.flex}>
            Load your campus’s buildings, halls and walkways from OpenStreetMap, so search and directions cover the whole campus.
          </AppText>
        </View>
        <View style={styles.wrap}>
          <Chip accent={moduleAccent.map} label={loadHereLabel} icon="download" onPress={onLoadHere} />
        </View>
      </View>
    );
  }
  const { data } = state;
  const walkways = data.network.ways.length > 0;
  const count = data.places.length;
  return (
    <View style={styles.statusColumn}>
      <View style={styles.status}>
        <Icon name="map" size={18} color={MAP.fg} />
        <AppText variant="caption" color={color.textMuted} style={styles.flex}>
          {count
            ? `${count} campus ${count === 1 ? 'place' : 'places'}${walkways ? ' and walkways' : ''} saved on your phone, ${new Date(data.fetchedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}.`
            : 'OpenStreetMap has no named places around here yet. Add your own, or move the map to your campus and load again.'}
          {count > 0 && !walkways ? ' No walkways are mapped here, so directions are straight lines.' : ''}
        </AppText>
      </View>
      <View style={styles.wrap}>
        <Chip accent={moduleAccent.map} label={state.stale ? 'Update' : 'Refresh'} icon="refresh" onPress={onRetry} />
        <Chip accent={moduleAccent.map} label={loadHereLabel} icon="download" onPress={onLoadHere} />
      </View>
    </View>
  );
}

/** OpenStreetMap's credit, required wherever its data shows. */
export function OsmCredit() {
  return (
    <PressableScale onPress={() => openPortal(OSM_COPYRIGHT_URL, 'OpenStreetMap')} accessibilityLabel={`Map data ${OSM_ATTRIBUTION}. Opens the copyright page.`} style={styles.credit}>
      <AppText variant="caption" color={color.textFaint}>
        Map data {OSM_ATTRIBUTION}
      </AppText>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.sm, paddingHorizontal: space.md, borderRadius: radius.input },
  rowCard: { padding: space.md, backgroundColor: color.card, borderWidth: StyleSheet.hairlineWidth, borderColor: color.border },
  icon: { width: 36, height: 36, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center' },
  results: {
    backgroundColor: color.surface,
    borderRadius: radius.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: color.borderStrong,
    overflow: 'hidden',
  },
  resultsContent: { paddingVertical: space.sm, gap: space.xxs },
  hint: { paddingHorizontal: space.md, paddingVertical: space.xs },
  none: { gap: space.sm, paddingHorizontal: space.md, paddingVertical: space.sm },
  status: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  loading: { paddingVertical: 0 },
  statusColumn: { gap: space.sm },
  pad: { paddingHorizontal: space.md, paddingVertical: space.sm },
  credit: { paddingHorizontal: space.md, paddingVertical: space.xs, alignSelf: 'flex-start' },
});
