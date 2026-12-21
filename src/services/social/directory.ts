/**
 * Links and directories: lecture videos, past questions, notes, portals and tools, shared
 * as checked web links (never uploads), filterable by category, school and keywords.
 *
 * A link goes live as soon as it passes the link rules (validate.ts, and the same list in the
 * database): no payment, checkout or shortened links. One that 3 students report is hidden
 * until an admin keeps or removes it in Settings → Review links; the student who shared it
 * still sees it, marked hidden, and is told what happens.
 */
import { readCache, writeCache } from '@/services/social/cache';
import { refuseLink, requireSupabase, run, SocialError } from '@/services/social/client';
import type { DirectoryLink, LinkCategory, LinkReviewItem, Scope } from '@/services/social/types';
import { contentLinkRule, extractTags, normalizeLink, searchTerm } from '@/services/social/validate';

export type LinkQuery = {
  scope: Scope;
  schoolId?: string | null;
  category?: LinkCategory | null;
  search?: string;
  /** Only the links this student shared, hidden ones included (whatever the scope). */
  mine?: string | null;
};

/**
 * Every column: the list needs `hidden` to mark a student's own hidden link, and `*` also
 * works on a database that doesn't have the link safety SQL's `reviewed_at` yet.
 */
const COLUMNS = '*';

/**
 * Links for a view. "My School" shows the school's own links and the ones for every school;
 * "All schools" shows everything; "Links I shared" shows the student's own.
 */
export async function loadLinks(q: LinkQuery): Promise<{ links: DirectoryLink[]; offline: boolean }> {
  const term = q.search ? searchTerm(q.search) : '';
  const view = q.mine ? `mine.${q.mine}` : `${q.scope}.${q.scope === 'school' ? q.schoolId ?? 'none' : 'all'}`;
  const key = term ? null : `links.${view}.${q.category ?? 'any'}`;
  try {
    const sb = requireSupabase();
    let query = sb.from('link_directory').select(COLUMNS).order('created_at', { ascending: false }).limit(100);
    if (q.mine) {
      query = query.eq('submitted_by', q.mine);
    } else if (q.scope === 'school') {
      query = q.schoolId ? query.or(`school_id.is.null,school_id.eq.${q.schoolId}`) : query.is('school_id', null);
    }
    if (q.category) query = query.eq('category', q.category);
    if (term) query = query.or(['title', 'description', 'course_code', 'url'].map((c) => `${c}.ilike.*${term}*`).join(','));
    const links = await run<DirectoryLink[]>(query);
    if (key) await writeCache(key, links);
    return { links, offline: false };
  } catch (error) {
    const cached = key ? await readCache<DirectoryLink[]>(key) : null;
    if (cached) return { links: cached.value, offline: true };
    throw error;
  }
}

export type NewLink = {
  title: string;
  url: string;
  category: LinkCategory;
  description?: string;
  courseCode?: string;
  /** The school it's for, or null for every school. */
  schoolId: string | null;
};

export async function addLink(input: NewLink): Promise<DirectoryLink> {
  const url = normalizeLink(input.url);
  if (!url) throw new SocialError('invalid', 'Add a web address starting with http:// or https://.');
  const title = input.title.trim();
  if (title.length < 3) throw new SocialError('invalid', 'Give the link a title (at least 3 characters).');
  const description = (input.description ?? '').trim().slice(0, 500);
  // The address, and any web address written in the title or description.
  refuseLink(contentLinkRule(url, title, description), 'links');
  const sb = requireSupabase();
  try {
    return await run<DirectoryLink>(
      sb
        .from('link_directory')
        .insert({
          url,
          title: title.slice(0, 140),
          category: input.category,
          description,
          course_code: input.courseCode?.trim().toUpperCase().slice(0, 20) || null,
          school_id: input.schoolId,
          tags: extractTags(description),
        })
        .select(COLUMNS)
        .single(),
    );
  } catch (error) {
    if (error instanceof SocialError && error.kind === 'taken') throw new SocialError('taken', 'That link is already in the directory.');
    throw error;
  }
}

export async function deleteLink(id: string): Promise<void> {
  const sb = requireSupabase();
  await run(sb.from('link_directory').delete().eq('id', id));
}

/** Links waiting for an admin: hidden ones first, then reported ones that still show. Admins only. */
export async function fetchLinkReviewQueue(): Promise<LinkReviewItem[]> {
  const sb = requireSupabase();
  const items = await run<LinkReviewItem[] | null>(sb.rpc('link_review_queue'));
  return items ?? [];
}

/**
 * An admin's decision: 'keep' shows the link again and clears its reports (refused for a
 * link that breaks a rule), 'remove' takes it out. The student who shared it is told.
 */
export async function reviewLink(id: string, action: 'keep' | 'remove'): Promise<void> {
  const sb = requireSupabase();
  await run(sb.rpc('link_review_action', { link: id, action }));
}
