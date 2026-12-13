import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Icon } from '@/components/icon';
import { Reveal } from '@/components/motion';
import { Screen, StackHeader } from '@/components/screen';
import { ErrorNote, MenuSheet, OfflineNote, ReportSheet, SocialGate, whenAgo, type MenuItem } from '@/components/social';
import { AppText } from '@/components/text';
import { EmptyState } from '@/components/ui';
import { getInstitution } from '@/data/institutions';
import { toSocialError } from '@/services/social/client';
import { deleteLink, loadLinks } from '@/services/social/directory';
import { LINK_CATEGORIES, type DirectoryLink, type LinkCategory, type ReportTarget, type Scope } from '@/services/social/types';
import { isVideoLink, linkHost } from '@/services/social/validate';
import { useSocial } from '@/store/social-store';
import { createStyles, useTokens } from '@/theme';
import { alpha, moduleAccent, radius, space } from '@/theme/tokens';
import { StatusPill, TrustBadge } from '@/ui/badges';
import { IconButton } from '@/ui/button';
import { Chip, ChipBar, type ChipBarItem } from '@/ui/chip';
import { PressableScale } from '@/ui/pressable-scale';
import { SearchBar } from '@/ui/search-bar';
import { SkeletonList } from '@/ui/skeleton';
import { confirmAction } from '@/utils/confirm';
import { openPortal } from '@/utils/portal';

type CategoryChoice = LinkCategory | 'all';

const CATEGORY_ITEMS: ChipBarItem<CategoryChoice>[] = [
  { value: 'all', label: 'All', icon: 'filter' },
  ...LINK_CATEGORIES.map((c) => ({ value: c.value as CategoryChoice, label: c.label, icon: c.icon })),
];

/** Links and directories: lecture videos, past questions, notes, portals and tools, shared as checked web links. */
export default function LinksScreen() {
  return (
    <Screen
      header={
        <StackHeader
          title="Links & directories"
          ai={false}
          right={<IconButton icon="plus" label="Add a link" variant="primary" onPress={() => router.push('/social/add-link')} />}
        />
      }>
      <SocialGate>
        <Directory />
      </SocialGate>
    </Screen>
  );
}

function Directory() {
  const { accents, color } = useTokens();
  const DIRECTORY = accents[moduleAccent.directory];
  const styles = useStyles();
  const social = useSocial();
  const schoolId = social.profile?.school_id ?? null;
  const [scope, setScope] = useState<Scope>(schoolId ? 'school' : 'all');
  const [category, setCategory] = useState<LinkCategory | null>(null);
  const [search, setSearch] = useState('');
  const [typed, setTyped] = useState('');
  const [links, setLinks] = useState<DirectoryLink[] | null>(null);
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [menu, setMenu] = useState<{ title: string; items: MenuItem[] } | null>(null);
  const [reporting, setReporting] = useState<{ kind: ReportTarget; id: string; label: string } | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setTyped(search), 400);
    return () => clearTimeout(timer);
  }, [search]);

  const effectiveScope: Scope = scope === 'school' && schoolId ? 'school' : 'all';
  useEffect(() => {
    let alive = true;
    loadLinks({ scope: effectiveScope, schoolId, category, search: typed })
      .then((result) => {
        if (!alive) return;
        setLinks(result.links);
        setOffline(result.offline);
        setError(null);
      })
      .catch((e: unknown) => {
        if (alive) setError(toSocialError(e).message);
      });
    return () => {
      alive = false;
    };
  }, [effectiveScope, schoolId, category, typed, reload]);

  const more = (item: DirectoryLink) => {
    const items: MenuItem[] = [
      { label: 'Open link', icon: 'openExternal', onPress: () => openPortal(item.url, item.title) },
      ...(item.submitted_by === social.userId
        ? [
            {
              label: 'Delete link',
              icon: 'trash',
              tone: 'danger',
              onPress: async () => {
                if (!(await confirmAction('Delete this link?', 'It is removed from the directory for everyone.'))) return;
                try {
                  await deleteLink(item.id);
                  setLinks((list) => list?.filter((l) => l.id !== item.id) ?? null);
                } catch (e) {
                  setError(toSocialError(e).message);
                }
              },
            } satisfies MenuItem,
          ]
        : [{ label: 'Report link', icon: 'flag', onPress: () => setReporting({ kind: 'link', id: item.id, label: 'link' }) } satisfies MenuItem]),
    ];
    setMenu({ title: item.title, items });
  };

  const scopeMenu = () =>
    setMenu({
      title: 'Show links for',
      items: [
        {
          label: 'My school',
          icon: effectiveScope === 'school' ? 'check' : 'school',
          onPress: () => (schoolId ? setScope('school') : router.push('/social/profile-edit')),
        },
        { label: 'All schools', icon: effectiveScope === 'all' ? 'check' : 'globe', onPress: () => setScope('all') },
      ],
    });

  const filtered = !!(category || typed.trim());
  const count = links?.length ?? 0;
  // The directory loads the newest 100; more than that reads as "100+".
  const countLabel = !links ? 'Loading links' : `${count}${count >= 100 ? '+' : ''} ${count === 1 ? 'link' : 'links'}`;

  return (
    <>
      <Reveal style={styles.controls}>
        <SearchBar
          value={search}
          onChangeText={setSearch}
          placeholder="Search titles, courses, descriptions"
          trailing={
            search ? (
              <PressableScale onPress={() => setSearch('')} accessibilityLabel="Clear search" hitSlop={12}>
                <Icon name="close" size={16} color={color.textMuted} />
              </PressableScale>
            ) : null
          }
        />
        <ChipBar
          accent={moduleAccent.directory}
          items={CATEGORY_ITEMS}
          value={category ?? 'all'}
          onChange={(value) => setCategory(value === 'all' ? null : value)}
          inset={0}
          accessibilityLabel="Kinds of link"
        />
        <View style={styles.countRow}>
          <AppText variant="label" color={color.textMuted} tabular>
            {countLabel}
          </AppText>
          <Chip
            accent={moduleAccent.directory}
            label={effectiveScope === 'school' ? 'My school' : 'All schools'}
            icon={effectiveScope === 'school' ? 'school' : 'globe'}
            caret
            onPress={scopeMenu}
          />
        </View>
        {!schoolId ? (
          <PressableScale onPress={() => router.push('/social/profile-edit')} accessibilityLabel="Add your school to your profile">
            <AppText variant="caption" color={DIRECTORY.fg}>
              Add your school to your profile to see your school&apos;s links first.
            </AppText>
          </PressableScale>
        ) : null}
      </Reveal>

      {offline ? <OfflineNote /> : null}
      {error ? <ErrorNote message={error} onRetry={() => setReload((n) => n + 1)} /> : null}
      {!links && !error ? <SkeletonList count={4} variant="row" /> : null}
      {links && links.length === 0 ? (
        <EmptyState
          icon="link"
          title={filtered ? 'No links match' : 'No links yet'}
          body={
            filtered
              ? 'Try another kind of link or keyword.'
              : "Share a lecture video, past questions, notes or a useful tool. Links are checked before they're saved."
          }
          action={filtered ? 'Clear filters' : 'Add a link'}
          onAction={
            filtered
              ? () => {
                  setCategory(null);
                  setSearch('');
                }
              : () => router.push('/social/add-link')
          }
        />
      ) : null}
      <View style={styles.list}>
        {links?.map((item, i) => (
          <Reveal key={item.id} index={1 + Math.min(i, 8)}>
            <LinkEntry item={item} onMore={() => more(item)} onCourse={(code) => setSearch(code)} />
          </Reveal>
        ))}
      </View>

      <MenuSheet visible={!!menu} title={menu?.title ?? ''} items={menu?.items ?? []} onClose={() => setMenu(null)} accent={moduleAccent.directory} />
      <ReportSheet target={reporting} onClose={() => setReporting(null)} />
    </>
  );
}

/**
 * One directory entry as a rich card: a tile for its kind, where it's from, the title and site,
 * the description, and a meta row (course, school, when it was added). Tapping it opens the link.
 */
function LinkEntry({ item, onMore, onCourse }: { item: DirectoryLink; onMore: () => void; onCourse: (code: string) => void }) {
  const { accents, color, scheme } = useTokens();
  const DIRECTORY = accents[moduleAccent.directory];
  const styles = useStyles();
  const cat = LINK_CATEGORIES.find((c) => c.value === item.category);
  const video = item.category === 'video' || isVideoLink(item.url);
  const hue = video ? (scheme === 'dark' ? color.accentLight : color.accent) : DIRECTORY.fg;
  const host = linkHost(item.url);
  const school = item.school_id ? (getInstitution(item.school_id)?.acronym ?? 'One school') : null;
  return (
    <View style={styles.card}>
      <PressableScale
        scaleTo={0.98}
        onPress={() => openPortal(item.url, item.title)}
        accessibilityRole="link"
        accessibilityLabel={`${item.title}. ${cat?.label ?? 'Link'} on ${host}. Opens the link.`}
        style={styles.cardMain}>
        <View style={styles.cardHead}>
          <View style={[styles.tile, { backgroundColor: alpha(hue, 0.14) }]}>
            <Icon name={video ? 'play' : (cat?.icon ?? 'link')} size={22} color={hue} />
          </View>
          <View style={styles.headText}>
            <View style={styles.kicker}>
              <StatusPill label={cat?.label ?? 'Link'} tone={video ? 'primary' : 'neutral'} dot={false} />
              <AppText variant="caption" color={color.textFaint} numberOfLines={1} style={styles.flex}>
                {whenAgo(item.created_at)}
              </AppText>
            </View>
            <AppText variant="headline" numberOfLines={2}>
              {item.title}
            </AppText>
          </View>
        </View>
        {item.description ? (
          <AppText variant="caption" color={color.textMuted} numberOfLines={3}>
            {item.description}
          </AppText>
        ) : null}
        <View style={styles.site}>
          <Icon name={video ? 'video' : 'globe'} size={14} color={color.textMuted} />
          <AppText variant="caption" color={color.textMuted} numberOfLines={1} style={styles.flex}>
            {host}
          </AppText>
          <Icon name="openExternal" size={14} color={color.textMuted} />
        </View>
      </PressableScale>
      <View style={styles.meta}>
        {item.course_code ? (
          <PressableScale onPress={() => onCourse(item.course_code!)} accessibilityLabel={`Show links for ${item.course_code}`}>
            <TrustBadge icon="book" label={item.course_code} />
          </PressableScale>
        ) : null}
        <TrustBadge icon={school ? 'school' : 'globe'} label={school ?? 'All schools'} tone="neutral" />
        <View style={styles.flex} />
        <IconButton icon="more" label={`More actions for ${item.title}`} variant="ghost" size={36} onPress={onMore} />
      </View>
    </View>
  );
}

const useStyles = createStyles((_c, _scheme, { color }) => ({
  flex: { flex: 1 },
  controls: { gap: space.md },
  countRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
  list: { gap: space.md },
  card: {
    borderRadius: radius.card,
    backgroundColor: color.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: color.border,
    overflow: 'hidden',
  },
  cardMain: { gap: space.sm, paddingHorizontal: space.lg, paddingTop: space.lg },
  cardHead: { flexDirection: 'row', gap: space.md },
  tile: { width: 52, height: 52, borderRadius: radius.input, alignItems: 'center', justifyContent: 'center' },
  headText: { flex: 1, gap: space.xs },
  kicker: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  site: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingVertical: space.sm,
    paddingHorizontal: space.md,
    borderRadius: radius.input,
    backgroundColor: color.cardHigh,
  },
  meta: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: space.sm, paddingHorizontal: space.lg, paddingVertical: space.sm },
}));
