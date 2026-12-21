/**
 * Campus profiles: display name, unique @username, "About you", school, faculty, department,
 * level and avatar. The student's own profile is also kept on the phone, so it shows when
 * they're offline or signed out.
 */
import { readCache, writeCache } from '@/services/social/cache';
import { refuseLink, requireSupabase, run, SocialError } from '@/services/social/client';
import type { AuthorSummary, ProfileDraft, SocialProfile } from '@/services/social/types';
import { contentLinkRule, normalizeUsername, usernameProblem } from '@/services/social/validate';

const PROFILE_COLUMNS = 'id, username, display_name, bio, role, school_id, school_name, faculty, department, level, avatar_url, created_at, updated_at';
export const AUTHOR_COLUMNS = 'id, username, display_name, avatar_url, school_name';

const myKey = 'my-profile';
const profileKey = (id: string) => `profile.${id}`;

/** The student's own profile from the server, or null if they haven't made one yet. */
export async function fetchMyProfile(userId: string): Promise<SocialProfile | null> {
  const sb = requireSupabase();
  const profile = await run<SocialProfile | null>(sb.from('profiles').select(PROFILE_COLUMNS).eq('id', userId).maybeSingle());
  if (profile) await writeCache(myKey, profile);
  return profile;
}

/** The copy of the student's own profile saved on the phone. */
export async function cachedMyProfile(): Promise<SocialProfile | null> {
  return (await readCache<SocialProfile>(myKey))?.value ?? null;
}

export async function saveCachedMyProfile(profile: SocialProfile | null) {
  await writeCache(myKey, profile);
}

/** Creates or updates the student's profile and returns what the server stored. */
export async function saveMyProfile(userId: string, draft: ProfileDraft): Promise<SocialProfile> {
  const username = normalizeUsername(draft.username);
  const problem = usernameProblem(username);
  if (problem) throw new SocialError('invalid', problem);
  const displayName = draft.display_name.trim();
  if (!displayName) throw new SocialError('invalid', 'Add your name.');
  const fields = {
    username,
    display_name: displayName.slice(0, 60),
    bio: draft.bio.trim().slice(0, 300),
    role: draft.role,
    school_id: draft.school_id || null,
    school_name: draft.school_name?.trim() || null,
    faculty: draft.faculty?.trim() || null,
    department: draft.department?.trim() || null,
    level: draft.level?.trim() || null,
    avatar_url: draft.avatar_url || null,
  };
  // The same link rules as posts, checked on what's saved. The database checks only the text that
  // changed, so an older profile can still be updated; here the student is asked to take an
  // older link out too.
  refuseLink(contentLinkRule(null, fields.display_name, fields.bio, fields.school_name, fields.faculty, fields.department, fields.level), 'profile');
  const sb = requireSupabase();
  // Update first; a student without a profile yet gets one inserted. (An upsert would also try
  // to rewrite the id, which students may not change.)
  const updated = await run<SocialProfile | null>(sb.from('profiles').update(fields).eq('id', userId).select(PROFILE_COLUMNS).maybeSingle());
  const profile = updated ?? (await run<SocialProfile>(sb.from('profiles').insert({ id: userId, ...fields }).select(PROFILE_COLUMNS).single()));
  await writeCache(myKey, profile);
  return profile;
}

export type UsernameCheck = 'ok' | 'taken' | 'reserved' | 'invalid';

/** Asks the server whether a username is free ('ok'), taken, reserved or invalid. */
export async function checkUsername(name: string): Promise<UsernameCheck> {
  const sb = requireSupabase();
  const result = await run<string>(sb.rpc('username_available', { name }));
  return result === 'ok' || result === 'taken' || result === 'reserved' ? result : 'invalid';
}

/** Anyone's profile, from the server, or the copy saved when it was last seen offline. */
export async function fetchProfile(id: string): Promise<{ profile: SocialProfile | null; offline: boolean }> {
  try {
    const sb = requireSupabase();
    const profile = await run<SocialProfile | null>(sb.from('profiles').select(PROFILE_COLUMNS).eq('id', id).maybeSingle());
    if (profile) await writeCache(profileKey(id), profile);
    return { profile, offline: false };
  } catch (error) {
    const cached = (await readCache<SocialProfile>(profileKey(id)))?.value ?? null;
    if (cached) return { profile: cached, offline: true };
    throw error;
  }
}

/** Author summaries for ids not seen yet (live chat messages arrive without them). */
export async function fetchAuthors(ids: string[]): Promise<AuthorSummary[]> {
  const unique = [...new Set(ids)].filter(Boolean);
  if (!unique.length) return [];
  const sb = requireSupabase();
  // A few dozen ids per request keeps the address short enough for every proxy on the way.
  const batches: string[][] = [];
  for (let i = 0; i < unique.length; i += 60) batches.push(unique.slice(i, i + 60));
  const results = await Promise.all(batches.map((batch) => run<AuthorSummary[]>(sb.from('profiles').select(AUTHOR_COLUMNS).in('id', batch))));
  return results.flat();
}
