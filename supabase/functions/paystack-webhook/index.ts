// paystack-webhook: where Paystack reports payments, and where the browser lands after paying.
//
//   POST (from Paystack)  charge.success → checked with Paystack, then sv_fulfill_payment() adds the
//                         pass or makes the access codes. Each reference is fulfilled once, however
//                         often Paystack calls.
//   GET  (the browser)    a short "payment received, go back to SchoolVault" page. It also checks
//                         that payment with Paystack, so the pass is ready when the student returns.
//
// In the Paystack dashboard (Settings → API Keys & Webhooks) set the Webhook URL to
//   https://<your-project>.supabase.co/functions/v1/paystack-webhook
// Secrets (Edge Functions → Secrets):
//   PAYSTACK_SECRET_KEY   the same secret key as paystack-init. Required: it also checks Paystack's signature.
// Deploy with "Verify JWT" off: Paystack doesn't send a Supabase token. Every POST must carry
// Paystack's x-paystack-signature, which is checked below.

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
const SECRET_KEY = keysFrom('SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY')[0] || '';
const PAYSTACK_SECRET = env('PAYSTACK_SECRET_KEY');

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}

function text(body: string, status = 200) {
  return new Response(body, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } });
}

async function db(path: string, init: RequestInit = {}) {
  const auth: Record<string, string> = SECRET_KEY.startsWith('sb_secret_') ? { apikey: SECRET_KEY } : { apikey: SECRET_KEY, Authorization: `Bearer ${SECRET_KEY}` };
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: { ...auth, 'Content-Type': 'application/json', ...(init.headers || {}) },
  });
  const body = await res.text();
  if (!res.ok) throw new Error(`database ${res.status}: ${body.slice(0, 200)}`);
  return body ? JSON.parse(body) : null;
}

const hex = (buffer: ArrayBuffer) => Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, '0')).join('');

/** Paystack signs each call with HMAC-SHA512 of the raw body, using the secret key. */
async function signedByPaystack(raw: string, signature: string) {
  if (!signature || !PAYSTACK_SECRET) return false;
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(PAYSTACK_SECRET), { name: 'HMAC', hash: 'SHA-512' }, false, ['sign']);
  const expected = hex(await crypto.subtle.sign('HMAC', key, encoder.encode(raw)));
  const given = signature.trim().toLowerCase();
  if (given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ given.charCodeAt(i);
  return diff === 0;
}

function gatewayFields(data: Record<string, unknown>) {
  const pick = ['id', 'status', 'reference', 'amount', 'currency', 'paid_at', 'channel', 'gateway_response'];
  return Object.fromEntries(pick.filter((k) => k in data).map((k) => [k, data[k]]));
}

/**
 * Checks a reference with Paystack and, when it succeeded, fulfils it. Returns what happened;
 * throws only when the database couldn't be reached (so Paystack tries again later).
 */
async function settle(reference: string): Promise<'fulfilled' | 'not_paid' | 'not_ours' | 'refused'> {
  const res = await fetch(`https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`, {
    headers: { Authorization: `Bearer ${PAYSTACK_SECRET}` },
  });
  const body = (await res.json().catch(() => null)) as { status?: boolean; data?: Record<string, unknown> } | null;
  const data = body?.data ?? {};
  if (!res.ok || body?.status !== true) return 'not_paid';
  if (data.status !== 'success') return 'not_paid';
  const result = (await db('rpc/sv_fulfill_payment', {
    method: 'POST',
    body: JSON.stringify({ p_reference: reference, p_amount_kobo: Number(data.amount) || 0, p_currency: String(data.currency || 'NGN'), p_gateway: gatewayFields(data) }),
  })) as { ok?: boolean; reason?: string } | null;
  if (result?.ok) return 'fulfilled';
  // A payment some other app on the same Paystack account made, or one that was refused (the
  // amount didn't match, say): nothing to retry.
  return result?.reason === 'unknown_reference' ? 'not_ours' : 'refused';
}

const REFERENCE = /^sv_[a-z0-9_]{6,60}$/;

Deno.serve(async (req) => {
  if (!SUPABASE_URL || !SECRET_KEY || !PAYSTACK_SECRET) return json({ error: 'not set up' }, 503);

  if (req.method === 'GET') {
    const url = new URL(req.url);
    const reference = (url.searchParams.get('reference') || url.searchParams.get('trxref') || '').trim();
    let line = 'You can close this page and go back to SchoolVault.';
    if (REFERENCE.test(reference)) {
      try {
        const outcome = await settle(reference);
        line =
          outcome === 'fulfilled'
            ? 'Payment received. Go back to SchoolVault: your pass or codes are ready.'
            : outcome === 'not_paid'
              ? "Paystack hasn't confirmed this payment yet. Go back to SchoolVault and tap \"I've paid, check now\" in a minute."
              : 'Go back to SchoolVault and tap "I\'ve paid, check now".';
      } catch {
        line = 'Go back to SchoolVault and tap "I\'ve paid, check now".';
      }
    }
    return text(`SchoolVault\n\n${line}\n`);
  }

  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  const raw = await req.text();
  if (!(await signedByPaystack(raw, req.headers.get('x-paystack-signature') || ''))) return json({ error: 'bad signature' }, 401);
  let event: { event?: string; data?: Record<string, unknown> } = {};
  try {
    event = JSON.parse(raw);
  } catch {
    return json({ ok: true, ignored: 'not json' });
  }
  if (event.event !== 'charge.success') return json({ ok: true, ignored: event.event ?? 'unknown' });
  const reference = typeof event.data?.reference === 'string' ? event.data.reference : '';
  if (!REFERENCE.test(reference)) return json({ ok: true, ignored: 'not a SchoolVault payment' });
  try {
    const outcome = await settle(reference);
    return json({ ok: true, outcome });
  } catch (error) {
    console.error('paystack-webhook', error instanceof Error ? error.message : error);
    // Paystack calls again later.
    return json({ error: 'try again' }, 500);
  }
});
