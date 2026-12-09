import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { Reveal, VaultLoader } from '@/components/motion';
import { Screen, StackHeader } from '@/components/screen';
import { CampusPostCard, ErrorNote, MenuSheet, OfflineNote, ReportSheet, SocialGate, UserAvatar, when, type MenuItem } from '@/components/social';
import { AppText } from '@/components/text';
import { Badge, Card, EmptyState, GhostButton, IconButton, PrimaryButton, SectionHeader } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { toSocialError } from '@/services/social/client';
import { block, fetchBlocked, unblock } from '@/services/social/moderation';
import { announcePost, loadFeed, onPostChange, setLiked, withLike } from '@/services/social/posts';
import { fetchProfile } from '@/services/social/profiles';
import type { FeedPost, ReportTarget, SocialProfile } from '@/services/social/types';
import { useSocial } from '@/store/social-store';
import { createStyles, useColors } from '@/theme';
import { confirmAction } from '@/utils/confirm';
import { haptic } from '@/utils/haptics';
import { levelText } from '@/utils/profile';

/** A student's campus profile: who they are, their school and level, About you and their posts. */
export default function UserProfileScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return (
    <Screen header={<StackHeader title="Profile" ai={false} />}>
      <SocialGate>
        <ProfileView key={id} id={id} />
      </SocialGate>
    </Screen>
  );
}

function ProfileView({ id }: { id: string }) {
  const styles = useStyles();
  const colors = useColors();
  const social = useSocial();
  const [profile, setProfile] = useState<SocialProfile | null>(null);
  const [posts, setPosts] = useState<FeedPost[]>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'missing'>('loading');
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [blocked, setBlocked] = useState(false);
  const [menu, setMenu] = useState(false);
  const [reporting, setReporting] = useState<{ kind: ReportTarget; id: string; label: string } | null>(null);
  const [reload, setReload] = useState(0);
  const mine = id === social.userId;

  useEffect(() => {
    let alive = true;
    Promise.all([fetchProfile(id), loadFeed({ scope: 'all', authorId: id }).catch(() => null), mine ? Promise.resolve([]) : fetchBlocked().catch(() => [])])
      .then(([result, page, blockedList]) => {
        if (!alive) return;
        setProfile(result.profile);
        setOffline(result.offline || !!page?.offline);
        setPosts(page?.posts ?? []);
        setBlocked(blockedList.some((u) => u.id === id));
        setState(result.profile ? 'ready' : 'missing');
        setError(null);
      })
      .catch((e: unknown) => {
        if (!alive) return;
        setError(toSocialError(e).message);
        setState('missing');
      });
    return () => {
      alive = false;
    };
  }, [id, mine, reload]);

  useEffect(
    () =>
      onPostChange((change) => {
        if (change.kind === 'deleted') setPosts((list) => list.filter((p) => p.id !== change.id));
        else if (change.kind === 'updated') setPosts((list) => list.map((p) => (p.id === change.post.id ? change.post : p)));
        else if (change.post.author_id === id) setPosts((list) => [change.post, ...list.filter((p) => p.id !== change.post.id)]);
      }),
    [id],
  );

  const like = async (post: FeedPost) => {
    const next = withLike(post, !post.liked_by_me);
    announcePost({ kind: 'updated', post: next });
    try {
      await setLiked(post.id, next.liked_by_me);
    } catch (e) {
      announcePost({ kind: 'updated', post });
      setError(toSocialError(e).message);
    }
  };

  const toggleBlock = async () => {
    if (!profile) return;
    if (!blocked) {
      const ok = await confirmAction(
        `Block @${profile.username}?`,
        "You won't see each other's posts, comments or messages, and they can't reply to you. They aren't told.",
        'Block',
      );
      if (!ok) return;
    }
    try {
      if (blocked) await unblock(profile.id);
      else await block(profile.id);
      haptic.success();
      setBlocked(!blocked);
      if (!blocked) setPosts([]);
      else setReload((n) => n + 1);
    } catch (e) {
      setError(toSocialError(e).message);
    }
  };

  if (state === 'loading') return <VaultLoader label="Loading profile…" />;
  if (!profile) {
    return (
      <EmptyState
        icon="person"
        title={offline ? "You're offline" : 'Profile not found'}
        body={error ?? (offline ? 'This profile loads when you are back online.' : 'This account may have been deleted.')}
        action="Go back"
        onAction={() => router.back()}
      />
    );
  }

  const name = profile.display_name || `@${profile.username}`;
  const study = [profile.department, levelText(profile.level ?? undefined)].filter(Boolean).join(' · ');
  const items: MenuItem[] = [
    { label: `Report @${profile.username}`, icon: 'flag', onPress: () => setReporting({ kind: 'profile', id: profile.id, label: `@${profile.username}` }) },
    { label: blocked ? `Unblock @${profile.username}` : `Block @${profile.username}`, icon: 'lock', tone: blocked ? undefined : 'danger', onPress: toggleBlock },
  ];

  return (
    <>
      {offline ? <OfflineNote /> : null}
      {error ? <ErrorNote message={error} onRetry={() => setReload((n) => n + 1)} /> : null}
      <Reveal>
        <Card style={styles.head}>
          <UserAvatar url={profile.avatar_url} name={name} size={84} />
          <View style={styles.headText}>
            <View style={styles.nameRow}>
              <AppText variant="title" numberOfLines={2} style={styles.shrink}>
                {name}
              </AppText>
              {!mine ? <IconButton icon="grid" label="More" onPress={() => setMenu(true)} size={34} /> : null}
            </View>
            <AppText variant="bodyStrong" color={colors.electric}>
              @{profile.username}
            </AppText>
            <View style={styles.badges}>
              <Badge label={profile.role === 'lecturer' ? 'Lecturer' : 'Student'} />
              {blocked ? <Badge label="Blocked" tone="danger" /> : null}
            </View>
          </View>
        </Card>
      </Reveal>

      <Reveal index={1}>
        <Card style={styles.details}>
          {profile.school_name ? <Detail label="School" value={profile.school_name} /> : null}
          {profile.faculty ? <Detail label="Faculty" value={profile.faculty} /> : null}
          {study ? <Detail label="Department & level" value={study} /> : null}
          <Detail label="About" value={profile.bio || (mine ? 'Add a few words about yourself.' : 'No bio yet.')} muted={!profile.bio} />
          {profile.created_at ? <Detail label="Joined" value={`${when(profile.created_at)} ago`} /> : null}
        </Card>
      </Reveal>

      {mine ? (
        <Reveal index={2}>
          <PrimaryButton label="Edit profile" icon="edit" onPress={() => router.push('/social/profile-edit')} />
        </Reveal>
      ) : blocked ? (
        <Reveal index={2}>
          <GhostButton label="Unblock" icon="lock" onPress={toggleBlock} />
        </Reveal>
      ) : null}

      <Reveal index={3}>
        <SectionHeader title={mine ? 'Your posts' : 'Posts'} />
      </Reveal>
      {posts.length === 0 ? (
        <AppText variant="small">{blocked ? 'Posts are hidden while this account is blocked.' : mine ? "You haven't posted yet." : 'No posts yet.'}</AppText>
      ) : (
        posts.map((post, i) => (
          <Reveal key={post.id} index={4 + Math.min(i, 6)}>
            <CampusPostCard post={post} onLike={() => like(post)} />
          </Reveal>
        ))
      )}

      <MenuSheet visible={menu} title={name} items={items} onClose={() => setMenu(false)} />
      <ReportSheet target={reporting} onClose={() => setReporting(null)} />
      <RefreshHint onRefresh={() => setReload((n) => n + 1)} />
    </>
  );
}

function Detail({ label, value, muted }: { label: string; value: string; muted?: boolean }) {
  const colors = useColors();
  return (
    <View style={{ gap: 2 }}>
      <AppText variant="caption" color={colors.textMuted}>
        {label}
      </AppText>
      <AppText variant="body" color={muted ? colors.textMuted : colors.text}>
        {value}
      </AppText>
    </View>
  );
}

/** A quiet "Refresh" link at the end of the profile. */
function RefreshHint({ onRefresh }: { onRefresh: () => void }) {
  return <GhostButton label="Refresh" icon="refresh" onPress={onRefresh} />;
}

const useStyles = createStyles(() => ({
  shrink: { flexShrink: 1 },
  head: { flexDirection: 'row', alignItems: 'center', gap: Spacing.lg },
  headText: { flex: 1, gap: 4 },
  nameRow: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.sm, justifyContent: 'space-between' },
  badges: { flexDirection: 'row', gap: Spacing.sm, marginTop: 2 },
  details: { gap: Spacing.md },
}));
