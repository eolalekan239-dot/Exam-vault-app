/**
 * Building blocks for campus social: avatars, the post card, link cards, the save/download
 * button, the report and menu sheets, and the gate that asks students to sign in or make a
 * profile before they can post.
 */
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { Linking, Share, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { Icon, type IconName } from '@/components/icon';
import { usePop } from '@/components/motion';
import { Avatar } from '@/components/post-card';
import { AvatarCluster } from '@/ui/avatar';
import { PressableScale } from '@/components/pressable-scale';
import { RemoteImage } from '@/components/remote-image';
import { Sheet } from '@/components/sheet';
import { AppText } from '@/components/text';
import { Badge, Card, GhostButton, IconBadge, PrimaryButton, TextField } from '@/components/ui';
import { Radius, Spacing } from '@/constants/theme';
import { downloadFile, saveImageToPhone } from '@/services/social/media';
import { report } from '@/services/social/moderation';
import { REPORT_REASONS, topicLabel, type FeedPost, type ReportReason, type ReportTarget } from '@/services/social/types';
import { formatBytes, isVideoLink, linkHost } from '@/services/social/validate';
import { toSocialError } from '@/services/social/client';
import { useStore } from '@/store/app-store';
import { useSocial } from '@/store/social-store';
import { createStyles, useColors } from '@/theme';
import { haptic } from '@/utils/haptics';
import { openPortal } from '@/utils/portal';
import { timeAgo } from '@/utils/time';
import { accents, alpha, moduleAccent, space, tint, type AccentName } from '@/theme/tokens';
import { PageSkeleton, Shimmer } from '@/ui/skeleton';

/** Campus social (the feed, posts and profiles) is pink. */
const FEED = accents[moduleAccent.feed];

/** "5m", "2h", "3d" from a server timestamp. */
export function when(iso: string) {
  const at = Date.parse(iso);
  return Number.isFinite(at) ? timeAgo(at) : '';
}

/** "just now", "5m ago", "3d ago", or the date ("12 Dec") for anything older than a week. */
export function whenAgo(iso: string) {
  const t = when(iso);
  return /^\d+[mhd]$/.test(t) ? `${t} ago` : t;
}

/** A smaller copy of a Cloudinary photo for lists (the original stays full size). */
export function cloudinarySized(url: string, width: number) {
  return url.replace('/image/upload/', `/image/upload/c_limit,w_${Math.round(width)},q_auto/`);
}

export function openProfile(id: string) {
  router.push({ pathname: '/user/[id]', params: { id } });
}

export function openPost(id: string) {
  router.push({ pathname: '/social/post/[id]', params: { id } });
}

/** A photo avatar, or the person's initials when they have none (or it fails to load). */
export function UserAvatar({ url, name, size = 40, onPress }: { url?: string | null; name: string; size?: number; onPress?: () => void }) {
  const styles = useStyles();
  const [failed, setFailed] = useState(false);
  const face =
    url && !failed ? (
      <Image
        source={{ uri: url }}
        style={[styles.avatarImage, { width: size, height: size, borderRadius: size / 2 }]}
        contentFit="cover"
        transition={150}
        onError={() => setFailed(true)}
        accessibilityIgnoresInvertColors
      />
    ) : (
      <Avatar name={name || '?'} size={size} />
    );
  if (!onPress) return face;
  return (
    <PressableScale scaleTo={0.92} onPress={onPress} accessibilityLabel={`Open ${name}'s profile`} hitSlop={4}>
      {face}
    </PressableScale>
  );
}

/** "You're offline" with what is being shown instead. */
export function OfflineNote({ text = "You're offline. Showing what was saved on this phone." }: { text?: string }) {
  const styles = useStyles();
  const colors = useColors();
  return (
    <View style={styles.offline} accessibilityRole="alert">
      <Icon name="dataSaver" size={16} color={colors.textSecondary} />
      <AppText variant="small" style={styles.flex}>
        {text}
      </AppText>
    </View>
  );
}

/** An error line with an optional retry. */
export function ErrorNote({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const styles = useStyles();
  const colors = useColors();
  return (
    <View style={styles.errorNote} accessibilityRole="alert">
      <Icon name="info" size={16} color={colors.danger} />
      <AppText variant="small" color={colors.danger} style={styles.flex}>
        {message}
      </AppText>
      {onRetry ? (
        <PressableScale onPress={onRetry} accessibilityLabel="Try again" hitSlop={8}>
          <AppText variant="smallStrong" color={colors.accent}>
            Try again
          </AppText>
        </PressableScale>
      ) : null}
    </View>
  );
}

/**
 * Shows `children` only when campus social is set up, the student is signed in and (with
 * `needProfile`) has a campus profile. Otherwise it explains what's missing, with a button.
 */
export function SocialGate({ children, needProfile = true, intro }: { children: ReactNode; needProfile?: boolean; intro?: string }) {
  const social = useSocial();
  if (!social.configured) {
    return (
      <GateCard
        icon="people"
        title="Campus social is coming"
        body={
          social.secretKeyRefused
            ? "This build was given a secret Supabase key, which must never be in an app, so campus social is switched off. Use the public anon key instead."
            : 'Posts, chat rooms, link directories and notifications switch on once this build is connected to the SchoolVault campus server.'
        }
      />
    );
  }
  if (social.server === 'not_ready') {
    return (
      <GateCard
        icon="clock"
        title="Campus social is almost ready"
        body="The campus server is still being set up. Your courses, CBT practice, notes and SchoolVault AI work as usual. Check back soon."
        action="Check again"
        onAction={social.recheckServer}
      />
    );
  }
  if (!social.ready) return <PageSkeleton label="Checking your account…" />;
  if (!social.userId) {
    return (
      <GateCard
        icon="person"
        title="Join the campus conversation"
        body={intro ?? 'Sign in or create a free account to post, comment, chat with students from every school and get notified when people reply.'}
        action="Sign in or create account"
        onAction={() => router.push('/social/account')}
      />
    );
  }
  if (needProfile && !social.profile) {
    if (!social.profileChecked) {
      return social.online ? <PageSkeleton shape="profile" label="Loading your profile…" /> : <OfflineNote text="You're offline. Your campus profile loads when you're back online." />;
    }
    return (
      <GateCard
        icon="edit"
        title="Set up your campus profile"
        body="Pick a @username and tell other students about you. Your school, department and level help classmates find you."
        action="Create profile"
        onAction={() => router.push('/social/profile-edit')}
      />
    );
  }
  return <>{children}</>;
}

function GateCard({ icon, title, body, action, onAction }: { icon: IconName; title: string; body: string; action?: string; onAction?: () => void }) {
  const styles = useStyles();
  return (
    <Card style={styles.gate}>
      <IconBadge name={icon} size={52} />
      <AppText variant="heading" style={styles.center}>
        {title}
      </AppText>
      <AppText variant="small" style={styles.center}>
        {body}
      </AppText>
      {action && onAction ? <PrimaryButton label={action} onPress={onAction} style={styles.gateButton} /> : null}
    </Card>
  );
}

/** A tappable web link: videos and heavy resources are shared this way, never uploaded. */
export function LinkCard({
  url,
  title,
  note,
  accent = moduleAccent.feed,
}: {
  url: string;
  title?: string | null;
  note?: string | null;
  /** The screen's accent for the link icon (videos keep the electric play icon). */
  accent?: AccentName;
}) {
  const styles = useStyles();
  const colors = useColors();
  const video = isVideoLink(url);
  const host = linkHost(url);
  return (
    <PressableScale
      highlight
      onPress={() => openPortal(url, title || host)}
      accessibilityLabel={`Open ${video ? 'video' : 'link'}: ${title || host}`}
      style={styles.linkCard}>
      <View style={[styles.linkIcon, { backgroundColor: video ? alpha(colors.electric, 0.14) : tint(accent) }]}>
        <Icon name={video ? 'play' : 'link'} size={18} color={video ? colors.electric : accents[accent].fg} />
      </View>
      <View style={styles.flex}>
        <AppText variant="smallStrong" numberOfLines={2}>
          {title || host}
        </AppText>
        <AppText variant="small" numberOfLines={1}>
          {video ? `Video · ${host}` : host}
          {note ? ` · ${note}` : ''}
        </AppText>
      </View>
      <Icon name="openExternal" size={16} color={colors.textMuted} />
    </PressableScale>
  );
}

type SaveState = { status: 'idle' } | { status: 'busy' } | { status: 'done'; text: string } | { status: 'error'; text: string; settings?: boolean };

/** Saves a feed photo to the phone's gallery, or downloads a file, with clear progress. */
export function SaveButton({ kind, url, name, mime, compact }: { kind: 'image' | 'file'; url: string; name?: string | null; mime?: string | null; compact?: boolean }) {
  const styles = useStyles();
  const colors = useColors();
  const [state, setState] = useState<SaveState>({ status: 'idle' });
  const label = kind === 'image' ? 'Save photo' : 'Download';
  const run = async () => {
    if (state.status === 'busy') return;
    if (state.status === 'error' && state.settings) {
      Linking.openSettings().catch(() => {});
      return;
    }
    setState({ status: 'busy' });
    const outcome = kind === 'image' ? await saveImageToPhone(url) : await downloadFile(url, name || 'file', mime);
    if (outcome.ok) {
      haptic.success();
      setState({ status: 'done', text: outcome.how === 'gallery' ? 'Saved to Photos' : outcome.how === 'shared' ? 'Ready to save' : 'Opened' });
    } else {
      haptic.error();
      setState({ status: 'error', text: outcome.problem, settings: outcome.settings });
    }
  };
  const icon: IconName = state.status === 'done' ? 'checkCircle' : kind === 'image' ? 'download' : 'download';
  return (
    <View style={compact ? styles.saveCompactWrap : styles.saveWrap}>
      <PressableScale
        onPress={run}
        accessibilityLabel={state.status === 'busy' ? 'Saving' : label}
        accessibilityState={{ busy: state.status === 'busy' }}
        style={[styles.saveButton, compact && styles.saveButtonCompact]}>
        <Icon name={icon} size={15} color={state.status === 'busy' ? colors.textMuted : state.status === 'done' ? colors.success : FEED.fg} />
        {state.status === 'busy' ? <Shimmer strength={0.14} /> : null}
        <AppText variant="smallStrong" color={state.status === 'done' ? colors.success : colors.text}>
          {state.status === 'busy' ? 'Saving…' : state.status === 'done' ? state.text : state.status === 'error' && state.settings ? 'Open settings' : label}
        </AppText>
      </PressableScale>
      {state.status === 'error' ? (
        <AppText variant="small" color={colors.danger} style={compact ? styles.saveErrorCompact : undefined}>
          {state.text}
        </AppText>
      ) : null}
    </View>
  );
}

/** A post in the campus feed (and, with `full`, on its own page). */
export function CampusPostCard({
  post,
  full,
  onLike,
  onTag,
  onMore,
}: {
  post: FeedPost;
  full?: boolean;
  onLike: () => void;
  onTag?: (tag: string) => void;
  onMore?: () => void;
}) {
  const styles = useStyles();
  const colors = useColors();
  const { data } = useStore();
  const heart = usePop();
  const name = post.author_name || `@${post.author_username}`;
  const ratio = post.media_width && post.media_height ? Math.min(1.9, Math.max(0.75, post.media_width / post.media_height)) : 4 / 3;
  const open = full ? undefined : () => openPost(post.id);
  const meta = [`@${post.author_username}`, post.author_school_name, when(post.created_at)].filter(Boolean).join(' · ');
  return (
    <View style={styles.card}>
      <View style={styles.head}>
        <UserAvatar url={post.author_avatar_url} name={name} onPress={() => openProfile(post.author_id)} />
        <PressableScale onPress={() => openProfile(post.author_id)} accessibilityLabel={`Open ${name}'s profile`} style={styles.flex}>
          <View style={styles.nameRow}>
            <AppText variant="bodyStrong" numberOfLines={1} style={styles.shrink}>
              {name}
            </AppText>
            {post.author_role === 'lecturer' ? <Badge label="Lecturer" tone="muted" /> : null}
          </View>
          <AppText variant="small" numberOfLines={1}>
            {meta}
          </AppText>
        </PressableScale>
        {onMore ? (
          <PressableScale onPress={onMore} accessibilityLabel="More actions" hitSlop={10} style={styles.more}>
            <Icon name="more" size={18} color={colors.textMuted} />
          </PressableScale>
        ) : null}
      </View>

      {/* The tags and the text sit side by side, not one inside the other, so each tag stays
          its own button (for screen readers too) and the text is read out, not just "Open post". */}
      <View style={styles.bodyBlock}>
        <View style={styles.tagRow}>
          <Badge label={topicLabel(post.topic)} tone="accent" />
          {post.tags.map((tag) => (
            <PressableScale key={tag} onPress={onTag ? () => onTag(tag) : undefined} disabled={!onTag} accessibilityLabel={`Posts tagged ${tag}`} hitSlop={4}>
              <AppText variant="smallStrong" color={colors.electric}>
                #{tag}
              </AppText>
            </PressableScale>
          ))}
        </View>
        {post.body && open ? (
          <PressableScale onPress={open} accessibilityHint="Opens the post and its comments">
            <AppText variant="body" numberOfLines={8}>
              {post.body}
            </AppText>
          </PressableScale>
        ) : post.body ? (
          <AppText variant="body" selectable={full}>
            {post.body}
          </AppText>
        ) : null}
      </View>

      {post.media_url ? (
        <View>
          {full ? (
            <RemoteImage src={post.media_url} dataSaver={data.dataSaver} label="photo" fit="contain" />
          ) : (
            <RemoteImageFixed src={cloudinarySized(post.media_url, 1080)} ratio={ratio} dataSaver={data.dataSaver} onOpen={open} />
          )}
          <View style={styles.mediaActions}>
            <SaveButton kind="image" url={post.media_url} compact />
          </View>
        </View>
      ) : null}

      {post.link_url ? <LinkCard url={post.link_url} title={post.link_title} /> : null}

      {post.file_url ? (
        <View style={styles.fileRow}>
          <IconBadge name="paper" size={36} tone="muted" />
          <View style={styles.flex}>
            <AppText variant="smallStrong" numberOfLines={1}>
              {post.file_name || 'File'}
            </AppText>
            <AppText variant="small">{formatBytes(post.file_size)}</AppText>
          </View>
          <SaveButton kind="file" url={post.file_url} name={post.file_name} mime={post.file_mime} compact />
        </View>
      ) : null}

      <View style={styles.actions}>
        <PressableScale
          onPress={() => {
            heart.pop();
            haptic.select();
            onLike();
          }}
          accessibilityLabel={post.liked_by_me ? 'Unlike' : 'Like'}
          accessibilityState={{ selected: post.liked_by_me }}
          style={styles.action}>
          <Animated.View style={heart.style}>
            <Icon name={post.liked_by_me ? 'heartFill' : 'heart'} size={18} color={post.liked_by_me ? colors.notification : colors.textSecondary} />
          </Animated.View>
          <AppText variant="small">{post.like_count || 'Like'}</AppText>
        </PressableScale>
        <PressableScale onPress={open} disabled={!open} accessibilityLabel="Comments" style={styles.action}>
          <Icon name="quote" size={17} color={colors.textSecondary} />
          <AppText variant="small">{post.comment_count || (full ? 'Comments' : 'Comment')}</AppText>
        </PressableScale>
        <PressableScale
          onPress={() =>
            Share.share({ message: `${name} on SchoolVault: ${post.body}${post.link_url ? `\n${post.link_url}` : ''}${post.media_url ? `\n${post.media_url}` : ''}` }).catch(() => {})
          }
          accessibilityLabel="Share post"
          style={styles.action}>
          <Icon name="share" size={17} color={colors.textSecondary} />
          <AppText variant="small">Share</AppText>
        </PressableScale>
        {post.recent_commenters?.length ? (
          <PressableScale onPress={open} disabled={!open} accessibilityLabel={`${post.commenter_count ?? post.recent_commenters.length} students commented`} style={styles.faces}>
            <AvatarCluster
              layout="row"
              size={22}
              people={post.recent_commenters.map((p) => ({ id: p.id, name: p.name, url: p.avatar_url }))}
              total={post.commenter_count}
            />
          </PressableScale>
        ) : null}
      </View>
    </View>
  );
}

/** A feed photo at its own shape (known from the upload), loaded only on tap with data saver on. */
/**
 * A feed photo at a fixed shape. Tapping it opens the post (`onOpen`); with data saver on it
 * waits for a tap on "Load photo" first. The two are separate buttons, never one inside the
 * other.
 */
function RemoteImageFixed({ src, ratio, dataSaver, onOpen }: { src: string; ratio: number; dataSaver: boolean; onOpen?: () => void }) {
  const styles = useStyles();
  const colors = useColors();
  const [show, setShow] = useState(!dataSaver);
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  if (!show) {
    return (
      <PressableScale onPress={() => setShow(true)} accessibilityLabel="Load photo" style={styles.photoHolder}>
        <Icon name="dataSaver" size={18} color={colors.textMuted} />
        <AppText variant="small">Data saver is on. Tap to load the photo.</AppText>
      </PressableScale>
    );
  }
  const image = (
    <Image
      source={{ uri: src }}
      style={[styles.photo, { aspectRatio: ratio }]}
      contentFit="cover"
      transition={200}
      recyclingKey={src}
      onError={() => setFailed(true)}
      accessibilityIgnoresInvertColors
    />
  );
  return onOpen ? (
    <PressableScale onPress={onOpen} accessibilityLabel="Open post photo">
      {image}
    </PressableScale>
  ) : (
    image
  );
}

export type MenuItem = { label: string; icon: IconName; onPress: () => void; tone?: 'danger' };

/** A list of actions in a sheet (report, block, delete…). */
export function MenuSheet({
  visible,
  title,
  items,
  onClose,
  accent,
}: {
  visible: boolean;
  title: string;
  items: MenuItem[];
  onClose: () => void;
  /** The screen's accent for the row icons; the brand accent when left out. */
  accent?: AccentName;
}) {
  const styles = useStyles();
  const colors = useColors();
  return (
    <Sheet visible={visible} onClose={onClose} title={title}>
      <View style={styles.menu}>
        {items.map((item) => (
          <PressableScale
            key={item.label}
            highlight
            onPress={() => {
              haptic.tap();
              onClose();
              item.onPress();
            }}
            accessibilityLabel={item.label}
            style={styles.menuRow}>
            <Icon name={item.icon} size={18} color={item.tone === 'danger' ? colors.danger : accent ? accents[accent].fg : colors.accent} />
            <AppText variant="bodyStrong" color={item.tone === 'danger' ? colors.danger : colors.text}>
              {item.label}
            </AppText>
          </PressableScale>
        ))}
      </View>
    </Sheet>
  );
}

/** Asks why something is being reported, then sends the report to the moderators. */
export function ReportSheet({ target, onClose }: { target: { kind: ReportTarget; id: string; label: string } | null; onClose: () => void }) {
  const styles = useStyles();
  const colors = useColors();
  const [reason, setReason] = useState<ReportReason | null>(null);
  const [details, setDetails] = useState('');
  const [state, setState] = useState<{ status: 'idle' | 'busy' } | { status: 'done' | 'error'; text: string }>({ status: 'idle' });
  const close = () => {
    setReason(null);
    setDetails('');
    setState({ status: 'idle' });
    onClose();
  };
  const send = () => {
    if (!target || !reason) return;
    setState({ status: 'busy' });
    const note = details.trim() || undefined;
    report(target.kind, target.id, reason, note)
      .then((outcome) => {
        haptic.success();
        setState({
          status: 'done',
          text: outcome === 'already' ? "You've already reported this. Moderators will look at it." : 'Thanks. Moderators will look at it. Content that several students report is hidden straight away.',
        });
      })
      .catch((error: unknown) => {
        haptic.error();
        setState({ status: 'error', text: toSocialError(error).message });
      });
  };
  return (
    <Sheet visible={!!target} onClose={close} title={target ? `Report ${target.label}` : 'Report'}>
      {state.status === 'done' ? (
        <View style={styles.reportDone}>
          <Icon name="checkCircle" size={28} color={colors.success} />
          <AppText variant="body" style={styles.center}>
            {state.text}
          </AppText>
          <GhostButton label="Done" onPress={close} />
        </View>
      ) : (
        <View style={styles.menu}>
          <AppText variant="small">What&apos;s wrong with it?</AppText>
          <View style={styles.reasons}>
            {REPORT_REASONS.map((r) => (
              <PressableScale
                key={r.value}
                onPress={() => {
                  haptic.select();
                  setReason(r.value);
                }}
                accessibilityLabel={r.label}
                accessibilityState={{ selected: reason === r.value }}
                style={[styles.reason, reason === r.value && styles.reasonSelected]}>
                <AppText variant="smallStrong" color={reason === r.value ? colors.onAccent : colors.text}>
                  {r.label}
                </AppText>
              </PressableScale>
            ))}
          </View>
          <TextField value={details} onChangeText={setDetails} placeholder="Anything moderators should know (optional)" maxLength={500} multiline />
          {state.status === 'error' ? <ErrorNote message={state.text} /> : null}
          <PrimaryButton label="Send report" icon="flag" disabled={!reason} loading={state.status === 'busy'} onPress={send} />
        </View>
      )}
    </Sheet>
  );
}

const useStyles = createStyles((c) => ({
  flex: { flex: 1 },
  shrink: { flexShrink: 1 },
  center: { textAlign: 'center' },
  avatarImage: { backgroundColor: c.surfaceRaised },
  offline: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    padding: Spacing.md,
    borderRadius: Radius.md,
    backgroundColor: c.surfaceRaised,
  },
  errorNote: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    padding: Spacing.md,
    borderRadius: Radius.md,
    backgroundColor: c.dangerSoft,
  },
  gate: { alignItems: 'center', gap: Spacing.sm, paddingVertical: Spacing.xl },
  gateButton: { alignSelf: 'stretch', marginTop: Spacing.sm },
  card: {
    gap: Spacing.md,
    padding: Spacing.lg,
    borderRadius: Radius.lg,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.border,
  },
  head: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  nameRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  more: { padding: space.xs },
  bodyBlock: { gap: Spacing.sm },
  tagRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: Spacing.sm },
  photo: { width: '100%', borderRadius: Radius.md, backgroundColor: c.surfaceRaised },
  photoHolder: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    padding: Spacing.lg,
    borderRadius: Radius.md,
    backgroundColor: c.surfaceRaised,
  },
  mediaActions: { flexDirection: 'row', justifyContent: 'flex-end', marginTop: Spacing.sm },
  linkCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    padding: Spacing.md,
    borderRadius: Radius.md,
    backgroundColor: c.surfaceRaised,
    borderWidth: 1,
    borderColor: c.border,
  },
  linkIcon: { width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  fileRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    padding: Spacing.md,
    borderRadius: Radius.md,
    backgroundColor: c.surfaceRaised,
  },
  saveWrap: { gap: space.xs },
  saveCompactWrap: { alignItems: 'flex-end', gap: space.xs, maxWidth: 220 },
  saveButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: Spacing.md,
    paddingVertical: space.sm,
    borderRadius: Radius.pill,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.border,
    overflow: 'hidden',
  },
  saveButtonCompact: { paddingHorizontal: space.md, paddingVertical: space.sm },
  saveErrorCompact: { textAlign: 'right' },
  actions: { flexDirection: 'row', alignItems: 'center', gap: Spacing.lg, paddingTop: space.xxs },
  action: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: space.xs },
  faces: { marginLeft: 'auto', paddingVertical: space.xs },
  menu: { gap: Spacing.sm, paddingBottom: Spacing.sm },
  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    padding: Spacing.md,
    borderRadius: Radius.md,
    backgroundColor: c.surfaceRaised,
  },
  reasons: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  reason: {
    paddingHorizontal: Spacing.md,
    paddingVertical: space.sm,
    borderRadius: Radius.pill,
    backgroundColor: c.surfaceRaised,
    borderWidth: 1,
    borderColor: c.border,
  },
  reasonSelected: { backgroundColor: c.accentFill, borderColor: c.accentFill },
  reportDone: { alignItems: 'center', gap: Spacing.md, paddingVertical: Spacing.lg },
}));
