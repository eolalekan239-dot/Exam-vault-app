import { useEffect, useState } from 'react';

import { toSocialError } from '@/services/social/client';
import { FEED_PAGE, loadFeed, onPostChange, setLiked, withLike, type FeedQuery } from '@/services/social/posts';
import type { FeedPost, Scope, Topic } from '@/services/social/types';
import { normalizeTag } from '@/services/social/validate';
import { useSocial } from '@/store/social-store';

/**
 * The campus feed: My School or all schools, a topic, and a search box that takes keywords or
 * a #tag. Loads 20 posts at a time; offline it shows the first page saved on the phone.
 */
export function useCampusFeed(enabled: boolean) {
  const social = useSocial();
  const schoolId = social.profile?.school_id ?? null;
  const [scope, setScope] = useState<Scope>('school');
  const [topic, setTopic] = useState<Topic | null>(null);
  const [search, setSearch] = useState('');
  const [typed, setTyped] = useState('');
  const [posts, setPosts] = useState<FeedPost[]>([]);
  // The view whose posts are on screen; while it differs from the one asked for, it's loading.
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [reload, setReload] = useState(0);

  // Wait for a pause in typing before searching.
  useEffect(() => {
    const timer = setTimeout(() => setTyped(search), 400);
    return () => clearTimeout(timer);
  }, [search]);

  const term = typed.trim();
  const tag = term.startsWith('#') ? normalizeTag(term.slice(1)) || null : null;
  const effectiveScope: Scope = scope === 'school' && schoolId ? 'school' : 'all';
  const canLoad = enabled && social.configured && !!social.userId && !!social.profile;
  const query: FeedQuery = { scope: effectiveScope, schoolId, topic, tag, search: tag ? '' : term };
  const key = canLoad ? JSON.stringify(query) : null;

  const requestKey = key ? `${reload}:${key}` : null;
  useEffect(() => {
    if (!requestKey) return;
    let alive = true;
    const q = JSON.parse(requestKey.slice(requestKey.indexOf(':') + 1)) as FeedQuery;
    loadFeed(q)
      .then((page) => {
        if (!alive) return;
        setPosts(page.posts);
        setOffline(page.offline);
        setHasMore(!page.offline && page.posts.length === FEED_PAGE);
        setError(null);
      })
      .catch((e: unknown) => {
        if (alive) setError(toSocialError(e).message);
      })
      .finally(() => {
        if (!alive) return;
        setLoadedKey(requestKey);
        setRefreshing(false);
      });
    return () => {
      alive = false;
    };
  }, [requestKey]);

  // Posts shared, liked, commented on or deleted on other screens.
  useEffect(
    () =>
      onPostChange((change) => {
        if (change.kind === 'deleted') setPosts((list) => list.filter((p) => p.id !== change.id));
        else if (change.kind === 'updated') setPosts((list) => list.map((p) => (p.id === change.post.id ? change.post : p)));
        else setPosts((list) => (list.some((p) => p.id === change.post.id) ? list : [change.post, ...list]));
      }),
    [],
  );

  const loading = !!requestKey && loadedKey !== requestKey;
  // Until a new view arrives, show only the posts already here that fit it, so a scope, topic
  // or tag takes effect at once. Keyword search waits for the server.
  const shown = loading
    ? posts.filter(
        (p) =>
          (!topic || p.topic === topic) &&
          (effectiveScope !== 'school' || p.school_id === schoolId) &&
          (!tag || p.tags.includes(tag)),
      )
    : posts;

  const refresh = () => {
    setRefreshing(true);
    setReload((n) => n + 1);
  };

  const loadMore = () => {
    const last = posts[posts.length - 1];
    if (!key || !last || loading || loadingMore || !hasMore) return;
    setLoadingMore(true);
    loadFeed({ ...query, before: last.created_at })
      .then((page) => {
        setPosts((list) => [...list, ...page.posts.filter((p) => !list.some((q) => q.id === p.id))]);
        setHasMore(page.posts.length === FEED_PAGE);
      })
      .catch((e: unknown) => setError(toSocialError(e).message))
      .finally(() => setLoadingMore(false));
  };

  /** Likes or unlikes at once; puts it back if the server says no. */
  const toggleLike = async (post: FeedPost) => {
    const next = !post.liked_by_me;
    setPosts((list) => list.map((p) => (p.id === post.id ? withLike(p, next) : p)));
    try {
      await setLiked(post.id, next);
    } catch (e) {
      setPosts((list) => list.map((p) => (p.id === post.id ? withLike(p, !next) : p)));
      setError(toSocialError(e).message);
    }
  };

  return {
    canLoad,
    hasSchool: !!schoolId,
    scope: effectiveScope,
    setScope,
    topic,
    setTopic,
    search,
    setSearch,
    tag,
    posts: shown,
    loading: loading && !refreshing,
    refreshing,
    loadingMore,
    error,
    dismissError: () => setError(null),
    offline,
    hasMore,
    refresh,
    loadMore,
    toggleLike,
  };
}

export type CampusFeedState = ReturnType<typeof useCampusFeed>;
