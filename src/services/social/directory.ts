/**
 * Links and directories: lecture videos, past questions, notes, portals and tools, shared
 * as checked web links (never uploads), filterable by category, school and keywords.
 */
import { readCache, writeCache } from '@/services/social/cache';
import { requireSupabase, run, SocialError } from '@/services/social/client';
import type { DirectoryLink, LinkCategory, Scope } from '@/services/social/types';
import { extractTags, normalizeLink, searchTerm } from '@/services/social/validate';

export type LinkQuery = { scope: Scope; schoolId?: string | null; category?: LinkCategory | null; search?: string };

const COLUMNS = 'id, submitted_by, school_id, category, title, url, description, course_code, tags, created_at';

/**
 * Links for a view. "My School" shows the school's own links and the ones for every school;
 * "All schools" shows everything.
 */
export async function loadLinks(q: LinkQuery): Promise<{ links: DirectoryLink[]; offline: boolean }> {
  const term = q.search ? searchTerm(q.search) : '';
  const key = term ? null : `links.${q.scope}.${q.scope === 'school' ? q.schoolId ?? 'none' : 'all'}.${q.category ?? 'any'}`;
  try {
    const sb = requireSupabase();
    let query = sb.from('link_directory').select(COLUMNS).order('created_at', { ascending: false }).limit(100);
    if (q.scope === 'school') {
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
