import { router } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, ScrollView, View } from 'react-native';

import { Icon, type IconName } from '@/components/icon';
import { Reveal } from '@/components/motion';
import { PressableScale } from '@/components/pressable-scale';
import { CampusPostCard, ErrorNote, MenuSheet, OfflineNote, ReportSheet, SocialGate, type MenuItem } from '@/components/social';
import { AppText } from '@/components/text';
import { Chip, EmptyState, GhostButton, TextField } from '@/components/ui';
import { Radius, Spacing } from '@/constants/theme';
import type { CampusFeedState } from '@/hooks/use-campus-feed';
import { toSocialError } from '@/services/social/client';
import { block } from '@/services/social/moderation';
import { deletePost } from '@/services/social/posts';
import { TOPICS, type FeedPost, type ReportTarget } from '@/services/social/types';
import { useSocial } from '@/store/social-store';
import { createStyles, useColors } from '@/theme';
import { confirmAction } from '@/utils/confirm';

/** The inter-school campus feed, its filters and the doors to rooms, links and notifications. */
export function CampusFeed({ feed }: { feed: CampusFeedState }) {
  return (
    <SocialGate>
      <FeedBody feed={feed} />
    </SocialGate>
  );
}

function FeedBody({ feed }: { feed: CampusFeedState }) {
  const styles = useStyles();
  const colors = useColors();
  const social = useSocial();
  const [menu, setMenu] = useState<{ title: string; items: MenuItem[] } | null>(null);
  const [reporting, setReporting] = useState<{ kind: ReportTarget; id: string; label: string } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const more = (post: FeedPost) => {
    const items: MenuItem[] =
      post.author_id === social.userId
        ? [
            {
              label: 'Delete post',
              icon: 'trash',
              tone: 'danger',
              onPress: async () => {
                if (!(await confirmAction('Delete this post?', 'It is removed for everyone, with its comments and file.'))) return;
                try {
                  await deletePost(post);
                } catch (e) {
                  setActionError(toSocialError(e).message);
                }
              },
            },
          ]
        : [
            { label: 'Report post', icon: 'flag', onPress: () => setReporting({ kind: 'post', id: post.id, label: 'post' }) },
            {
              label: `Block @${post.author_username}`,
              icon: 'lock',
              tone: 'danger',
              onPress: async () => {
                if (!(await confirmAction(`Block @${post.author_username}?`, "You won't see each other's posts, comments or messages. They aren't told.", 'Block'))) return;
                try {
                  await block(post.author_id);
                  feed.refresh();
                } catch (e) {
                  setActionError(toSocialError(e).message);
                }
              },
            },
          ];
    setMenu({ title: 'Post', items });
  };

  const filtered = !!(feed.topic || feed.search.trim());
  const error = actionError ?? feed.error;

  return (
    <View style={styles.section}>
      <Reveal index={2} style={styles.doors}>
        <Door icon="people" label="Rooms" onPress={() => router.push('/social/rooms')} />
        <Door icon="link" label="Links" onPress={() => router.push('/social/links')} />
        <Door icon="bell" label="Alerts" count={social.unread} onPress={() => router.push('/social/notifications')} />
      </Reveal>

      <Reveal index={3} style={styles.filters}>
        <View style={styles.row}>
          <Chip label="My school" icon="school" selected={feed.scope === 'school'} onPress={() => feed.setScope('school')} />
          <Chip label="All schools" icon="globe" selected={feed.scope === 'all'} onPress={() => feed.setScope('all')} />
        </View>
        {!feed.hasSchool ? (
          <PressableScale onPress={() => router.push('/social/profile-edit')} accessibilityLabel="Add your school to your profile">
            <AppText variant="small" color={colors.accent}>
              Add your school to your profile to see My School posts.
            </AppText>
          </PressableScale>
        ) : null}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
          <Chip label="All topics" selected={!feed.topic} onPress={() => feed.setTopic(null)} />
          {TOPICS.map((t) => (
            <Chip key={t.value} label={t.label} selected={feed.topic === t.value} onPress={() => feed.setTopic(feed.topic === t.value ? null : t.value)} />
          ))}
        </ScrollView>
        <TextField
          icon="search"
          value={feed.search}
          onChangeText={feed.setSearch}
          placeholder="Search posts, people, schools or #tags"
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
          right={
            feed.search ? (
              <PressableScale onPress={() => feed.setSearch('')} accessibilityLabel="Clear search" hitSlop={8}>
                <Icon name="close" size={16} color={colors.textMuted} />
              </PressableScale>
            ) : null
          }
        />
      </Reveal>

      {feed.offline ? <OfflineNote /> : null}
      {error ? (
        <ErrorNote
          message={error}
          onRetry={() => {
            setActionError(null);
            feed.dismissError();
            feed.refresh();
          }}
        />
      ) : null}

      {feed.loading && feed.posts.length === 0 ? <ActivityIndicator color={colors.electric} style={styles.spinner} /> : null}
      {!feed.loading && feed.posts.length === 0 && !feed.error ? (
        <EmptyState
          icon="feed"
          title={filtered ? 'No posts match' : feed.scope === 'school' ? 'No posts from your school yet' : 'No posts yet'}
          body={filtered ? 'Try another topic, tag or keyword.' : 'Start the conversation: ask a question, share a tip or a useful link.'}
          action={filtered ? 'Clear filters' : 'Write a post'}
          onAction={
            filtered
              ? () => {
                  feed.setTopic(null);
                  feed.setSearch('');
                }
              : () => router.push('/social/compose')
          }
        />
      ) : null}

      {feed.posts.map((post, i) => (
        <Reveal key={post.id} index={4 + Math.min(i, 6)}>
          <CampusPostCard post={post} onLike={() => feed.toggleLike(post)} onTag={(tag) => feed.setSearch(`#${tag}`)} onMore={() => more(post)} />
        </Reveal>
      ))}

      {feed.hasMore ? (
        <GhostButton label={feed.loadingMore ? 'Loading…' : 'Load more'} icon="arrowRight" onPress={feed.loadMore} />
      ) : feed.posts.length > 0 ? (
        <AppText variant="small" style={styles.end}>
          You&apos;re all caught up.
        </AppText>
      ) : null}

      <MenuSheet visible={!!menu} title={menu?.title ?? ''} items={menu?.items ?? []} onClose={() => setMenu(null)} />
      <ReportSheet target={reporting} onClose={() => setReporting(null)} />
    </View>
  );
}

function Door({ icon, label, count, onPress }: { icon: IconName; label: string; count?: number; onPress: () => void }) {
  const styles = useStyles();
  const colors = useColors();
  return (
    <PressableScale highlight onPress={onPress} accessibilityLabel={count ? `${label}, ${count} unread` : label} style={styles.door}>
      <View>
        <Icon name={icon} size={20} color={colors.accent} />
        {count ? (
          <View style={styles.doorBadge}>
            <AppText variant="caption" color="#FFFFFF" style={styles.doorBadgeText}>
              {count > 99 ? '99+' : count}
            </AppText>
          </View>
        ) : null}
      </View>
      <AppText variant="smallStrong">{label}</AppText>
    </PressableScale>
  );
}

const useStyles = createStyles((c) => ({
  section: { gap: Spacing.lg },
  doors: { flexDirection: 'row', gap: Spacing.md },
  door: {
    flex: 1,
    alignItems: 'center',
    gap: 6,
    paddingVertical: Spacing.md,
    borderRadius: Radius.lg,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.border,
  },
  doorBadge: {
    position: 'absolute',
    top: -6,
    right: -12,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 4,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.notification,
  },
  doorBadgeText: { fontSize: 10, lineHeight: 12, letterSpacing: 0 },
  filters: { gap: Spacing.md },
  row: { flexDirection: 'row', gap: Spacing.sm, paddingRight: Spacing.lg },
  spinner: { marginVertical: Spacing.xl },
  end: { textAlign: 'center' },
}));
