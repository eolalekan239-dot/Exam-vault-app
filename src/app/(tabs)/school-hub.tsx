import { BlurTargetView } from 'expo-blur';
import { router } from 'expo-router';
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type ComponentProps, type ComponentRef, type Ref } from 'react';
import { FlatList, Keyboard, Linking, ScrollView, StyleSheet, Switch, View, type TextInputInstance } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '@/components/icon';
import { AmbientRipples, Reveal } from '@/components/motion';
import { HubShortcuts } from '@/components/portal-browser/hub-shortcuts';
import { PressableScale } from '@/components/pressable-scale';
import { SchoolQuickActions, SchoolRow } from '@/components/school';
import { PhotoCreditButton, PhotoIcon, PhotoPill, PhotoShade, PhotoText, SchoolBadge, SchoolPhotoImage, useCardPhoto } from '@/components/school-photo';
import { useWorkspace } from '@/hooks/use-workspace';
import { portalPagesFor } from '@/services/roles';
import { AppHeader, Backdrop } from '@/components/screen';
import { AppText } from '@/components/text';
import { Card, Chip, PrimaryButton, IconBadge, ListRow, TextField } from '@/components/ui';
import { MaxContentWidth, Motion, Radius, Spacing, TAB_BAR_HEIGHT } from '@/constants/theme';
import {
  CATEGORY_COUNTS,
  CATEGORY_FILTERS,
  getInstitution,
  INSTITUTIONS,
  kindOf,
  placeOf,
  schoolForUrl,
  type CategoryFilter,
  type Institution,
  type InstitutionCategory,
} from '@/data/institutions';
import { useActiveSchool } from '@/hooks/use-active-school';
import { useStore } from '@/store/app-store';
import { haptic } from '@/utils/haptics';
import { hostOf, normalizeUrl, openPortal, parseLink } from '@/utils/portal';
import type { SavedLinks } from '@/utils/portalResolver';
import { searchSchools } from '@/utils/schoolSearch';
import { supportMailto } from '@/utils/support';
import { BROWSER_HOME, SHOW_PARTNER_WEBSITE, Website } from '@/utils/website';
import { createStyles, SchemeProvider, useColors, useTokens } from '@/theme';
import { moduleAccent, softShadow, space } from '@/theme/tokens';

/** What the directory list shows, top to bottom. The search box is the first item and sticks to the top. */
type Item =
  | { kind: 'search' }
  | { kind: 'address'; url: string }
  | { kind: 'school'; school: Institution }
  | { kind: 'empty'; query: string }
  | { kind: 'web'; query: string };

const SEARCH_ITEM: Item = { kind: 'search' };
/** The header above the list is child 0 of the scroll view, so the search box is child 1. */
const STICKY = [1];

const keyOf = (item: Item) => (item.kind === 'school' ? `school:${item.school.id}` : item.kind);

const CATEGORY_PLURAL: Record<InstitutionCategory, string> = {
  University: 'universities',
  Polytechnic: 'polytechnics',
  'College of Education': 'colleges of education',
};

function countByCategory(schools: Institution[]) {
  const counts: Record<InstitutionCategory, number> = { University: 0, Polytechnic: 0, 'College of Education': 0 };
  for (const school of schools) counts[school.category] += 1;
  return counts;
}

/** Schools matching the search. A typed web address finds the school it belongs to. */
function findSchools(search: string, address: string | undefined) {
  const found = searchSchools(search);
  const owner = address ? schoolForUrl(address) : undefined;
  return owner && !found.includes(owner) ? [owner, ...found] : found;
}

function buildItems(search: string, address: string | undefined, category: CategoryFilter, matches: Institution[]): Item[] {
  const text = search.trim();
  const items: Item[] = [SEARCH_ITEM];
  const shown = category === 'all' ? matches : matches.filter((school) => school.category === category);
  // A typed web address can be opened directly.
  if (address) items.push({ kind: 'address', url: address });
  for (const school of shown) items.push({ kind: 'school', school });
  if (text && !address) {
    if (!shown.length) items.push({ kind: 'empty', query: text });
    items.push({ kind: 'web', query: text });
  }
  return items;
}

/**
 * School Hub: the student's own school one tap from each portal page, and a searchable
 * directory of every Nigerian university, polytechnic and college of education.
 * The directory is a virtualized list, so hundreds of schools scroll smoothly.
 */
export default function SchoolHubScreen() {
  const styles = useStyles();
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { data, dispatch } = useStore();
  const school = getInstitution(data.profile.schoolId);
  const active = useActiveSchool();
  const list = useRef<FlatList<Item>>(null);
  const input = useRef<TextInputInstance>(null);
  const offset = useRef(0);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<CategoryFilter>('all');
  const [headerHeight, setHeaderHeight] = useState(0);
  const [viewport, setViewport] = useState(0);
  /** Shown once the student has scrolled well into the directory. */
  const [showTop, setShowTop] = useState(false);
  // Typing stays instant on slow phones: the results catch up a moment later.
  const search = useDeferredValue(query);
  // After "Set as my school", the search clears and the list goes back to the top, to the new
  // school's card, once the full directory is back in the list.
  const [shownSchool, setShownSchool] = useState(school?.id);
  const backToTop = useRef(false);
  if (shownSchool !== school?.id) {
    setShownSchool(school?.id);
    setQuery('');
  }
  useEffect(() => {
    backToTop.current = true;
  }, [school?.id]);
  useEffect(() => {
    if (!backToTop.current || search) return;
    backToTop.current = false;
    const frame = requestAnimationFrame(() => list.current?.scrollToOffset({ offset: 0, animated: true }));
    return () => cancelAnimationFrame(frame);
  }, [search, school?.id]);

  const address = parseLink(search) || undefined;
  const matches = useMemo(() => findSchools(search, address), [search, address]);
  const counts = useMemo(() => countByCategory(matches), [matches]);
  const items = useMemo(() => buildItems(search, address, category, matches), [search, address, category, matches]);
  const extra = useMemo(() => ({ query, category, counts, mine: school?.id }), [query, category, counts, school?.id]);

  /** New results start at the top of the list, just under the search box. */
  const showTopOfResults = () => {
    if (offset.current > headerHeight + 1) list.current?.scrollToOffset({ offset: headerHeight, animated: false });
  };
  const changeQuery = (text: string) => {
    setQuery(text);
    showTopOfResults();
  };
  const pickCategory = (value: CategoryFilter) => {
    setCategory(value);
    showTopOfResults();
  };
  /** Moves the search box to the top so the results have the whole screen. */
  const raiseSearch = () => {
    if (offset.current < headerHeight - 1) list.current?.scrollToOffset({ offset: headerHeight, animated: true });
  };
  const findSchool = () => {
    list.current?.scrollToOffset({ offset: headerHeight, animated: true });
    input.current?.focus();
  };
  const submit = () => {
    const address = parseLink(query);
    if (address) openPortal(address);
    else Keyboard.dismiss();
  };
  const openSchool = useCallback((picked: Institution) => {
    // The sheet opens without the keyboard over it.
    Keyboard.dismiss();
    router.push({ pathname: '/school/[id]', params: { id: picked.id } });
  }, []);
  const reportLink = () =>
    Linking.openURL(supportMailto('School Hub link', `School: ${school ? `${school.name} (${school.acronym})` : ''}\nWhich button or link: \nThe right link: \n`)).catch(() => {});

  const renderItem = ({ item }: { item: Item }) => {
    switch (item.kind) {
      case 'search':
        return (
          <SearchBar
            inputRef={input}
            query={query}
            onChangeQuery={changeQuery}
            onFocus={raiseSearch}
            onSubmit={submit}
            category={category}
            onCategory={pickCategory}
            total={matches.length}
            counts={counts}
          />
        );
      case 'school':
        return (
          <View style={styles.cell}>
            <SchoolRow school={item.school} mine={item.school.id === school?.id} onPress={openSchool} />
          </View>
        );
      case 'address':
        return (
          <View style={styles.cell}>
            <ListRow accent={moduleAccent.directory} icon="globe" title={`Open ${hostOf(item.url)}`} subtitle="In SchoolVault's browser" onPress={() => openPortal(item.url)} />
          </View>
        );
      case 'empty':
        return (
          <View style={[styles.cell, styles.empty]}>
            <AppText variant="bodyStrong">
              No {category === 'all' ? 'schools' : CATEGORY_PLURAL[category]} match “{item.query}”
            </AppText>
            <AppText variant="small">
              {category !== 'all' && matches.length
                ? `${matches.length} other ${matches.length === 1 ? 'school matches' : 'schools match'}: tap All to see ${matches.length === 1 ? 'it' : 'them'}.`
                : 'Try the acronym (like UNILAG or YABATECH), a former name, the town or the state.'}
            </AppText>
          </View>
        );
      case 'web':
        return (
          <View style={styles.cell}>
            <ListRow
              accent={moduleAccent.directory}
              icon="search"
              title={`Search the web for “${item.query}”`}
              subtitle="Opens in SchoolVault's browser"
              onPress={() => openPortal(normalizeUrl(item.query) ?? BROWSER_HOME)}
            />
          </View>
        );
    }
  };

  const header = (
    <View style={styles.header} onLayout={(e) => setHeaderHeight(Math.round(e.nativeEvent.layout.height))}>
      <Reveal style={styles.title}>
        <AppText variant="display">School Hub</AppText>
        <AppText variant="small">Your school&apos;s portal, course registration, results and news, one tap each.</AppText>
      </Reveal>
      <Reveal index={1}>
        {school ? <MySchoolCard school={school} saved={data.portalLinks} onChange={findSchool} /> : <PickSchoolCard onFind={findSchool} />}
      </Reveal>
      <Reveal index={2} style={styles.stack}>
        {active ? (
          <ListRow
            accent={moduleAccent.directory}
            icon="map"
            title={`${active.acronym || active.name} campus map`}
            subtitle="Faculties, exam halls, library and hostels, with walking directions"
            onPress={() => router.push('/campus')}
          />
        ) : null}
        {SHOW_PARTNER_WEBSITE ? (
          <ListRow
            accent={moduleAccent.directory}
            icon="vault"
            title="SchoolVault website"
            subtitle="Browse papers, redeem or buy codes, and My access"
            onPress={() => openPortal(Website.browse, 'SchoolVault')}
          />
        ) : null}
        <DataSaverRow value={data.dataSaver} onChange={(value) => dispatch({ type: 'dataSaver', value })} />
        <HubShortcuts />
      </Reveal>
      <Reveal index={3} style={styles.directoryTitle}>
        <AppText variant="heading">All schools</AppText>
        <AppText variant="small">
          {INSTITUTIONS.length} schools: {CATEGORY_COUNTS.University} universities, {CATEGORY_COUNTS.Polytechnic} polytechnics and{' '}
          {CATEGORY_COUNTS['College of Education']} colleges of education.
        </AppText>
      </Reveal>
    </View>
  );

  const footer = (
    <View style={styles.footer}>
      <ListRow accent={moduleAccent.directory} icon="mail" title="Fix a link" subtitle="Report a wrong link or a missing school" onPress={reportLink} />
      <AppText variant="small" style={styles.sources}>
        Universities come from the NUC list. Polytechnics and colleges of education come from public lists, so a few may be missing:
        tell us and we&apos;ll add them.
      </AppText>
    </View>
  );

  return (
    <Backdrop>
      <View style={[styles.flex, { paddingTop: insets.top }]}>
        <AppHeader />
        <FlatList
          ref={list}
          data={items}
          extraData={extra}
          keyExtractor={keyOf}
          renderItem={renderItem}
          ListHeaderComponent={header}
          ListFooterComponent={footer}
          stickyHeaderIndices={STICKY}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          automaticallyAdjustKeyboardInsets
          showsVerticalScrollIndicator={false}
          onScroll={(e) => {
            offset.current = e.nativeEvent.contentOffset.y;
            const far = offset.current > headerHeight + Math.max(600, viewport);
            if (far !== showTop) setShowTop(far);
          }}
          scrollEventThrottle={32}
          onLayout={(e) => setViewport(Math.round(e.nativeEvent.layout.height))}
          // Tall enough that the search box can always scroll to the top, however few results there are.
          contentContainerStyle={[
            styles.content,
            { paddingBottom: TAB_BAR_HEIGHT + Spacing.xl + insets.bottom, minHeight: headerHeight + viewport },
          ]}
          initialNumToRender={14}
          maxToRenderPerBatch={16}
          windowSize={9}
        />
        {showTop ? (
          <Animated.View
            entering={FadeIn.duration(Motion.base)}
            exiting={FadeOut.duration(Motion.fast)}
            style={[styles.topWrap, { bottom: TAB_BAR_HEIGHT + Math.max(insets.bottom, 8) + Spacing.lg }]}>
            <PressableScale
              scaleTo={0.9}
              onPress={() => {
                haptic.tap();
                list.current?.scrollToOffset({ offset: 0, animated: true });
              }}
              accessibilityLabel="Scroll to top"
              style={styles.topButton}>
              <Icon name="arrowUp" size={22} color={colors.onAccent} />
            </PressableScale>
          </Animated.View>
        ) : null}
      </View>
    </Backdrop>
  );
}

function SearchBar({
  inputRef,
  query,
  onChangeQuery,
  onFocus,
  onSubmit,
  category,
  onCategory,
  total,
  counts,
}: {
  inputRef: Ref<TextInputInstance>;
  query: string;
  onChangeQuery: (text: string) => void;
  onFocus: () => void;
  onSubmit: () => void;
  category: CategoryFilter;
  onCategory: (value: CategoryFilter) => void;
  total: number;
  counts: Record<InstitutionCategory, number>;
}) {
  const styles = useStyles();
  const colors = useColors();
  return (
    <View style={styles.searchBar}>
      <TextField
        ref={inputRef}
        icon="search"
        placeholder="Search schools, or type a web address"
        value={query}
        onChangeText={onChangeQuery}
        onFocus={onFocus}
        onSubmitEditing={onSubmit}
        returnKeyType="search"
        autoCapitalize="none"
        autoCorrect={false}
        accessibilityLabel="Search schools by name, acronym, town or state, or type a web address"
        right={
          query ? (
            <PressableScale onPress={() => onChangeQuery('')} hitSlop={12} accessibilityLabel="Clear search" style={styles.clear}>
              <Icon name="close" size={14} color={colors.textSecondary} />
            </PressableScale>
          ) : null
        }
      />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.chips}>
        {CATEGORY_FILTERS.map((filter) => (
          <Chip
            accent={moduleAccent.directory}
            key={filter.value}
            label={filter.label}
            count={filter.value === 'all' ? total : counts[filter.value]}
            selected={category === filter.value}
            onPress={() => onCategory(filter.value)}
          />
        ))}
      </ScrollView>
    </View>
  );
}

/**
 * The school's card: its photo on top, bright and untouched (no wash or gradient), then its name,
 * place, "Change" and the portal buttons below it. With no approved photo, Data saver on, or a
 * photo under 1200 px wide, the school's badge sits beside its name instead: never an empty box.
 */
function MySchoolCard(props: { school: Institution; saved: SavedLinks; onChange: () => void }) {
  return (
    // The navy card keeps white words in light mode too; on a photo they are white with a shadow.
    <SchemeProvider scheme="dark">
      <MySchoolCardBody {...props} />
    </SchemeProvider>
  );
}

function MySchoolCardBody({ school, saved, onChange }: { school: Institution; saved: SavedLinks; onChange: () => void }) {
  const { accents } = useTokens();
  const DIRECTORY = accents[moduleAccent.directory];
  const { workspace } = useWorkspace();
  const portalPages = portalPagesFor(workspace);
  const colors = useColors();
  const styles = useStyles();
  const { photo, stored, onFail } = useCardPhoto(school);
  const onPhoto = !!photo;
  const photoLayer = useRef<ComponentRef<typeof View> | null>(null);
  const suggest = () => router.push({ pathname: '/school-photo/suggest', params: { school: school.id } });
  return (
    <Card gradient accent={moduleAccent.directory} style={[styles.schoolCard, photo ? styles.schoolCardPhoto : null]}>
      {/* The photo stays bright: only a light shade down its left third, behind the words. */}
      {photo ? (
        // Wrapped so the frosted buttons can blur it on Android too.
        <BlurTargetView ref={photoLayer} style={StyleSheet.absoluteFill}>
          <SchoolPhotoImage photo={photo} onFail={onFail} />
          <PhotoShade side="left" />
        </BlurTargetView>
      ) : (
        <AmbientRipples size={220} />
      )}
      <View style={styles.schoolHead}>
        {/* The location sits in the text column, so the badge beside it leaves no gap. */}
        <View style={styles.headText}>
          <PressableScale
            onPress={() => router.push({ pathname: '/school/[id]', params: { id: school.id } })}
            accessibilityLabel={`${school.name}: where each button goes`}>
            <CardText onPhoto={onPhoto} variant="caption">
              {kindOf(school)}
            </CardText>
            <CardText onPhoto={onPhoto} variant="title">
              {school.acronym}
            </CardText>
            <CardText onPhoto={onPhoto} variant="small">
              {school.name}
            </CardText>
          </PressableScale>
          <View style={styles.schoolMeta}>
            {photo ? <PhotoIcon name="location" size={14} /> : <Icon name="location" size={14} color={colors.textSecondary} />}
            <CardText onPhoto={onPhoto} variant="small" style={styles.shrink}>
              {placeOf(school)}
              {school.baseDomain ? ` · ${school.baseDomain}` : ''}
            </CardText>
          </View>
        </View>
        <View style={styles.headSide}>
          {photo ? (
            <PhotoPill label="Change" onPress={onChange} accessibilityLabel="Change school" />
          ) : (
            <PressableScale onPress={onChange} accessibilityLabel="Change school" hitSlop={10} style={styles.change}>
              <AppText variant="smallStrong" color={DIRECTORY.fg}>
                Change
              </AppText>
            </PressableScale>
          )}
          {/* No approved photo yet (or Data saver is on): the school's badge, never an empty box. */}
          {photo ? null : <SchoolBadge school={school} size={64} onPress={stored ? undefined : suggest} />}
        </View>
      </View>
      <SchoolQuickActions school={school} saved={saved} actions={portalPages} onPhoto={onPhoto} blurTarget={photo ? photoLayer : undefined} />
      {photo ? <PhotoCreditButton photo={photo} school={school} style={styles.hubCredit} /> : null}
    </Card>
  );
}

/** The card's words: white with a soft shadow on the photo; the navy card's own colours without one. */
function CardText({ onPhoto, ...rest }: ComponentProps<typeof AppText> & { onPhoto: boolean }) {
  return onPhoto ? <PhotoText {...rest} /> : <AppText {...rest} />;
}

function PickSchoolCard({ onFind }: { onFind: () => void }) {
  const styles = useStyles();
  return (
    <Card style={styles.pick}>
      <IconBadge name="school" size={44} />
      <AppText variant="heading">Find your school</AppText>
      <AppText variant="small">
        Search for it below and tap it. Its portal, course registration, results and news then open right here, one tap each.
      </AppText>
      <PrimaryButton label="Find my school" icon="search" onPress={onFind} />
    </Card>
  );
}

function DataSaverRow({ value, onChange }: { value: boolean; onChange: (value: boolean) => void }) {
  const { color } = useTokens();
  const colors = useColors();
  const styles = useStyles();
  return (
    <View style={styles.saverRow}>
      <IconBadge name="dataSaver" size={36} />
      <View style={styles.flex}>
        <AppText variant="bodyStrong">Data saver</AppText>
        <AppText variant="small">Hide pictures and videos on school sites.</AppText>
      </View>
      <Switch
        value={value}
        onValueChange={(next) => {
          haptic.select();
          onChange(next);
        }}
        trackColor={{ true: colors.accentFill, false: colors.surfaceRaised }}
        thumbColor={color.white}
        accessibilityLabel="Data saver"
      />
    </View>
  );
}

const useStyles = createStyles((c, scheme) => ({
  flex: { flex: 1 },
  shrink: { flexShrink: 1 },
  content: { width: '100%', maxWidth: MaxContentWidth, alignSelf: 'center' },
  header: { gap: Spacing.lg, paddingHorizontal: Spacing.lg, paddingTop: Spacing.sm, paddingBottom: Spacing.sm },
  title: { gap: space.xs },
  stack: { gap: Spacing.sm },
  directoryTitle: { gap: space.xxs, marginTop: Spacing.xs },
  schoolCard: { gap: Spacing.md },
  schoolHead: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.md },
  headText: { flex: 1, gap: Spacing.md },
  change: { paddingVertical: space.xxs },
  headSide: { alignItems: 'flex-end', gap: space.sm },
  // Room under the buttons for the (i), so it never sits on them.
  // Room under the buttons for the photo credit, so it never sits on a button.
  schoolCardPhoto: { paddingBottom: space.xxxl },
  hubCredit: { position: 'absolute', right: space.sm, bottom: space.sm },
  schoolMeta: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginTop: -Spacing.xs },
  pick: { gap: Spacing.sm, alignItems: 'flex-start' },
  saverRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    padding: Spacing.md,
    backgroundColor: c.surface,
    borderRadius: Radius.lg,
    ...softShadow(scheme),
  },
  searchBar: {
    gap: Spacing.sm,
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.sm,
    paddingBottom: Spacing.md,
    marginBottom: Spacing.sm,
    backgroundColor: c.background,
    borderBottomWidth: 1,
    borderBottomColor: c.border,
  },
  clear: {
    width: 24,
    height: 24,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.surfaceRaised,
  },
  chips: { gap: Spacing.sm },
  cell: { paddingHorizontal: Spacing.lg, paddingBottom: Spacing.sm },
  empty: { gap: space.xs, paddingVertical: Spacing.md },
  footer: { gap: Spacing.md, paddingHorizontal: Spacing.lg, paddingTop: Spacing.md },
  sources: { textAlign: 'center', paddingHorizontal: Spacing.md },
  topWrap: { position: 'absolute', right: Spacing.lg },
  topButton: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.accentFill,
  },
}));
