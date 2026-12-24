import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { Icon } from '@/components/icon';
import { Reveal } from '@/components/motion';
import { PressableScale } from '@/components/pressable-scale';
import { Screen, StackHeader } from '@/components/screen';
import { CampusPostCard, ErrorNote, LinkRuleNote, MenuSheet, OfflineNote, openProfile, ReportSheet, SocialGate, UserAvatar, when, type MenuItem } from '@/components/social';
import { withStudyMode } from '@/components/study-mode';
import { AppText } from '@/components/text';
import { EmptyState, IconButton, SectionHeader, TextField } from '@/components/ui';
import { Radius, Spacing } from '@/constants/theme';
import { toSocialError } from '@/services/social/client';
import { block } from '@/services/social/moderation';
import { addComment, announcePost, deleteComment, deletePost, fetchComments, loadPost, onPostChange, setLiked, threadComments, withLike } from '@/services/social/posts';
import type { FeedPost, PostComment, ReportTarget } from '@/services/social/types';
import { textLinkRule } from '@/services/social/validate';
import { useSocial } from '@/store/social-store';
import { createStyles, useColors, useTokens } from '@/theme';
import { confirmAction } from '@/utils/confirm';
import { haptic } from '@/utils/haptics';
import { PageSkeleton } from '@/ui/skeleton';
import { moduleAccent, softShadow, space } from '@/theme/tokens';

/** One post with its comments and replies: like, comment, reply, report, block, save and delete. */
function PostScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return (
    <Screen header={<StackHeader title="Post" ai={false} />}>
      <SocialGate>
        <PostView key={id} id={id} />
      </SocialGate>
    </Screen>
  );
}

type Target = { kind: ReportTarget; id: string; label: string };

function PostView({ id }: { id: string }) {
  const { accents } = useTokens();
  const FEED = accents[moduleAccent.feed];
  const styles = useStyles();
  const colors = useColors();
  const social = useSocial();
  const [post, setPost] = useState<FeedPost | null>(null);
  const [comments, setComments] = useState<PostComment[]>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'missing'>('loading');
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [replyTo, setReplyTo] = useState<PostComment | null>(null);
  const [sending, setSending] = useState(false);
  const [menu, setMenu] = useState<{ title: string; items: MenuItem[] } | null>(null);
  const [reporting, setReporting] = useState<Target | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [reload, setReload] = useState(0);
  // A payment, checkout or shortened link in the comment: said as it's typed.
  const linkRule = textLinkRule(text);

  useEffect(() => {
    let alive = true;
    Promise.all([loadPost(id), fetchComments(id).catch(() => null)])
      .then(([result, list]) => {
        if (!alive) return;
        setPost(result.post);
        setOffline(result.offline);
        if (list) setComments(list);
        setState(result.post ? 'ready' : 'missing');
      })
      .catch((e: unknown) => {
        if (!alive) return;
        setError(toSocialError(e).message);
        setState('missing');
      })
      .finally(() => {
        if (alive) setRefreshing(false);
      });
    return () => {
      alive = false;
    };
  }, [id, reload]);

  useEffect(
    () =>
      onPostChange((change) => {
        if (change.kind === 'deleted' && change.id === id) setPost(null);
        else if (change.kind === 'updated' && change.post.id === id) setPost(change.post);
      }),
    [id],
  );

  const like = async () => {
    if (!post) return;
    const next = withLike(post, !post.liked_by_me);
    announcePost({ kind: 'updated', post: next });
    try {
      await setLiked(post.id, next.liked_by_me);
    } catch (e) {
      announcePost({ kind: 'updated', post });
      setError(toSocialError(e).message);
    }
  };

  const send = () => {
    if (!post || !text.trim() || linkRule) return;
    setSending(true);
    setError(null);
    const parentId = replyTo ? replyTo.id : null;
    addComment(post.id, text, parentId)
      .then((comment) => {
        setComments((list) => [...list, comment]);
        announcePost({ kind: 'updated', post: { ...post, comment_count: post.comment_count + 1 } });
        setText('');
        setReplyTo(null);
        haptic.success();
      })
      .catch((e: unknown) => {
        haptic.error();
        setError(toSocialError(e).message);
      })
      .finally(() => setSending(false));
  };

  const blockAuthor = async (userId: string, username: string) => {
    const ok = await confirmAction(`Block @${username}?`, "You won't see each other's posts, comments or messages. They aren't told.", 'Block');
    if (!ok) return;
    const theirPost = post !== null && post.author_id === userId;
    block(userId)
      .then(() => {
        haptic.success();
        if (theirPost) router.back();
        else setComments((list) => list.filter((c) => c.author_id !== userId));
      })
      .catch((e: unknown) => setError(toSocialError(e).message));
  };

  const postMenu = () => {
    if (!post) return;
    const mine = post.author_id === social.userId;
    const items: MenuItem[] = mine
      ? [
          {
            label: 'Delete post',
            icon: 'trash',
            tone: 'danger',
            onPress: async () => {
              if (!(await confirmAction('Delete this post?', 'It is removed for everyone, with its comments and file.'))) return;
              try {
                await deletePost(post);
                router.back();
              } catch (e) {
                setError(toSocialError(e).message);
              }
            },
          },
        ]
      : [
          { label: 'Report post', icon: 'flag', onPress: () => setReporting({ kind: 'post', id: post.id, label: 'post' }) },
          { label: `Block @${post.author_username}`, icon: 'lock', tone: 'danger', onPress: () => blockAuthor(post.author_id, post.author_username) },
        ];
    setMenu({ title: 'Post', items });
  };

  const commentMenu = (comment: PostComment) => {
    const mine = comment.author_id === social.userId;
    const username = comment.author?.username ?? 'student';
    const items: MenuItem[] = mine
      ? [
          {
            label: 'Delete comment',
            icon: 'trash',
            tone: 'danger',
            onPress: async () => {
              try {
                await deleteComment(comment.id);
                // Its replies go with it.
                setComments((list) => list.filter((c) => c.id !== comment.id && c.parent_id !== comment.id));
                if (post) announcePost({ kind: 'updated', post: { ...post, comment_count: Math.max(0, post.comment_count - 1) } });
              } catch (e) {
                setError(toSocialError(e).message);
              }
            },
          },
        ]
      : [
          { label: 'Report comment', icon: 'flag', onPress: () => setReporting({ kind: 'comment', id: comment.id, label: 'comment' }) },
          { label: `Block @${username}`, icon: 'lock', tone: 'danger', onPress: () => blockAuthor(comment.author_id, username) },
        ];
    setMenu({ title: 'Comment', items });
  };

  if (state === 'loading') return <PageSkeleton shape="post" label="Loading post…" />;
  if (!post) {
    return (
      <EmptyState
        icon="feed"
        title={offline ? "You're offline" : 'Post not found'}
        body={error ?? 'It may have been deleted, hidden after reports, or posted by someone you blocked.'}
        action="Go back"
        onAction={() => router.back()}
      />
    );
  }

  const threads = threadComments(comments);
  const byId = new Map(comments.map((c) => [c.id, c]));

  return (
    <>
      {offline ? <OfflineNote /> : null}
      <Reveal>
        <CampusPostCard post={post} full onLike={like} onMore={postMenu} onTag={(tag) => router.navigate({ pathname: '/feed', params: { tab: 'campus', tag } })} />
      </Reveal>

      <Reveal index={1} style={styles.composer}>
        {replyTo ? (
          <View style={styles.replying}>
            <Icon name="quote" size={14} color={colors.electric} />
            <AppText variant="small" style={styles.flex}>
              Replying to @{replyTo.author?.username ?? 'student'}
            </AppText>
            <PressableScale onPress={() => setReplyTo(null)} accessibilityLabel="Cancel reply" hitSlop={8}>
              <Icon name="close" size={16} color={colors.textMuted} />
            </PressableScale>
          </View>
        ) : null}
        <View style={styles.inputRow}>
          <TextField
            value={text}
            onChangeText={setText}
            placeholder={replyTo ? 'Write a reply…' : 'Add a comment…'}
            multiline
            maxLength={1000}
            style={styles.flex}
            editable={!offline}
          />
          <IconButton icon="send" label={replyTo ? 'Send reply' : 'Send comment'} onPress={send} disabled={!text.trim() || sending || !social.online || !!linkRule} color={FEED.fg} size={44} />
        </View>
        <LinkRuleNote rule={linkRule} place="posts" />
        {error ? <ErrorNote message={error} /> : null}
      </Reveal>

      <Reveal index={2}>
        <SectionHeader title={comments.length ? `${comments.length} ${comments.length === 1 ? 'comment' : 'comments'}` : 'No comments yet'} />
      </Reveal>
      {threads.map(({ comment, replies }) => (
        <View key={comment.id} style={styles.thread}>
          <CommentRow comment={comment} onReply={() => setReplyTo(comment)} onMore={() => commentMenu(comment)} />
          {replies.map((reply) => {
            const parent = reply.parent_id ? byId.get(reply.parent_id) : undefined;
            return (
              <View key={reply.id} style={styles.reply}>
                <CommentRow
                  comment={reply}
                  replyingTo={parent && parent.id !== comment.id ? parent.author?.username : undefined}
                  onReply={() => setReplyTo(reply)}
                  onMore={() => commentMenu(reply)}
                  small
                />
              </View>
            );
          })}
        </View>
      ))}
      <RefreshControlLink
        refreshing={refreshing}
        onRefresh={() => {
          setRefreshing(true);
          setReload((n) => n + 1);
        }}
      />

      <MenuSheet visible={!!menu} title={menu?.title ?? ''} items={menu?.items ?? []} onClose={() => setMenu(null)} accent={moduleAccent.feed} />
      <ReportSheet target={reporting} onClose={() => setReporting(null)} />
    </>
  );
}

function CommentRow({
  comment,
  replyingTo,
  onReply,
  onMore,
  small,
}: {
  comment: PostComment;
  replyingTo?: string;
  onReply: () => void;
  onMore: () => void;
  small?: boolean;
}) {
  const { accents } = useTokens();
  const FEED = accents[moduleAccent.feed];
  const styles = useStyles();
  const colors = useColors();
  const name = comment.author?.display_name || (comment.author ? `@${comment.author.username}` : 'Student');
  const open = () => openProfile(comment.author_id);
  return (
    <View style={styles.comment}>
      <UserAvatar url={comment.author?.avatar_url} name={name} size={small ? REPLY_AVATAR : COMMENT_AVATAR} onPress={open} />
      <View style={styles.flex}>
        <View style={styles.bubble}>
          <PressableScale onPress={open} accessibilityLabel={`Open ${name}'s profile`}>
            <AppText variant="smallStrong">
              {name}
              {comment.author ? <AppText variant="small"> @{comment.author.username}</AppText> : null}
            </AppText>
          </PressableScale>
          <AppText variant="body" selectable>
            {replyingTo ? <AppText variant="bodyStrong" color={colors.electric}>@{replyingTo} </AppText> : null}
            {comment.body}
          </AppText>
        </View>
        <View style={styles.commentActions}>
          <AppText variant="small">{when(comment.created_at)}</AppText>
          <PressableScale onPress={onReply} accessibilityLabel={`Reply to ${name}`} hitSlop={8}>
            <AppText variant="smallStrong" color={FEED.fg}>
              Reply
            </AppText>
          </PressableScale>
          <PressableScale onPress={onMore} accessibilityLabel="More actions" hitSlop={8}>
            <AppText variant="smallStrong" color={colors.textMuted}>
              More
            </AppText>
          </PressableScale>
        </View>
      </View>
    </View>
  );
}

/** Loads the post and its comments again. */
function RefreshControlLink({ refreshing, onRefresh }: { refreshing: boolean; onRefresh: () => void }) {
  const { accents } = useTokens();
  const FEED = accents[moduleAccent.feed];
  return (
    <PressableScale onPress={onRefresh} disabled={refreshing} accessibilityLabel="Refresh comments" style={{ alignSelf: 'center', padding: Spacing.md }}>
      <AppText variant="smallStrong" color={FEED.fg}>
        {refreshing ? 'Refreshing…' : 'Refresh comments'}
      </AppText>
    </PressableScale>
  );
}

const COMMENT_AVATAR = 36;
const REPLY_AVATAR = 30;

const useStyles = createStyles((c, scheme) => ({
  flex: { flex: 1 },
  composer: { gap: Spacing.sm },
  replying: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    paddingHorizontal: Spacing.md,
    paddingVertical: space.sm,
    borderRadius: Radius.pill,
    backgroundColor: c.surfaceRaised,
    alignSelf: 'flex-start',
    maxWidth: '100%',
  },
  inputRow: { flexDirection: 'row', alignItems: 'flex-end', gap: Spacing.sm },
  thread: { gap: Spacing.sm },
  reply: { marginLeft: COMMENT_AVATAR + space.sm },
  comment: { flexDirection: 'row', gap: Spacing.sm, alignItems: 'flex-start' },
  bubble: {
    gap: space.xxs,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    borderRadius: Radius.md,
    backgroundColor: c.surface,
    ...softShadow(scheme),
  },
  commentActions: { flexDirection: 'row', alignItems: 'center', gap: Spacing.lg, paddingHorizontal: Spacing.sm, paddingTop: space.xs },
}));

export default withStudyMode(PostScreen, 'post');
