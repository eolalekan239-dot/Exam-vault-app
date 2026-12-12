/**
 * A lecturer's campus-visible card: title, department, office, office hours, research interests
 * and links to Google Scholar and ORCID. Signed-in students and staff can read it (unless one has
 * blocked the other); only its owner can change it.
 */
import { readCache, writeCache } from '@/services/social/cache';
import { requireSupabase, run, SocialError } from '@/services/social/client';

export type LecturerCard = {
  user_id: string;
  school_id: string | null;
  title: string | null;
  department: string | null;
  office: string | null;
  office_hours: string | null;
  research_interests: string | null;
  scholar_url: string | null;
  orcid: string | null;
  website_url: string | null;
  updated_at?: string;
};

const COLUMNS = 'user_id, school_id, title, department, office, office_hours, research_interests, scholar_url, orcid, website_url, updated_at';

/** An ORCID iD: four groups of four digits, the last character may be X. */
export const ORCID_PATTERN = /^\d{4}-\d{4}-\d{4}-\d{3}[\dX]$/;

/** Takes an ORCID iD or its orcid.org address and returns the bare iD, or null. */
export function cleanOrcid(value: string): string | null {
  const match = value.trim().toUpperCase().match(/(\d{4}-\d{4}-\d{4}-\d{3}[\dX])/);
  return match && ORCID_PATTERN.test(match[1]) ? match[1] : null;
}

/** A Google Scholar profile address, or null when it isn't one. */
export function cleanScholar(value: string): string | null {
  const text = value.trim();
  if (!text) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`);
    if (!/^scholar\.google\.[a-z.]+$/i.test(url.hostname)) return null;
    url.protocol = 'https:';
    return url.toString();
  } catch {
    return null;
  }
}

/** A card, or null when the lecturer hasn't made one. Falls back to the copy saved on the phone. */
export async function loadLecturerCard(userId: string): Promise<{ card: LecturerCard | null; offline: boolean }> {
  try {
    const sb = requireSupabase();
    const rows = await run<LecturerCard[]>(sb.from('lecturer_cards').select(COLUMNS).eq('user_id', userId).limit(1));
    const card = rows[0] ?? null;
    await writeCache(`lecturer-card:${userId}`, card);
    return { card, offline: false };
  } catch (error) {
    const cached = await readCache<LecturerCard | null>(`lecturer-card:${userId}`);
    if (cached && error instanceof SocialError && error.kind === 'offline') return { card: cached.value, offline: true };
    throw error;
  }
}

/**
 * Saves the signed-in lecturer's own card. The server fills in the owner from the sign-in, so the
 * card is changed if there is one, and made otherwise.
 */
export async function saveLecturerCard(card: Omit<LecturerCard, 'updated_at'>): Promise<LecturerCard> {
  const sb = requireSupabase();
  const { user_id: userId, ...fields } = card;
  const fallback = "Your card couldn't be saved. Try again.";
  const updated = await run<LecturerCard[]>(sb.from('lecturer_cards').update(fields).eq('user_id', userId).select(COLUMNS), fallback);
  const saved = updated[0] ?? (await run<LecturerCard[]>(sb.from('lecturer_cards').insert(fields).select(COLUMNS), fallback))[0] ?? card;
  await writeCache(`lecturer-card:${userId}`, saved);
  return saved;
}

/** Takes the signed-in lecturer's card off their profile. */
export async function removeLecturerCard(userId: string): Promise<void> {
  const sb = requireSupabase();
  await run<null>(sb.from('lecturer_cards').delete().eq('user_id', userId), "Your card couldn't be removed. Try again.");
  await writeCache(`lecturer-card:${userId}`, null);
}
