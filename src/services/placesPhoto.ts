/**
 * A live Google Maps photo for a school that has no approved photo of its own, from the
 * places-photo Edge Function. Off unless the build sets EXPO_PUBLIC_PLACES_PHOTO_FALLBACK=on and
 * the function is deployed and switched on (it also keeps the monthly cost cap).
 *
 * Google's terms don't allow storing Places photos, so nothing here is saved: the photo link is
 * kept in memory for this run of the app only, and the image itself is shown without a disk copy.
 */
import { useEffect, useState } from 'react';

import type { Institution } from '@/data/institutions';
import { SOCIAL_CONFIGURED, SUPABASE_KEY, SUPABASE_URL } from '@/services/social/config';

export const PLACES_FALLBACK = process.env.EXPO_PUBLIC_PLACES_PHOTO_FALLBACK === 'on' && SOCIAL_CONFIGURED;

export type LivePlacesPhoto = {
  uri: string;
  width: number;
  height: number;
  /** Whoever took it, as Google Maps credits them; shown on the card. */
  authors: { name: string; uri: string | null }[];
  /** The photo on Google Maps, and Google's page for reporting it. */
  googleMapsUri: string | null;
  flagContentUri: string | null;
};

/** For this run only: school id → its photo, or null when there isn't one. Never saved. */
const known = new Map<string, LivePlacesPhoto | null>();
const asking = new Map<string, Promise<LivePlacesPhoto | null>>();

function ask(school: Institution): Promise<LivePlacesPhoto | null> {
  const waiting = asking.get(school.id);
  if (waiting) return waiting;
  const request = fetch(`${SUPABASE_URL}/functions/v1/places-photo`, {
    method: 'POST',
    headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ school_id: school.id, name: school.name, city: school.city ?? '', state: school.state ?? '' }),
  })
    .then(async (res) => {
      if (!res.ok) return null;
      const body = (await res.json()) as { photo?: LivePlacesPhoto | null };
      const photo = body.photo;
      return photo && /^https:\/\//.test(photo.uri) ? photo : null;
    })
    .catch(() => null)
    .then((photo) => {
      known.set(school.id, photo);
      asking.delete(school.id);
      return photo;
    });
  asking.set(school.id, request);
  return request;
}

/**
 * The school's live Google Maps photo while `wanted` (the fallback is on, the school has no
 * approved photo and Data saver is off); null otherwise, while it loads, or when there's none.
 */
export function usePlacesPhoto(school: Institution | null | undefined, wanted: boolean): LivePlacesPhoto | null {
  const id = school?.id;
  const active = PLACES_FALLBACK && wanted && !!school;
  const [, setAnswered] = useState(0);
  useEffect(() => {
    if (!active || !school || known.has(school.id)) return;
    let live = true;
    ask(school).then(() => live && setAnswered((n) => n + 1));
    return () => {
      live = false;
    };
  }, [active, school]);
  return active && id ? (known.get(id) ?? null) : null;
}
