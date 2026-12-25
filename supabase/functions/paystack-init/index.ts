// paystack-init: starts and checks Paystack payments for SchoolVault.
//
//   POST { action: "quote", product_key, quantity? }
//        → { ok, title, quantity, base_price_kobo, discount_kobo, unit_price_kobo, total_kobo, on_sale }
//   POST { action: "checkout", product_key, kind, quantity?, config?, idempotency_key }
//        kind "pack":          one question package for yourself; config is your exams, subjects and years
//        kind "codes":         package codes to give out (bulk prices); each student chooses on redeeming
//        kind "verification":  Verified User or Verified Institution; config is the request (name, school)
//        → { ok: true, order_id, reference, authorization_url, total_kobo, … }
//        | { ok: false, reason, message? }   e.g. not_on_sale, year_not_verified, start_over
//   POST { action: "verify", reference }
//        → { status, kind?, order_status?, pack_id?, quantity?, message? }
//   POST { action: "init", product_key | entitlement_key + quantity }
//        the older passes and codes only (no order): → { reference, authorization_url, amount_kobo }
//
// Every price comes from the database (sv_quote and sv_open_order), never from the app. An order
// is opened once per idempotency key, so tapping Pay twice, or retrying after a lost connection,
// gives the same order and the same Paystack page. What was bought is only given once Paystack
// itself says the payment succeeded, by sv_fulfill_payment(), which does nothing twice for one
// reference; paystack-webhook does the same when Paystack calls it. A paid question package's
// papers are then copied into the bank in the background.
//
// The x-sv-client header is only recorded with an order, never used to decide anything.
//
// Secrets (Edge Functions → Secrets):
//   PAYSTACK_SECRET_KEY   your Paystack secret key (sk_test_… while testing, sk_live_… after). Required.
//   ALOC_ACCESS_TOKEN     SchoolVault's ALOC key, to prepare a package's papers (see question-bank).
// SUPABASE_URL and the project's keys are provided by Supabase.
// Deploy with "Verify JWT" off: the student's sign-in is checked below with Supabase Auth.

import { alocFromEnv } from '../_shared/aloc.ts';
import { preparePackById } from '../_shared/bank.ts';
import { background, caller, clientChannel, corsHeaders, db, env, json, SECRET_KEY, serviceRpc, SUPABASE_URL, type Caller } from '../_shared/supabase.ts';

const CORS = corsHeaders('POST, OPTIONS');
const reply = (body: unknown, status = 200) => json(body, status, CORS);

const PAYSTACK_SECRET = env('PAYSTACK_SECRET_KEY');
const PAYSTACK = 'https://api.paystack.co';
/** Where Paystack sends the browser after paying: paystack-webhook shows "go back to the app". */
const CALLBACK_URL = `${SUPABASE_URL}/functions/v1/paystack-webhook`;
/** New payments one student may start in an hour. */
const STARTS_PER_HOUR = 15;
const PRODUCT_KEY = /^[a-z0-9_]{3,40}$/;
const REFERENCE = /^sv_[a-z0-9_]{6,60}$/;

type Input = Record<string, unknown>;

async function paystack(path: string, init: RequestInit = {}) {
  const res = await fetch(`${PAYSTACK}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${PAYSTACK_SECRET}`, 'Content-Type': 'application/json', ...(init.headers || {}) },
  });
  const body = (await res.json().catch(() => null)) as { status?: boolean; message?: string; data?: Record<string, unknown> } | null;
  return { ok: res.ok && body?.status === true, status: res.status, body };
}

/** The parts of Paystack's answer worth keeping with the payment (no card details). */
function gatewayFields(data: Record<string, unknown>) {
  const pick = ['id', 'status', 'reference', 'amount', 'currency', 'paid_at', 'channel', 'gateway_response'];
  return Object.fromEntries(pick.filter((k) => k in data).map((k) => [k, data[k]]));
}

const paystackSaid = (message: unknown) => (typeof message === 'string' && message ? `Paystack: ${message.slice(0, 160)}` : "Paystack couldn't start the payment. Try again.");

async function startedThisHour(user: string) {
  const since = new Date(Date.now() - 3600_000).toISOString();
  const recent = await db(`payment_transactions?select=id&user_id=eq.${user}&created_at=gt.${encodeURIComponent(since)}`, {
    method: 'HEAD',
    headers: { Prefer: 'count=exact' },
  });
  return Number((recent.headers.get('content-range') || '').split('/')[1] || 0);
}

async function setPayment(reference: string, fields: Record<string, unknown>) {
  await db(`payment_transactions?reference=eq.${reference}&fulfilled_at=is.null`, {
    method: 'PATCH',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({ ...fields, updated_at: new Date().toISOString() }),
  });
}

/** Opens Paystack's page for a payment row that has none yet. */
async function initialize(reference: string, email: string, amount: number, metadata: Record<string, unknown>) {
  const paid = await paystack('/transaction/initialize', {
    method: 'POST',
    body: JSON.stringify({ email, amount, currency: 'NGN', reference, callback_url: CALLBACK_URL, metadata: { ...metadata, cancel_action: CALLBACK_URL } }),
  });
  const url = typeof paid.body?.data?.authorization_url === 'string' ? paid.body.data.authorization_url : '';
  return { ok: paid.ok && /^https:\/\/[^\s]{1,490}$/.test(url), url, message: paid.body?.message, access_code: paid.body?.data?.access_code ?? null };
}

type PaymentRow = { status: string; authorization_url: string | null; fulfilled_at: string | null };

async function paymentRow(reference: string, user: string): Promise<PaymentRow | null> {
  const { body } = await db(`payment_transactions?select=status,authorization_url,fulfilled_at&reference=eq.${reference}&user_id=eq.${user}&limit=1`);
  return Array.isArray(body) && body[0] ? (body[0] as PaymentRow) : null;
}

async function quote(input: Input) {
  const key = typeof input.product_key === 'string' ? input.product_key : '';
  if (!PRODUCT_KEY.test(key)) return reply({ ok: false, reason: 'unknown_product' }, 400);
  // No quantity means one; anything that isn't a whole number of at least 1 is refused by sv_quote.
  const asked = input.quantity === undefined || input.quantity === null ? 1 : Number(input.quantity);
  const quantity = Number.isFinite(asked) ? Math.floor(asked) : 0;
  return reply(await serviceRpc('sv_quote', { p_product_key: key, p_quantity: quantity }));
}

type Opened = {
  ok: boolean;
  reason?: string;
  message?: string;
  max_quantity?: number;
  already?: boolean;
  order_id?: string;
  status?: string;
  reference?: string;
  kind?: string;
  quantity?: number;
  unit_price_kobo?: number;
  discount_kobo?: number;
  total_kobo?: number;
  email?: string;
};

async function checkout(user: Caller, input: Input, channel: string) {
  const key = typeof input.product_key === 'string' ? input.product_key : '';
  const kind = typeof input.kind === 'string' ? input.kind : '';
  const idempotency = typeof input.idempotency_key === 'string' ? input.idempotency_key : '';
  if (!PRODUCT_KEY.test(key) || !['pack', 'codes', 'verification'].includes(kind)) return reply({ ok: false, reason: 'bad_request' }, 400);
  if (!/^[A-Za-z0-9_-]{8,80}$/.test(idempotency)) return reply({ ok: false, reason: 'bad_idempotency_key' }, 400);
  const config = input.config && typeof input.config === 'object' && !Array.isArray(input.config) ? input.config : null;

  // A repeat of an order already opened isn't a new payment, so it doesn't count to the limit.
  const { body: known } = await db(`applicant_orders?select=id&user_id=eq.${user.id}&idempotency_key=eq.${encodeURIComponent(idempotency)}&limit=1`);
  if (!(Array.isArray(known) && known.length) && (await startedThisHour(user.id)) >= STARTS_PER_HOUR) {
    return reply({ ok: false, reason: 'too_many', message: 'Too many payments started. Wait a little and try again.' }, 429);
  }

  const order = await serviceRpc<Opened>('sv_open_order', {
    p_user: user.id,
    p_product_key: key,
    p_kind: kind,
    p_quantity: kind === 'codes' ? Math.floor(Number(input.quantity) || 0) : 1,
    p_config: config,
    p_idempotency_key: idempotency,
    p_channel: channel,
  });
  if (!order.ok || !order.reference || !order.order_id) {
    const status = order.reason === 'not_on_sale' || order.reason === 'unknown_product' ? 409 : 400;
    return reply({ ok: false, reason: order.reason ?? 'refused', message: order.message, max_quantity: order.max_quantity, order_id: order.order_id }, status);
  }
  const summary = {
    order_id: order.order_id,
    reference: order.reference,
    kind: order.kind,
    quantity: order.quantity,
    unit_price_kobo: order.unit_price_kobo,
    discount_kobo: order.discount_kobo,
    total_kobo: order.total_kobo,
  };
  if (order.status !== 'pending_payment') return reply({ ok: true, ...summary, status: order.status, already: true });

  const tx = await paymentRow(order.reference, user.id);
  if (!tx) return reply({ ok: false, reason: 'start_over', message: 'Start the payment again.' }, 409);
  if (tx.fulfilled_at || tx.status === 'success') return reply({ ok: true, ...summary, status: 'paid', already: true });
  if (tx.authorization_url && (tx.status === 'pending' || tx.status === 'abandoned')) {
    return reply({ ok: true, ...summary, status: order.status, authorization_url: tx.authorization_url, already: true });
  }
  if (tx.status !== 'pending' && tx.status !== 'init_failed') {
    // Failed, reversed or refused at Paystack: that reference is spent.
    return reply({ ok: false, reason: 'start_over', message: "That payment didn't go through. Start again." }, 409);
  }

  if (!order.email) return reply({ ok: false, reason: 'no_email', message: 'Add an email to your account first: Paystack sends the receipt there.' }, 400);
  const { body: product } = await db(`sv_products?select=title&product_key=eq.${key}&limit=1`);
  const title = Array.isArray(product) && product[0] ? String((product[0] as { title: string }).title) : key;
  const started = await initialize(order.reference, order.email, Number(order.total_kobo), {
    order_id: order.order_id,
    product_key: key,
    kind,
    quantity: order.quantity,
    custom_fields: [{ display_name: 'Product', variable_name: 'product', value: kind === 'codes' ? `${title} × ${order.quantity} codes` : title }],
  });
  if (!started.ok) {
    if (/duplicate/i.test(String(started.message ?? ''))) {
      // Paystack already has this reference: another tap on Pay may have just opened its page.
      const again = await paymentRow(order.reference, user.id);
      if (again?.authorization_url && again.status === 'pending') {
        return reply({ ok: true, ...summary, status: order.status, authorization_url: again.authorization_url, already: true });
      }
      return reply({ ok: false, reason: 'start_over', message: 'Start the payment again.' }, 409);
    }
    await setPayment(order.reference, { status: 'init_failed' }).catch(() => {});
    return reply({ ok: false, reason: 'paystack', message: paystackSaid(started.message) }, 502);
  }
  await setPayment(order.reference, { status: 'pending', authorization_url: started.url });
  return reply({ ok: true, ...summary, status: order.status, authorization_url: started.url, access_code: started.access_code });
}

type Product = { product_key: string; title: string; product_type: string; entitlement_key: string; price_kobo: number; quantity: number };

/** The older passes and bundles of codes, sold without an order. Packages and verification need one. */
async function findLegacyProduct(input: Input): Promise<Product | null> {
  const select = 'select=product_key,title,product_type,entitlement_key,price_kobo,quantity&active=eq.true&product_type=not.in.(applicant_package,verification)';
  const key = typeof input.product_key === 'string' ? input.product_key : '';
  if (PRODUCT_KEY.test(key)) {
    const { body } = await db(`sv_products?${select}&product_key=eq.${key}&limit=1`);
    if (Array.isArray(body) && body[0]) return body[0] as Product;
  }
  const entitlement = typeof input.entitlement_key === 'string' ? input.entitlement_key : '';
  const quantity = Math.max(1, Math.floor(Number(input.quantity) || 1));
  if (!PRODUCT_KEY.test(entitlement)) return null;
  const { body } = await db(`sv_products?${select}&entitlement_key=eq.${entitlement}&quantity=eq.${quantity}&order=sort&limit=1`);
  return Array.isArray(body) && body[0] ? (body[0] as Product) : null;
}

function newReference() {
  const random = crypto.getRandomValues(new Uint8Array(8));
  return `sv_${Date.now().toString(36)}_${Array.from(random, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

async function start(user: Caller, input: Input) {
  const product = await findLegacyProduct(input);
  if (!product) return reply({ error: "That isn't on sale. Update SchoolVault and try again." }, 400);
  if ((await startedThisHour(user.id)) >= STARTS_PER_HOUR) return reply({ error: 'Too many payments started. Wait a little and try again.' }, 429);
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
  const started = await initialize(reference, user.email, product.price_kobo, {
    product_key: product.product_key,
    quantity: product.quantity,
    custom_fields: [{ display_name: 'Product', variable_name: 'product', value: product.title }],
  });
  if (!started.ok) {
    await setPayment(reference, { status: 'init_failed' }).catch(() => {});
    return reply({ error: paystackSaid(started.message) }, 502);
  }
  await setPayment(reference, { authorization_url: started.url }).catch(() => {});
  return reply({ reference, authorization_url: started.url, access_code: started.access_code, amount_kobo: product.price_kobo, quantity: product.quantity });
}

type OrderRow = { id: string; kind: string; status: string; quantity: number; fulfilment_error: string | null };

async function orderFor(reference: string, user: string): Promise<OrderRow | null> {
  const { body } = await db(`applicant_orders?select=id,kind,status,quantity,fulfilment_error&payment_reference=eq.${reference}&user_id=eq.${user}&limit=1`);
  return Array.isArray(body) && body[0] ? (body[0] as OrderRow) : null;
}

/** What to tell the student about a paid order that isn't simply ready. */
function orderLine(order: { kind?: string; status?: string; error?: string | null } | null) {
  if (!order) return undefined;
  if (order.status === 'fulfilment_failed') {
    return `Your payment was received, but it couldn't be applied${order.error ? ` (${order.error})` : ''}. Contact SchoolVault support with your reference for a refund.`;
  }
  if (order.kind === 'pack' && (order.status === 'fulfilment_pending' || order.status === 'partially_fulfilled')) {
    return 'Your package is on your account. Its papers are still being prepared: they appear as soon as each one is ready.';
  }
  if (order.kind === 'verification') return 'Your request is with SchoolVault for review. You are told when it is approved.';
  return undefined;
}

async function verify(user: Caller, input: Input) {
  const reference = typeof input.reference === 'string' ? input.reference.trim() : '';
  if (!REFERENCE.test(reference)) return reply({ error: 'That payment reference is not valid.' }, 400);
  const { body } = await db(`payment_transactions?select=reference,status,quantity,fulfilled_at&reference=eq.${reference}&user_id=eq.${user.id}&limit=1`);
  const tx = Array.isArray(body) ? (body[0] as { status: string; quantity: number; fulfilled_at: string | null } | undefined) : undefined;
  if (!tx) return reply({ error: "That payment isn't on your account." }, 404);
  if (tx.fulfilled_at) {
    const order = await orderFor(reference, user.id);
    return reply({
      status: 'success',
      quantity: tx.quantity ?? 1,
      kind: order?.kind ?? 'pass',
      order_id: order?.id ?? null,
      order_status: order?.status ?? null,
      message: orderLine(order ? { kind: order.kind, status: order.status, error: order.fulfilment_error } : null),
    });
  }

  const checked = await paystack(`/transaction/verify/${encodeURIComponent(reference)}`);
  const data = (checked.body?.data ?? {}) as Record<string, unknown>;
  const status = typeof data.status === 'string' ? data.status : '';
  if (!checked.ok || !status) return reply({ status: 'pending', message: 'Paystack has no result for this payment yet.' });
  if (status !== 'success') {
    if (status === 'failed' || status === 'abandoned' || status === 'reversed') {
      await setPayment(reference, { status, gateway_response: gatewayFields(data) }).catch(() => {});
    }
    return reply({ status, message: typeof data.gateway_response === 'string' ? data.gateway_response.slice(0, 160) : undefined });
  }
  const done = await db('rpc/sv_fulfill_payment', {
    method: 'POST',
    body: JSON.stringify({ p_reference: reference, p_amount_kobo: Number(data.amount) || 0, p_currency: String(data.currency || 'NGN'), p_gateway: gatewayFields(data) }),
  });
  const result = (done.body ?? {}) as { ok?: boolean; reason?: string; quantity?: number; kind?: string; status?: string; pack_id?: string | null; order_id?: string; error?: string | null; codes?: number };
  if (!result.ok) {
    const message =
      result.reason === 'amount_mismatch'
        ? 'Paystack took a different amount from the price. Contact SchoolVault support with your reference.'
        : "The payment went through, but what you bought couldn't be added yet. Try again shortly.";
    return reply({ status: 'pending', message });
  }
  if (result.kind === 'pack' && result.pack_id) background(preparePackById(alocFromEnv(), result.pack_id, 'order', Date.now() + 100_000));
  return reply({
    status: 'success',
    quantity: result.quantity ?? tx.quantity ?? 1,
    kind: result.kind ?? 'pass',
    order_id: result.order_id ?? null,
    order_status: result.status ?? null,
    pack_id: result.pack_id ?? null,
    codes: result.codes ?? null,
    message: orderLine(result),
  });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return reply({ error: 'POST only' }, 405);
  if (!SUPABASE_URL || !SECRET_KEY) return reply({ error: 'The function is missing its Supabase settings.' }, 500);
  const user = await caller(req);
  if (!user) return reply({ error: 'Sign in again to continue.' }, 401);
  let input: Input = {};
  try {
    input = (await req.json()) as Input;
  } catch {
    return reply({ error: 'Send JSON.' }, 400);
  }
  try {
    if (input.action === 'quote') return await quote(input);
    if (!PAYSTACK_SECRET) return reply({ error: 'Payments are still being set up. Try again later, or use an access code.', reason: 'not_set_up' }, 503);
    if (input.action === 'checkout') return await checkout(user, input, clientChannel(req));
    if (input.action === 'verify') return await verify(user, input);
    return await start(user, input);
  } catch (error) {
    console.error('paystack-init', String(input.action ?? 'init'), error instanceof Error ? error.message : String(error));
    return reply({ error: 'Something went wrong on our side. Try again.' }, 500);
  }
});
