/**
 * The inter-school campus feed: posts with an optional photo (Cloudinary), small file
 * (Supabase Storage) or link card, likes, and comments with replies. Filters: My School or
 * all schools, a topic, a #tag and keywords. The first page of each view is kept on the
 * phone, so the feed still shows offline.
 */
import { readCache, writeCache } from '@/services/social/cache';
import { refuseLink, requireSupabase, run, SocialError } from '@/services/social/client';
import { STORAGE_BUCKET } from '@/services/social/config';
import { AUTHOR_COLUMNS } from '@/services/social/profiles';
import type { FeedPost, PostComment, Scope, Topic } from '@/services/social/types';
import { contentLinkRule, extractTags, normalizeLink, searchTerm, textLinkRule } from '@/services/social/validate';

export const FEED_PAGE = 20;

/** A post was shared, changed (a like, a new comment) or deleted somewhere in the app. */
export type PostChange = { kind: 'created' | 'updated'; post: FeedPost } | { kind: 'deleted'; id: string };

const postListeners = new Set<(change: PostChange) => void>();

/** Keeps lists of posts (the feed, a profile) in step with changes made on other screens. */
export function onPostChange(listener: (change: PostChange) => void) {
  postListeners.add(listener);
  return () => {
    postListeners.delete(listener);
  };
}

export function announcePost(change: PostChange) {
  postListeners.forEach((listener) => listener(change));
}

/** The same post, liked or unliked, with its count moved to match. */
export function withLike(post: FeedPost, liked: boolean): FeedPost {
  if (post.liked_by_me === liked) return post;
  return { ...post, liked_by_me: liked, like_count: Math.max(0, post.like_count + (liked ? 1 : -1)) };
}

export type FeedQuery = {
  scope: Scope;
  schoolId?: string | null;
  topic?: Topic | null;
  tag?: string | null;
  search?: string;
  /** Load posts older than this (the last one on screen) for the next page. */
  before?: string;
  /** One student's posts, for their profile. */
  authorId?: string;
};

export type FeedPage = { posts: FeedPost[]; offline: boolean; savedAt?: number };

/** Only plain views are saved for offline: searches and tag filters always ask the server. */
function cacheKey(q: FeedQuery) {
  if (q.before || q.search?.trim() || q.tag) return null;
  if (q.authorId) return `feed.author.${q.authorId}`;
  return `feed.${q.scope}.${q.scope === 'school' ? q.schoolId ?? 'none' : 'all'}.${q.topic ?? 'any'}`;
}

/** A page of the feed, newest first; offline, the saved first page with `offline: true`. */
export async function loadFeed(q: FeedQuery): Promise<FeedPage> {
  const key = cacheKey(q);
  try {
    const posts = await fetchFeed(q);
    if (key) await writeCache(key, posts);
    return { posts, offline: false };
  } catch (error) {
    const cached = key ? await readCache<FeedPost[]>(key) : null;
    if (cached && error instanceof SocialError && (error.kind === 'offline' || error.kind === 'unknown')) {
      return { posts: cached.value, offline: true, savedAt: cached.at };
    }
    throw error;
  }
}

async function fetchFeed(q: FeedQuery): Promise<FeedPost[]> {
  const sb = requireSupabase();
  let query = sb.from('feed_posts').select('*').order('created_at', { ascending: false }).limit(FEED_PAGE);
  if (q.authorId) {
    query = query.eq('author_id', q.authorId);
  } else if (q.scope === 'school') {
    if (!q.schoolId) return [];
    query = query.eq('school_id', q.schoolId);
  }
  if (q.topic) query = query.eq('topic', q.topic);
  if (q.tag) query = query.contains('tags', [q.tag]);
  const term = q.search ? searchTerm(q.search) : '';
  if (term) {
    query = query.or(
      ['body', 'link_title', 'author_username', 'author_name', 'author_school_name'].map((c) => `${c}.ilike.*${term}*`).join(','),
    );
  }
  if (q.before) query = query.lt('created_at', q.before);
  return run<FeedPost[]>(query);
}

/** One post, for its own page; offline, the copy saved when it was last opened. */
export async function loadPost(id: string): Promise<{ post: FeedPost | null; offline: boolean }> {
  try {
    const sb = requireSupabase();
    const post = await run<FeedPost | null>(sb.from('feed_posts').select('*').eq('id', id).maybeSingle());
    if (post) await writeCache(`post.${id}`, post);
    return { post, offline: false };
  } catch (error) {
    const cached = await readCache<FeedPost>(`post.${id}`);
    if (cached) return { post: cached.value, offline: true };
    throw error;
  }
}

export type NewPost = {
  body: string;
  topic: Topic;
  tags?: string[];
  link?: string;
  linkTitle?: string;
  image?: { url: string; width?: number; height?: number };
  file?: { url: string; name: string; size: number; mime?: string };
};

/** Posts as the signed-in student. The school comes from their profile on the server. */
export async function createPost(input: NewPost): Promise<FeedPost> {
  const body = input.body.trim();
  if (!body) throw new SocialError('invalid', 'Write something first.');
  if (body.length > 2000) throw new SocialError('invalid', 'Keep posts under 2,000 characters.');
  let link: string | null = null;
  if (input.link?.trim()) {
    link = normalizeLink(input.link);
    if (!link) throw new SocialError('invalid', 'Links must be web addresses starting with http:// or https://.');
  }
  const linkTitle = link ? input.linkTitle?.trim().slice(0, 200) || null : null;
  // No payment, checkout or shortened links, in the link box or the text (the database checks too).
  refuseLink(contentLinkRule(link, body, linkTitle), 'posts');
  const sb = requireSupabase();
  const row = {
    body,
    topic: input.topic,
    tags: extractTags(body, input.tags ?? []),
    link_url: link,
    link_title: linkTitle,
    media_url: input.image?.url ?? null,
    media_type: input.image ? ('image' as const) : null,
    media_width: input.image?.width ? Math.round(input.image.width) : null,
    media_height: input.image?.height ? Math.round(input.image.height) : null,
    file_url: input.file?.url ?? null,
    file_name: input.file?.name.slice(0, 200) ?? null,
    file_size: input.file?.size ?? null,
    file_mime: input.file?.mime?.slice(0, 120) ?? null,
  };
  const created = await run<{ id: string }>(sb.from('posts').insert(row).select('id').single(), "Your post couldn't be shared. Try again.");
  const post = await run<FeedPost | null>(sb.from('feed_posts').select('*').eq('id', created.id).maybeSingle());
  if (!post) throw new SocialError('unknown', 'Your post was shared, but it could not be shown yet. Pull to refresh.');
  announcePost({ kind: 'created', post });
  return post;
}

/** The Storage path of a file in the campus-files bucket, from its public address. */
export function storagePathOf(url: string | null | undefined) {
  const match = url ? new RegExp(`/storage/v1/object/public/${STORAGE_BUCKET}/(.+)$`).exec(url) : null;
  return match ? decodeURIComponent(match[1]!) : null;
}

/** Deletes the student's own post, and its file from Storage. */
export async function deletePost(post: Pick<FeedPost, 'id' | 'file_url'>): Promise<void> {
  const sb = requireSupabase();
  await run(sb.from('posts').delete().eq('id', post.id));
  announcePost({ kind: 'deleted', id: post.id });
  const path = storagePathOf(post.file_url);
  if (path) await sb.storage.from(STORAGE_BUCKET).remove([path]).catch(() => {});
}

/** Likes or unlikes a post as the signed-in student. */
export async function setLiked(postId: string, liked: boolean): Promise<void> {
  const sb = requireSupabase();
  if (liked) {
    const { error } = await sb.from('post_likes').insert({ post_id: postId });
    // Already liked (a double tap, or another phone): that's the state wanted anyway.
    if (error && (error as { code?: string }).code !== '23505') await run(Promise.resolve({ data: null, error }));
  } else {
    await run(sb.from('post_likes').delete().eq('post_id', postId));
  }
}

const COMMENT_COLUMNS = `id, post_id, author_id, parent_id, body, hidden, created_at, author:profiles!post_comments_author_id_fkey(${AUTHOR_COLUMNS})`;

/** A post's comments and replies, oldest first. */
export async function fetchComments(postId: string): Promise<PostComment[]> {
  const sb = requireSupabase();
  try {
    const comments = await run<PostComment[]>(sb.from('post_comments').select(COMMENT_COLUMNS).eq('post_id', postId).order('created_at', { ascending: true }).limit(300));
    await writeCache(`comments.${postId}`, comments);
    return comments;
  } catch (error) {
    const cached = await readCache<PostComment[]>(`comments.${postId}`);
    if (cached) return cached.value;
    throw error;
  }
}

export async function addComment(postId: string, body: string, parentId?: string | null): Promise<PostComment> {
  const text = body.trim();
  if (!text) throw new SocialError('invalid', 'Write a comment first.');
  if (text.length > 1000) throw new SocialError('invalid', 'Keep comments under 1,000 characters.');
  refuseLink(textLinkRule(text), 'posts');
  const sb = requireSupabase();
  return run<PostComment>(
    sb.from('post_comments').insert({ post_id: postId, body: text, parent_id: parentId ?? null }).select(COMMENT_COLUMNS).single(),
    "Your comment couldn't be posted. Try again.",
  );
}

export async function deleteComment(id: string): Promise<void> {
  const sb = requireSupabase();
  await run(sb.from('post_comments').delete().eq('id', id));
}

/**
 * Comments grouped as threads: each top-level comment followed by every reply under it
 * (replies to replies too), oldest first. A reply whose parent is gone becomes top-level.
 */
export function threadComments(comments: PostComment[]) {
  const byId = new Map(comments.map((c) => [c.id, c]));
  const rootOf = (comment: PostComment) => {
    let current = comment;
    const seen = new Set<string>();
    while (current.parent_id && byId.has(current.parent_id) && !seen.has(current.id)) {
      seen.add(current.id);
      current = byId.get(current.parent_id)!;
    }
    return current;
  };
  const top: PostComment[] = [];
  const replies = new Map<string, PostComment[]>();
  for (const comment of comments) {
    const root = rootOf(comment);
    if (root.id === comment.id) top.push(comment);
    else replies.set(root.id, [...(replies.get(root.id) ?? []), comment]);
  }
  return top.map((comment) => ({ comment, replies: replies.get(comment.id) ?? [] }));
}
