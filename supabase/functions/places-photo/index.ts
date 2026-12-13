// places-photo: a live Google Maps photo of a school that has no approved photo yet.
//
// Google's terms don't allow downloading or storing Places photos, so this function never stores
// one: it finds the school's place (place IDs may be kept, so those are remembered), asks Google for
// a photo link that lasts a short while, and returns it with the credits Google requires. The app
// shows it straight from Google, never saves it, and drops it as soon as the school has an approved
// photo.
//
// Off until switched on, and capped each month. Secrets (Edge Functions → Secrets):
//   GOOGLE_PLACES_API_KEY       a Google Maps Platform key with Places API (New) on. Required.
//   PLACES_PHOTOS_ENABLED       "true" to switch it on. Anything else: off.
//   PLACES_MONTHLY_BUDGET_USD   what you'll spend a month beyond Google's 1,000 free photo loads
//                               (default 0: stay inside the free 1,000).
//   PLACES_MAX_PHOTO_LOADS      optional: a hard cap on photo loads a month, instead of the budget.
// Deploy it with "Verify JWT" off: the app calls it with the project's publishable key, which is
// checked below instead.

const PHOTO_PRICE_PER_1000_USD = 7; // Google's "Place Details Photos" price after the free 1,000
const FREE_PHOTO_LOADS = 1000;
const MIN_WIDTH = 1200;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function reply(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

function env(name: string) {
  return Deno.env.get(name)?.trim() || '';
}

/** The project's keys, new style (JSON maps) first, then the legacy ones. */
function keysFrom(newStyle: string, legacy: string): string[] {
  const keys: string[] = [];
  try {
    const map = JSON.parse(env(newStyle) || '{}') as Record<string, string>;
    keys.push(...Object.values(map).filter(Boolean));
  } catch {
    // not set
  }
  if (env(legacy)) keys.push(env(legacy));
  return keys;
}

const SUPABASE_URL = env('SUPABASE_URL');
const SECRET_KEY = keysFrom('SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY')[0] || '';
const PUBLIC_KEYS = keysFrom('SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY');

/** The database, as the function itself (it bypasses the students' rules). */
async function db(path: string, init: RequestInit = {}) {
  const auth: Record<string, string> = SECRET_KEY.startsWith('sb_secret_') ? { apikey: SECRET_KEY } : { apikey: SECRET_KEY, Authorization: `Bearer ${SECRET_KEY}` };
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: { ...auth, 'Content-Type': 'application/json', ...(init.headers || {}) },
  });
  if (!res.ok) throw new Error(`database ${res.status}`);
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

function caps() {
  const hard = Number(env('PLACES_MAX_PHOTO_LOADS'));
  const budget = Math.max(0, Number(env('PLACES_MONTHLY_BUDGET_USD')) || 0);
  const photos = hard > 0 ? Math.floor(hard) : FREE_PHOTO_LOADS + Math.floor((budget * 1000) / PHOTO_PRICE_PER_1000_USD);
  // Each photo takes up to three Google requests (find the place, list its photos, get one).
  return { photos, calls: photos * 3 };
}

async function take(calls: number, photo: boolean) {
  const cap = caps();
  return (await db('rpc/take_places_budget', {
    method: 'POST',
    body: JSON.stringify({ p_calls: calls, p_photo: photo, p_max_calls: cap.calls, p_max_photos: cap.photos }),
  })) === true;
}

async function google(url: string, fieldMask: string | null, init: RequestInit = {}) {
  const headers: Record<string, string> = { 'X-Goog-Api-Key': env('GOOGLE_PLACES_API_KEY'), 'Content-Type': 'application/json' };
  if (fieldMask) headers['X-Goog-FieldMask'] = fieldMask;
  const res = await fetch(url, { ...init, headers });
  if (!res.ok) throw new Error(`Google ${res.status}`);
  return res.json();
}

type Ask = { school_id?: unknown; name?: unknown; city?: unknown; state?: unknown; lat?: unknown; lon?: unknown };

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const coord = (v: unknown, limit: number) => (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= limit ? v : null);

/** The school's place, found once (only the ID is kept) and looked up again after 30 days if none. */
async function placeIdFor(ask: { id: string; name: string; city: string; state: string; lat: number | null; lon: number | null }) {
  const known = await db(`places_place_ids?select=place_id,looked_up_at&school_id=eq.${encodeURIComponent(ask.id)}`);
  if (known?.[0]) {
    const fresh = Date.now() - Date.parse(known[0].looked_up_at) < 30 * 24 * 3600 * 1000;
    if (known[0].place_id || fresh) return known[0].place_id as string | null;
  }
  if (!(await take(1, false))) return undefined;
  // Text Search with IDs only (Google's "Essentials (IDs Only)" request).
  const found = await google('https://places.googleapis.com/v1/places:searchText', 'places.id', {
    method: 'POST',
    body: JSON.stringify({
      textQuery: [ask.name, ask.city, ask.state, 'Nigeria'].filter(Boolean).join(', '),
      maxResultCount: 1,
      ...(ask.lat !== null && ask.lon !== null ? { locationBias: { circle: { center: { latitude: ask.lat, longitude: ask.lon }, radius: 10000 } } } : {}),
    }),
  });
  const placeId: string | null = found?.places?.[0]?.id ?? null;
  await db('places_place_ids?on_conflict=school_id', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ school_id: ask.id, place_id: placeId, looked_up_at: new Date().toISOString() }),
  });
  return placeId;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return reply({ error: 'POST only' }, 405);
  // Only this app: the request must carry the project's publishable (or legacy anon) key.
  const apikey = req.headers.get('apikey') ?? '';
  if (!PUBLIC_KEYS.length || !PUBLIC_KEYS.includes(apikey)) return reply({ error: 'Not allowed' }, 401);
  if (env('PLACES_PHOTOS_ENABLED') !== 'true' || !env('GOOGLE_PLACES_API_KEY')) return reply({ photo: null, reason: 'off' });
  if (!SUPABASE_URL || !SECRET_KEY) return reply({ photo: null, reason: 'not set up' });

  let body: Ask;
  try {
    body = await req.json();
  } catch {
    return reply({ error: 'Send JSON' }, 400);
  }
  const id = text(body.school_id, 120);
  const name = text(body.name, 200);
  if (!/^[a-z0-9][a-z0-9-]{1,119}$/.test(id) || name.length < 3) return reply({ error: 'school_id and name are needed' }, 400);

  try {
    // Never while the school has an approved photo of its own.
    const approved = await db(`school_photos?select=school_id&school_id=eq.${encodeURIComponent(id)}`);
    if (approved?.length) return reply({ photo: null, reason: 'approved photo' });

    const placeId = await placeIdFor({ id, name, city: text(body.city, 80), state: text(body.state, 80), lat: coord(body.lat, 90), lon: coord(body.lon, 180) });
    if (placeId === undefined) return reply({ photo: null, reason: 'monthly cap reached' });
    if (!placeId) return reply({ photo: null, reason: 'no place' });

    if (!(await take(2, true))) return reply({ photo: null, reason: 'monthly cap reached' });
    // The place's photos, fresh each time: photo names may not be stored.
    const details = await google(`https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}`, 'photos');
    type Photo = { name: string; widthPx: number; heightPx: number; authorAttributions?: { displayName?: string; uri?: string }[]; googleMapsUri?: string; flagContentUri?: string };
    const photos: Photo[] = details?.photos ?? [];
    // Landscape and at least 1,200 px wide, in Google's own order (most relevant first).
    const pick = photos.find((p) => p.widthPx >= MIN_WIDTH && p.widthPx > p.heightPx * 1.15);
    if (!pick) return reply({ photo: null, reason: 'no photo wide enough' });
    const media = await google(`https://places.googleapis.com/v1/${pick.name}/media?maxWidthPx=1600&skipHttpRedirect=true`, null);
    if (!media?.photoUri) return reply({ photo: null, reason: 'no photo link' });
    const scale = Math.min(1, 1600 / pick.widthPx);
    return reply({
      photo: {
        uri: media.photoUri,
        width: Math.round(pick.widthPx * scale),
        height: Math.round(pick.heightPx * scale),
        authors: (pick.authorAttributions ?? []).map((a) => ({ name: a.displayName ?? 'A Google Maps user', uri: a.uri ?? null })),
        googleMapsUri: pick.googleMapsUri ?? null,
        flagContentUri: pick.flagContentUri ?? null,
      },
    });
  } catch (error) {
    console.error('places-photo', error instanceof Error ? error.message : error);
    return reply({ photo: null, reason: 'error' });
  }
});
