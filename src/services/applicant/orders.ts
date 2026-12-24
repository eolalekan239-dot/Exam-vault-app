/**
 * Question packages, bulk package codes and verified accounts: what is on sale, the exams,
 * subjects and years a package can cover, and buying through the paystack-init Edge Function.
 *
 * The app never sets a price or grants anything. Prices and bulk discounts come from the database
 * (sv_products and sv_bulk_tiers, through sv_quote and sv_open_order); the exams, subjects and
 * years a student picks are checked again on the server (sv_scope_snapshot) before an order or a
 * redeemed code is accepted; and a package is only added once Paystack itself confirms the payment.
 * The checks here only explain the rules early, so students aren't refused at the end.
 */
import { refreshEntitlements } from '@/services/entitlements';
import { callFunction, replyMessage } from '@/services/functions';
import { subjectName } from '@/services/questionBank';
import { getSupabase, requireSupabase, run, SocialError, toSocialError } from '@/services/social/client';
import { checkCombination, COURSES, type CourseRule } from '@/utils/utme';
import { STORE_BUILD, STORE_BUILD_NOTE } from '@/utils/storeBuild';

import { refreshPacks, type Feature } from './packs';

// ---------- what can be bought ----------

export type OrderKind = 'pack' | 'codes' | 'verification';

export type PackageProduct = {
  key: string;
  title: string;
  type: 'package' | 'verification';
  /** The exams a package covers (empty for verification). */
  exams: string[];
  /** Years a student may choose for each subject. */
  maxYears: number | null;
  features: Feature[];
  validityDays: number | null;
  /** The most codes one order can make (1 for verification). */
  maxOrderQuantity: number;
  /** The price of one, in kobo, from sv_products while it's on sale; null when it isn't. */
  priceKobo: number | null;
  onSale: boolean;
};

const PACKAGE_FEATURES: Feature[] = ['questions', 'explanations'];
const COMPLETE_FEATURES: Feature[] = ['questions', 'explanations', 'cbt', 'utme_mock', 'aggregate_calculator', 'mistake_vault'];
const EXAM_PACKAGES: [string, string, string][] = [
  ['exam_package_jamb', 'JAMB/UTME Exam Package', 'JAMB'],
  ['exam_package_waec', 'WAEC Exam Package', 'WAEC'],
  ['exam_package_neco', 'NECO Exam Package', 'NECO'],
  ['exam_package_post_utme', 'Post-UTME Exam Package', 'POST_UTME'],
  ['exam_package_ijmb', 'IJMB Exam Package', 'IJMB'],
  ['exam_package_jupeb', 'JUPEB Exam Package', 'JUPEB'],
  ['exam_package_direct_entry', 'Direct Entry Exam Package', 'DIRECT_ENTRY'],
];

/**
 * The packages and verified accounts as the database describes them (sv_products), shown before
 * it answers. No price here: a price is only shown once the server says the product is on sale.
 */
export const PACKAGE_PRODUCTS: PackageProduct[] = [
  {
    key: 'applicant_complete',
    title: 'Complete Applicant Package',
    type: 'package',
    exams: ['JAMB', 'WAEC', 'NECO', 'POST_UTME', 'IJMB', 'JUPEB', 'DIRECT_ENTRY'],
    maxYears: 3,
    features: COMPLETE_FEATURES,
    validityDays: 365,
    maxOrderQuantity: 200,
    priceKobo: null,
    onSale: false,
  },
  ...EXAM_PACKAGES.map(([key, title, exam]) => ({
    key,
    title,
    type: 'package' as const,
    exams: [exam],
    maxYears: 4,
    features: PACKAGE_FEATURES,
    validityDays: 365,
    maxOrderQuantity: 200,
    priceKobo: null,
    onSale: false,
  })),
  { key: 'verified_user', title: 'Verified User', type: 'verification', exams: [], maxYears: null, features: [], validityDays: 365, maxOrderQuantity: 1, priceKobo: null, onSale: false },
  {
    key: 'verified_institution',
    title: 'Verified Institution',
    type: 'verification',
    exams: [],
    maxYears: null,
    features: [],
    validityDays: 365,
    maxOrderQuantity: 1,
    priceKobo: null,
    onSale: false,
  },
];

export type SubjectRule = 'jamb_course' | 'track' | 'any';

/** An exam a package can cover, and its subject rules (applicant_package_exams). */
export type PackageExam = {
  exam: string;
  title: string;
  available: boolean;
  reason: string | null;
  minSubjects: number;
  maxSubjects: number;
  required: string[];
  rule: SubjectRule;
};

export const PACKAGE_EXAMS: PackageExam[] = [
  { exam: 'JAMB', title: 'JAMB/UTME', available: true, reason: null, minSubjects: 4, maxSubjects: 4, required: ['english'], rule: 'jamb_course' },
  { exam: 'WAEC', title: 'WAEC', available: true, reason: null, minSubjects: 1, maxSubjects: 9, required: [], rule: 'track' },
  { exam: 'NECO', title: 'NECO', available: true, reason: null, minSubjects: 1, maxSubjects: 9, required: [], rule: 'track' },
  { exam: 'POST_UTME', title: 'Post-UTME', available: false, reason: 'Not available yet.', minSubjects: 1, maxSubjects: 4, required: [], rule: 'any' },
  { exam: 'IJMB', title: 'IJMB', available: false, reason: 'Not available yet.', minSubjects: 1, maxSubjects: 3, required: [], rule: 'any' },
  { exam: 'JUPEB', title: 'JUPEB', available: false, reason: 'Not available yet.', minSubjects: 1, maxSubjects: 3, required: [], rule: 'any' },
  { exam: 'DIRECT_ENTRY', title: 'Direct Entry', available: false, reason: 'Not available yet.', minSubjects: 1, maxSubjects: 3, required: [], rule: 'any' },
];

export type Track = 'science' | 'arts' | 'commercial';
export const TRACKS: { value: Track; label: string }[] = [
  { value: 'science', label: 'Science' },
  { value: 'arts', label: 'Arts' },
  { value: 'commercial', label: 'Commercial' },
];

const EVERY_TRACK = ['english', 'mathematics', 'civic-education', 'economics', 'biology', 'agriculture', 'geography', 'computer-studies'];
/** WAEC and NECO subjects by track, as applicant_track_subjects lists them (an admin can edit those). */
export const TRACK_SUBJECTS: Record<Track, string[]> = {
  science: [...EVERY_TRACK, 'physics', 'chemistry', 'further-mathematics'],
  arts: [...EVERY_TRACK, 'literature', 'crs', 'irs', 'history', 'government', 'french', 'music', 'art', 'yoruba', 'igbo', 'hausa', 'arabic'],
  commercial: [...EVERY_TRACK, 'commerce', 'accounting', 'government'],
};

/** "Another course": any three subjects besides Use of English. */
export const OTHER_COURSE: CourseRule = { id: 'other', name: 'Another course', field: 'Any', required: [] };
export const JAMB_COURSES: CourseRule[] = [...COURSES, OTHER_COURSE];

export type BulkTier = { minQuantity: number; discountKobo: number };
export const BULK_TIERS: BulkTier[] = [
  { minQuantity: 1, discountKobo: 0 },
  { minQuantity: 10, discountKobo: 10_000 },
  { minQuantity: 20, discountKobo: 20_000 },
  { minQuantity: 50, discountKobo: 25_000 },
];

export type Catalogue = {
  products: PackageProduct[];
  exams: PackageExam[];
  tiers: BulkTier[];
  tracks: Record<Track, string[]>;
  names: Record<string, string>;
  /** The server answered (otherwise these are the defaults above). */
  live: boolean;
};

const FEATURE_SET = new Set<Feature>(['questions', 'explanations', 'cbt', 'utme_mock', 'offline', 'mistake_vault', 'aggregate_calculator']);
const textArray = (value: unknown) => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []);

let catalogueCache: Catalogue | null = null;

/** What is on sale today, with its price, the exams' rules and the bulk discounts. */
export async function loadCatalogue(): Promise<Catalogue> {
  const fallback: Catalogue = catalogueCache ?? { products: PACKAGE_PRODUCTS, exams: PACKAGE_EXAMS, tiers: BULK_TIERS, tracks: TRACK_SUBJECTS, names: {}, live: false };
  const sb = getSupabase();
  if (!sb) return fallback;
  try {
    const [products, exams, tiers, tracks, groups] = await Promise.all([
      sb
        .from('sv_products')
        .select('product_key, title, product_type, price_kobo, validity_days, exam_types, max_years_per_subject, features, max_order_quantity')
        .eq('active', true)
        .in('product_type', ['applicant_package', 'verification']),
      sb.from('applicant_package_exams').select('exam, title, available, unavailable_reason, min_subjects, max_subjects, required_subjects, subject_rule, sort').order('sort'),
      sb.from('sv_bulk_tiers').select('min_quantity, discount_kobo').order('min_quantity'),
      sb.from('applicant_track_subjects').select('track, subject'),
      sb.from('applicant_subject_groups').select('subject, name'),
    ]);
    if (products.error || exams.error) return fallback;
    const onSale = new Map((products.data as Record<string, unknown>[]).map((row) => [String(row.product_key), row]));
    const list = PACKAGE_PRODUCTS.map((base) => {
      const row = onSale.get(base.key);
      if (!row) return { ...base, onSale: false, priceKobo: null };
      const features = textArray(row.features).filter((f): f is Feature => FEATURE_SET.has(f as Feature));
      return {
        ...base,
        title: typeof row.title === 'string' ? row.title : base.title,
        exams: row.exam_types ? textArray(row.exam_types) : base.exams,
        maxYears: Number(row.max_years_per_subject) > 0 ? Number(row.max_years_per_subject) : base.maxYears,
        features: features.length ? features : base.features,
        validityDays: row.validity_days === null ? null : Number(row.validity_days) || base.validityDays,
        maxOrderQuantity: Number(row.max_order_quantity) > 0 ? Number(row.max_order_quantity) : base.maxOrderQuantity,
        priceKobo: Number(row.price_kobo) > 0 ? Number(row.price_kobo) : null,
        onSale: Number(row.price_kobo) > 0,
      };
    });
    const examRows = (exams.data as Record<string, unknown>[]).map(
      (row): PackageExam => ({
        exam: String(row.exam),
        title: String(row.title ?? row.exam),
        available: row.available === true,
        reason: typeof row.unavailable_reason === 'string' ? row.unavailable_reason : null,
        minSubjects: Number(row.min_subjects) || 1,
        maxSubjects: Number(row.max_subjects) || 1,
        required: textArray(row.required_subjects),
        rule: row.subject_rule === 'jamb_course' || row.subject_rule === 'track' ? row.subject_rule : 'any',
      }),
    );
    const tierRows = !tiers.error && tiers.data?.length ? (tiers.data as { min_quantity: number; discount_kobo: number }[]).map((t) => ({ minQuantity: t.min_quantity, discountKobo: t.discount_kobo })) : BULK_TIERS;
    const trackRows: Record<Track, string[]> = { science: [], arts: [], commercial: [] };
    if (!tracks.error && tracks.data?.length) for (const row of tracks.data as { track: Track; subject: string }[]) trackRows[row.track]?.push(row.subject);
    const names: Record<string, string> = {};
    if (!groups.error) for (const row of (groups.data ?? []) as { subject: string; name: string }[]) names[row.subject] = row.name;
    catalogueCache = {
      products: list,
      exams: examRows.length ? examRows : PACKAGE_EXAMS,
      tiers: tierRows,
      tracks: trackRows.science.length ? trackRows : TRACK_SUBJECTS,
      names,
      live: true,
    };
    return catalogueCache;
  } catch {
    return fallback;
  }
}

/** A subject's name, as the server lists it. */
export function nameOf(catalogue: Pick<Catalogue, 'names'>, slug: string) {
  return catalogue.names[slug] ?? subjectName(slug);
}

/** The discount on each code for an order of this many (the highest tier at or below it). */
export function tierDiscount(tiers: BulkTier[], quantity: number) {
  let discount = 0;
  for (const tier of [...tiers].sort((a, b) => a.minQuantity - b.minQuantity)) if (tier.minQuantity <= quantity) discount = tier.discountKobo;
  return discount;
}

/** What an order of `quantity` would cost, as sv_quote works it out. Null below ₦1 a code. */
export function priceOf(baseKobo: number, quantity: number, tiers: BulkTier[]) {
  const discount = tierDiscount(tiers, quantity);
  const unit = baseKobo - discount;
  if (unit < 100 || quantity < 1) return null;
  return { unitKobo: unit, discountKobo: discount, totalKobo: unit * quantity };
}

// ---------- choosing exams, subjects and years ----------

export type ScopeExam = { exam: string; course?: string; track?: Track; subjects: { subject: string; years: number[] }[] };
export type Scope = { exams: ScopeExam[] };

/** The config sv_scope_snapshot reads: { exams: [{ exam, course | track, subjects: [{ subject, years }] }] }. */
export function scopeConfig(scope: Scope) {
  return {
    exams: scope.exams.map((e) => ({
      exam: e.exam,
      ...(e.course ? { course: e.course } : null),
      ...(e.track ? { track: e.track } : null),
      subjects: e.subjects.map((s) => ({ subject: s.subject, years: [...s.years].sort((a, b) => b - a) })),
    })),
  };
}

/**
 * Why a choice wouldn't be accepted, in the server's words where it can say so: an empty list
 * means it's ready to pay for (the server still checks it). `papers` is the verified years, per
 * exam and subject.
 */
export function scopeProblems(
  product: Pick<PackageProduct, 'exams' | 'maxYears' | 'title'>,
  scope: Scope,
  catalogue: Pick<Catalogue, 'exams' | 'tracks' | 'names'>,
  papers: Record<string, Record<string, number[]>>,
): string[] {
  const problems: string[] = [];
  if (!scope.exams.length) return ['Choose at least one exam.'];
  if (product.exams.length === 1 && scope.exams.length !== 1) problems.push('This package covers one exam.');
  const maxYears = product.maxYears ?? 1;
  for (const entry of scope.exams) {
    const rule = catalogue.exams.find((e) => e.exam === entry.exam);
    if (!rule || !product.exams.includes(entry.exam)) {
      problems.push(`This package doesn't cover ${entry.exam}.`);
      continue;
    }
    if (!rule.available) {
      problems.push(`${rule.title} packages aren't available yet.`);
      continue;
    }
    const count = entry.subjects.length;
    if (count < rule.minSubjects || count > rule.maxSubjects) {
      problems.push(
        rule.minSubjects === rule.maxSubjects
          ? `${rule.title}: choose ${rule.minSubjects} subjects.`
          : `${rule.title}: choose ${rule.minSubjects === 1 ? `up to ${rule.maxSubjects}` : `${rule.minSubjects} to ${rule.maxSubjects}`} subjects.`,
      );
    }
    for (const need of rule.required) if (!entry.subjects.some((s) => s.subject === need)) problems.push(`${rule.title} includes ${nameOf(catalogue, need)}.`);
    for (const s of entry.subjects) {
      const name = nameOf(catalogue, s.subject);
      if (!s.years.length) problems.push(`${rule.title} ${name}: choose at least one year.`);
      if (s.years.length > maxYears) problems.push(`${rule.title} ${name}: choose up to ${maxYears} years.`);
      const verified = papers[entry.exam]?.[s.subject] ?? [];
      for (const y of s.years) if (!verified.includes(y)) problems.push(`${rule.title} ${name} ${y} isn't a verified past paper yet.`);
    }
    if (rule.rule === 'jamb_course') {
      const course = JAMB_COURSES.find((c) => c.id === entry.course);
      if (!course) problems.push('Choose the course you’re applying for.');
      else if (count === rule.maxSubjects) {
        const fit = checkCombination(course, entry.subjects.map((s) => s.subject));
        if (!fit.ok) problems.push(...fit.problems.map((p) => `${course.name}: ${p}`));
      }
    }
    if (rule.rule === 'track') {
      if (!entry.track) problems.push(`${rule.title}: choose Science, Arts or Commercial.`);
      else {
        const allowed = catalogue.tracks[entry.track] ?? [];
        const off = entry.subjects.find((s) => !allowed.includes(s.subject));
        if (off) problems.push(`${rule.title}: ${nameOf(catalogue, off.subject)} isn't a ${entry.track} subject.`);
      }
    }
  }
  return [...new Set(problems)];
}

/** The verified past papers for the exams a package covers: { JAMB: { physics: [2021, 2020] } }. */
export async function loadVerifiedYears(exams: string[]): Promise<Record<string, Record<string, number[]>>> {
  const list = exams.filter((e) => e !== 'DIRECT_ENTRY');
  if (!list.length) return {};
  const sb = requireSupabase();
  const rows = await run<{ exam_type: string; subject: string; year: number }[]>(
    sb.from('applicant_papers').select('exam_type, subject, year').in('exam_type', list).is('withdrawn_at', null).order('year', { ascending: false }).limit(5000),
  );
  const found: Record<string, Record<string, number[]>> = {};
  for (const row of rows) ((found[row.exam_type] ??= {})[row.subject] ??= []).push(row.year);
  return found;
}

// ---------- buying ----------

export type Quote = { productKey: string; title: string; quantity: number; baseKobo: number; discountKobo: number; unitKobo: number; totalKobo: number; onSale: boolean };

/** The server's price for `quantity` of a package or verification. */
export async function quote(productKey: string, quantity = 1): Promise<Quote | { refused: string; maxQuantity?: number }> {
  if (STORE_BUILD) return { refused: 'store_build' };
  const reply = await callFunction('paystack-init', { action: 'quote', product_key: productKey, quantity });
  const b = reply.body;
  if (b.ok !== true) return { refused: String(b.reason ?? 'unknown'), ...(Number(b.max_quantity) > 0 ? { maxQuantity: Number(b.max_quantity) } : null) };
  return {
    productKey,
    title: String(b.title ?? productKey),
    quantity: Number(b.quantity) || quantity,
    baseKobo: Number(b.base_price_kobo) || 0,
    discountKobo: Number(b.discount_kobo) || 0,
    unitKobo: Number(b.unit_price_kobo) || 0,
    totalKobo: Number(b.total_kobo) || 0,
    onSale: b.on_sale === true,
  };
}

export type OrderStarted = {
  ok: true;
  orderId: string;
  reference: string;
  kind: OrderKind;
  quantity: number;
  unitKobo: number;
  discountKobo: number;
  totalKobo: number;
  status: string;
  /** Paystack's page; none when the order was already paid. */
  url: string | null;
  already: boolean;
};

export type OrderRefused = { ok: false; reason: string; message: string; maxQuantity?: number };

const REFUSAL: Record<string, string> = {
  store_build: STORE_BUILD_NOTE,
  not_on_sale: "This isn't on sale yet.",
  unknown_product: "This isn't on sale yet.",
  too_many: 'You’ve started a lot of payments. Wait an hour and try again.',
  not_set_up: 'Payments aren’t set up yet. Try again later.',
  paystack: "Paystack couldn't be reached. Try again.",
  no_email: 'Your account needs an email address before Paystack can take a payment.',
  start_over: 'That payment can’t be finished. Start again.',
  bad_quantity: 'Choose a number of codes from 1 up.',
  verification_pending: 'Your verification request is paid for and waiting for review.',
};

function refusal(body: Record<string, unknown>, fallback: string): OrderRefused {
  const reason = String(body.reason ?? 'unknown');
  return { ok: false, reason, message: replyMessage(body, REFUSAL[reason] ?? fallback), ...(Number(body.max_quantity) > 0 ? { maxQuantity: Number(body.max_quantity) } : null) };
}

/** A key for one purchase: the same key always gives the same order and Paystack page. */
export function newIdempotencyKey() {
  return `sv-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Opens an order (or finds the one this key opened) and its Paystack page. The price is the
 * server's; a pack's exams, subjects and years are checked there before anything is charged.
 */
export async function startOrder(input: { productKey: string; kind: OrderKind; quantity?: number; config?: Record<string, unknown> | null; idempotencyKey: string }): Promise<OrderStarted | OrderRefused> {
  if (STORE_BUILD) return { ok: false, reason: 'store_build', message: STORE_BUILD_NOTE };
  const reply = await callFunction('paystack-init', {
    action: 'checkout',
    product_key: input.productKey,
    kind: input.kind,
    ...(input.kind === 'codes' ? { quantity: input.quantity ?? 1 } : null),
    ...(input.config ? { config: input.config } : null),
    idempotency_key: input.idempotencyKey,
  });
  const b = reply.body;
  if (reply.status >= 400 || b.ok !== true) return refusal(b, "The payment couldn't start. Try again.");
  const url = typeof b.authorization_url === 'string' && /^https:\/\//.test(b.authorization_url) ? b.authorization_url : null;
  return {
    ok: true,
    orderId: String(b.order_id ?? ''),
    reference: String(b.reference ?? ''),
    kind: (b.kind as OrderKind) ?? input.kind,
    quantity: Number(b.quantity) || 1,
    unitKobo: Number(b.unit_price_kobo) || 0,
    discountKobo: Number(b.discount_kobo) || 0,
    totalKobo: Number(b.total_kobo) || 0,
    status: String(b.status ?? ''),
    url,
    already: b.already === true,
  };
}

export type OrderCheck = {
  state: 'success' | 'pending' | 'failed' | 'abandoned' | 'unknown';
  kind?: string;
  orderStatus?: string;
  packId?: string | null;
  codes?: number;
  quantity?: number;
  message?: string;
};

/** Asks the server to check a payment with Paystack and, once paid, hand over what was bought. */
export async function checkOrder(reference: string): Promise<OrderCheck> {
  if (STORE_BUILD) return { state: 'unknown', message: STORE_BUILD_NOTE };
  const reply = await callFunction('paystack-init', { action: 'verify', reference });
  const b = reply.body;
  if (reply.status === 404) return { state: 'unknown', message: "This payment isn't on your account." };
  if (reply.status >= 400) throw new SocialError('unknown', replyMessage(b, "The payment couldn't be checked. Try again in a moment."));
  const said = String(b.status ?? '');
  const state: OrderCheck['state'] = said === 'success' ? 'success' : said === 'failed' || said === 'reversed' ? 'failed' : said === 'abandoned' ? 'abandoned' : said ? 'pending' : 'unknown';
  if (state === 'success') await Promise.all([refreshPacks(), refreshEntitlements()]);
  return {
    state,
    ...(typeof b.kind === 'string' ? { kind: b.kind } : null),
    ...(typeof b.order_status === 'string' ? { orderStatus: b.order_status } : null),
    ...(typeof b.pack_id === 'string' ? { packId: b.pack_id } : null),
    ...(typeof b.codes === 'number' ? { codes: b.codes } : null),
    ...(typeof b.quantity === 'number' ? { quantity: b.quantity } : null),
    ...(typeof b.message === 'string' ? { message: b.message } : null),
  };
}

// ---------- verified accounts ----------

export type VerificationRequest = { displayName: string; schoolId?: string | null; evidenceNote?: string };

export function verificationConfig(request: VerificationRequest) {
  return {
    display_name: request.displayName.trim().slice(0, 120),
    ...(request.schoolId ? { school_id: request.schoolId } : null),
    ...(request.evidenceNote?.trim() ? { evidence_note: request.evidenceNote.trim().slice(0, 1000) } : null),
  };
}

export type MyVerification = { tier: 'user' | 'institution'; status: string; displayName: string | null; expiresAt: number | null; paid: boolean } | null;

/** The student's latest verification request or badge. */
export async function myVerification(uid: string): Promise<MyVerification> {
  const sb = requireSupabase();
  try {
    const rows = await run<Record<string, unknown>[]>(
      sb.from('account_verifications').select('tier, status, display_name, expires_at, payment_reference').eq('user_id', uid).order('created_at', { ascending: false }).limit(1),
    );
    const row = rows[0];
    if (!row) return null;
    return {
      tier: row.tier === 'institution' ? 'institution' : 'user',
      status: String(row.status ?? ''),
      displayName: typeof row.display_name === 'string' ? row.display_name : null,
      expiresAt: typeof row.expires_at === 'string' ? Date.parse(row.expires_at) : null,
      paid: typeof row.payment_reference === 'string' && !!row.payment_reference,
    };
  } catch (error) {
    if (toSocialError(error).kind === 'not_ready') return null;
    throw error;
  }
}

// ---------- package codes kept for a student ----------

export type ReservedCode = { id: string; code: string; productKey: string; title: string; batch: string | null; expiresAt: number | null };

/** Unused package codes a buyer kept for the signed-in student: they can redeem these. */
export async function myReservedCodes(): Promise<ReservedCode[]> {
  const sb = requireSupabase();
  try {
    const rows = await run<{ code_id: string; code: string; product_key: string; title: string; batch_label: string | null; expires_at: string | null }[]>(sb.rpc('my_reserved_codes'));
    return rows.map((r) => ({ id: r.code_id, code: r.code, productKey: r.product_key, title: r.title, batch: r.batch_label, expiresAt: r.expires_at ? Date.parse(r.expires_at) : null }));
  } catch (error) {
    if (toSocialError(error).kind === 'not_ready') return [];
    throw error;
  }
}

const RESERVE_MESSAGE: Record<string, string> = {
  signed_out: 'Sign in again to continue.',
  no_student: "That student's account wasn't found.",
  not_found: "That code isn't one you bought.",
  not_a_package_code: 'Only package codes can be kept for a student.',
  already_used: 'That code has been used.',
  expired: 'That code has expired.',
};

/** Keeps one unused package code for a student (null: anyone may redeem it again). */
export async function reserveCode(codeId: string, studentId: string | null): Promise<{ ok: true } | { ok: false; message: string }> {
  if (STORE_BUILD) return { ok: false, message: STORE_BUILD_NOTE };
  const sb = requireSupabase();
  const result = await run<{ ok?: boolean; reason?: string }>(sb.rpc('reserve_access_code', { p_code_id: codeId, p_student: studentId }), "The code couldn't be changed. Try again.");
  if (result?.ok) return { ok: true };
  return { ok: false, message: RESERVE_MESSAGE[String(result?.reason)] ?? "The code couldn't be changed. Try again." };
}
