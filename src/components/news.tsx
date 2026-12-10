import { Image } from 'expo-image';
import { router } from 'expo-router';
import { View } from 'react-native';

import { Icon } from '@/components/icon';
import { Reveal, VaultLoader } from '@/components/motion';
import { PressableScale } from '@/components/pressable-scale';
import { AppText } from '@/components/text';
import { Card, EmptyState, GhostButton, IconBadge } from '@/components/ui';
import { Radius, Spacing } from '@/constants/theme';
import type { Institution } from '@/data/institutions';
import { NEWS_AVAILABLE, type NewsCache, type NewsItem, type NewsResult } from '@/services/newsSync';
import { createStyles, useColors } from '@/theme';
import { openSchoolAction } from '@/utils/portalResolver';
import { timeAgo } from '@/utils/time';

export function openArticle(schoolId: string, id: string) {
  router.push({ pathname: '/article', params: { school: schoolId, id } });
}

/** "3h ago", "12 Mar", or the site's name when there's no date. */
export function newsDate(item: NewsItem) {
  if (!item.date) return '';
  const ago = timeAgo(item.date);
  return /^\d+[mhd]$/.test(ago) ? `${ago} ago` : ago;
}

export function NewsCard({ item, read, dataSaver, onPress }: { item: NewsItem; read: boolean; dataSaver: boolean; onPress: () => void }) {
  const styles = useStyles();
  const colors = useColors();
  const date = newsDate(item);
  return (
    <PressableScale highlight onPress={onPress} accessibilityLabel={`Read: ${item.title}`} style={styles.card}>
      <View style={styles.text}>
        <View style={styles.meta}>
          {!read ? <View style={styles.dot} /> : null}
          <AppText variant="caption" numberOfLines={1}>
            {date || 'School news'}
          </AppText>
        </View>
        <AppText variant="bodyStrong" numberOfLines={3} color={read ? colors.textSecondary : colors.text}>
          {item.title}
        </AppText>
        {item.excerpt ? (
          <AppText variant="small" numberOfLines={2}>
            {item.excerpt}
          </AppText>
        ) : null}
      </View>
      {item.image && !dataSaver ? (
        <Image source={{ uri: item.image }} style={styles.thumb} contentFit="cover" transition={200} recyclingKey={item.id} accessibilityIgnoresInvertColors />
      ) : null}
    </PressableScale>
  );
}

/** The School news part of the Feed: saved stories at once, new ones as they arrive. */
export function SchoolNews({
  school,
  cache,
  loading,
  error,
  opened,
  dataSaver,
  onOpen,
}: {
  school: Institution | undefined;
  cache: NewsCache | null;
  loading: boolean;
  error: NewsResult['error'];
  opened: string[];
  dataSaver: boolean;
  onOpen: (item: NewsItem) => void;
}) {
  const styles = useStyles();
  const colors = useColors();

  if (!school) {
    return (
      <EmptyState
        icon="news"
        title="Choose your school"
        body="Pick your school in School Hub and its news shows up here, ready to read offline."
        action="Open School Hub"
        onAction={() => router.navigate('/school-hub')}
      />
    );
  }

  const items = cache?.items ?? [];
  const header = (
    <Card>
      <View style={styles.headRow}>
        <IconBadge name="news" size={40} />
        <View style={styles.flex}>
          <AppText variant="heading">{school.acronym} news</AppText>
          <AppText variant="small">
            {!NEWS_AVAILABLE
              ? 'News sync works in the phone app.'
              : cache
                ? `${loading ? 'Checking for new stories… ' : ''}Updated ${timeAgo(cache.fetchedAt) === 'just now' ? 'just now' : `${timeAgo(cache.fetchedAt)} ago`} · saved for offline`
                : loading
                  ? `Fetching from ${school.baseDomain || 'the school website'}…`
                  : 'Straight from the school website'}
          </AppText>
        </View>
      </View>
    </Card>
  );

  if (!items.length) {
    if (loading && NEWS_AVAILABLE) {
      return (
        <View style={styles.section}>
          {header}
          <View style={styles.loader}>
            <VaultLoader label={`Fetching ${school.acronym} news…`} />
          </View>
        </View>
      );
    }
    return (
      <View style={styles.section}>
        {header}
        <EmptyState
          icon="news"
          title={NEWS_AVAILABLE ? (error === 'none' && !school.baseDomain ? 'No website on record yet' : "Couldn't read news here yet") : 'Open the news page'}
          body={
            NEWS_AVAILABLE
              ? school.baseDomain
                ? `${school.baseDomain} doesn't share its news in a form SchoolVault can read, or the site is down. Open its news page instead, or pull down to try again.`
                : "SchoolVault doesn't know this school's website yet."
              : 'Web browsers block reading other sites, so open the school news page instead.'
          }
          action="Open news page"
          onAction={() => openSchoolAction(school, 'news')}
        />
      </View>
    );
  }

  return (
    <View style={styles.section}>
      {header}
      {items.map((item, i) => (
        <Reveal key={item.id} index={Math.min(i, 8)}>
          <NewsCard item={item} read={(cache?.read ?? []).includes(item.id) || opened.includes(item.id)} dataSaver={dataSaver} onPress={() => onOpen(item)} />
        </Reveal>
      ))}
      <GhostButton label={`More on ${school.acronym}'s news page`} icon="globe" onPress={() => openSchoolAction(school, 'news')} />
      <View style={styles.note}>
        <Icon name="info" size={14} color={colors.textMuted} />
        <AppText variant="small" color={colors.textMuted} style={styles.flex}>
          Stories come from {school.baseDomain || "the school's website"}. SchoolVault keeps a copy on your phone so you can read them offline.
        </AppText>
      </View>
    </View>
  );
}

const useStyles = createStyles((c) => ({
  flex: { flex: 1 },
  section: { gap: Spacing.md },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  loader: { alignItems: 'center', paddingVertical: Spacing.xl },
  card: {
    flexDirection: 'row',
    gap: Spacing.md,
    padding: Spacing.md,
    borderRadius: Radius.lg,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.border,
    boxShadow: c.shadowCard,
  },
  text: { flex: 1, gap: 4 },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: c.accent },
  thumb: { width: 84, height: 84, borderRadius: Radius.md, backgroundColor: c.surfaceRaised },
  note: { flexDirection: 'row', gap: 6, alignItems: 'flex-start' },
}));
