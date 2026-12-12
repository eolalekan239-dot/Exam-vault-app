/**
 * Academic promotion in a Nigerian university: publications counted with a co-authorship split,
 * the share in international journals and as lead author, years in rank, a Ph.D. where needed,
 * and recent APER scores. Every university publishes its own criteria, so every target here is a
 * setting the lecturer changes to match theirs. The defaults are only a starting point.
 */
import { LECTURER_RANKS } from '@/services/roles';

export type PubKind = 'journal' | 'conference' | 'book' | 'chapter' | 'patent' | 'report';

export const PUB_KINDS: { value: PubKind; label: string; points: number }[] = [
  { value: 'journal', label: 'Journal article', points: 1 },
  { value: 'conference', label: 'Conference paper', points: 0.5 },
  { value: 'book', label: 'Book', points: 2 },
  { value: 'chapter', label: 'Book chapter', points: 0.5 },
  { value: 'patent', label: 'Patent', points: 2 },
  { value: 'report', label: 'Technical report', points: 0.25 },
];

export type Publication = {
  id: string;
  title: string;
  kind: PubKind;
  year?: number;
  /** Everyone named on it, the lecturer included. */
  authors: number;
  /** First or corresponding author. */
  lead: boolean;
  international: boolean;
  /** Published since the last promotion. */
  sinceLast: boolean;
};

/** How a co-authored work's points are shared. */
export type AuthorshipRule = 'equal' | 'lead' | 'full';

export const AUTHORSHIP_RULES: { value: AuthorshipRule; label: string; detail: string }[] = [
  { value: 'lead', label: 'Lead author gets more', detail: 'The first or corresponding author gets the lead share; the rest share what is left.' },
  { value: 'equal', label: 'Split equally', detail: 'Each of n authors gets 1/n of the points.' },
  { value: 'full', label: 'Full credit each', detail: 'Every author gets the full points.' },
];

export type RankTarget = {
  /** Points needed in total. */
  points: number;
  /** Points needed from work published since the last promotion. */
  sinceLast: number;
  /** Least share of the counted works in international journals, 0–100. */
  international: number;
  /** Least share of the counted works as first or corresponding author, 0–100. */
  lead: number;
  years: number;
  phd: boolean;
};

export type PromotionRecord = {
  rank: string;
  yearsInRank: number;
  phd: boolean;
  rule: AuthorshipRule;
  /** The lead author's share under the "lead" rule, 0–100. */
  leadShare: number;
  /** Extra weight for an international journal, 1 = none. */
  intlWeight: number;
  /** Each kind's points, so they can match the university's scale. */
  kindPoints: Record<PubKind, number>;
  targets: Record<string, RankTarget>;
  publications: Publication[];
  aper: { year: number; score: number }[];
  /** The APER pass mark the university uses, if the lecturer sets one. */
  aperPass?: number;
};

/** Starting targets, from the lowest rank up. Change them to your university's. */
const START_TARGETS: Record<string, RankTarget> = {
  'Assistant Lecturer': { points: 0, sinceLast: 0, international: 0, lead: 0, years: 0, phd: false },
  'Lecturer II': { points: 2, sinceLast: 2, international: 0, lead: 0, years: 3, phd: false },
  'Lecturer I': { points: 5, sinceLast: 3, international: 0, lead: 0, years: 3, phd: false },
  'Senior Lecturer': { points: 10, sinceLast: 5, international: 20, lead: 25, years: 3, phd: true },
  'Associate Professor': { points: 16, sinceLast: 6, international: 30, lead: 25, years: 3, phd: true },
  Professor: { points: 24, sinceLast: 8, international: 40, lead: 25, years: 3, phd: true },
};

export const PROMOTION_START: PromotionRecord = {
  rank: 'Lecturer II',
  yearsInRank: 0,
  phd: false,
  rule: 'lead',
  leadShare: 50,
  intlWeight: 1,
  kindPoints: Object.fromEntries(PUB_KINDS.map((k) => [k.value, k.points])) as Record<PubKind, number>,
  targets: START_TARGETS,
  publications: [],
  aper: [],
};

/** The ranks a lecturer can be promoted through, Graduate Assistant left out. */
export const PROMOTION_RANKS = LECTURER_RANKS.filter((r) => r !== 'Graduate Assistant');

export function nextRank(rank: string) {
  const i = PROMOTION_RANKS.indexOf(rank);
  return i >= 0 && i < PROMOTION_RANKS.length - 1 ? PROMOTION_RANKS[i + 1] : null;
}

/** A work's share for this lecturer, 0–1. */
export function shareOf(pub: Publication, record: Pick<PromotionRecord, 'rule' | 'leadShare'>) {
  const n = Math.max(1, Math.round(pub.authors));
  if (n === 1 || record.rule === 'full') return 1;
  if (record.rule === 'equal') return 1 / n;
  const lead = Math.min(100, Math.max(0, record.leadShare)) / 100;
  return pub.lead ? lead : (1 - lead) / (n - 1);
}

export function pointsOf(pub: Publication, record: PromotionRecord) {
  const base = record.kindPoints[pub.kind] ?? 0;
  const weight = pub.international ? Math.max(1, record.intlWeight) : 1;
  return base * shareOf(pub, record) * weight;
}

export type PromotionCheck = {
  target: string | null;
  points: number;
  sinceLast: number;
  internationalShare: number;
  leadShare: number;
  aperAverage: number | null;
  rows: { label: string; have: string; need: string; met: boolean; progress: number }[];
  ready: boolean;
};

const pct = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0);
const round = (n: number) => Math.round(n * 100) / 100;

/** Where the lecturer stands against the next rank's targets. */
export function checkPromotion(record: PromotionRecord): PromotionCheck {
  const target = nextRank(record.rank);
  const pubs = record.publications;
  const points = round(pubs.reduce((sum, p) => sum + pointsOf(p, record), 0));
  const sinceLast = round(pubs.filter((p) => p.sinceLast).reduce((sum, p) => sum + pointsOf(p, record), 0));
  const journals = pubs.filter((p) => p.kind === 'journal' || p.kind === 'conference');
  const internationalShare = pct(journals.filter((p) => p.international).length, journals.length);
  const leadShare = pct(pubs.filter((p) => p.lead || p.authors <= 1).length, pubs.length);
  const recent = [...record.aper].sort((a, b) => b.year - a.year).slice(0, 3);
  const aperAverage = recent.length ? Math.round(recent.reduce((s, a) => s + a.score, 0) / recent.length) : null;

  if (!target) return { target, points, sinceLast, internationalShare, leadShare, aperAverage, rows: [], ready: false };
  const goal = record.targets[target] ?? START_TARGETS[target];
  const rows: PromotionCheck['rows'] = [
    { label: 'Points', have: `${points}`, need: `${goal.points}`, met: points >= goal.points, progress: goal.points ? points / goal.points : 1 },
    {
      label: 'Points since last promotion',
      have: `${sinceLast}`,
      need: `${goal.sinceLast}`,
      met: sinceLast >= goal.sinceLast,
      progress: goal.sinceLast ? sinceLast / goal.sinceLast : 1,
    },
    {
      label: 'In international journals',
      have: `${internationalShare}%`,
      need: `${goal.international}%`,
      met: internationalShare >= goal.international,
      progress: goal.international ? internationalShare / goal.international : 1,
    },
    { label: 'As lead author', have: `${leadShare}%`, need: `${goal.lead}%`, met: leadShare >= goal.lead, progress: goal.lead ? leadShare / goal.lead : 1 },
    { label: 'Years in rank', have: `${record.yearsInRank}`, need: `${goal.years}`, met: record.yearsInRank >= goal.years, progress: goal.years ? record.yearsInRank / goal.years : 1 },
  ];
  if (goal.phd) rows.push({ label: 'Ph.D.', have: record.phd ? 'Yes' : 'No', need: 'Yes', met: record.phd, progress: record.phd ? 1 : 0 });
  if (record.aperPass) {
    rows.push({
      label: 'APER average (last 3 years)',
      have: aperAverage === null ? 'None yet' : `${aperAverage}`,
      need: `${record.aperPass}`,
      met: aperAverage !== null && aperAverage >= record.aperPass,
      progress: aperAverage === null ? 0 : aperAverage / record.aperPass,
    });
  }
  return { target, points, sinceLast, internationalShare, leadShare, aperAverage, rows, ready: rows.every((r) => r.met) };
}

/** Reads a saved record back, filling anything missing from the starting point. */
export function readPromotion(raw: unknown): PromotionRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Partial<PromotionRecord>;
  return {
    ...PROMOTION_START,
    ...value,
    kindPoints: { ...PROMOTION_START.kindPoints, ...(value.kindPoints ?? {}) },
    targets: { ...START_TARGETS, ...(value.targets ?? {}) },
    publications: Array.isArray(value.publications) ? value.publications : [],
    aper: Array.isArray(value.aper) ? value.aper : [],
  };
}
