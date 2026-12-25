// redeem-access-code: redeems an SV-XXXX-XXXX code for the signed-in student.
//
//   POST { code }          → { ok: true, kind: "pass", entitlement_key, expires_at, code }
//                          | { ok: false, reason: "choose_scope", exams: […] }   a package code: choose what it covers
//   POST { code, config }  → { ok: true, kind: "pack", pack_id, expires_at, scope, code }
//                          | { ok: false, reason: signed_out | too_many_attempts | bad_format | not_found |
//                                                 already_yours | expired | already_used |
//                                                 reserved_for_someone_else | unknown_package |
//                                                 a scope check such as year_not_verified, with message }
//
// The work is done by the database function redeem_access_code(), run as the student, so a code
// works once (claimed in one locked update), a reserved code works only for the student it was
// reserved for, the chosen exams, subjects and years are checked and kept as they were chosen, and
// wrong guesses are limited to ten an hour. A package's papers are then copied from ALOC into the
// bank in the background (see question-bank).
// Deploy with "Verify JWT" off: the student's sign-in is checked by the database call below.
// Secrets: ALOC_ACCESS_TOKEN (to prepare a package's papers; redeeming works without it).

import { alocFromEnv } from '../_shared/aloc.ts';
import { preparePackById } from '../_shared/bank.ts';
import { background, corsHeaders, json, PUBLIC_KEY, SUPABASE_URL } from '../_shared/supabase.ts';

const CORS = corsHeaders('POST, OPTIONS');
const reply = (body: unknown, status = 200) => json(body, status, CORS);

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return reply({ error: 'POST only' }, 405);
  const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim();
  if (!token || token.split('.').length !== 3) return reply({ ok: false, reason: 'signed_out' });
  let code = '';
  let config: Record<string, unknown> | null = null;
  try {
    const body = (await req.json()) as { code?: unknown; config?: unknown };
    code = typeof body.code === 'string' ? body.code.slice(0, 40) : '';
    if (body.config && typeof body.config === 'object' && !Array.isArray(body.config)) config = body.config as Record<string, unknown>;
  } catch {
    return reply({ ok: false, reason: 'bad_format' });
  }
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/redeem_access_code`, {
    method: 'POST',
    headers: { apikey: req.headers.get('apikey') || PUBLIC_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_code: code, p_config: config }),
  });
  if (res.status === 401 || res.status === 403) return reply({ ok: false, reason: 'signed_out' });
  const result = (await res.json().catch(() => null)) as { ok?: boolean; kind?: string; pack_id?: string } | null;
  if (!res.ok || !result || typeof result !== 'object') return reply({ error: "The code couldn't be checked. Try again." }, 502);
  if (result.ok && result.kind === 'pack' && result.pack_id) background(preparePackById(alocFromEnv(), result.pack_id, 'code', Date.now() + 100_000));
  return reply(result);
});
