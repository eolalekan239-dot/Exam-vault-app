import * as Clipboard from 'expo-clipboard';
import { Platform, Share } from 'react-native';

import { showNotice } from '@/utils/confirm';

/**
 * Opens the phone's share screen with some text. If it can't open (a browser with no share screen,
 * or a phone with nothing to share to), the text is copied instead and the student is told, so a
 * Share button never silently does nothing. Cancelling the share screen is not a failure.
 */
export async function shareOrCopy(message: string, title?: string): Promise<'shared' | 'copied' | 'cancelled' | 'failed'> {
  try {
    await Share.share(title && Platform.OS !== 'ios' ? { message, title } : { message });
    return 'shared';
  } catch (error) {
    if ((error as { name?: unknown } | null)?.name === 'AbortError') return 'cancelled';
    const copied = await Clipboard.setStringAsync(message).then(
      () => true,
      () => false,
    );
    showNotice(
      copied ? 'Copied instead' : 'Couldn’t share',
      copied ? 'The share screen didn’t open, so the text is copied. Paste it into any app.' : 'The share screen didn’t open. Try again in a moment.',
    );
    return copied ? 'copied' : 'failed';
  }
}
