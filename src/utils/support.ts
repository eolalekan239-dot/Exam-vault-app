import * as Clipboard from 'expo-clipboard';
import { Linking } from 'react-native';

import { showNotice } from '@/utils/confirm';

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

/**
 * Opens the email app with a message to support. If no email app opens, the address is copied and
 * the student is told where to send it, instead of the button silently doing nothing.
 */
export async function emailSupport(subject: string = SUPPORT_SUBJECT, body?: string): Promise<boolean> {
  try {
    await Linking.openURL(supportMailto(subject, body));
    return true;
  } catch {
    const copied = await Clipboard.setStringAsync(SUPPORT_EMAIL).then(
      () => true,
      () => false,
    );
    showNotice(
      'No email app opened',
      `${copied ? 'The support address is copied' : 'Write to the support address'}: ${SUPPORT_EMAIL}. Send it from any email app or webmail, with the subject “${subject}”.`,
    );
    return false;
  }
}
