import type { ReactNode, Ref } from 'react';
import { ScrollView, View, type StyleProp, type TextInputInstance, type ViewStyle } from 'react-native';

import { Icon, type IconName } from '@/components/icon';
import { AppText } from '@/components/text';
import type { CampusAiSearch } from '@/hooks/use-campus-ai-search';
import type { CampusAiPick } from '@/services/campusAi';
import type { CampusDataState } from '@/services/campusData';
import type { CampusCategory } from '@/store/types';
import { createStyles, useTokens } from '@/theme';
import { alpha, moduleAccent, radius, softShadow, space } from '@/theme/tokens';
import { Chip } from '@/ui/chip';
import { CornerTint } from '@/ui/corner-tint';
import { ThinkingIndicator } from '@/ui/glow-mark';
import { PressableScale } from '@/ui/pressable-scale';
import { SearchBar } from '@/ui/search-bar';
import { categoryInfo } from '@/utils/campus';
import { OSM_ATTRIBUTION, OSM_COPYRIGHT_URL, type Destination, type SearchResult } from '@/utils/campus-places';
import { NAMED_MATCH } from '@/utils/campus-search';
import { formatDistance } from '@/utils/geo';
import { openPortal } from '@/utils/portal';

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
  onBlur?(): void;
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

/**
 * One place in a list: what it is, and how far away (in a straight line) when the phone knows.
 * `why`: how a search found it, or SchoolVault AI's reason (`ai`).
 */
export function DestinationRow({
  destination,
  meters,
  onPress,
  flat,
  why,
  ai,
}: {
  destination: Destination;
  meters: number | null;
  onPress(): void;
  flat?: boolean;
  why?: string;
  ai?: boolean;
}) {
  const { accents, color } = useTokens();
  const MAP = accents[moduleAccent.map];
  const AI = accents[moduleAccent.ai];
  const styles = useStyles();
  const info = categoryInfo(destination.category);
  const about = destination.saved
    ? `Your place · ${destination.note || info.one}`
    : destination.community
      ? `${destination.kind} · Campus map${destination.community.verified && !destination.community.needsReview ? ' · Verified' : ''}`
      : destination.kind;
  return (
    <PressableScale
      highlight
      onPress={onPress}
      accessibilityLabel={`${destination.name}, ${destination.saved ? 'your place, ' : ''}${destination.kind}${meters !== null ? `, ${formatDistance(meters)} away` : ''}${why ? `. ${ai ? 'SchoolVault AI: ' : ''}${why}` : ''}`}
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
        {why ? (
          <View style={styles.why}>
            {ai ? <Icon name="sparkles" size={12} color={AI.fg} /> : null}
            <AppText variant="caption" color={ai ? AI.fg : MAP.fg} numberOfLines={2} style={styles.flex}>
              {why}
            </AppText>
          </View>
        ) : null}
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

/** Descriptions to try, for students who don't know what a place is called. */
const EXAMPLES = ['Where can I eat?', 'Where can I print?', 'Quiet place to read', 'Where do I pay school fees?'];

/** SchoolVault AI in the search: what it found, and what the student can do about it. */
/** A place SchoolVault AI picked, and how far away it is when the student's position is known. */
export type AiPick = CampusAiPick & { meters: number | null };

export type SearchAi = {
  search: CampusAiSearch;
  /** Its picks of the kind shown, each with its distance. */
  picks: AiPick[];
  /** A service and key are set up. */
  ready: boolean;
  loaded: boolean;
  onAsk(): void;
  onSetUp(): void;
};

/**
 * The search, shown over the map. Before the student types: the places they look for most,
 * their own places, places suggested for them, and descriptions to try. While they type: every
 * matching place from the campus map data and their own, found by name, kind, related words,
 * short forms and near spellings, with SchoolVault AI's picks for what they described.
 */
export function SearchResults({
  query,
  results,
  mine,
  top,
  suggested,
  kinds,
  ai,
  data,
  loadHereLabel,
  maxHeight,
  onPick,
  onAdd,
  onExample,
  onBrowse,
  onRetry,
  onLoadHere,
  style,
}: {
  query: string;
  results: SearchResult[];
  /** The student's own places, nearest first, shown before they type. */
  mine: SearchResult[];
  /** The places they search for most at this school. */
  top: SearchResult[];
  /** Places for their workspace and department, each with why. */
  suggested: SearchResult[];
  /** Each kind of place on the map, and how many there are. */
  kinds: { value: CampusCategory; label: string; count: number }[];
  ai: SearchAi;
  data: CampusDataState;
  loadHereLabel: string;
  maxHeight: number;
  onPick(destination: Destination): void;
  onAdd(name: string): void;
  /** Search for a description, like "Where can I eat?". */
  onExample(text: string): void;
  /** Show every place of one kind on the map and in its list. */
  onBrowse(kind: CampusCategory): void;
  onRetry(): void;
  onLoadHere(): void;
  style?: StyleProp<ViewStyle>;
}) {
  const { color, accents, scheme } = useTokens();
  const styles = useStyles();
  const typed = query.trim();
  const picks = typed && ai.search.phase === 'done' ? ai.picks : [];
  const looking = typed && (ai.search.phase === 'thinking' || ai.search.phase === 'waiting');
  // SchoolVault AI's picks come first when nothing is named like the search; a place it picked
  // isn't listed twice.
  const picked = new Set(picks.map((p) => p.destination.id));
  const found = results.filter((r) => !picked.has(r.destination.id));
  const aiFirst = !results.some((r) => r.score >= NAMED_MATCH);
  const nothing = typed && !results.length && !picks.length && !looking;
  const fromMap = typed ? results.some((r) => !r.destination.saved) || picks.some((p) => !p.destination.saved) : [...top, ...mine, ...suggested].some((r) => !r.destination.saved);
  const row = (result: SearchResult) => (
    <DestinationRow key={result.destination.id} destination={result.destination} meters={result.meters} why={result.why} onPress={() => onPick(result.destination)} flat />
  );
  const aiSection = typed ? <AiSection query={typed} ai={ai} picks={picks} results={results} onPick={onPick} /> : null;
  return (
    <View style={[styles.results, { maxHeight }, style]}>
      {/* The same flat card as Home's AI card: a soft violet corner, no glow or shadow. */}
      <CornerTint color={accents[moduleAccent.ai].solid} opacity={scheme === 'dark' ? 0.18 : 0.1} />
      <ScrollView keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={styles.resultsContent} showsVerticalScrollIndicator={false}>
        {!typed ? (
          <>
            {top.length ? <SectionTitle icon="clock" label="Your top searches" /> : null}
            {top.map(row)}
            {mine.length ? <SectionTitle icon="pin" label="Your places" /> : null}
            {mine.map(row)}
            {suggested.length ? <SectionTitle icon="lightbulb" label="Suggested for you" /> : null}
            {suggested.map(row)}
            {kinds.length ? (
              <>
                <SectionTitle icon="grid" label={`Browse all ${kinds.reduce((sum, k) => sum + k.count, 0)} places`} />
                <View style={[styles.wrap, styles.pad]}>
                  {kinds.map((kind) => (
                    <Chip
                      key={kind.value}
                      accent={moduleAccent.map}
                      label={kind.label}
                      count={kind.count}
                      icon={categoryInfo(kind.value).icon}
                      onPress={() => onBrowse(kind.value)}
                    />
                  ))}
                </View>
              </>
            ) : null}
            <View style={styles.describe}>
              <View style={styles.why}>
                <Icon name="sparkles" size={14} color={color.textMuted} />
                <AppText variant="caption" color={color.textMuted} style={styles.flex}>
                  Don’t know the name? Describe the place, or search a building, faculty, hall, hostel or office.
                </AppText>
              </View>
              <View style={styles.wrap}>
                {EXAMPLES.map((example) => (
                  <Chip key={example} accent={moduleAccent.ai} label={example} onPress={() => onExample(example)} />
                ))}
              </View>
            </View>
          </>
        ) : null}
        {typed && aiFirst ? aiSection : null}
        {typed && found.length && (picks.length || !aiFirst) ? <SectionTitle icon="map" label={aiFirst ? 'Also on the map' : 'On the map'} /> : null}
        {typed ? found.map(row) : null}
        {typed && !aiFirst ? aiSection : null}
        {nothing ? (
          <View style={styles.none}>
            <AppText variant="caption" color={color.textMuted}>
              Nothing on your campus map matches “{typed}”.
            </AppText>
            <View style={styles.wrap}>
              <Chip accent={moduleAccent.map} label={`Add “${typed.length > 24 ? `${typed.slice(0, 24)}…` : typed}” as a place`} icon="plus" onPress={() => onAdd(typed)} />
            </View>
          </View>
        ) : null}
        {data.status !== 'ready' || nothing ? (
          <View style={styles.pad}>
            <CampusDataRow state={data} loadHereLabel={loadHereLabel} onRetry={onRetry} onLoadHere={onLoadHere} />
          </View>
        ) : null}
        {fromMap ? <OsmCredit /> : null}
      </ScrollView>
    </View>
  );
}

function SectionTitle({ icon, label, tint }: { icon: IconName; label: string; tint?: string }) {
  const { color } = useTokens();
  const styles = useStyles();
  return (
    <View style={styles.section}>
      <Icon name={icon} size={14} color={tint ?? color.textMuted} />
      <AppText variant="label" color={tint ?? color.textMuted}>
        {label}
      </AppText>
    </View>
  );
}

/** SchoolVault AI's part of the search: looking, its picks, nothing found, a problem, or the button to ask. */
function AiSection({ query, ai, picks, results, onPick }: { query: string; ai: SearchAi; picks: AiPick[]; results: SearchResult[]; onPick(destination: Destination): void }) {
  const { accents, color } = useTokens();
  const AI = accents[moduleAccent.ai];
  const styles = useStyles();
  const { search } = ai;
  if (!ai.loaded) return null;
  if (!ai.ready) {
    // Only worth saying when the map's own search came up short.
    if (results.some((r) => r.score >= NAMED_MATCH)) return null;
    return (
      <View style={[styles.aiBox, styles.aiOff]}>
        <View style={styles.why}>
          <Icon name="sparkles" size={14} color={AI.fg} />
          <AppText variant="caption" color={color.textMuted} style={styles.flex}>
            Turn on SchoolVault AI to find places from a description, like “where can I print”.
          </AppText>
        </View>
        <View style={styles.wrap}>
          <Chip accent={moduleAccent.ai} label="Set up SchoolVault AI" icon="sparkles" onPress={ai.onSetUp} />
        </View>
      </View>
    );
  }
  if (search.phase === 'thinking' || search.phase === 'waiting') {
    return (
      <View style={styles.aiBox}>
        <SectionTitle icon="sparkles" label="SchoolVault AI" tint={AI.fg} />
        <ThinkingIndicator size={22} label={`Looking for “${query.length > 32 ? `${query.slice(0, 32)}…` : query}”`} style={styles.loading} />
      </View>
    );
  }
  if (search.phase === 'done') {
    if (!picks.length) {
      return (
        <View style={styles.aiBox}>
          <SectionTitle icon="sparkles" label="SchoolVault AI" tint={AI.fg} />
          <AppText variant="caption" color={color.textMuted} style={styles.hint}>
            No place on this map fits “{query}”. It may not be mapped yet: add it, so you can find it next time.
          </AppText>
        </View>
      );
    }
    return (
      <>
        <SectionTitle icon="sparkles" label="SchoolVault AI picks" tint={AI.fg} />
        {picks.map((pick) => (
          <DestinationRow
            key={pick.destination.id}
            destination={pick.destination}
            meters={pick.meters}
            why={pick.why}
            ai
            onPress={() => onPick(pick.destination)}
            flat
          />
        ))}
      </>
    );
  }
  if (search.phase === 'failed') {
    return (
      <View style={styles.aiBox}>
        <SectionTitle icon="sparkles" label="SchoolVault AI" tint={AI.fg} />
        <AppText variant="caption" color={color.textMuted} style={styles.hint}>
          {search.failure.text}
        </AppText>
        <View style={styles.wrap}>
          <Chip accent={moduleAccent.ai} label="Try again" icon="retry" onPress={ai.onAsk} />
          {search.failure.fix ? <Chip accent={moduleAccent.ai} label="AI settings" icon="settings" onPress={ai.onSetUp} /> : null}
        </View>
      </View>
    );
  }
  return (
    <View style={styles.aiAsk}>
      <Chip accent={moduleAccent.ai} label="Ask SchoolVault AI" icon="sparkles" onPress={ai.onAsk} />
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
  const { accents, color } = useTokens();
  const MAP = accents[moduleAccent.map];
  const styles = useStyles();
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
          {count > 0 && !walkways ? ' OpenStreetMap has no walkways here: record the paths you walk in Map your campus to get directions.' : ''}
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
  const { color } = useTokens();
  const styles = useStyles();
  return (
    <PressableScale onPress={() => openPortal(OSM_COPYRIGHT_URL, 'OpenStreetMap')} accessibilityLabel={`Map data ${OSM_ATTRIBUTION}. Opens the copyright page.`} style={styles.credit}>
      <AppText variant="caption" color={color.textFaint}>
        Map data {OSM_ATTRIBUTION}
      </AppText>
    </PressableScale>
  );
}

const useStyles = createStyles((_c, scheme, { color }) => ({
  flex: { flex: 1 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.sm, paddingHorizontal: space.md, borderRadius: radius.input },
  // A place in the map's window: a soft fill on the white card, no outline.
  rowCard: { padding: space.md, backgroundColor: color.fill },
  icon: { width: 36, height: 36, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center' },
  results: {
    backgroundColor: color.card,
    borderRadius: radius.card,
    overflow: 'hidden',
    ...softShadow(scheme),
  },
  resultsContent: { paddingVertical: space.sm, gap: space.xxs },
  hint: { paddingHorizontal: space.md, paddingVertical: space.xs },
  why: { flexDirection: 'row', alignItems: 'center', gap: space.xxs, marginTop: 2 },
  section: { flexDirection: 'row', alignItems: 'center', gap: space.xs, paddingHorizontal: space.md, paddingTop: space.sm, paddingBottom: space.xxs },
  describe: { gap: space.sm, paddingHorizontal: space.md, paddingVertical: space.sm },
  aiBox: { gap: space.xs, paddingBottom: space.xs },
  aiOff: { gap: space.sm, paddingHorizontal: space.md, paddingTop: space.sm },
  aiAsk: { flexDirection: 'row', paddingHorizontal: space.md, paddingVertical: space.sm },
  none: { gap: space.sm, paddingHorizontal: space.md, paddingVertical: space.sm },
  status: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  loading: { paddingVertical: 0 },
  statusColumn: { gap: space.sm },
  pad: { paddingHorizontal: space.md, paddingVertical: space.sm },
  credit: { paddingHorizontal: space.md, paddingVertical: space.xs, alignSelf: 'flex-start' },
}));
