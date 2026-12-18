/**
 * A question's key in the shared bank (applicant_questions.question_hash), worked out exactly as
 * the database's sv_question_hash does it: the exam, subject, wording and five options (an empty
 * one counts as ""), each with A–Z lower-cased, every run of spaces, tabs and new lines made one
 * space and the ends trimmed, joined with "|", then SHA-256 in hex.
 *
 * The same question fetched twice, by anyone, gets the same key, so the bank stores it once.
 * Keep this and sv_qnorm / sv_question_hash in 20261216120000_applicant_workspace.sql in step.
 */
import { CryptoDigestAlgorithm, digestStringAsync } from 'expo-crypto';

/** Text as the key sees it (sv_qnorm). Only A–Z changes case, as in the database. */
export function qnorm(value: string | null | undefined): string {
  if (!value) return '';
  return value
    .replace(/[A-Z]/g, (c) => c.toLowerCase())
    .replace(/[ \t\n\r\f\v]+/g, ' ')
    .replace(/^ +| +$/g, '');
}

export type HashParts = { exam: string; subject: string; question: string; options: readonly string[] };

/** What gets hashed: the eight parts, normalised and joined with "|". */
export function hashInput(parts: HashParts): string {
  const o = parts.options;
  return [parts.exam, parts.subject, parts.question, o[0], o[1], o[2], o[3], o[4]].map(qnorm).join('|');
}

/** The question's key in the bank: 64 hex characters. */
export function questionHash(parts: HashParts): Promise<string> {
  return digestStringAsync(CryptoDigestAlgorithm.SHA256, hashInput(parts));
}

export function isHash(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
}
