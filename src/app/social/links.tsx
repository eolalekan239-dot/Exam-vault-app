import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ScrollView, View } from 'react-native';

import { Reveal, VaultLoader } from '@/components/motion';
import { PressableScale } from '@/components/pressable-scale';
import { Screen, StackHeader } from '@/components/screen';
import { ErrorNote, LinkCard, MenuSheet, OfflineNote, ReportSheet, SocialGate, type MenuItem } from '@/components/social';
import { AppText } from '@/components/text';
import { Badge, Chip, EmptyState, IconButton, TextField } from '@/components/ui';
import { Radius, Spacing } from '@/constants/theme';
import { toSocialError } from '@/services/social/client';
import { deleteLink, loadLinks } from '@/services/social/directory';
import { LINK_CATEGORIES, type DirectoryLink, type LinkCategory, type ReportTarget, type Scope } from '@/services/social/types';
import { useSocial } from '@/store/social-store';
import { createStyles, useColors } from '@/theme';
import { confirmAction } from '@/utils/confirm';

/** Links and directories: lecture videos, past questions, notes, portals and tools, shared as checked web links. */
export default function LinksScreen() {
  return (
    <Screen
      header={
        <StackHeader
          title="Links & directories"
          ai={false}
          right={<IconButton icon="plus" label="Add a link" onPress={() => router.push('/social/add-link')} size={38} />}
        />
      }>
      <SocialGate>
        <Directory />
      </SocialGate>
    </Screen>
  );
}

function Directory() {
  const styles = useStyles();
  const colors = useColors();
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
    const items: MenuItem[] =
      item.submitted_by === social.userId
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
            },
          ]
        : [{ label: 'Report link', icon: 'flag', onPress: () => setReporting({ kind: 'link', id: item.id, label: 'link' }) }];
    setMenu({ title: item.title, items });
  };

  return (
    <>
      <Reveal style={styles.controls}>
        <View style={styles.row}>
          <Chip label="My school" icon="school" selected={effectiveScope === 'school'} onPress={() => setScope('school')} />
          <Chip label="All schools" icon="globe" selected={effectiveScope === 'all'} onPress={() => setScope('all')} />
        </View>
        {!schoolId && scope === 'school' ? <AppText variant="small">Add your school to your campus profile to filter by it.</AppText> : null}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
          <Chip label="All" selected={!category} onPress={() => setCategory(null)} />
          {LINK_CATEGORIES.map((c) => (
            <Chip key={c.value} label={c.label} icon={c.icon} selected={category === c.value} onPress={() => setCategory(category === c.value ? null : c.value)} />
          ))}
        </ScrollView>
        <TextField icon="search" value={search} onChangeText={setSearch} placeholder="Search titles, courses, descriptions" autoCorrect={false} returnKeyType="search" />
      </Reveal>

      {offline ? <OfflineNote /> : null}
      {error ? <ErrorNote message={error} onRetry={() => setReload((n) => n + 1)} /> : null}
      {!links && !error ? <VaultLoader label="Loading links…" /> : null}
      {links && links.length === 0 ? (
        <EmptyState
          icon="link"
          title={typed || category ? 'No links match' : 'No links yet'}
          body="Share a lecture video, past questions, notes or a useful tool. Links are checked before they're saved."
          action="Add a link"
          onAction={() => router.push('/social/add-link')}
        />
      ) : null}
      {links?.map((item, i) => {
        const cat = LINK_CATEGORIES.find((c) => c.value === item.category);
        return (
          <Reveal key={item.id} index={1 + Math.min(i, 8)}>
            <View style={styles.entry}>
              <View style={styles.entryHead}>
                <Badge label={cat?.label ?? 'Link'} tone={item.category === 'video' ? 'success' : 'accent'} />
                {item.course_code ? <Badge label={item.course_code} tone="muted" /> : null}
                {!item.school_id ? <Badge label="All schools" tone="muted" /> : null}
                <View style={styles.flex} />
                <PressableScale onPress={() => more(item)} accessibilityLabel="More actions" hitSlop={10}>
                  <AppText variant="smallStrong" color={colors.textMuted}>
                    More
                  </AppText>
                </PressableScale>
              </View>
              <LinkCard url={item.url} title={item.title} />
              {item.description ? <AppText variant="small">{item.description}</AppText> : null}
            </View>
          </Reveal>
        );
      })}

      <MenuSheet visible={!!menu} title={menu?.title ?? ''} items={menu?.items ?? []} onClose={() => setMenu(null)} />
      <ReportSheet target={reporting} onClose={() => setReporting(null)} />
    </>
  );
}

const useStyles = createStyles((c) => ({
  flex: { flex: 1 },
  controls: { gap: Spacing.md },
  row: { flexDirection: 'row', gap: Spacing.sm, paddingRight: Spacing.lg },
  entry: {
    gap: Spacing.sm,
    padding: Spacing.md,
    borderRadius: Radius.lg,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.border,
  },
  entryHead: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, flexWrap: 'wrap' },
}));
