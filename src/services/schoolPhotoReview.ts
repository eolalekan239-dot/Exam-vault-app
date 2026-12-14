/**
 * Suggesting and reviewing school photos (see supabase/migrations/20261214120000_school_photos.sql).
 *
 * - A signed-in student suggests a photo of their campus: it is uploaded to their own folder in
 *   campus-files and waits as 'pending'.
 * - Admins (listed in app_admins) see every candidate, grouped by school and source, and approve
 *   or reject it. A photo from a school's website is only approved with who gave permission and
 *   when ('approved_with_permission').
 */
import { Image } from 'expo-image';
import { Platform } from 'react-native';

import { refreshSchoolPhotos, type PhotoSource } from '@/services/schoolPhotos';
import { requireSupabase, run, SocialError } from '@/services/social/client';
import { uploadToStorage, type PreparedImage } from '@/services/social/media';

export type CandidateStatus = 'candidate' | 'needs_permission' | 'pending' | 'approved' | 'approved_with_permission' | 'rejected';

export type Candidate = {
  id: string;
  school_id: string;
  source: PhotoSource;
  kind: 'photo' | 'logo';
  url: string;
  thumb_url: string | null;
  width: number | null;
  height: number | null;
  subject: string | null;
  title: string | null;
  author: string | null;
  licence: string | null;
  licence_url: string | null;
  source_link: string | null;
  status: CandidateStatus;
  score: number;
  permission_granted_by: string | null;
  permission_date: string | null;
  created_at: string;
  /** How the photo looks, measured by the collector (null before it measured, or before the school media SQL). */
  checks?: PhotoChecks | null;
  /** 1 to 3 when the photo is on its school's shortlist (school_media), else null. */
  rank?: number | null;
};

export type PhotoChecks = { brightness: number; contrast: number; sharpness: number; notes: string[] };

const COLUMNS =
  'id, school_id, source, kind, url, thumb_url, width, height, subject, title, author, licence, licence_url, source_link, status, score, permission_granted_by, permission_date, created_at';

/** The badge each candidate wears in the review list. */
export type LicenceGroup = 'free' | 'permission' | 'user';

export function licenceGroup(source: PhotoSource): LicenceGroup {
  if (source === 'official' || source === 'team') return 'permission';
  if (source === 'user') return 'user';
  return 'free';
}

export const LICENCE_GROUP_LABEL: Record<LicenceGroup, string> = {
  free: 'Free',
  permission: 'Needs permission',
  user: 'User',
};

/** Sends a student's photo of their campus for review. */
export async function suggestSchoolPhoto(userId: string, schoolId: string, image: PreparedImage, author: string) {
  const size = image.webBlob?.size;
  const stored = await uploadToStorage(userId, { uri: image.uri, name: 'campus-photo.jpg', size, mime: 'image/jpeg', webBlob: image.webBlob }, 'campus-photos');
  const sb = requireSupabase();
  try {
    await run(
      sb.from('school_photo_candidates').insert({
        school_id: schoolId,
        url: stored.url,
        width: image.width,
        height: image.height,
        author: author.slice(0, 200),
        title: 'Suggested in School Vault',
      }),
      "The photo couldn't be sent. Try again.",
    );
  } catch (error) {
    if (error instanceof SocialError && error.kind === 'rate_limited') {
      throw new SocialError('rate_limited', 'You can suggest up to 5 photos a day. Try again tomorrow.');
    }
    throw error;
  }
}

/** Whether the signed-in person may review photos. */
export async function isAppAdmin(): Promise<boolean> {
  const sb = requireSupabase();
  const { data, error } = await sb.rpc('is_app_admin');
  return !error && data === true;
}

/** Candidates to review, best first within each school. */
export async function listCandidates(): Promise<Candidate[]> {
  const sb = requireSupabase();
  const query = (columns: string) =>
    sb
      .from('school_photo_candidates')
      .select(columns)
      .neq('status', 'rejected')
      .eq('kind', 'photo')
      .order('school_id')
      .order('score', { ascending: false })
      .limit(1000);
  const failed = "The photos to review couldn't be loaded. Try again.";
  // The photo checks and the shortlist come with the school media SQL; before it runs, without them.
  let list: Candidate[];
  try {
    list = await run<Candidate[]>(query(`${COLUMNS}, checks`), failed);
  } catch {
    list = await run<Candidate[]>(query(COLUMNS), failed);
  }
  const { data: shortlist } = await sb.from('school_media').select('id, rank').eq('kind', 'photo').limit(3000);
  const ranks = new Map((shortlist as { id: string; rank: number }[] | null)?.map((m) => [m.id, m.rank]) ?? []);
  return list.map((c) => ({ ...c, rank: ranks.get(c.id) ?? null }));
}

/** A tiny blurred stand-in for the photo, worked out on the phone (not on the web). */
async function blurhashOf(url: string): Promise<string | null> {
  if (Platform.OS === 'web') return null;
  try {
    return await Image.generateBlurhashAsync(url, [4, 3]);
  } catch {
    return null;
  }
}

export async function approveCandidate(candidate: Candidate, permission?: { grantedBy: string; date: string; note?: string }) {
  const sb = requireSupabase();
  const blurhash = await blurhashOf(candidate.thumb_url || candidate.url);
  await run(
    sb.rpc('approve_school_photo', {
      p_candidate: candidate.id,
      p_blurhash: blurhash,
      p_granted_by: permission?.grantedBy ?? null,
      p_granted_on: permission?.date ?? null,
      p_note: permission?.note ?? null,
    }),
    "The photo couldn't be approved. Try again.",
  );
  await refreshSchoolPhotos();
}

export async function rejectCandidate(candidate: Candidate, note?: string) {
  const sb = requireSupabase();
  await run(sb.rpc('reject_school_photo', { p_candidate: candidate.id, p_note: note ?? null }), "The photo couldn't be turned down. Try again.");
  await refreshSchoolPhotos();
}
