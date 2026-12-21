import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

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
import { isVideoLink, linkHost, linkRuleOf } from '@/services/social/validate';
import { useSocial } from '@/store/social-store';
import { createStyles, useTokens } from '@/theme';
import { alpha, moduleAccent, radius, softShadow, space } from '@/theme/tokens';
import { StatusPill, toneHue, TrustBadge } from '@/ui/badges';
import { IconButton } from '@/ui/button';
import { Chip, ChipBar, type ChipBarItem } from '@/ui/chip';
import { PressableScale } from '@/ui/pressable-scale';
import { SearchBar } from '@/ui/search-bar';
import { SkeletonList } from '@/ui/skeleton';
import { confirmAction } from '@/utils/confirm';
import { openPortal } from '@/utils/portal';

type CategoryChoice = LinkCategory | 'all';

/** My school, all schools, or the links the student shared (hidden ones included). */
type LinkView = Scope | 'mine';

const RULES_LINE = 'Links are checked as you save them: web pages only, and no payment, checkout or shortened links.';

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
  const params = useLocalSearchParams<{ view?: string }>();
  const schoolId = social.profile?.school_id ?? null;
  // A link notification opens "Links I shared", where a hidden link shows with its reason.
  const [scope, setScope] = useState<LinkView>(params.view === 'mine' ? 'mine' : schoolId ? 'school' : 'all');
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

  const mine = scope === 'mine' && !!social.userId;
  const effectiveScope: Scope = scope === 'school' && schoolId ? 'school' : 'all';
  const view: LinkView = mine ? 'mine' : effectiveScope;
  useEffect(() => {
    let alive = true;
    loadLinks({ scope: effectiveScope, schoolId, category, search: typed, mine: mine ? social.userId : null })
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
  }, [effectiveScope, schoolId, category, typed, reload, mine, social.userId]);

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
          icon: view === 'school' ? 'check' : 'school',
          onPress: () => (schoolId ? setScope('school') : router.push('/social/profile-edit')),
        },
        { label: 'All schools', icon: view === 'all' ? 'check' : 'globe', onPress: () => setScope('all') },
        { label: 'Links I shared', icon: view === 'mine' ? 'check' : 'person', onPress: () => setScope('mine') },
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
            label={view === 'mine' ? 'Links I shared' : view === 'school' ? 'My school' : 'All schools'}
            icon={view === 'mine' ? 'person' : view === 'school' ? 'school' : 'globe'}
            caret
            onPress={scopeMenu}
          />
        </View>
        {!schoolId && view !== 'mine' ? (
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
          title={filtered ? 'No links match' : view === 'mine' ? "You haven't shared a link yet" : 'No links yet'}
          body={filtered ? 'Try another kind of link or keyword.' : `Share a lecture video, past questions, notes or a useful tool. ${RULES_LINE}`}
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
            <LinkEntry item={item} own={item.submitted_by === social.userId} onMore={() => more(item)} onCourse={(code) => setSearch(code)} />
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
function LinkEntry({ item, own, onMore, onCourse }: { item: DirectoryLink; own: boolean; onMore: () => void; onCourse: (code: string) => void }) {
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
      {item.hidden && own ? <HiddenNote url={item.url} /> : null}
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

/**
 * On the student's own hidden link (nobody else sees it): why it's hidden and what happens
 * next, so a reported link never just disappears. Tapping it opens the guide.
 */
function HiddenNote({ url }: { url: string }) {
  const tokens = useTokens();
  const styles = useStyles();
  const amber = toneHue(tokens).warning;
  const rule = linkRuleOf(url);
  const title = rule === 'checkout' ? "Hidden: payment and checkout links aren't allowed" : rule === 'shortener' ? "Hidden: shortened links aren't allowed" : 'Hidden while an admin checks it';
  const body = rule
    ? 'Only you can see it. Delete it and share the free page itself, with its full web address.'
    : "Students reported it. Only you can see it until an admin keeps it or removes it, and you'll get a notification either way.";
  return (
    <PressableScale
      onPress={() => router.push({ pathname: '/help/[id]', params: { id: 'links-directory' } })}
      accessibilityRole="button"
      accessibilityLabel={`${title}. ${body} Opens the guide.`}
      style={[styles.notice, { backgroundColor: alpha(amber, 0.12) }]}>
      <Icon name="eyeOff" size={18} color={amber} />
      <View style={styles.flex}>
        <AppText variant="label" color={amber}>
          {title}
        </AppText>
        <AppText variant="caption" color={tokens.color.textMuted}>
          {body}
        </AppText>
      </View>
      <Icon name="info" size={16} color={amber} />
    </PressableScale>
  );
}

const useStyles = createStyles((_c, scheme, { color }) => ({
  flex: { flex: 1 },
  controls: { gap: space.md },
  countRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
  list: { gap: space.md },
  card: {
    borderRadius: radius.card,
    backgroundColor: color.card,
    overflow: 'hidden',
    ...softShadow(scheme),
  },
  cardMain: { gap: space.sm, paddingHorizontal: space.lg, paddingTop: space.lg },
  notice: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm, paddingHorizontal: space.lg, paddingVertical: space.md },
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
