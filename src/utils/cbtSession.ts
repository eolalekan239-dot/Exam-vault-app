/**
 * Builds and scores CBT sessions from the question bank: the UTME simulator (Use of English
 * and three other subjects, at the UTME's pace) and practice sets (one subject, a topic, a
 * year, a pack, bookmarks or search results).
 */
import { examPlan, shuffle, subjectName, UTME, utmeScore, type BankQuestion } from '@/services/questionBank';
import type { CbtAttempt, PackMeta } from '@/store/types';

/** One question with the pack it came from. `key` is unique on the phone: "<packId>:<questionId>". */
export type BankItem = { key: string; pack: PackMeta; question: BankQuestion };

export function bankItems(list: { pack: PackMeta; question: BankQuestion }[]): BankItem[] {
  return list.map(({ pack, question }) => ({ key: `${pack.id}:${question.id}`, pack, question }));
}

export type SessionMode = 'exam' | 'practice';

export type SessionSpec = {
  mode: SessionMode;
  subjects: string[];
  /** Practice: questions per subject (0 or unset: all of them). */
  count?: number;
  topic?: string;
  year?: number;
  packId?: string;
  /** Practice exactly these questions, in this order (bookmarks, search results). */
  keys?: string[];
  /** Practice against the clock, at the UTME's pace. */
  timed?: boolean;
};

export type Session = {
  mode: SessionMode;
  title: string;
  questions: BankItem[];
  /** Subjects in the order they appear. */
  subjects: string[];
  /** Time allowed, or null for an untimed practice. */
  minutes: number | null;
};

/** The UTME gives 2 hours for 180 questions: 40 seconds each. */
export function paceMinutes(questions: number) {
  const full = UTME.english + 3 * UTME.other;
  return Math.max(1, Math.ceil((UTME.minutes * questions) / full));
}

export function countBySubject(items: BankItem[]) {
  const counts: Record<string, number> = {};
  for (const item of items) counts[item.question.subject] = (counts[item.question.subject] ?? 0) + 1;
  return counts;
}

/** The same question imported twice (say, from two packs) counts once. */
function dedupe(items: BankItem[]) {
  const seen = new Set<string>();
  return items.filter((item) => {
    const id = `${item.question.subject}|${item.question.q.toLowerCase().replace(/\s+/g, ' ').trim()}`;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

/** Questions on one passage stay together and in order, like a comprehension section. */
function blocksOf(items: BankItem[]) {
  const byPassage = new Map<string, BankItem[]>();
  const blocks: BankItem[][] = [];
  for (const item of items) {
    const passage = item.question.passage;
    if (!passage) {
      blocks.push([item]);
      continue;
    }
    const id = `${item.pack.id}\u0000${passage}`;
    let block = byPassage.get(id);
    if (!block) {
      block = [];
      byPassage.set(id, block);
      blocks.push(block);
    }
    block.push(item);
  }
  return blocks;
}

/** Up to `count` questions, picked at random a block at a time. */
function pick(items: BankItem[], count: number, random: () => number) {
  const chosen: BankItem[] = [];
  for (const block of shuffle(blocksOf(items), random)) {
    if (chosen.length >= count) break;
    if (chosen.length + block.length <= count) chosen.push(...block);
  }
  return chosen;
}

export function buildSession(items: BankItem[], spec: SessionSpec, random: () => number = Math.random): Session {
  if (spec.keys?.length) {
    const byKey = new Map(items.map((item) => [item.key, item]));
    const questions = spec.keys.map((key) => byKey.get(key)).filter((item): item is BankItem => !!item);
    return {
      mode: 'practice',
      title: 'Practice',
      questions,
      subjects: [...new Set(questions.map((q) => q.question.subject))],
      minutes: spec.timed ? paceMinutes(questions.length) : null,
    };
  }

  let pool = items;
  if (spec.packId) pool = pool.filter((item) => item.pack.id === spec.packId);
  if (spec.topic) pool = pool.filter((item) => item.question.topic === spec.topic);
  if (spec.year) pool = pool.filter((item) => item.question.year === spec.year);
  pool = dedupe(pool);
  const bySubject = new Map<string, BankItem[]>();
  for (const item of pool) {
    const list = bySubject.get(item.question.subject) ?? [];
    list.push(item);
    bySubject.set(item.question.subject, list);
  }

  if (spec.mode === 'exam') {
    const plan = examPlan(countBySubject(pool), spec.subjects);
    const questions = spec.subjects.flatMap((subject) => pick(bySubject.get(subject) ?? [], plan.counts[subject] ?? 0, random));
    return {
      mode: 'exam',
      title: 'UTME simulator',
      questions,
      subjects: spec.subjects.filter((subject) => questions.some((q) => q.question.subject === subject)),
      minutes: plan.minutes,
    };
  }

  const perSubject = spec.count && spec.count > 0 ? spec.count : Number.POSITIVE_INFINITY;
  const questions = spec.subjects.flatMap((subject) => pick(bySubject.get(subject) ?? [], perSubject, random));
  return {
    mode: 'practice',
    title: spec.topic ?? (spec.subjects.length === 1 ? subjectName(spec.subjects[0]) : 'Practice'),
    questions,
    subjects: spec.subjects.filter((subject) => questions.some((q) => q.question.subject === subject)),
    minutes: spec.timed ? paceMinutes(questions.length) : null,
  };
}

export type SubjectResult = { subject: string; correct: number; total: number; answered: number; score: number };

export type SessionResult = { correct: number; total: number; answered: number; perSubject: SubjectResult[]; /** UTME-style: each subject out of 100. */ score: number; maxScore: number };

export function scoreSession(questions: BankItem[], answers: Record<string, number>): SessionResult {
  const per = new Map<string, SubjectResult>();
  for (const item of questions) {
    const subject = item.question.subject;
    const row = per.get(subject) ?? { subject, correct: 0, total: 0, answered: 0, score: 0 };
    row.total++;
    const answer = answers[item.key];
    if (answer !== undefined) {
      row.answered++;
      if (answer === item.question.k) row.correct++;
    }
    per.set(subject, row);
  }
  const perSubject = [...per.values()].map((row) => ({ ...row, score: utmeScore(row.correct, row.total) }));
  return {
    correct: perSubject.reduce((sum, r) => sum + r.correct, 0),
    total: perSubject.reduce((sum, r) => sum + r.total, 0),
    answered: perSubject.reduce((sum, r) => sum + r.answered, 0),
    perSubject,
    score: perSubject.reduce((sum, r) => sum + r.score, 0),
    maxScore: perSubject.length * 100,
  };
}

/** What the CBT history keeps of a finished session. */
export function attemptOf(session: Session, result: SessionResult, seconds: number, at: number, id: string): CbtAttempt {
  return {
    id,
    title: session.title,
    subjects: result.perSubject.map(({ subject, correct, total }) => ({ subject, correct, total })),
    seconds: Math.round(seconds),
    at,
  };
}

/** 125 → "2:05"; 3725 → "1:02:05". */
export function clock(seconds: number) {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** "45 min", "1 h 20 min" */
export function duration(minutes: number) {
  const m = Math.round(minutes);
  if (m < 60) return `${m} min`;
  return m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`;
}
