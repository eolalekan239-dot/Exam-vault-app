// paystack-init: starts a Paystack payment for a SchoolVault pass or a bundle of access codes,
// and checks one afterwards.
//
//   POST { action: "init", product_key }                      → { reference, authorization_url, amount_kobo }
//   POST { action: "init", entitlement_key, quantity }        → the same, for the product with that pass and quantity
//   POST { action: "verify", reference }                      → { status, quantity?, message? }
//
// The price always comes from public.sv_products, never from the app. A payment is only fulfilled
// (pass added, or codes made) once Paystack itself says it succeeded, by sv_fulfill_payment(),
// which does nothing twice for one reference. paystack-webhook does the same when Paystack calls it.
//
// Secrets (Edge Functions → Secrets):
//   PAYSTACK_SECRET_KEY   your Paystack secret key (sk_test_… while testing, sk_live_… after). Required.
// SUPABASE_URL and the project's keys are provided by Supabase.
// Deploy with "Verify JWT" off: the student's sign-in is checked below with Supabase Auth.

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
const PUBLIC_KEY = keysFrom('SUPABASE_PUBLISHABLE_KEYS', 'SUPABASE_ANON_KEY')[0] || '';
const PAYSTACK_SECRET = env('PAYSTACK_SECRET_KEY');
const PAYSTACK = 'https://api.paystack.co';
/** Where Paystack sends the browser after paying: paystack-webhook shows "go back to the app". */
const CALLBACK_URL = `${SUPABASE_URL}/functions/v1/paystack-webhook`;
/** New payments one student may start in an hour. */
const STARTS_PER_HOUR = 15;

/** The database, as the function itself (it bypasses the students' rules). */
async function db(path: string, init: RequestInit = {}) {
  const auth: Record<string, string> = SECRET_KEY.startsWith('sb_secret_') ? { apikey: SECRET_KEY } : { apikey: SECRET_KEY, Authorization: `Bearer ${SECRET_KEY}` };
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: { ...auth, 'Content-Type': 'application/json', ...(init.headers || {}) },
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`database ${res.status}: ${text.slice(0, 200)}`);
  return { body: text ? JSON.parse(text) : null, headers: res.headers };
}

/** The signed-in student who called, from their own access token. */
async function caller(req: Request): Promise<{ id: string; email: string | null } | null> {
  const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim();
  if (!token || token.split('.').length !== 3) return null;
  const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: req.headers.get('apikey') || PUBLIC_KEY || SECRET_KEY, Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return null;
  const user = (await res.json().catch(() => null)) as { id?: string; email?: string } | null;
  return user?.id ? { id: user.id, email: user.email || null } : null;
}

async function paystack(path: string, init: RequestInit = {}) {
  const res = await fetch(`${PAYSTACK}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${PAYSTACK_SECRET}`, 'Content-Type': 'application/json', ...(init.headers || {}) },
  });
  const body = (await res.json().catch(() => null)) as { status?: boolean; message?: string; data?: Record<string, unknown> } | null;
  return { ok: res.ok && body?.status === true, status: res.status, body };
}

type Product = { product_key: string; title: string; product_type: string; entitlement_key: string; price_kobo: number; quantity: number };

async function findProduct(input: Record<string, unknown>): Promise<Product | null> {
  const select = 'select=product_key,title,product_type,entitlement_key,price_kobo,quantity&active=eq.true';
  const key = typeof input.product_key === 'string' ? input.product_key : '';
  if (/^[a-z0-9_]{3,40}$/.test(key)) {
    const { body } = await db(`sv_products?${select}&product_key=eq.${key}&limit=1`);
    if (Array.isArray(body) && body[0]) return body[0] as Product;
  }
  const entitlement = typeof input.entitlement_key === 'string' ? input.entitlement_key : '';
  const quantity = Math.max(1, Math.floor(Number(input.quantity) || 1));
  if (!/^[a-z0-9_]{3,40}$/.test(entitlement)) return null;
  const { body } = await db(`sv_products?${select}&entitlement_key=eq.${entitlement}&quantity=eq.${quantity}&order=sort&limit=1`);
  return Array.isArray(body) && body[0] ? (body[0] as Product) : null;
}

function newReference() {
  const random = crypto.getRandomValues(new Uint8Array(8));
  return `sv_${Date.now().toString(36)}_${Array.from(random, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

/** The parts of Paystack's answer worth keeping with the payment (no card details). */
function gatewayFields(data: Record<string, unknown>) {
  const pick = ['id', 'status', 'reference', 'amount', 'currency', 'paid_at', 'channel', 'gateway_response'];
  return Object.fromEntries(pick.filter((k) => k in data).map((k) => [k, data[k]]));
}

async function start(user: { id: string; email: string | null }, input: Record<string, unknown>) {
  const product = await findProduct(input);
  if (!product) return reply({ error: "That isn't on sale. Update SchoolVault and try again." }, 400);

  const since = new Date(Date.now() - 3600_000).toISOString();
  const recent = await db(`payment_transactions?select=id&user_id=eq.${user.id}&created_at=gt.${encodeURIComponent(since)}`, {
    method: 'HEAD',
    headers: { Prefer: 'count=exact' },
  });
  const count = Number((recent.headers.get('content-range') || '').split('/')[1] || 0);
  if (count >= STARTS_PER_HOUR) return reply({ error: 'Too many payments started. Wait a little and try again.' }, 429);

  // Paystack needs an email for its receipt: the student's own sign-in email.
  if (!user.email) return reply({ error: 'Add an email to your account first: Paystack sends the receipt there.' }, 400);
  const reference = newReference();
  await db('payment_transactions', {
    method: 'POST',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({
      user_id: user.id,
      reference,
      amount_kobo: product.price_kobo,
      currency: 'NGN',
      status: 'pending',
      product_type: product.product_type,
      entitlement_key: product.entitlement_key,
      product_key: product.product_key,
      quantity: product.quantity,
      email: user.email,
    }),
  });
  const paid = await paystack('/transaction/initialize', {
    method: 'POST',
    body: JSON.stringify({
      email: user.email,
      amount: product.price_kobo,
      currency: 'NGN',
      reference,
      callback_url: CALLBACK_URL,
      metadata: {
        product_key: product.product_key,
        quantity: product.quantity,
        cancel_action: CALLBACK_URL,
        custom_fields: [{ display_name: 'Product', variable_name: 'product', value: product.title }],
      },
    }),
  });
  const url = typeof paid.body?.data?.authorization_url === 'string' ? paid.body.data.authorization_url : '';
  if (!paid.ok || !url) {
    await db(`payment_transactions?reference=eq.${reference}`, {
      method: 'PATCH',
      headers: { Prefer: 'return=minimal' },
      body: JSON.stringify({ status: 'init_failed', updated_at: new Date().toISOString() }),
    }).catch(() => {});
    return reply({ error: paid.body?.message ? `Paystack: ${String(paid.body.message).slice(0, 160)}` : "Paystack couldn't start the payment. Try again." }, 502);
  }
  return reply({ reference, authorization_url: url, access_code: paid.body?.data?.access_code ?? null, amount_kobo: product.price_kobo, quantity: product.quantity });
}

async function verify(user: { id: string }, input: Record<string, unknown>) {
  const reference = typeof input.reference === 'string' ? input.reference.trim() : '';
  if (!/^sv_[a-z0-9_]{6,60}$/.test(reference)) return reply({ error: 'That payment reference is not valid.' }, 400);
  const { body } = await db(`payment_transactions?select=reference,status,quantity,fulfilled_at&reference=eq.${reference}&user_id=eq.${user.id}&limit=1`);
  const tx = Array.isArray(body) ? (body[0] as { status: string; quantity: number; fulfilled_at: string | null } | undefined) : undefined;
  if (!tx) return reply({ error: "That payment isn't on your account." }, 404);
  if (tx.fulfilled_at) return reply({ status: 'success', quantity: tx.quantity ?? 1 });

  const checked = await paystack(`/transaction/verify/${encodeURIComponent(reference)}`);
  const data = (checked.body?.data ?? {}) as Record<string, unknown>;
  const status = typeof data.status === 'string' ? data.status : '';
  if (!checked.ok || !status) return reply({ status: 'pending', message: 'Paystack has no result for this payment yet.' });
  if (status !== 'success') {
    if (status === 'failed' || status === 'abandoned' || status === 'reversed') {
      await db(`payment_transactions?reference=eq.${reference}&fulfilled_at=is.null`, {
        method: 'PATCH',
        headers: { Prefer: 'return=minimal' },
        body: JSON.stringify({ status, gateway_response: gatewayFields(data), updated_at: new Date().toISOString() }),
      }).catch(() => {});
    }
    return reply({ status, message: typeof data.gateway_response === 'string' ? data.gateway_response.slice(0, 160) : undefined });
  }
  const done = await db('rpc/sv_fulfill_payment', {
    method: 'POST',
    body: JSON.stringify({ p_reference: reference, p_amount_kobo: Number(data.amount) || 0, p_currency: String(data.currency || 'NGN'), p_gateway: gatewayFields(data) }),
  });
  const result = (done.body ?? {}) as { ok?: boolean; reason?: string; quantity?: number };
  if (!result.ok) {
    const message = result.reason === 'amount_mismatch' ? 'Paystack took a different amount from the price. Contact SchoolVault support with your reference.' : 'The payment went through but the pass could not be added yet. Try again shortly.';
    return reply({ status: 'pending', message });
  }
  return reply({ status: 'success', quantity: result.quantity ?? tx.quantity ?? 1 });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return reply({ error: 'POST only' }, 405);
  if (!SUPABASE_URL || !SECRET_KEY) return reply({ error: 'The function is missing its Supabase settings.' }, 500);
  if (!PAYSTACK_SECRET) return reply({ error: 'Payments are still being set up. Try again later, or use an access code.' }, 503);
  const user = await caller(req);
  if (!user) return reply({ error: 'Sign in again to continue.' }, 401);
  let input: Record<string, unknown> = {};
  try {
    input = (await req.json()) as Record<string, unknown>;
  } catch {
    return reply({ error: 'Send JSON.' }, 400);
  }
  try {
    return input.action === 'verify' ? await verify(user, input) : await start(user, input);
  } catch (error) {
    console.error('paystack-init', error instanceof Error ? error.message : error);
    return reply({ error: 'Something went wrong on our side. Try again.' }, 500);
  }
});
