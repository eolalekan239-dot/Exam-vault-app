import * as Clipboard from 'expo-clipboard';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Share, View } from 'react-native';
import Animated, { ZoomIn } from 'react-native-reanimated';

import { Icon } from '@/components/icon';
import { Reveal } from '@/components/motion';
import { Avatar, PostCard } from '@/components/post-card';
import { Screen, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { Badge, Card, EmptyState, GhostButton, PrimaryButton, IconButton, SectionHeader } from '@/components/ui';
import { Motion, Radius, Spacing } from '@/constants/theme';
import type { FeedPost } from '@/data/official-feed';
import { useStore } from '@/store/app-store';
import type { Page } from '@/store/types';
import { createStyles, useColors } from '@/theme';
import { confirmAction } from '@/utils/confirm';
import { haptic } from '@/utils/haptics';
import { PAGE_KIND_LABEL } from '@/utils/pages';
import { type as t } from '@/theme/tokens';

function inviteMessage(page: Page) {
  return `Join "${page.name}" on SchoolVault: open Feed → Join with a code and enter ${page.inviteCode}.`;
}

export default function PageScreen() {
  const styles = useStyles();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data, dispatch } = useStore();
  const page = data.pages.find((p) => p.id === id);

  if (!page) {
    return (
      <Screen header={<StackHeader title="Page" />}>
        <EmptyState
          icon="people"
          title="This page isn't here"
          body="It may have been deleted."
          action="Back to the feed"
          onAction={() => router.navigate('/feed')}
        />
      </Screen>
    );
  }

  const posts: FeedPost[] = data.posts
    .filter((p) => p.pageId === page.id)
    .map((p) => ({ ...p, pageName: page.name, verified: false, own: true }));

  const deletePage = () =>
    confirmAction(`Delete ${page.name}?`, 'The page and all its posts will be removed from this phone.').then((ok) => {
      if (!ok) return;
      dispatch({ type: 'deletePage', pageId: page.id });
      router.back();
    });

  return (
    <Screen
      header={
        <StackHeader
          title={page.name}
          subtitle={PAGE_KIND_LABEL[page.kind]}
          right={<IconButton icon="share" label="Share invite" size={38} onPress={() => Share.share({ message: inviteMessage(page) }).catch(() => {})} />}
        />
      }>
      <Reveal>
        <Card>
          <View style={styles.hero}>
            <Avatar name={page.name} size={64} />
            <View style={styles.flex}>
              <AppText variant="title" numberOfLines={2}>
                {page.name}
              </AppText>
              <View style={styles.badges}>
                <Badge label={PAGE_KIND_LABEL[page.kind]} />
                {page.courseCode ? <Badge label={page.courseCode} tone="muted" /> : null}
              </View>
            </View>
          </View>
          {page.description ? <AppText variant="body">{page.description}</AppText> : null}
          <AppText variant="small">By {page.ownerName}</AppText>
        </Card>
      </Reveal>

      <Reveal index={1}>
        <InviteCode page={page} />
      </Reveal>

      <Reveal index={2}>
        <PrimaryButton label="New post" icon="edit" onPress={() => router.push({ pathname: '/post/create', params: { pageId: page.id } })} />
      </Reveal>

      <Reveal index={3}>
        <SectionHeader title={posts.length ? `Posts · ${posts.length}` : 'Posts'} />
      </Reveal>
      {posts.length ? (
        posts.map((post, i) => (
          <Reveal key={post.id} index={4 + i}>
            <PostCard
              post={post}
              liked={data.likedPosts.includes(post.id)}
              onLike={() => dispatch({ type: 'toggleLike', postId: post.id })}
              onDelete={() =>
                confirmAction('Delete this post?', 'It will be removed from your page.').then((ok) => {
                  if (ok) dispatch({ type: 'deletePost', postId: post.id });
                })
              }
            />
          </Reveal>
        ))
      ) : (
        <Reveal index={4}>
          <EmptyState
            icon="megaphone"
            title="No posts yet"
            body="Share an update, a lesson, materials or an online class link."
          />
        </Reveal>
      )}

      <Reveal index={5 + posts.length}>
        <GhostButton label="Delete page" icon="trash" tone="danger" onPress={deletePage} />
      </Reveal>
    </Screen>
  );
}

/** The invite code in large accent letters, with copy and share. */
function InviteCode({ page }: { page: Page }) {
  const styles = useStyles();
  const colors = useColors();
  const [copied, setCopied] = useState(false);

  const copy = () => {
    Clipboard.setStringAsync(page.inviteCode)
      .then(() => {
        haptic.success();
        setCopied(true);
        setTimeout(() => setCopied(false), 1600);
      })
      .catch(() => {});
  };

  return (
    <Card>
      <View style={styles.codeHead}>
        <AppText variant="caption">Invite code</AppText>
        <Icon name="key" size={16} color={colors.accent} />
      </View>
      <View style={styles.codeRow} accessible accessibilityLabel={`Invite code ${page.inviteCode.split('').join(' ')}`}>
        {page.inviteCode.split('').map((ch, i) => (
          <View key={i} style={styles.codeCell}>
            <AppText style={styles.codeChar}>{ch}</AppText>
          </View>
        ))}
      </View>
      <View style={styles.codeActions}>
        <GhostButton label={copied ? 'Copied' : 'Copy code'} icon={copied ? 'check' : 'copy'} onPress={copy} style={styles.flex} />
        <GhostButton
          label="Share"
          icon="share"
          onPress={() => Share.share({ message: inviteMessage(page) }).catch(() => {})}
          style={styles.flex}
        />
      </View>
      {copied ? (
        <Animated.View entering={ZoomIn.duration(Motion.fast)}>
          <AppText variant="small" color={colors.success}>
            Copied. Paste it in your class group.
          </AppText>
        </Animated.View>
      ) : (
        <AppText variant="small">Classmates enter it under Feed → Join with a code.</AppText>
      )}
    </Card>
  );
}

const useStyles = createStyles((c) => ({
  flex: { flex: 1 },
  hero: { flexDirection: 'row', alignItems: 'center', gap: Spacing.lg },
  badges: { flexDirection: 'row', gap: Spacing.sm, marginTop: Spacing.xs, flexWrap: 'wrap' },
  codeHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  codeRow: { flexDirection: 'row', gap: Spacing.sm, justifyContent: 'center', marginVertical: Spacing.sm },
  codeCell: {
    flex: 1,
    maxWidth: 52,
    aspectRatio: 0.82,
    borderRadius: Radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.accentSoft,
    borderWidth: 1,
    borderColor: c.border,
  },
  codeChar: { ...t.title, color: c.accent },
  codeActions: { flexDirection: 'row', gap: Spacing.md },
}));
