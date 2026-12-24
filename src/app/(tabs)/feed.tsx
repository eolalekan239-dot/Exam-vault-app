import { LinearGradient } from 'expo-linear-gradient';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { RefreshControl, View } from 'react-native';
import Animated, { FadeIn, ZoomIn } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { CampusFeed } from '@/components/campus-feed';
import { Icon } from '@/components/icon';
import { Reveal } from '@/components/motion';
import { openArticle, SchoolNews } from '@/components/news';
import { Avatar, PostCard } from '@/components/post-card';
import { PressableScale } from '@/components/pressable-scale';
import { AppHeader, Screen } from '@/components/screen';
import { StudyModePaused } from '@/components/study-mode';
import { Segmented } from '@/components/segmented';
import { AppText } from '@/components/text';
import { Badge, Card, EmptyState, GhostButton, PrimaryButton, IconBadge, ListRow, SectionHeader } from '@/components/ui';
import { Motion, Radius, Spacing, TAB_BAR_HEIGHT } from '@/constants/theme';
import { officialPosts, type FeedPost } from '@/data/official-feed';
import { useActiveSchool } from '@/hooks/use-active-school';
import { useCampusFeed } from '@/hooks/use-campus-feed';
import { useSchoolNews } from '@/hooks/use-school-news';
import { SOCIAL_CONFIGURED } from '@/services/social/config';
import { useStudyMode } from '@/services/studyMode';
import { useStore } from '@/store/app-store';
import { useSocial } from '@/store/social-store';
import type { Page } from '@/store/types';
import { createStyles, useColors, useGradients, useTokens } from '@/theme';
import { Fab } from '@/ui/button';
import { confirmAction } from '@/utils/confirm';
import { haptic } from '@/utils/haptics';
import { PAGE_KIND_LABEL } from '@/utils/pages';
import { moduleAccent, softShadow, space } from '@/theme/tokens';

type Segment = 'campus' | 'feed' | 'news' | 'pages';

const SEGMENTS: Segment[] = ['campus', 'feed', 'news', 'pages'];
/** Campus social opens first once this build is connected to the campus server. */
const FIRST: Segment = SOCIAL_CONFIGURED ? 'campus' : 'feed';

function openPage(id: string) {
  router.push({ pathname: '/page/[id]', params: { id } });
}

export default function FeedScreen() {
  const { accents } = useTokens();
  const FEED = accents[moduleAccent.feed];
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const { data, dispatch } = useStore();
  const params = useLocalSearchParams<{ tab?: string; tag?: string }>();
  const colors = useColors();
  const initial = params.tag ? 'campus' : (SEGMENTS.find((s) => s === params.tab) ?? FIRST);
  const [segment, setSegment] = useState<Segment>(initial);
  // Study Mode pauses the Campus part (posts from students); News, For you and Pages stay open.
  const study = useStudyMode();
  const paused = study.locked;
  const campus = useCampusFeed(segment === 'campus' && study.ready && !paused);
  // "My pages" in My Vault, news alerts and tags on campus posts open this tab on their part.
  const [tabParam, setTabParam] = useState(params.tab);
  const [tagParam, setTagParam] = useState<string | undefined>(undefined);
  if (params.tab !== tabParam) {
    setTabParam(params.tab);
    const next = SEGMENTS.find((s) => s === params.tab);
    if (next) setSegment(next);
  }
  if (params.tag !== tagParam) {
    setTagParam(params.tag);
    if (params.tag) {
      setSegment('campus');
      campus.setSearch(`#${params.tag}`);
    }
  }
  const school = useActiveSchool();
  const news = useSchoolNews(school);
  const [opened, setOpened] = useState<string[]>([]);

  const pages = new Map(data.pages.map((page) => [page.id, page]));
  const pagePosts: FeedPost[] = data.posts
    .filter((post) => data.joinedPages.includes(post.pageId) && pages.has(post.pageId))
    .map((post) => ({ ...post, pageName: pages.get(post.pageId)?.name ?? 'Page', verified: false, own: true }));
  const official = officialPosts(data.profile.track);

  const like = (id: string) => dispatch({ type: 'toggleLike', postId: id });
  const remove = (id: string) =>
    confirmAction('Delete this post?', 'It will be removed from your page.').then((ok) => {
      if (ok) dispatch({ type: 'deletePost', postId: id });
    });

  return (
    <View style={styles.flex}>
      <Screen
        tab
        header={<AppHeader />}
        contentStyle={{ paddingBottom: TAB_BAR_HEIGHT + insets.bottom + 104 }}
        refreshControl={
          segment === 'news' ? (
            <RefreshControl refreshing={news.refreshing} onRefresh={news.refresh} tintColor={FEED.fg} colors={[colors.accentFill]} progressBackgroundColor={colors.surface} />
          ) : segment === 'campus' && campus.canLoad && !paused ? (
            <RefreshControl refreshing={campus.refreshing} onRefresh={campus.refresh} tintColor={colors.electric} colors={[colors.electric]} progressBackgroundColor={colors.surface} />
          ) : undefined
        }>
        <Reveal>
          <View style={styles.title}>
            <AppText variant="display">Campus Feed</AppText>
            <AppText variant="small">Students from every school, plus SchoolVault updates, school news and your pages.</AppText>
          </View>
        </Reveal>
        <Reveal index={1}>
          <Segmented
            options={[
              { value: 'campus', label: 'Campus' },
              { value: 'feed', label: 'For you' },
              { value: 'news', label: 'News' },
              { value: 'pages', label: 'Pages' },
            ]}
            value={segment}
            onChange={setSegment}
          />
        </Reveal>

        {segment === 'campus' && paused ? (
          <Animated.View key="campus-paused" entering={FadeIn.duration(Motion.base)} style={styles.section}>
            <StudyModePaused area="feed">
              {/* One per line, like the break buttons above, so the labels never wrap on a narrow phone. */}
              <View style={styles.pausedLinks}>
                <GhostButton label="School news" icon="news" onPress={() => setSegment('news')} />
                <GhostButton label="Study links" icon="link" onPress={() => router.push('/social/links')} />
              </View>
            </StudyModePaused>
          </Animated.View>
        ) : segment === 'campus' ? (
          <Animated.View key="campus" entering={FadeIn.duration(Motion.base)} style={styles.section}>
            <CampusFeed feed={campus} />
          </Animated.View>
        ) : segment === 'feed' ? (
          <Animated.View key="feed" entering={FadeIn.duration(Motion.base)} style={styles.section}>
            {pagePosts.length === 0 ? (
              <Reveal index={2}>
                <FollowPrompt />
              </Reveal>
            ) : (
              pagePosts.map((post, i) => (
                <Reveal key={post.id} index={2 + i}>
                  <PostCard
                    post={post}
                    liked={data.likedPosts.includes(post.id)}
                    onLike={() => like(post.id)}
                    onDelete={() => remove(post.id)}
                    onOpenPage={() => openPage(post.pageId)}
                  />
                </Reveal>
              ))
            )}
            <Reveal index={3 + pagePosts.length}>
              <ListRow
                accent={moduleAccent.feed}
                icon="store"
                title="Course storefront"
                subtitle={
                  data.storefront.length
                    ? `${data.storefront.length} ${data.storefront.length === 1 ? 'page' : 'pages'}: notes, study guides and question packs`
                    : 'Lecture notes, study guides and question packs from your class'
                }
                onPress={() => router.push('/storefront')}
              />
            </Reveal>
            <Reveal index={3 + pagePosts.length}>
              <SectionHeader title="From SchoolVault" />
            </Reveal>
            {official.map((post, i) => (
              <Reveal key={post.id} index={4 + pagePosts.length + i}>
                <PostCard post={post} liked={data.likedPosts.includes(post.id)} onLike={() => like(post.id)} />
              </Reveal>
            ))}
          </Animated.View>
        ) : segment === 'news' ? (
          <Animated.View key="news" entering={FadeIn.duration(Motion.base)} style={styles.section}>
            <SchoolNews
              school={school}
              cache={news.cache}
              loading={news.loading}
              error={news.error}
              opened={opened}
              dataSaver={data.dataSaver}
              onOpen={(item) => {
                if (!school) return;
                setOpened((list) => (list.includes(item.id) ? list : [...list, item.id]));
                openArticle(school.id, item.id);
              }}
            />
          </Animated.View>
        ) : (
          <Animated.View key="pages" entering={FadeIn.duration(Motion.base)} style={styles.section}>
            <MyPages pages={data.pages} postCount={(id) => data.posts.filter((p) => p.pageId === id).length} />
          </Animated.View>
        )}
      </Screen>
      {segment === 'campus' ? paused ? null : <CampusComposeButton /> : <ComposeButton hasPage={data.pages.length > 0} />}
    </View>
  );
}

function FollowPrompt() {
  const styles = useStyles();
  return (
    <Card>
      <View style={styles.promptHead}>
        <IconBadge name="people" />
        <View style={styles.flex}>
          <AppText variant="heading">Follow your lecturers</AppText>
          <AppText variant="small">
            Join a lecturer&apos;s or class page with its invite code, or start one for your course.
          </AppText>
        </View>
      </View>
      <View style={styles.buttons}>
        <PrimaryButton label="Join with code" icon="key" onPress={() => router.push('/page/join')} style={styles.flex} />
        <GhostButton label="Create" icon="plus" onPress={() => router.push('/page/create')} style={styles.flex} />
      </View>
    </Card>
  );
}

function MyPages({ pages, postCount }: { pages: Page[]; postCount: (id: string) => number }) {
  const styles = useStyles();
  const colors = useColors();
  return (
    <>
      <Reveal index={2} style={styles.buttons}>
        <PrimaryButton label="Create a page" icon="plus" onPress={() => router.push('/page/create')} style={styles.flex} />
        <GhostButton label="Join" icon="key" onPress={() => router.push('/page/join')} style={styles.flex} />
      </Reveal>

      {pages.length ? (
        pages.map((page, i) => (
          <Reveal key={page.id} index={3 + i}>
            <PressableScale highlight onPress={() => openPage(page.id)} accessibilityLabel={`Open ${page.name}`} style={styles.pageRow}>
              <Avatar name={page.name} size={44} />
              <View style={styles.flex}>
                <AppText variant="bodyStrong">
                  {page.name}
                </AppText>
                <AppText variant="small">
                  {PAGE_KIND_LABEL[page.kind]}
                  {page.courseCode ? ` · ${page.courseCode}` : ''} · Code {page.inviteCode}
                </AppText>
              </View>
              <Badge label={`${postCount(page.id)} posts`} tone="muted" />
              <Icon name="chevronRight" size={16} color={colors.textMuted} />
            </PressableScale>
          </Reveal>
        ))
      ) : (
        <Reveal index={3}>
          <EmptyState
            icon="people"
            title="No pages yet"
            body="Make a page for your class, course or students, then share its invite code."
          />
        </Reveal>
      )}

      <Reveal index={4 + pages.length}>
        <View style={styles.note}>
          <Icon name="info" size={16} color={colors.textMuted} />
          <AppText variant="small" style={styles.flex}>
            Pages and posts are saved on this phone for now. Classmates will see them once the SchoolVault campus
            server is live.
          </AppText>
        </View>
      </Reveal>
    </>
  );
}

/** The floating "+ Create post" pill on Campus, centred above the tab bar (or Join campus first). */
function CampusComposeButton() {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const social = useSocial();
  if (!social.configured || !social.ready) return null;
  const ready = !!social.userId && !!social.profile;
  const target = !social.userId ? '/social/account' : !social.profile ? '/social/profile-edit' : '/social/compose';
  return (
    <Animated.View
      entering={ZoomIn.duration(Motion.base).delay(240)}
      pointerEvents="box-none"
      style={[styles.pillWrap, { bottom: TAB_BAR_HEIGHT + Math.max(insets.bottom, 8) + Spacing.lg }]}>
      <Fab icon={ready ? 'plus' : 'login'} label={ready ? 'Create post' : 'Join campus'} onPress={() => router.push(target)} />
    </Animated.View>
  );
}

/** Accent button floating above the tab bar: new post, or a new page when there is none yet. */
function ComposeButton({ hasPage }: { hasPage: boolean }) {
  return (
    <FloatingButton
      icon={hasPage ? 'edit' : 'plus'}
      label={hasPage ? 'New post' : 'Create a page'}
      onPress={() => router.push(hasPage ? '/post/create' : '/page/create')}
    />
  );
}

function FloatingButton({ icon, label, onPress }: { icon: 'edit' | 'plus'; label: string; onPress: () => void }) {
  const styles = useStyles();
  const colors = useColors();
  const gradients = useGradients();
  const insets = useSafeAreaInsets();
  return (
    <Animated.View
      entering={ZoomIn.duration(Motion.base).delay(240)}
      style={[styles.fabWrap, { bottom: TAB_BAR_HEIGHT + Math.max(insets.bottom, 8) + Spacing.lg }]}>
      <PressableScale
        scaleTo={0.9}
        onPress={() => {
          haptic.tap();
          onPress();
        }}
        accessibilityLabel={label}
        style={styles.fab}>
        <LinearGradient colors={gradients.accent} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.fabFill}>
          <Icon name={icon} size={24} color={colors.onAccent} />
        </LinearGradient>
      </PressableScale>
    </Animated.View>
  );
}

const useStyles = createStyles((c, scheme) => ({
  flex: { flex: 1 },
  title: { gap: space.xs, marginTop: Spacing.sm },
  section: { gap: Spacing.lg },
  promptHead: { flexDirection: 'row', gap: Spacing.md, alignItems: 'flex-start', marginBottom: Spacing.sm },
  buttons: { flexDirection: 'row', gap: Spacing.md },
  pausedLinks: { gap: Spacing.sm },
  pageRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    padding: Spacing.md,
    borderRadius: Radius.lg,
    backgroundColor: c.surface,
    ...softShadow(scheme),
  },
  note: {
    flexDirection: 'row',
    gap: Spacing.sm,
    alignItems: 'flex-start',
    padding: Spacing.md,
    borderRadius: Radius.md,
    backgroundColor: c.surfaceRaised,
  },
  fabWrap: { position: 'absolute', right: Spacing.lg },
  pillWrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  fab: { width: 58, height: 58, borderRadius: 29 },
  fabFill: { flex: 1, borderRadius: 29, alignItems: 'center', justifyContent: 'center' },
}));
