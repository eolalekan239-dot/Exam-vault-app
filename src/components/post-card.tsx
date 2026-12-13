import { Share, StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { BrandTile } from '@/components/brand';
import { openCourse } from '@/components/course-card';
import { Icon } from '@/components/icon';
import { usePop } from '@/components/motion';
import { PressableScale } from '@/components/pressable-scale';
import { AppText } from '@/components/text';
import { Badge } from '@/components/ui';
import { Radius, Spacing } from '@/constants/theme';
import { getCourse } from '@/data/catalog';
import type { FeedPost } from '@/data/official-feed';
import { createStyles, useColors, useTokens } from '@/theme';
import { haptic } from '@/utils/haptics';
import { POST_KIND_LABEL as KIND_LABEL } from '@/utils/pages';
import { hostOf, openPortal } from '@/utils/portal';
import { timeAgo } from '@/utils/time';
import { moduleAccent, personAccent, space, tint } from '@/theme/tokens';

const SKIP_WORDS = new Set(['with', 'and', 'the', 'of', 'for', 'dr', 'prof', 'mr', 'mrs', 'ms', 'engr']);

export function initials(name: string) {
  const words = name
    .split(/\s+/)
    .map((w) => w.replace(/[.,'’()]/g, ''))
    .filter(Boolean);
  const named = words.filter((w) => !/^\d+$/.test(w) && !SKIP_WORDS.has(w.toLowerCase()));
  return (
    (named.length ? named : words)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase())
      .join('') || '?'
  );
}

export function Avatar({ name, verified, size = 40 }: { name: string; verified?: boolean; size?: number }) {
  const { accents } = useTokens();
  const styles = useStyles();
  if (verified && name === 'SchoolVault') {
    return (
      <View accessibilityLabel="SchoolVault">
        <BrandTile size={size} />
      </View>
    );
  }
  return (
    <View style={[styles.avatar, { width: size, height: size, borderRadius: size / 2, backgroundColor: tint(personAccent(name), 0.22) }, verified && styles.avatarVerified]}>
      <AppText variant="smallStrong" color={accents[personAccent(name)].fg} style={{ fontSize: Math.round(size * 0.34), lineHeight: Math.round(size * 0.42) }}>
        {initials(name)}
      </AppText>
    </View>
  );
}

export function PostCard({
  post,
  liked,
  onLike,
  onDelete,
  onOpenPage,
}: {
  post: FeedPost;
  liked: boolean;
  onLike: () => void;
  onDelete?: () => void;
  onOpenPage?: () => void;
}) {
  const { accents } = useTokens();
  const FEED = accents[moduleAccent.feed];
  const colors = useColors();
  const styles = useStyles();
  const heart = usePop();
  const course = getCourse(post.courseId);
  return (
    <View style={styles.card}>
      <View style={styles.head}>
        <PressableScale onPress={onOpenPage} disabled={!onOpenPage} accessibilityLabel={`Open ${post.pageName}`} style={styles.author}>
          <Avatar name={post.pageName} verified={post.verified} />
          <View style={styles.authorText}>
            <View style={styles.nameRow}>
              <AppText variant="bodyStrong" numberOfLines={1} style={styles.name}>
                {post.pageName}
              </AppText>
              {post.verified ? <Icon name="verified" size={14} color={colors.accent} /> : null}
            </View>
            <AppText variant="small">
              {post.pinned ? 'Pinned' : post.createdAt ? timeAgo(post.createdAt) : ''} · {KIND_LABEL[post.kind]}
            </AppText>
          </View>
        </PressableScale>
        {onDelete ? (
          <PressableScale onPress={onDelete} accessibilityLabel="Delete post" hitSlop={8}>
            <Icon name="trash" size={18} color={colors.textMuted} />
          </PressableScale>
        ) : null}
      </View>

      <AppText variant="body">{post.text}</AppText>

      {post.link ? (
        <PressableScale onPress={() => openPortal(post.link!)} accessibilityLabel="Open link" style={styles.attachment}>
          <Icon name={post.kind === 'class' ? 'video' : 'link'} size={16} color={FEED.fg} />
          <AppText variant="smallStrong" numberOfLines={1} style={styles.flex}>
            {post.kind === 'class' ? 'Join the class' : hostOf(post.link)}
          </AppText>
          <Icon name="chevronRight" size={14} color={colors.textMuted} />
        </PressableScale>
      ) : null}

      {course ? (
        <PressableScale onPress={() => openCourse(course)} accessibilityLabel={`Open ${course.code}`} style={styles.attachment}>
          <Icon name="syllabus" size={16} color={FEED.fg} />
          <AppText variant="smallStrong" numberOfLines={1} style={styles.flex}>
            {course.code} · {course.title}
          </AppText>
          <Icon name="chevronRight" size={14} color={colors.textMuted} />
        </PressableScale>
      ) : null}

      <View style={styles.actions}>
        <PressableScale
          onPress={() => {
            heart.pop();
            haptic.select();
            onLike();
          }}
          accessibilityLabel={liked ? 'Unlike' : 'Like'}
          accessibilityState={{ selected: liked }}
          style={styles.action}>
          <Animated.View style={heart.style}>
            <Icon name={liked ? 'heartFill' : 'heart'} size={18} color={liked ? colors.notification : colors.textSecondary} />
          </Animated.View>
          <AppText variant="small">{liked ? 'Liked' : 'Like'}</AppText>
        </PressableScale>
        <PressableScale
          onPress={() => Share.share({ message: `${post.pageName} on SchoolVault: ${post.text}${post.link ? `\n${post.link}` : ''}` }).catch(() => {})}
          accessibilityLabel="Share post"
          style={styles.action}>
          <Icon name="share" size={17} color={colors.textSecondary} />
          <AppText variant="small">Share</AppText>
        </PressableScale>
        <View style={styles.flex} />
        <Badge label={KIND_LABEL[post.kind]} tone={post.kind === 'announcement' ? 'accent' : 'muted'} />
      </View>
    </View>
  );
}

const useStyles = createStyles((c) => ({
  flex: { flex: 1 },
  card: {
    gap: Spacing.md,
    padding: Spacing.lg,
    borderRadius: Radius.lg,
    backgroundColor: c.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
  },
  head: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  author: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  authorText: { flex: 1, gap: space.xxs },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  name: { flexShrink: 1 },
  avatar: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.surfaceRaised,
    borderWidth: 1,
    borderColor: c.borderStrong,
  },
  avatarVerified: { borderColor: c.accentFill },
  attachment: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    padding: Spacing.md,
    borderRadius: Radius.md,
    backgroundColor: c.background,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.borderStrong,
  },
  actions: { flexDirection: 'row', alignItems: 'center', gap: Spacing.lg },
  action: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: space.xs },
}));
