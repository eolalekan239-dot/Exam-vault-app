/**
 * School Vault's own support and report inbox: the Help Center, Settings and the "Fix a link"
 * emails from School Hub all write here. (The ExamVault website is a separate partner with its own
 * help pages: see utils/website.ts.)
 */
export const SUPPORT_EMAIL = 'ljhalalikan@gmail.com';

export const SUPPORT_SUBJECT = 'School Vault Support / Report';

/** A mailto: link to School Vault support, with the standard subject unless another is given. */
export function supportMailto(subject: string = SUPPORT_SUBJECT, body?: string) {
  return `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(subject)}${body ? `&body=${encodeURIComponent(body)}` : ''}`;
}
