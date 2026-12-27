/**
 * Buying Applicant passes with Paystack, redeeming SV-XXXX-XXXX access codes, and the codes a
 * tutorial centre bought in bulk.
 *
 * The app never decides a price or grants a pass. It asks the paystack-init Edge Function to start
 * a payment for a product (the function charges the price stored in sv_products), opens Paystack's
 * checkout page, and asks the function to confirm the payment afterwards. Passes and codes are made
 * on the server (sv_fulfill_payment), by the Paystack webhook or by that confirmation, whichever
 * comes first. Codes are redeemed by the redeem-access-code function (or the redeem_access_code
 * database function, which it calls).
 */
import { FunctionsHttpError, type RealtimeChannel, type SupabaseClient } from '@supabase/supabase-js';
import * as WebBrowser from 'expo-web-browser';
import { Linking } from 'react-native';

import type { PackageExam, SubjectRule } from '@/services/applicant/orders';
import { refreshPacks } from '@/services/applicant/packs';
import { refreshEntitlements, type EntitlementKey } from '@/services/entitlements';
import { getSupabase, requireSupabase, run, SocialError, toSocialError } from '@/services/social/client';
import { STORE_BUILD, STORE_BUILD_NOTE } from '@/utils/storeBuild';

export type ProductKey =
  | 'applicant_all_access'
  | 'aloc_full_access'
  | 'mistake_de_bundle'
  | 'applicant_bulk_5'
  | 'applicant_bulk_10'
  | 'applicant_bulk_25'
  | 'applicant_bulk_50';

export type Product = {
  key: ProductKey;
  title: string;
  productType: 'applicant_pack' | 'applicant_addon' | 'applicant_bulk_codes';
  entitlement: EntitlementKey;
  /** The whole price, in kobo (₦1 = 100 kobo). */
  priceKobo: number;
  quantity: number;
  validityDays: number | null;
};

/** The prices the app shows until sv_products answers. Paystack is always charged sv_products' price. */
export const PRODUCTS: Product[] = [
  { key: 'applicant_all_access', title: 'Complete Applicant Pass', productType: 'applicant_pack', entitlement: 'applicant_all_access', priceKobo: 250_000, quantity: 1, validityDays: 365 },
  { key: 'aloc_full_access', title: 'Exam & CBT Pack', productType: 'applicant_pack', entitlement: 'aloc_full_access', priceKobo: 200_000, quantity: 1, validityDays: 365 },
  { key: 'mistake_de_bundle', title: 'Mistake Vault & Direct Entry Points Pack', productType: 'applicant_addon', entitlement: 'mistake_de_bundle', priceKobo: 130_000, quantity: 1, validityDays: 365 },
  { key: 'applicant_bulk_5', title: '5 Complete Applicant Pass codes', productType: 'applicant_bulk_codes', entitlement: 'applicant_all_access', priceKobo: 1_100_000, quantity: 5, validityDays: 365 },
  { key: 'applicant_bulk_10', title: '10 Complete Applicant Pass codes', productType: 'applicant_bulk_codes', entitlement: 'applicant_all_access', priceKobo: 2_000_000, quantity: 10, validityDays: 365 },
  { key: 'applicant_bulk_25', title: '25 Complete Applicant Pass codes', productType: 'applicant_bulk_codes', entitlement: 'applicant_all_access', priceKobo: 4_500_000, quantity: 25, validityDays: 365 },
  { key: 'applicant_bulk_50', title: '50 Complete Applicant Pass codes', productType: 'applicant_bulk_codes', entitlement: 'applicant_all_access', priceKobo: 8_000_000, quantity: 50, validityDays: 365 },
];

export const PASS_KEYS: ProductKey[] = ['applicant_all_access', 'aloc_full_access', 'mistake_de_bundle'];
export const BULK_KEYS: ProductKey[] = ['applicant_bulk_5', 'applicant_bulk_10', 'applicant_bulk_25', 'applicant_bulk_50'];

/** "₦2,500" */
export function naira(kobo: number) {
  const value = kobo / 100;
  return `₦${value.toLocaleString('en-NG', { maximumFractionDigits: value % 1 ? 2 : 0 })}`;
}

/** How long something bought lasts, in words: "a month", "a year" or "90 days". Null when it has no end. */
export function lengthWords(days: number | null | undefined): string | null {
  if (!days || days <= 0) return null;
  if (days >= 28 && days <= 31) return 'a month';
  if (days === 365 || days === 366) return 'a year';
  return days === 1 ? 'a day' : `${days} days`;
}

/** A price with its length: "₦20,000 a month", "₦30,000 a year", "₦5,000 for 90 days". */
export function pricePer(kobo: number, days: number | null | undefined): string {
  const length = lengthWords(days);
  if (!length) return naira(kobo);
  return length.startsWith('a ') ? `${naira(kobo)} ${length}` : `${naira(kobo)} for ${length}`;
}

export function productOf(key: ProductKey, list: Product[] = PRODUCTS) {
  return list.find((p) => p.key === key) ?? PRODUCTS.find((p) => p.key === key)!;
}

/** Each code's price in a bulk bundle: "₦2,000 each". */
export function eachPrice(product: Product) {
  return naira(Math.round(product.priceKobo / Math.max(1, product.quantity)));
}

let productCache: Product[] | null = null;

/** The products on sale, with today's prices from sv_products (the defaults above when offline). */
export async function loadProducts(): Promise<Product[]> {
  const sb = getSupabase();
  if (!sb) return PRODUCTS;
  try {
    const { data, error } = await sb
      .from('sv_products')
      .select('product_key, title, product_type, entitlement_key, price_kobo, quantity, validity_days')
      .eq('active', true)
      .order('sort');
    if (error || !data?.length) return productCache ?? PRODUCTS;
    const known = new Set(PRODUCTS.map((p) => p.key));
    productCache = PRODUCTS.map((fallback) => {
      const row = (data as Record<string, unknown>[]).find((r) => r.product_key === fallback.key);
      if (!row) return fallback;
      return {
        ...fallback,
        title: typeof row.title === 'string' ? row.title : fallback.title,
        priceKobo: Number(row.price_kobo) > 0 ? Number(row.price_kobo) : fallback.priceKobo,
        quantity: Number(row.quantity) > 0 ? Number(row.quantity) : fallback.quantity,
        validityDays: row.validity_days === null ? null : Number(row.validity_days) || fallback.validityDays,
      };
    }).filter((p) => known.has(p.key));
    return productCache;
  } catch {
    return productCache ?? PRODUCTS;
  }
}

/** The message inside a function's error reply, when it sent one. */
async function functionError(error: unknown, fallback: string): Promise<SocialError> {
  if (error instanceof FunctionsHttpError) {
    try {
      const body = (await (error.context as Response).json()) as { error?: unknown; message?: unknown };
      const said = typeof body?.error === 'string' ? body.error : typeof body?.message === 'string' ? body.message : '';
      const status = (error.context as Response).status;
      if (status === 401) return new SocialError('signed_out', 'Sign in again to continue.');
      if (status === 404) return new SocialError('not_ready', 'Payments are still being set up. Try again later, or use an access code.');
      if (said) return new SocialError('unknown', said.slice(0, 200));
    } catch {
      // No JSON body.
    }
    return new SocialError('unknown', fallback);
  }
  return toSocialError(error, fallback);
}

export type Checkout = { reference: string; url: string; amountKobo: number };

/** Starts a Paystack payment for a product. The price is the one sv_products holds. */
export async function startCheckout(product: Product): Promise<Checkout> {
  if (STORE_BUILD) throw new SocialError('not_allowed', STORE_BUILD_NOTE);
  const sb = requireSupabase();
  const { data: session } = await sb.auth.getSession();
  if (!session.session) throw new SocialError('signed_out', 'Sign in first, so the pass is added to your account.');
  const { data, error } = await sb.functions.invoke('paystack-init', {
    body: {
      action: 'init',
      product_key: product.key,
      product_type: product.productType,
      entitlement_key: product.entitlement,
      quantity: product.quantity,
    },
  });
  if (error) throw await functionError(error, "Paystack couldn't be reached. Try again.");
  const value = (data ?? {}) as Record<string, unknown>;
  const inner = (value.data && typeof value.data === 'object' ? value.data : {}) as Record<string, unknown>;
  const url = String(value.authorization_url ?? inner.authorization_url ?? '');
  const reference = String(value.reference ?? inner.reference ?? '');
  if (!/^https:\/\//.test(url) || !reference) throw new SocialError('unknown', "Paystack didn't start the payment. Try again.");
  return { reference, url, amountKobo: Number(value.amount_kobo ?? product.priceKobo) };
}

/** Opens Paystack's checkout page. The pass is added when Paystack confirms the payment. */
/** What a waiting screen says when Paystack's page didn't open at all. */
export const CHECKOUT_UNOPENED = 'Nothing has been charged. Tap Open Paystack again. If it still doesn’t open, check your connection, then try again.';

/**
 * Opens Paystack's page in the in-app browser, or in the phone's own browser if that won't open.
 * False when neither opened, so the screen says so instead of "Finish paying on Paystack's page".
 */
export async function openCheckout(checkout: Checkout): Promise<boolean> {
  try {
    await WebBrowser.openBrowserAsync(checkout.url, { dismissButtonStyle: 'close', showTitle: true, enableBarCollapsing: true });
    return true;
  } catch {
    return Linking.openURL(checkout.url).then(
      () => true,
      () => false,
    );
  }
}

export type PaymentState = 'success' | 'pending' | 'failed' | 'abandoned' | 'unknown';

/** Asks the server to check a payment with Paystack and, once paid, add the pass or codes. */
export async function verifyPayment(reference: string): Promise<{ state: PaymentState; quantity?: number; message?: string }> {
  if (STORE_BUILD) throw new SocialError('not_allowed', STORE_BUILD_NOTE);
  const sb = requireSupabase();
  const { data, error } = await sb.functions.invoke('paystack-init', { body: { action: 'verify', reference } });
  if (error) throw await functionError(error, "The payment couldn't be checked. Try again in a moment.");
  const value = (data ?? {}) as Record<string, unknown>;
  const said = String(value.status ?? '');
  const state: PaymentState = said === 'success' ? 'success' : said === 'failed' || said === 'reversed' ? 'failed' : said === 'abandoned' ? 'abandoned' : said ? 'pending' : 'unknown';
  if (state === 'success') await Promise.all([refreshEntitlements(), refreshPacks()]);
  return { state, ...(typeof value.quantity === 'number' ? { quantity: value.quantity } : null), ...(typeof value.message === 'string' ? { message: value.message } : null) };
}

/** A package code's terms, as it was paid for: what the student chooses within. */
export type PackageTerms = { key: string; title: string; exams: string[]; maxYears: number; features: string[]; validityDays: number | null };

export type RedeemReason =
  | 'signed_out'
  | 'too_many_attempts'
  | 'bad_format'
  | 'not_found'
  | 'already_yours'
  | 'expired'
  | 'already_used'
  | 'reserved_for_someone_else'
  | 'unknown_package'
  | 'store_build'
  /** The exams, subjects or years chosen weren't accepted: `message` says why. */
  | 'scope'
  | 'unknown';

export type RedeemResult =
  | { ok: true; kind: 'pass' | 'pack'; entitlement: EntitlementKey | string; expiresAt: number | null; code: string; packId: string | null }
  /** A package code: the student chooses the exams, subjects and years it covers, then redeems with them. */
  | { ok: false; reason: 'choose_scope'; code: string; terms: PackageTerms; exams: PackageExam[]; reservedForYou: boolean }
  | { ok: false; reason: RedeemReason; message?: string };

/** "sv 7kq2 m9xd" → "SV-7KQ2-M9XD", or null when it can't be a code. */
export function cleanCode(text: string): string | null {
  const plain = text.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const body = plain.startsWith('SV') ? plain.slice(2) : plain;
  return /^[A-Z0-9]{8}$/.test(body) ? `SV-${body.slice(0, 4)}-${body.slice(4)}` : null;
}

const REASONS: RedeemReason[] = ['signed_out', 'too_many_attempts', 'bad_format', 'not_found', 'already_yours', 'expired', 'already_used', 'reserved_for_someone_else', 'unknown_package'];
const strings = (value: unknown) => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []);

function readTerms(value: unknown): PackageTerms | null {
  if (!value || typeof value !== 'object') return null;
  const t = value as Record<string, unknown>;
  if (typeof t.key !== 'string') return null;
  return {
    key: t.key,
    title: typeof t.title === 'string' ? t.title : t.key,
    exams: strings(t.exam_types),
    maxYears: Number(t.max_years_per_subject) || 1,
    features: strings(t.features),
    validityDays: t.validity_days === null || t.validity_days === undefined ? null : Number(t.validity_days) || null,
  };
}

function readExamRule(value: unknown): PackageExam | null {
  if (!value || typeof value !== 'object') return null;
  const e = value as Record<string, unknown>;
  if (typeof e.exam !== 'string') return null;
  const rule: SubjectRule = e.subject_rule === 'jamb_course' || e.subject_rule === 'track' ? e.subject_rule : 'any';
  return {
    exam: e.exam,
    title: typeof e.title === 'string' ? e.title : e.exam,
    available: e.available === true,
    reason: typeof e.unavailable_reason === 'string' ? e.unavailable_reason : null,
    minSubjects: Number(e.min_subjects) || 1,
    maxSubjects: Number(e.max_subjects) || 1,
    required: strings(e.required_subjects),
    rule,
  };
}

function readRedeem(value: unknown): RedeemResult | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  if (typeof v.ok !== 'boolean') return null;
  if (v.ok) {
    return {
      ok: true,
      kind: v.kind === 'pack' ? 'pack' : 'pass',
      entitlement: String(v.entitlement_key ?? ''),
      expiresAt: typeof v.expires_at === 'string' ? Date.parse(v.expires_at) : null,
      code: String(v.code ?? ''),
      packId: typeof v.pack_id === 'string' ? v.pack_id : null,
    };
  }
  if (v.reason === 'choose_scope') {
    const terms = readTerms(v.product);
    if (!terms) return { ok: false, reason: 'unknown_package' };
    const exams = (Array.isArray(v.exams) ? v.exams : []).map(readExamRule).filter((e): e is PackageExam => !!e);
    return { ok: false, reason: 'choose_scope', code: String(v.code ?? ''), terms, exams, reservedForYou: v.reserved_for_you === true };
  }
  const known = REASONS.find((r) => r === v.reason);
  if (known) return { ok: false, reason: known };
  // A scope check (subject_count, year_not_verified…) explains itself.
  if (typeof v.message === 'string' && v.message) return { ok: false, reason: 'scope', message: v.message.slice(0, 240) };
  return { ok: false, reason: 'unknown' };
}

type ScopeOffer = Extract<RedeemResult, { reason: 'choose_scope' }>;
const scopeOffers = new Map<string, ScopeOffer>();

/** The terms a package code answered with on this phone, so the next screen doesn't ask again. */
export function scopeOfferFor(code: string): ScopeOffer | null {
  return scopeOffers.get(cleanCode(code) ?? '') ?? null;
}

/**
 * Redeems an access code for the signed-in student. An older pass code is redeemed at once; a
 * package code first answers choose_scope with its terms, and is redeemed when called again with
 * the exams, subjects and years chosen (`config`), which the server checks and keeps.
 */
export async function redeemCode(text: string, config?: Record<string, unknown> | null): Promise<RedeemResult> {
  if (STORE_BUILD) return { ok: false, reason: 'store_build' };
  const code = cleanCode(text);
  if (!code) return { ok: false, reason: 'bad_format' };
  const sb = requireSupabase();
  const { data: session } = await sb.auth.getSession();
  if (!session.session) return { ok: false, reason: 'signed_out' };
  let result: RedeemResult | null = null;
  try {
    const { data, error } = await sb.functions.invoke('redeem-access-code', { body: { code, ...(config ? { config } : null) } });
    if (!error) result = readRedeem(data);
  } catch {
    // Use the database function below.
  }
  if (!result) {
    // The function isn't deployed (or answers in another shape): the database does the same check.
    result = readRedeem(await run<unknown>(sb.rpc('redeem_access_code', { p_code: code, ...(config ? { p_config: config } : null) }), "The code couldn't be checked. Try again."));
  }
  if (!result) throw new SocialError('unknown', "The code couldn't be checked. Try again.");
  if (result.ok) {
    scopeOffers.delete(code);
    await Promise.all([refreshEntitlements(), refreshPacks()]);
  } else if (result.reason === 'choose_scope') scopeOffers.set(code, result);
  return result;
}

export const REDEEM_MESSAGE: Record<RedeemReason, string> = {
  signed_out: 'Sign in first, so the pass is added to your account.',
  too_many_attempts: 'Too many wrong codes. Wait an hour and try again.',
  bad_format: 'Codes look like SV-7KQ2-M9XD. Check it and try again.',
  not_found: "That code doesn't exist. Check each letter and number.",
  already_yours: 'You already redeemed this code: it is on your account.',
  expired: 'That code has expired.',
  already_used: 'Someone has already used that code.',
  reserved_for_someone_else: 'That code was kept for another student. Ask whoever gave it to you.',
  unknown_package: "That code's package isn't sold any more. Contact support.",
  store_build: STORE_BUILD_NOTE,
  scope: 'Check your choice and try again.',
  unknown: "The code couldn't be checked. Try again.",
};

/** What a failed redemption says, preferring the server's own explanation. */
export function redeemMessage(result: Extract<RedeemResult, { ok: false }>) {
  if (result.reason === 'choose_scope') return 'Choose the exams, subjects and years this code covers.';
  return result.message ?? REDEEM_MESSAGE[result.reason];
}

// ---------- codes bought in bulk ----------

export type AccessCode = {
  id: string;
  code: string;
  status: 'unused' | 'redeemed';
  entitlement: string;
  /** A question package code (the student chooses its exams, subjects and years on redeeming). */
  isPackage: boolean;
  /** The student it was kept for, if any: only they can redeem it. */
  reservedFor: string | null;
  batch: string | null;
  reference: string | null;
  createdAt: number;
  redeemedAt: number | null;
  expiresAt: number | null;
};

/** The codes the student bought, newest first, with whether each has been used. */
export async function myCodes(uid: string): Promise<AccessCode[]> {
  const sb = requireSupabase();
  const rows = await run<Record<string, unknown>[]>(
    sb
      .from('access_codes')
      .select('id, code, status, entitlement_key, product_type, issued_to_user_id, batch_label, transaction_reference, created_at, redeemed_at, expires_at, redeemed_by_user_id')
      .eq('created_by_user_id', uid)
      .order('created_at', { ascending: false })
      .limit(500),
  );
  return rows.map((r) => ({
    id: String(r.id),
    code: String(r.code),
    status: String(r.status).toLowerCase() === 'unused' && !r.redeemed_by_user_id ? 'unused' : 'redeemed',
    entitlement: String(r.entitlement_key ?? ''),
    isPackage: r.product_type === 'applicant_package',
    reservedFor: typeof r.issued_to_user_id === 'string' ? r.issued_to_user_id : null,
    batch: typeof r.batch_label === 'string' ? r.batch_label : null,
    reference: typeof r.transaction_reference === 'string' ? r.transaction_reference : null,
    createdAt: Date.parse(String(r.created_at)),
    redeemedAt: typeof r.redeemed_at === 'string' ? Date.parse(r.redeemed_at) : null,
    expiresAt: typeof r.expires_at === 'string' ? Date.parse(r.expires_at) : null,
  }));
}

let codeChannels = 0;

/** Calls `onChange` when one of the buyer's codes is made or redeemed. Returns a stop function. */
export function subscribeToMyCodes(uid: string, onChange: () => void): () => void {
  let channel: RealtimeChannel | null = null;
  let sb: SupabaseClient | null = null;
  try {
    sb = requireSupabase();
    channel = sb
      .channel(`access-codes:${uid}:${++codeChannels}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'access_codes', filter: `created_by_user_id=eq.${uid}` }, () => onChange())
      .subscribe();
  } catch {
    // Pull to refresh still works.
  }
  return () => {
    if (sb && channel) sb.removeChannel(channel).catch(() => {});
  };
}

export type Payment = { reference: string; amountKobo: number; status: string; productKey: string | null; quantity: number; createdAt: number };

/** The student's payments, newest first. */
export async function myPayments(uid: string): Promise<Payment[]> {
  const sb = requireSupabase();
  const rows = await run<Record<string, unknown>[]>(
    sb.from('payment_transactions').select('reference, amount_kobo, status, product_key, quantity, created_at').eq('user_id', uid).order('created_at', { ascending: false }).limit(50),
  );
  return rows.map((r) => ({
    reference: String(r.reference),
    amountKobo: Number(r.amount_kobo) || 0,
    status: String(r.status ?? ''),
    productKey: typeof r.product_key === 'string' ? r.product_key : null,
    quantity: Number(r.quantity) || 1,
    createdAt: Date.parse(String(r.created_at)),
  }));
}

/** A WhatsApp message handing one code to a student. */
export function codeMessage(code: string, title = 'Complete Applicant Pass', isPackage = false) {
  const how = isPackage
    ? 'Open SchoolVault → Profile → Packages & access codes → Redeem a code, type it in, then choose your exams, subjects and years. It works once.'
    : 'Open SchoolVault → Profile → Packages & access codes → Redeem a code, and type it in. It works once.';
  return `Your SchoolVault ${title} code: ${code}\n\n${how}`;
}
