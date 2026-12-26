import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { FriendActions } from '@/components/friends';
import { Reveal } from '@/components/motion';
import { Screen, StackHeader } from '@/components/screen';
import { CampusPostCard, ErrorNote, MenuSheet, OfflineNote, ReportSheet, SocialGate, whenAgo, type MenuItem } from '@/components/social';
import { withStudyMode } from '@/components/study-mode';
import { AppText } from '@/components/text';
import { EmptyState } from '@/components/ui';
import { LecturerCardSection } from '@/components/workspace/lecturer-card';
import { getInstitution } from '@/data/institutions';
import { useFriendship } from '@/hooks/use-friendship';
import { toSocialError } from '@/services/social/client';
import { block, fetchBlocked, unblock } from '@/services/social/moderation';
import { announcePost, loadFeed, onPostChange, setLiked, withLike } from '@/services/social/posts';
import { fetchProfile } from '@/services/social/profiles';
import type { FeedPost, ReportTarget, SocialProfile } from '@/services/social/types';
import { useSocial } from '@/store/social-store';
import { createStyles, useTokens } from '@/theme';
import { moduleAccent, space } from '@/theme/tokens';
import { Avatar } from '@/ui/avatar';
import { StatusPill, TrustBadge } from '@/ui/badges';
import { Button, IconButton } from '@/ui/button';
import { MetaRow } from '@/ui/meta-row';
import { PressableScale } from '@/ui/pressable-scale';
import { SkeletonCard, SkeletonRow } from '@/ui/skeleton';
import { confirmAction } from '@/utils/confirm';
import { haptic } from '@/utils/haptics';
import { levelText, publicRelationshipLabel, relationshipLabel } from '@/utils/profile';

/**
 * A student's campus profile: name and photo, badges, the friend buttons (or Edit profile on
 * your own), About, an overview of school, faculty, department and level, and their posts.
 */
function UserProfileScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [canMenu, setCanMenu] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  return (
    <Screen header={<StackHeader ai={false} right={canMenu ? <IconButton icon="more" label="More" variant="ghost" onPress={() => setMenuOpen(true)} /> : undefined} />}>
      <SocialGate>
        <ProfileView key={id} id={id} menuOpen={menuOpen} onCloseMenu={() => setMenuOpen(false)} onCanMenu={setCanMenu} />
      </SocialGate>
    </Screen>
  );
}

function ProfileView({
  id,
  menuOpen,
  onCloseMenu,
  onCanMenu,
}: {
  id: string;
  menuOpen: boolean;
  onCloseMenu: () => void;
  /** Tells the header whether to show its More button (other students' profiles only). */
  onCanMenu: (can: boolean) => void;
}) {
  const { accents, color } = useTokens();
  const FEED = accents[moduleAccent.feed];
  const styles = useStyles();
  const social = useSocial();
  const [profile, setProfile] = useState<SocialProfile | null>(null);
  const [posts, setPosts] = useState<FeedPost[]>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'missing'>('loading');
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [blocked, setBlocked] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [reporting, setReporting] = useState<{ kind: ReportTarget; id: string; label: string } | null>(null);
  const [reload, setReload] = useState(0);
  const mine = id === social.userId;
  const friendship = useFriendship(mine || blocked ? null : id);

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

  // The header's More button opens this profile's menu (report, block), for other students only.
  const canMenu = !mine && !!profile;
  useEffect(() => {
    onCanMenu(canMenu);
  }, [canMenu, onCanMenu]);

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
        "You won't see each other's posts, comments or messages, and any friendship between you ends. They aren't told.",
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

  if (state === 'loading') {
    return (
      <View style={styles.loading} accessibilityLabel="Loading profile" accessible>
        <SkeletonRow lines={3} />
        <SkeletonCard />
        <SkeletonCard />
      </View>
    );
  }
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
  const school = getInstitution(profile.school_id ?? undefined);
  const level = levelText(profile.level ?? undefined);
  const study = [profile.department, level].filter(Boolean).join(' · ');
  const items: MenuItem[] = [
    { label: `Report @${profile.username}`, icon: 'flag', onPress: () => setReporting({ kind: 'profile', id: profile.id, label: `@${profile.username}` }) },
    { label: blocked ? `Unblock @${profile.username}` : `Block @${profile.username}`, icon: 'lock', tone: blocked ? undefined : 'danger', onPress: toggleBlock },
  ];
  const person = { id: profile.id, username: profile.username, display_name: profile.display_name, avatar_url: profile.avatar_url, school_name: profile.school_name };
  const bio = profile.bio.trim();
  const longBio = bio.length > 220;
  // Optional. Others see only Single or In a relationship (not Prefer not to say, nor while
  // blocked); the student sees their own choice, with who can see it.
  const relationship = mine ? relationshipLabel(profile.relationship_status) : blocked ? '' : publicRelationshipLabel(profile.relationship_status);
  const relationshipNote = mine && relationship ? (publicRelationshipLabel(profile.relationship_status) ? 'Signed-in students see this' : 'Only you see this') : undefined;

  return (
    <>
      {offline ? <OfflineNote /> : null}
      {error ? <ErrorNote message={error} onRetry={() => setReload((n) => n + 1)} /> : null}

      <Reveal style={styles.head}>
        <View style={styles.headText}>
          <AppText variant="title">
            {name}
          </AppText>
          <AppText variant="caption" color={color.textMuted}>
            @{profile.username}
            {profile.created_at ? ` · Joined ${whenAgo(profile.created_at)}` : ''}
          </AppText>
        </View>
        <Avatar name={name} url={profile.avatar_url} size={76} ring={friendship.status === 'friends'} />
      </Reveal>

      <Reveal index={1} style={styles.badges}>
        <TrustBadge icon={profile.role === 'lecturer' ? 'verified' : 'graduation'} label={profile.role === 'lecturer' ? 'Lecturer' : 'Student'} />
        {school || profile.school_name ? <TrustBadge icon="school" label={school?.acronym ?? profile.school_name ?? ''} /> : null}
        {level ? <TrustBadge icon="layers" label={level} tone="neutral" /> : null}
        {friendship.status === 'friends' ? <TrustBadge icon="personCheck" label="Friends" tone="success" /> : null}
        {blocked ? <StatusPill label="Blocked" tone="danger" icon="lock" /> : null}
      </Reveal>

      <Reveal index={2}>
        {mine ? (
          <Button label="Edit profile" icon="edit" pill onPress={() => router.push('/social/profile-edit')} />
        ) : blocked ? (
          <Button label="Unblock" icon="lockOpen" variant="secondary" pill onPress={toggleBlock} />
        ) : (
          <FriendActions person={person} friendship={friendship} />
        )}
      </Reveal>
      {friendship.error ? <ErrorNote message={friendship.error} /> : null}

      <View style={styles.divider} />

      <Reveal index={3} style={styles.block}>
        <AppText variant="headline">About</AppText>
        <AppText variant="body" color={bio ? color.text : color.textMuted} numberOfLines={longBio && !aboutOpen ? 4 : undefined}>
          {bio || (mine ? 'Add a few words about yourself.' : 'No bio yet.')}
        </AppText>
        {longBio ? (
          <PressableScale onPress={() => setAboutOpen((v) => !v)} hitSlop={10} accessibilityLabel={aboutOpen ? 'Show less' : 'Read more'}>
            <AppText variant="label" color={FEED.fg}>
              {aboutOpen ? 'Show less' : 'Read more'}
            </AppText>
          </PressableScale>
        ) : null}
        {relationship ? (
          <MetaRow icon="heart" title={relationship} subtitle={relationshipNote} accessibilityLabel={`Relationship status: ${relationship}${relationshipNote ? `. ${relationshipNote}` : ''}`} />
        ) : null}
      </Reveal>

      <Reveal index={4} style={styles.block}>
        <AppText variant="headline">Overview</AppText>
        <View>
          {profile.school_name ? <MetaRow icon="school" title={profile.school_name} /> : null}
          {profile.faculty ? <MetaRow icon="building" title={profile.faculty} /> : null}
          {study ? <MetaRow icon="book" title={study} /> : null}
          <MetaRow icon="feed" title={posts.length === 1 ? '1 post' : `${posts.length} posts`} />
          {profile.created_at ? (
            <MetaRow
              icon="calendar"
              title={`Joined ${new Date(profile.created_at).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}`}
            />
          ) : null}
        </View>
      </Reveal>

      {profile.role === 'lecturer' && !blocked ? <LecturerCardSection userId={profile.id} mine={mine} index={5} /> : null}

      <View style={styles.divider} />

      <Reveal index={5}>
        <AppText variant="headline">{mine ? 'Your posts' : 'Posts'}</AppText>
      </Reveal>
      {posts.length === 0 ? (
        <AppText variant="caption" color={color.textMuted}>
          {blocked ? 'Posts are hidden while this account is blocked.' : mine ? "You haven't posted yet." : 'No posts yet.'}
        </AppText>
      ) : (
        posts.map((post, i) => (
          <Reveal key={post.id} index={6 + Math.min(i, 6)}>
            <CampusPostCard post={post} onLike={() => like(post)} />
          </Reveal>
        ))
      )}

      <Button label="Refresh" icon="refresh" variant="ghost" onPress={() => setReload((n) => n + 1)} />

      <MenuSheet visible={menuOpen} title={name} items={items} onClose={onCloseMenu} accent={moduleAccent.feed} />
      <ReportSheet target={reporting} onClose={() => setReporting(null)} />
    </>
  );
}

const useStyles = createStyles((_c, _scheme, { color }) => ({
  loading: { gap: space.lg },
  head: { flexDirection: 'row', alignItems: 'center', gap: space.lg },
  headText: { flex: 1, gap: space.xs },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: color.border },
  block: { gap: space.sm },
}));

export default withStudyMode(UserProfileScreen, 'profiles');
