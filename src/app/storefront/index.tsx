import { router } from 'expo-router';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';

import { Icon } from '@/components/icon';
import { Reveal } from '@/components/motion';
import { Screen, StackHeader } from '@/components/screen';
import { StatusNote, StoreItemCard, type Status } from '@/components/storefront';
import { AppText } from '@/components/text';
import { Card, Chip, EmptyState, GhostButton, PrimaryButton, IconBadge, IconButton, ListRow, TextField } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useActiveSchool } from '@/hooks/use-active-school';
import { makePackMeta, parsePackJson, saveQuestions } from '@/services/questionBank';
import { pickTextFile } from '@/services/sharing';
import { makeId, useStore } from '@/store/app-store';
import type { StoreItem, StoreKind } from '@/store/types';
import { createStyles, useColors } from '@/theme';
import { haptic } from '@/utils/haptics';
import { myCourseCodes } from '@/utils/my-courses';
import { openPortal } from '@/utils/portal';
import { matchesItem, normalizeCourseCode, parseStoreFile, STORE_KINDS } from '@/utils/storefront';
import { SHOW_PARTNER_WEBSITE, Website } from '@/utils/website';

type Filter = 'all' | 'courses' | 'mine' | StoreKind;

function openItem(id: string, added?: 'new' | 'updated') {
  router.push({ pathname: '/storefront/[id]', params: added ? { id, added } : { id } });
}

/**
 * The course storefront: course pages, lecture notes, study guides and question packs that
 * lecturers and classmates published. They arrive as files and are read here, offline.
 */
export default function StorefrontScreen() {
  const styles = useStyles();
  const colors = useColors();
  const { data, dispatch } = useStore();
  const school = useActiveSchool();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [status, setStatus] = useState<Status>(null);
  const [busy, setBusy] = useState(false);

  const items = data.storefront;
  const myCodes = new Set(myCourseCodes(data).map(normalizeCourseCode));
  const passes = (item: StoreItem, f: Filter) =>
    f === 'all' || (f === 'mine' ? !item.imported : f === 'courses' ? !!item.courseCode && myCodes.has(item.courseCode) : item.kind === f);
  const searched = items.filter((item) => matchesItem(item, query));
  const shown = searched.filter((item) => passes(item, filter));
  const count = (f: Filter) => searched.filter((item) => passes(item, f)).length;
  const filters = (
    [
      { value: 'all', label: 'All' },
      { value: 'courses', label: 'My courses' },
      ...STORE_KINDS.map((k) => ({ value: k.value, label: k.label })),
      { value: 'mine', label: 'Published by me' },
    ] as { value: Filter; label: string }[]
  ).filter((f) => f.value === 'all' || f.value === filter || count(f.value) > 0);

  const importFile = async () => {
    if (busy) return;
    setBusy(true);
    setStatus(null);
    try {
      const picked = await pickTextFile();
      if (!picked) return;
      if (picked.text === undefined) {
        setStatus({ tone: 'danger', text: "That file couldn't be opened." });
        return;
      }
      const parsed = parseStoreFile(picked.text, Date.now());
      const shared = parsed.item;
      if (!shared) {
        setStatus({ tone: 'danger', text: parsed.error ?? "That file isn't an SchoolVault page." });
        return;
      }
      // The same page again (a newer copy from its author) replaces the old one.
      const same = items.find((i) => i.kind === shared.kind && i.author === shared.author && i.createdAt === shared.createdAt);
      if (same && !same.imported) {
        openItem(same.id);
        return;
      }
      let packId = same?.packId;
      if (shared.kind === 'pack') {
        const pack = parsePackJson(picked.text, shared.courseCode ?? '');
        if (!pack.questions.length) {
          setStatus({ tone: 'danger', text: 'That question pack has no questions SchoolVault can read.' });
          return;
        }
        packId = packId ?? makeId();
        await saveQuestions(packId, pack.questions);
        dispatch({ type: 'savePack', pack: makePackMeta(packId, shared.title, pack.questions, 'store', shared.author) });
      }
      const item: StoreItem = { ...shared, id: same?.id ?? makeId(), ...(packId ? { packId } : null), imported: true };
      dispatch({ type: 'saveStoreItem', item });
      haptic.success();
      setFilter('all');
      setQuery('');
      openItem(item.id, same ? 'updated' : 'new');
    } catch {
      setStatus({ tone: 'danger', text: "That file couldn't be added. Try again." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen
      header={
        <StackHeader
          title="Course storefront"
          subtitle={school ? school.acronym || school.name : undefined}
          right={<IconButton icon="plus" label="Publish a page" onPress={() => router.push('/storefront/edit')} size={38} />}
        />
      }>
      <Reveal>
        <Card gradient>
          <View style={styles.introHead}>
            <IconBadge name="store" />
            <View style={styles.flex}>
              <AppText variant="heading">Notes and packs from your class</AppText>
              <AppText variant="small">
                Lecturers and students publish course pages, lecture notes, study guides and question packs. Send one as a file on WhatsApp or
                Telegram: it opens here and works offline.
              </AppText>
            </View>
          </View>
          <View style={styles.buttons}>
            <PrimaryButton label="Publish" icon="upload" onPress={() => router.push('/storefront/edit')} style={styles.flex} />
            <GhostButton label={busy ? 'Opening…' : 'Import a file'} icon="download" onPress={importFile} style={styles.flex} />
          </View>
        </Card>
      </Reveal>

      <StatusNote status={status} />

      {items.length ? (
        <>
          <Reveal index={1}>
            <TextField
              icon="search"
              placeholder="Search titles, course codes and authors"
              value={query}
              onChangeText={setQuery}
              autoCorrect={false}
              returnKeyType="search"
              accessibilityLabel="Search the storefront"
              right={query ? <IconButton icon="close" label="Clear search" onPress={() => setQuery('')} size={30} /> : null}
            />
          </Reveal>
          <Reveal index={2}>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.chips}>
              {filters.map((f) => (
                <Chip key={f.value} label={f.label} count={count(f.value)} selected={filter === f.value} onPress={() => setFilter(f.value)} />
              ))}
            </ScrollView>
          </Reveal>
          {shown.length ? (
            shown.map((item, i) => (
              <Reveal key={item.id} index={3 + Math.min(i, 6)}>
                <StoreItemCard item={item} onPress={() => openItem(item.id)} />
              </Reveal>
            ))
          ) : (
            <AppText variant="small" style={styles.center}>
              Nothing here matches{query.trim() ? ` "${query.trim()}"` : ''}.
            </AppText>
          )}
        </>
      ) : (
        <Reveal index={1}>
          <EmptyState
            icon="store"
            title="Nothing here yet"
            body="Publish your notes or a study guide for your course, or import a file a classmate sent you."
            action="Write lecture notes"
            onAction={() => router.push({ pathname: '/storefront/edit', params: { kind: 'notes' } })}
          />
        </Reveal>
      )}

      <Reveal index={4} style={styles.footer}>
        {SHOW_PARTNER_WEBSITE ? (
          <ListRow
            icon="paper"
            title="Full past papers"
            subtitle="Past question papers with solutions on examvault.com.ng"
            onPress={() => openPortal(Website.pastQuestions, 'Past questions')}
          />
        ) : null}
        <View style={styles.note}>
          <Icon name="info" size={16} color={colors.textMuted} />
          <AppText variant="small" style={styles.flex}>
            Pages stay on this phone and travel as files you send. Nothing is uploaded.
          </AppText>
        </View>
      </Reveal>
    </Screen>
  );
}

const useStyles = createStyles(() => ({
  flex: { flex: 1 },
  introHead: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.md },
  buttons: { flexDirection: 'row', gap: Spacing.md, marginTop: Spacing.sm },
  chips: { gap: Spacing.sm },
  center: { textAlign: 'center', paddingVertical: Spacing.lg },
  footer: { gap: Spacing.md, marginTop: Spacing.sm },
  note: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.sm, paddingHorizontal: Spacing.xs },
}));
