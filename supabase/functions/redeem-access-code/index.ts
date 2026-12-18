// redeem-access-code: redeems an SV-XXXX-XXXX code for the signed-in student.
//
//   POST { code } → { ok: true, entitlement_key, expires_at, code }
//                 | { ok: false, reason: signed_out | too_many_attempts | bad_format | not_found |
//                                         already_yours | expired | already_used }
//
// The work is done by the database function redeem_access_code(), run as the student, so a code
// works once and wrong guesses are limited to ten an hour. The app calls that database function
// itself when this one isn't deployed, so deploying this is optional.
// Deploy with "Verify JWT" off: the student's sign-in is checked by the database call below.

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function reply(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}

function env(name: string) {
  return Deno.env.get(name)?.trim() || '';
}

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
const PUBLIC_KEY = keysFrom('SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY')[0] || '';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return reply({ error: 'POST only' }, 405);
  const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim();
  if (!token || token.split('.').length !== 3) return reply({ ok: false, reason: 'signed_out' });
  let code = '';
  try {
    const body = (await req.json()) as { code?: unknown };
    code = typeof body.code === 'string' ? body.code.slice(0, 40) : '';
  } catch {
    return reply({ ok: false, reason: 'bad_format' });
  }
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/redeem_access_code`, {
    method: 'POST',
    headers: { apikey: req.headers.get('apikey') || PUBLIC_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_code: code }),
  });
  if (res.status === 401 || res.status === 403) return reply({ ok: false, reason: 'signed_out' });
  const result = await res.json().catch(() => null);
  if (!res.ok || !result || typeof result !== 'object') return reply({ error: "The code couldn't be checked. Try again." }, 502);
  return reply(result);
});
