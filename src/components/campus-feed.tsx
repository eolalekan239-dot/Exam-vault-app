import { router } from 'expo-router';
import { useEffect, useEffectEvent, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Icon, type IconName } from '@/components/icon';
import { Reveal } from '@/components/motion';
import { ShareCard } from '@/components/share/share-card';
import { CampusPostCard, ErrorNote, MenuSheet, OfflineNote, ReportSheet, SocialGate, type MenuItem } from '@/components/social';
import { AppText } from '@/components/text';
import { EmptyState } from '@/components/ui';
import type { CampusFeedState } from '@/hooks/use-campus-feed';
import { toSocialError } from '@/services/social/client';
import { block } from '@/services/social/moderation';
import { deletePost } from '@/services/social/posts';
import { previewOf } from '@/services/share/model';
import { onShareDelivered, pendingFor, removeShare, retryShare, useOutbox } from '@/services/share/outbox';
import { TOPICS, type FeedPost, type ReportTarget, type Topic } from '@/services/social/types';
import { useSocial } from '@/store/social-store';
import { createStyles, useTokens } from '@/theme';
import { type as t, moduleAccent, radius, space } from '@/theme/tokens';
import { Button } from '@/ui/button';
import { Chip, ChipBar, type ChipBarItem } from '@/ui/chip';
import { PressableScale } from '@/ui/pressable-scale';
import { SearchBar } from '@/ui/search-bar';
import { SkeletonList } from '@/ui/skeleton';
import { confirmAction } from '@/utils/confirm';

type TopicChoice = Topic | 'all';

const TOPIC_ITEMS: ChipBarItem<TopicChoice>[] = [{ value: 'all', label: 'All topics' }, ...TOPICS.map((t) => ({ value: t.value as TopicChoice, label: t.label }))];

/**
 * The inter-school campus feed: doors to rooms, friends, links and alerts; a search; a topic
 * chip bar; a count with the My school / All schools choice; and the posts.
 */
export function CampusFeed({ feed }: { feed: CampusFeedState }) {
  return (
    <SocialGate>
      <FeedBody feed={feed} />
    </SocialGate>
  );
}

function FeedBody({ feed }: { feed: CampusFeedState }) {
  const { accents, color } = useTokens();
  const FEED = accents[moduleAccent.feed];
  const styles = useStyles();
  const social = useSocial();
  const [menu, setMenu] = useState<{ title: string; items: MenuItem[] } | null>(null);
  const [reporting, setReporting] = useState<{ kind: ReportTarget; id: string; label: string } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  // Shares on their way to the feed ("Posting…"); the feed reloads when one arrives.
  const waiting = pendingFor(useOutbox(), social.userId, 'feed');
  const reload = useEffectEvent(() => feed.refresh());
  const me = social.userId;
  useEffect(
    () =>
      onShareDelivered((item) => {
        if (item.job.userId === me && item.delivery.target.kind === 'feed') reload();
      }),
    [me],
  );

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

  const scopeMenu = () =>
    setMenu({
      title: 'Show posts from',
      items: [
        { label: 'My school', icon: feed.scope === 'school' ? 'check' : 'school', onPress: () => feed.setScope('school') },
        { label: 'All schools', icon: feed.scope === 'all' ? 'check' : 'globe', onPress: () => feed.setScope('all') },
      ],
    });

  const filtered = !!(feed.topic || feed.search.trim());
  const error = actionError ?? feed.error;
  const count = feed.posts.length;
  const countLabel = feed.loading && !count ? 'Loading posts' : `${count}${feed.hasMore ? '+' : ''} ${count === 1 ? 'post' : 'posts'}`;
  const showingSchool = feed.scope === 'school' && feed.hasSchool;

  return (
    <View style={styles.section}>
      <Reveal index={2} style={styles.doors}>
        <Door icon="people" label="Rooms" onPress={() => router.push('/social/rooms')} />
        <Door icon="chat" label="Friends" count={social.unreadMessages} onPress={() => router.push('/social/friends')} />
        <Door icon="link" label="Links" onPress={() => router.push('/social/links')} />
        <Door icon="bell" label="Alerts" count={social.unread} onPress={() => router.push('/social/notifications')} />
      </Reveal>

      <Reveal index={3} style={styles.filters}>
        <SearchBar
          value={feed.search}
          onChangeText={feed.setSearch}
          placeholder="Search posts, people, schools or #tags"
          trailing={
            feed.search ? (
              <PressableScale onPress={() => feed.setSearch('')} accessibilityLabel="Clear search" hitSlop={12}>
                <Icon name="close" size={16} color={color.textMuted} />
              </PressableScale>
            ) : null
          }
        />
        <ChipBar
          accent={moduleAccent.feed}
          items={TOPIC_ITEMS}
          value={feed.topic ?? 'all'}
          onChange={(value) => feed.setTopic(value === 'all' ? null : value)}
          inset={0}
          accessibilityLabel="Topics"
        />
        <View style={styles.countRow}>
          <AppText variant="label" color={color.textMuted} tabular>
            {countLabel}
          </AppText>
          <Chip accent={moduleAccent.feed} label={showingSchool ? 'My school' : 'All schools'} icon={showingSchool ? 'school' : 'globe'} caret onPress={scopeMenu} />
        </View>
        {!feed.hasSchool ? (
          <PressableScale onPress={() => router.push('/social/profile-edit')} accessibilityLabel="Add your school to your profile">
            <AppText variant="caption" color={FEED.fg}>
              Add your school to your profile to see My school posts.
            </AppText>
          </PressableScale>
        ) : null}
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

      {feed.loading && count === 0 ? <SkeletonList count={3} variant="card" /> : null}
      {!feed.loading && count === 0 && !feed.error ? (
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

      {waiting.map(({ job }) => (
        <View key={job.id} style={styles.waiting}>
          <AppText variant="caption" color={job.error ? color.danger : color.textMuted}>
            {job.error ? 'Not posted yet' : 'Posting to the feed…'}
          </AppText>
          <ShareCard
            preview={previewOf(job.share)}
            mine
            sending={!job.error}
            problem={job.error}
            onRetry={() => retryShare(job.id)}
            onRemove={() => removeShare(job.id)}
          />
        </View>
      ))}

      {feed.posts.map((post, i) => (
        <Reveal key={post.id} index={4 + Math.min(i, 6)}>
          <CampusPostCard post={post} onLike={() => feed.toggleLike(post)} onTag={(tag) => feed.setSearch(`#${tag}`)} onMore={() => more(post)} />
        </Reveal>
      ))}

      {feed.hasMore ? (
        <Button label={feed.loadingMore ? 'Loading…' : 'Load more'} icon="arrowRight" variant="ghost" loading={feed.loadingMore} onPress={feed.loadMore} />
      ) : count > 0 ? (
        <AppText variant="caption" color={color.textMuted} style={styles.end}>
          You&apos;re all caught up.
        </AppText>
      ) : null}

      <MenuSheet visible={!!menu} title={menu?.title ?? ''} items={menu?.items ?? []} onClose={() => setMenu(null)} accent={moduleAccent.feed} />
      <ReportSheet target={reporting} onClose={() => setReporting(null)} />
    </View>
  );
}

/** A square door to another part of campus social, with an unread count. */
function Door({ icon, label, count, onPress }: { icon: IconName; label: string; count?: number; onPress: () => void }) {
  const { accents, color } = useTokens();
  const FEED = accents[moduleAccent.feed];
  const styles = useStyles();
  return (
    <PressableScale scaleTo={0.95} onPress={onPress} accessibilityLabel={count ? `${label}, ${count} unread` : label} style={styles.door}>
      <View>
        <Icon name={icon} size={20} color={FEED.fg} />
        {count ? (
          <View style={styles.doorBadge}>
            <AppText variant="caption" color={color.white} tabular style={styles.doorBadgeText} maxFontSizeMultiplier={1.2}>
              {count > 99 ? '99+' : count}
            </AppText>
          </View>
        ) : null}
      </View>
      <AppText variant="label" numberOfLines={1}>
        {label}
      </AppText>
    </PressableScale>
  );
}

const useStyles = createStyles((_c, _scheme, { color }) => ({
  section: { gap: space.lg },
  waiting: { gap: space.xs },
  doors: { flexDirection: 'row', gap: space.sm },
  door: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
    gap: space.sm,
    paddingVertical: space.md,
    borderRadius: radius.card,
    backgroundColor: color.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: color.border,
  },
  doorBadge: {
    position: 'absolute',
    top: -7,
    right: -13,
    minWidth: 18,
    height: 18,
    paddingHorizontal: space.xs,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.dangerSolid,
    borderWidth: 2,
    borderColor: color.card,
  },
  doorBadgeText: t.badge,
  filters: { gap: space.md },
  countRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  end: { textAlign: 'center' },
}));
