/**
 * Search over the Help Center guides, shared by the Help Center's search bar and SchoolVault AI
 * (which is given the guides that best match each question). Plain functions with no React, so
 * tests run them directly.
 *
 * Each word of the query is looked for in a guide's title and keywords (worth most), its summary,
 * then its steps and notes. In the search bar a guide must match at least half of the query's
 * words, so "redeem my code" finds the redeem guide without every word having to appear, and a
 * word still being typed ("rede") finds the words it starts. The assistant is stricter: see
 * helpForQuestion.
 */
import { HELP_ARTICLES, type HelpArticle, type HelpCategory, type HelpRole } from '@/data/helpCenterRegistry';

/** Small words that don't say what someone is looking for. */
const STOP = new Set(
  'a an and are as at be but by can could do does did for from get got had has have how i if in into is it its me my of on or our please should so that the their them then there these they this to too us was we were what when where which who why will with would you your yours am im ive cant dont doesnt isnt wont app schoolvault help want need use using nothing something anything still yet just also again really very thing things way kindly pls plz abeg now already even only some any all more much many here up'.split(
    ' ',
  ),
);

export function normalizeHelp(text: string) {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9₦]+/g, ' ')
    .trim();
}

/** Rough word stem, so "codes", "redeemed" and "redeeming" meet "code" and "redeem". */
function stem(word: string) {
  if (word.length > 5 && word.endsWith('ing')) return word.slice(0, -3);
  if (word.length > 4 && word.endsWith('ed')) return word.slice(0, -2);
  if (word.length > 4 && word.endsWith('es') && !word.endsWith('ses')) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1);
  return word;
}

/**
 * Everyday verbs that say little about which feature a question is about ("how do I check my
 * CGPA"), left out of the assistant's matching.
 */
const ASK_STOP = new Set(['check', 'see', 'find', 'show', 'open', 'go', 'view', 'look', 'know', 'tell', 'work', 'happen', 'happened'].map(stem));

/** The words of a query that carry meaning, stemmed. */
export function queryWords(query: string): string[] {
  const words = normalizeHelp(query.replace(/school\s*vault/gi, ' '))
    .split(' ')
    .filter((w) => w.length > 1 && !STOP.has(w))
    .map(stem);
  return [...new Set(words)];
}

type Indexed = { article: HelpArticle; title: string[]; keys: string[]; phrases: string[]; summary: string[]; body: string[] };

/** A guide's words, stemmed. The app's own name is left out, as it is from a query, so "vault" means My Vault or the Mistake Vault. */
const wordsOf = (text: string) =>
  normalizeHelp(text.replace(/school\s*vault/gi, ' '))
    .split(' ')
    .filter(Boolean)
    .map(stem);

const INDEX: Indexed[] = HELP_ARTICLES.map((article) => ({
  article,
  title: wordsOf(`${article.title} ${article.id.replace(/-/g, ' ')}`),
  keys: article.keywords.flatMap(wordsOf),
  phrases: article.keywords.map(normalizeHelp).filter((k) => k.includes(' ')),
  summary: wordsOf(article.summary),
  body: wordsOf([...article.steps, ...(article.notes ?? [])].join(' ')),
}));

/**
 * `search`: the search bar, where a word may still be half typed. `ask`: a question to the
 * assistant, where words are whole, so only endings may differ.
 */
type Mode = 'search' | 'ask';

/**
 * Whether a guide's words include this one: the same word, the word with a different ending
 * ("calculat" and "calculator"), or, in the search bar, a word it starts ("rede", "redeem"). A
 * short word inside a longer one doesn't count, so "pass" doesn't find "password".
 */
function hit(list: string[], word: string, mode: Mode) {
  return list.some((w) => {
    if (w === word) return true;
    if (word.length >= 4 && w.startsWith(word)) return mode === 'search' || w.length - word.length <= 2;
    if (w.length >= 4 && word.startsWith(w)) return word.length - w.length <= 2;
    return false;
  });
}

export type HelpHit = { article: HelpArticle; score: number };

/** How well a guide answers the query's words, and how many of them it has. */
function scoreOf(entry: Indexed, words: string[], phrase: string, mode: Mode) {
  let score = 0;
  let matched = 0;
  for (const word of words) {
    let s = 0;
    if (hit(entry.title, word, mode)) s += 4;
    if (hit(entry.keys, word, mode)) s += 3;
    if (hit(entry.summary, word, mode)) s += 1.5;
    if (hit(entry.body, word, mode)) s += 0.75;
    if (s > 0) matched += 1;
    score += s;
  }
  if (!matched) return { score: 0, matched };
  // A keyword phrase said in full ("access code", "forgot password") counts extra.
  for (const p of entry.phrases) if (phrase.includes(p)) score += 3;
  // Guides that match every word come first.
  if (matched === words.length) score += 2;
  return { score, matched };
}

/** `admin`: an admin account is signed in, so the admin guides are included. */
export type HelpFilter = { role?: HelpRole | 'all'; category?: HelpCategory | 'all'; admin?: boolean };

/**
 * The guides for a search and filters, best first. With no words, every guide that passes the
 * filters, in the registry's order.
 */
export function searchHelp(query: string, filter: HelpFilter = {}): HelpHit[] {
  const pool = INDEX.filter(
    (e) =>
      (!e.article.adminOnly || filter.admin) &&
      (!filter.role || filter.role === 'all' || e.article.role === filter.role) &&
      (!filter.category || filter.category === 'all' || e.article.category === filter.category),
  );
  const words = queryWords(query);
  if (!words.length) return pool.map((e) => ({ article: e.article, score: 0 }));
  const phrase = ` ${normalizeHelp(query)} `;
  return pool
    .map((e) => {
      const { score, matched } = scoreOf(e, words, phrase, 'search');
      return { article: e.article, score: matched * 2 >= words.length ? score : 0 };
    })
    .filter((h) => h.score > 0)
    .sort((a, b) => b.score - a.score);
}

/**
 * Words that show a question is about using the app ("how do I…", "where is…", "is there…",
 * "I can't…", "I forgot…") rather than about a subject.
 */
const APP_QUESTION =
  /\b(how|where|is there|are there|can i|can we|can't|cannot|cant|unable|not (working|showing|loading|opening|unlocked)|doesn'?t|didn'?t|won'?t|isn'?t|nothing|forgot|forgotten|lost|reset|error|problem|issue|stuck|paid|payment|charged|debited|refund|what is the|what's the|explain how)\b/i;

/**
 * The guides that clearly answer a question, for SchoolVault AI: none unless the question asks
 * how to use or fix something, and then at most `max` guides that have all its words (or all but
 * one, for three or more), scoring at least `min` and half the best. Study questions get none,
 * so the assistant is only given guides when the student asks about the app.
 */
export function helpForQuestion(question: string, max = 3, min = 6): HelpHit[] {
  // Phone keyboards often type a curly apostrophe: "can’t" is "can't".
  if (!APP_QUESTION.test(question.replace(/[‘’]/g, "'"))) return [];
  const words = queryWords(question).filter((w) => !ASK_STOP.has(w));
  if (!words.length) return [];
  const needed = words.length <= 2 ? words.length : words.length - 1;
  const phrase = ` ${normalizeHelp(question)} `;
  // The assistant answers students: the admin guides are never among its answers.
  const hits = INDEX.filter((e) => !e.article.adminOnly).map((e) => {
    const { score, matched } = scoreOf(e, words, phrase, 'ask');
    return { article: e.article, score: matched >= needed ? score : 0 };
  })
    .filter((h) => h.score >= min)
    .sort((a, b) => b.score - a.score);
  const best = hits[0]?.score ?? 0;
  return hits.filter((h) => h.score >= best / 2).slice(0, max);
}
