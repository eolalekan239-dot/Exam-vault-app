import { fetch as expoFetch } from 'expo/fetch';
import { Platform } from 'react-native';

import type { FetchLike } from '@/services/ai/sse';

/**
 * The fetch for AI requests: expo/fetch on Android and iOS streams reply bodies, so answers
 * appear as they are written. The web uses the browser's own fetch.
 */
export const aiFetch: FetchLike =
  Platform.OS === 'web' ? (url, init) => globalThis.fetch(url, init) : (url, init) => expoFetch(url, init) as unknown as Promise<Response>;
