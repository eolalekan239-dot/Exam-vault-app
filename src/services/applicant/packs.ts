/**
 * The student's question packages (applicant_pack_entitlements, read with my_applicant_packs) and
 * what they and the older passes open, so each screen offers the right thing.
 *
 * Nothing here decides access. Every question set, explanation and UTME mock is checked again on
 * the server (the question-bank Edge Function and the database, with the student's own sign-in),
 * for the exact exam, subject and years a package covers.
 *
 *   const access = useApplicantAccess();
 *   access.has('cbt')                    // timed CBT: the Complete package, or an older pass
 *   access.years('JAMB', 'physics')      // [2021, 2020] from packages, or 'any' with an older pass
 *   access.explains('JAMB', 'physics', 2021) // that paper's worked solutions come with a package
 */
import { useSyncExternalStore } from 'react';

import { useEntitlements, type EntitlementKey } from '@/services/entitlements';
import { getSupabase, toSocialError } from '@/services/social/client';

export type Feature = 'questions' | 'explanations' | 'cbt' | 'utme_mock' | 'offline' | 'mistake_vault' | 'aggregate_calculator';

/** What each older pass opens, for any exam, subject and year (as sv_legacy_pass_features has it). */
export const LEGACY_FEATURES: Record<EntitlementKey, Feature[]> = {
  applicant_all_access: ['questions', 'explanations', 'cbt', 'utme_mock', 'offline', 'mistake_vault', 'aggregate_calculator'],
  aloc_full_access: ['questions', 'explanations', 'cbt', 'utme_mock', 'offline'],
  mistake_de_bundle: ['mistake_vault', 'aggregate_calculator'],
};

export type PackSubject = { subject: string; years: number[] };
export type PackExam = { exam: string; course?: string; track?: string; subjects: PackSubject[] };

/** One past paper a package covers, and whether it's in the bank yet. */
export type PackPaper = {
  exam: string;
  subject: string;
  year: number;
  state: 'ready' | 'preparing' | 'waiting' | 'retrying' | 'withdrawn';
  questions: number;
  retryAt: number | null;
};

export type Pack = {
  id: string;
  productKey: string;
  title: string;
  /** Paid for on this account ('order'), or from a redeemed code ('code'). */
  source: string;
  status: string;
  features: Feature[];
  startsAt: number | null;
  expiresAt: number | null;
  active: boolean;
  orderId: string | null;
  orderStatus: string | null;
  exams: PackExam[];
  papers: PackPaper[];
};

const FEATURES = new Set<Feature>(['questions', 'explanations', 'cbt', 'utme_mock', 'offline', 'mistake_vault', 'aggregate_calculator']);
const STATES = new Set<PackPaper['state']>(['ready', 'preparing', 'waiting', 'retrying', 'withdrawn']);

const time = (value: unknown) => (typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? Date.parse(value) : null);
const text = (value: unknown) => (typeof value === 'string' ? value : '');

/** A pack as my_applicant_packs sends it; null when it can't be read. */
export function readPack(value: unknown): Pack | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  if (typeof v.id !== 'string' || typeof v.product_key !== 'string') return null;
  const exams: PackExam[] = Array.isArray(v.exams)
    ? v.exams.flatMap((raw) => {
        if (!raw || typeof raw !== 'object') return [];
        const e = raw as Record<string, unknown>;
        const subjects: PackSubject[] = Array.isArray(e.subjects)
          ? e.subjects.flatMap((s) => {
              if (!s || typeof s !== 'object') return [];
              const r = s as Record<string, unknown>;
              const years = Array.isArray(r.years) ? r.years.map(Number).filter((y) => Number.isInteger(y)) : [];
              return typeof r.subject === 'string' ? [{ subject: r.subject, years }] : [];
            })
          : [];
        if (typeof e.exam !== 'string') return [];
        return [{ exam: e.exam, ...(typeof e.course === 'string' ? { course: e.course } : null), ...(typeof e.track === 'string' ? { track: e.track } : null), subjects }];
      })
    : [];
  const papers: PackPaper[] = Array.isArray(v.papers)
    ? v.papers.flatMap((raw) => {
        if (!raw || typeof raw !== 'object') return [];
        const p = raw as Record<string, unknown>;
        const year = Number(p.year);
        const state = STATES.has(p.state as PackPaper['state']) ? (p.state as PackPaper['state']) : 'waiting';
        if (typeof p.exam_type !== 'string' || typeof p.subject !== 'string' || !Number.isInteger(year)) return [];
        return [{ exam: p.exam_type, subject: p.subject, year, state, questions: Number(p.bank_questions) || 0, retryAt: time(p.retry_at) }];
      })
    : [];
  return {
    id: v.id,
    productKey: v.product_key,
    title: text(v.title) || v.product_key,
    source: text(v.source),
    status: text(v.status),
    features: (Array.isArray(v.features) ? v.features : []).filter((f): f is Feature => FEATURES.has(f as Feature)),
    startsAt: time(v.starts_at),
    expiresAt: time(v.expires_at),
    active: v.active === true,
    orderId: typeof v.order_id === 'string' ? v.order_id : null,
    orderStatus: typeof v.order_status === 'string' ? v.order_status : null,
    exams,
    papers,
  };
}

// ---------- what packages and passes open (pure, so it can be tested) ----------

export type Holdings = { passes: EntitlementKey[]; packs: Pack[] };

const live = (pack: Pack, now: number) => pack.active && (pack.expiresAt === null || pack.expiresAt > now);

/** The packages still running now. */
export function activePacks(packs: Pack[], now = Date.now()) {
  return packs.filter((p) => live(p, now));
}

/** An older pass covering every exam, subject and year for this feature. */
export function legacyHas(passes: EntitlementKey[], feature: Feature) {
  return passes.some((key) => LEGACY_FEATURES[key]?.includes(feature));
}

/** Whether a pass or an active package opens a feature (for one exam, when given). */
export function holdsFeature(holdings: Holdings, feature: Feature, exam?: string, now = Date.now()) {
  if (legacyHas(holdings.passes, feature)) return true;
  return holdings.packs.some((p) => live(p, now) && p.features.includes(feature) && (!exam || p.exams.some((e) => e.exam === exam)));
}

/** The years of an exam's subject a student can practise: 'any' with an older pass, else their packages' years. */
export function ownedYears(holdings: Holdings, exam: string, subject: string, feature: Feature = 'questions', now = Date.now()): number[] | 'any' {
  if (legacyHas(holdings.passes, feature)) return 'any';
  const years = new Set<number>();
  for (const pack of holdings.packs) {
    if (!live(pack, now) || !pack.features.includes(feature)) continue;
    for (const e of pack.exams) {
      if (e.exam !== exam) continue;
      for (const s of e.subjects) if (s.subject === subject) for (const y of s.years) years.add(y);
    }
  }
  return [...years].sort((a, b) => b - a);
}

/** The subjects of an exam a student's packages cover ('any' with an older pass). */
export function ownedSubjects(holdings: Holdings, exam: string, now = Date.now()): string[] | 'any' {
  if (legacyHas(holdings.passes, 'questions')) return 'any';
  const subjects = new Set<string>();
  for (const pack of holdings.packs) {
    if (!live(pack, now) || !pack.features.includes('questions')) continue;
    for (const e of pack.exams) if (e.exam === exam) for (const s of e.subjects) if (s.years.length) subjects.add(s.subject);
  }
  return [...subjects];
}

/** Whether a set for this exam and subject is paid for (by a package year or an older pass). */
export function covers(holdings: Holdings, exam: string, subject: string, now = Date.now()) {
  const years = ownedYears(holdings, exam, subject, 'questions', now);
  return years === 'any' || years.length > 0;
}

/**
 * Whether a question's worked solution comes with what the student holds: an older pass, or a
 * package with explanations for its exam, subject and year (a question with no year: no package).
 */
export function explains(holdings: Holdings, exam: string, subject: string, year: number | undefined, now = Date.now()) {
  const years = ownedYears(holdings, exam, subject, 'explanations', now);
  return years === 'any' || (year !== undefined && years.includes(year));
}

// ---------- the store ----------

type State = { uid: string | null; status: 'idle' | 'loading' | 'ready' | 'error'; packs: Pack[]; checkedAt: number | null };
const EMPTY: State = { uid: null, status: 'idle', packs: [], checkedAt: null };
let state: State = EMPTY;
const listeners = new Set<() => void>();
let generation = 0;

function set(next: State) {
  state = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Reads the student's packages again (after a purchase, a redeemed code, or coming back to a screen). */
export async function refreshPacks(): Promise<void> {
  const uid = state.uid;
  const sb = getSupabase();
  if (!uid || !sb) return;
  const mine = ++generation;
  if (state.status !== 'ready') set({ ...state, status: 'loading' });
  try {
    const { data, error } = await sb.rpc('my_applicant_packs');
    if (error) throw error;
    if (mine !== generation || state.uid !== uid) return;
    const packs = (Array.isArray(data) ? data : []).map(readPack).filter((p): p is Pack => !!p);
    set({ uid, status: 'ready', packs, checkedAt: Date.now() });
  } catch (error) {
    if (mine !== generation || state.uid !== uid) return;
    // Before Step 2 is on the server there is no my_applicant_packs: no packages, nothing wrong.
    const kind = toSocialError(error).kind;
    set({ ...state, status: kind === 'not_ready' ? 'ready' : state.packs.length ? 'ready' : 'error' });
  }
}

/** Follows the signed-in account (or none). */
export function setPacksUser(uid: string | null) {
  if (uid === state.uid) return;
  generation++;
  set(uid ? { ...EMPTY, uid, status: 'loading' } : EMPTY);
  if (uid) void refreshPacks();
}

export function usePacks() {
  return useSyncExternalStore(subscribe, () => state, () => state);
}

/** What the signed-in student's passes and packages open, for the screens. */
export function useApplicantAccess() {
  const passes = useEntitlements();
  const packState = usePacks();
  const holdings: Holdings = { passes: passes.held, packs: packState.packs };
  return {
    uid: passes.uid,
    loading: passes.loading || packState.status === 'loading',
    /** An older pass: any exam, subject and year. */
    legacy: legacyHas(passes.held, 'questions'),
    packs: packState.packs,
    activePacks: activePacks(packState.packs),
    has: (feature: Feature, exam?: string) => holdsFeature(holdings, feature, exam),
    years: (exam: string, subject: string) => ownedYears(holdings, exam, subject),
    subjects: (exam: string) => ownedSubjects(holdings, exam),
    covers: (exam: string, subject: string) => covers(holdings, exam, subject),
    explains: (exam: string, subject: string, year?: number) => explains(holdings, exam, subject, year),
    refresh: async () => {
      await Promise.all([passes.refresh(), refreshPacks()]);
    },
  };
}
