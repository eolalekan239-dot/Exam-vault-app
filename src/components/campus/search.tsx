import type { Ref } from 'react';
import { ActivityIndicator, ScrollView, View, type StyleProp, type TextInputInstance, type ViewStyle } from 'react-native';

import { Icon } from '@/components/icon';
import { PressableScale } from '@/components/pressable-scale';
import { AppText } from '@/components/text';
import { Chip, TextField } from '@/components/ui';
import { Radius, Spacing } from '@/constants/theme';
import type { CampusDataState } from '@/services/campusData';
import { createStyles, useColors } from '@/theme';
import { categoryInfo } from '@/utils/campus';
import { OSM_ATTRIBUTION, OSM_COPYRIGHT_URL, type Destination, type SearchResult } from '@/utils/campus-places';
import { formatDistance } from '@/utils/geo';
import { openPortal } from '@/utils/portal';

/** The search box at the top of the campus map. */
export function CampusSearchBar({
  ref,
  value,
  placeholder,
  onChangeText,
  onFocus,
  onBlur,
  onSubmit,
  onClear,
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
  onClear(): void;
  style?: StyleProp<ViewStyle>;
}) {
  const styles = useStyles();
  const colors = useColors();
  return (
    <TextField
      ref={ref}
      icon="search"
      placeholder={placeholder}
      value={value}
      onChangeText={onChangeText}
      onFocus={onFocus}
      onBlur={onBlur}
      onSubmitEditing={onSubmit}
      returnKeyType="search"
      autoCorrect={false}
      maxLength={80}
      accessibilityLabel="Search campus places"
      style={style}
      right={
        value ? (
          <PressableScale scaleTo={0.85} hitSlop={10} onPress={onClear} accessibilityLabel="Clear search" style={styles.clear}>
            <Icon name="close" size={16} color={colors.textMuted} />
          </PressableScale>
        ) : null
      }
    />
  );
}

/** One place in a list: what it is, and how far away (in a straight line) when the phone knows. */
export function DestinationRow({ destination, meters, onPress, flat }: { destination: Destination; meters: number | null; onPress(): void; flat?: boolean }) {
  const styles = useStyles();
  const colors = useColors();
  const info = categoryInfo(destination.category);
  const about = destination.saved ? `Your place · ${destination.note || info.one}` : destination.kind;
  return (
    <PressableScale
      highlight
      onPress={onPress}
      accessibilityLabel={`${destination.name}, ${destination.saved ? 'your place, ' : ''}${destination.kind}${meters !== null ? `, ${formatDistance(meters)} away` : ''}`}
      style={[styles.row, !flat && styles.rowCard]}>
      <View style={[styles.icon, { backgroundColor: info.color }]}>
        <Icon name={info.icon} size={16} color="#FFFFFF" />
      </View>
      <View style={styles.flex}>
        <AppText variant="bodyStrong" numberOfLines={1}>
          {destination.name}
        </AppText>
        <AppText variant="small" numberOfLines={1}>
          {about}
        </AppText>
      </View>
      {meters !== null ? (
        <AppText variant="smallStrong" color={colors.accent}>
          {formatDistance(meters)}
        </AppText>
      ) : null}
      <Icon name="directions" size={18} color={colors.accent} />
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
  const styles = useStyles();
  const colors = useColors();
  const typed = query.trim();
  const shown = typed ? results : mine;
  const fromMap = shown.some((r) => !r.destination.saved);
  return (
    <View style={[styles.results, { maxHeight }, style]}>
      <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={styles.resultsContent} showsVerticalScrollIndicator={false}>
        {!typed ? (
          <AppText variant="small" color={colors.textMuted} style={styles.hint}>
            Search buildings, faculties, departments, exam and ICT halls, libraries, hostels and offices.
          </AppText>
        ) : null}
        {!typed && mine.length ? (
          <AppText variant="caption" style={styles.hint}>
            Your places
          </AppText>
        ) : null}
        {shown.map((result) => (
          <DestinationRow key={result.destination.id} destination={result.destination} meters={result.meters} onPress={() => onPick(result.destination)} flat />
        ))}
        {typed && !results.length ? (
          <View style={styles.none}>
            <AppText variant="small">Nothing on your campus map matches “{typed}”.</AppText>
            <View style={styles.wrap}>
              <Chip label={`Add “${typed.length > 24 ? `${typed.slice(0, 24)}…` : typed}” as a place`} icon="plus" onPress={() => onAdd(typed)} />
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
  const styles = useStyles();
  const colors = useColors();
  if (state.status === 'loading') {
    return (
      <View style={styles.status}>
        <ActivityIndicator color={colors.accent} />
        <AppText variant="small" style={styles.flex}>
          Loading the campus’s buildings and walkways from OpenStreetMap…
        </AppText>
      </View>
    );
  }
  if (state.status === 'failed') {
    return (
      <View style={styles.status}>
        <Icon name="info" size={18} color={colors.danger} />
        <AppText variant="small" style={styles.flex}>
          {state.problem}
          {state.data ? ' The places saved earlier still work.' : ''}
        </AppText>
        <Chip label="Try again" icon="retry" onPress={onRetry} />
      </View>
    );
  }
  if (state.status === 'idle') {
    return (
      <View style={styles.statusColumn}>
        <View style={styles.status}>
          <Icon name="map" size={18} color={colors.accent} />
          <AppText variant="small" style={styles.flex}>
            Load your campus’s buildings, halls and walkways from OpenStreetMap, so search and directions cover the whole campus.
          </AppText>
        </View>
        <View style={styles.wrap}>
          <Chip label={loadHereLabel} icon="download" onPress={onLoadHere} />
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
        <Icon name="map" size={18} color={colors.accent} />
        <AppText variant="small" style={styles.flex}>
          {count
            ? `${count} campus ${count === 1 ? 'place' : 'places'}${walkways ? ' and walkways' : ''} saved on your phone, ${new Date(data.fetchedAt).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}.`
            : 'OpenStreetMap has no named places around here yet. Add your own, or move the map to your campus and load again.'}
          {count > 0 && !walkways ? ' No walkways are mapped here, so directions are straight lines.' : ''}
        </AppText>
      </View>
      <View style={styles.wrap}>
        <Chip label={state.stale ? 'Update' : 'Refresh'} icon="refresh" onPress={onRetry} />
        <Chip label={loadHereLabel} icon="download" onPress={onLoadHere} />
      </View>
    </View>
  );
}

/** OpenStreetMap's credit, required wherever its data shows. */
export function OsmCredit() {
  const styles = useStyles();
  const colors = useColors();
  return (
    <PressableScale onPress={() => openPortal(OSM_COPYRIGHT_URL, 'OpenStreetMap')} accessibilityLabel={`Map data ${OSM_ATTRIBUTION}. Opens the copyright page.`} style={styles.credit}>
      <AppText variant="small" color={colors.textMuted}>
        Map data {OSM_ATTRIBUTION}
      </AppText>
    </PressableScale>
  );
}

const useStyles = createStyles((c) => ({
  flex: { flex: 1 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  clear: { width: 28, height: 28, alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md, paddingVertical: Spacing.sm, paddingHorizontal: Spacing.md, borderRadius: Radius.md },
  rowCard: { padding: Spacing.md, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border },
  icon: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  results: {
    backgroundColor: c.surfaceRaised,
    borderRadius: Radius.lg,
    borderWidth: 1,
    borderColor: c.border,
    boxShadow: c.shadowRaised,
    overflow: 'hidden',
  },
  resultsContent: { paddingVertical: Spacing.sm, gap: 2 },
  hint: { paddingHorizontal: Spacing.md, paddingVertical: Spacing.xs },
  none: { gap: Spacing.sm, paddingHorizontal: Spacing.md, paddingVertical: Spacing.sm },
  status: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  statusColumn: { gap: Spacing.sm },
  pad: { paddingHorizontal: Spacing.md, paddingVertical: Spacing.sm },
  credit: { paddingHorizontal: Spacing.md, paddingVertical: Spacing.xs, alignSelf: 'flex-start' },
}));
