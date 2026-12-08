import { fetch as expoFetch } from 'expo/fetch';
import { Platform } from 'react-native';

import { Anthropic } from '@/services/ai/sdk';

/**
 * A Claude client on the student's own key. Requests go from the phone straight to Anthropic:
 * there is no ExamVault server in between, and the key stays in the phone's secure storage.
 */
export function makeClient(apiKey: string) {
  return new Anthropic({
    apiKey,
    // The web build runs in the student's own browser with the key they typed into it.
    dangerouslyAllowBrowser: Platform.OS === 'web',
    // expo/fetch streams response bodies on Android and iOS, so answers appear as they are written.
    fetch: expoFetch as unknown as typeof globalThis.fetch,
    maxRetries: 2,
    timeout: 120_000,
  });
}

export type ClaudeClient = ReturnType<typeof makeClient>;

/** Checks a key with Anthropic without using any of its credit. */
export async function checkKey(apiKey: string, model: string): Promise<'ok' | 'invalid' | 'no-access' | 'offline'> {
  try {
    await makeClient(apiKey).models.retrieve(model);
    return 'ok';
  } catch (error) {
    if (error instanceof Anthropic.AuthenticationError) return 'invalid';
    if (error instanceof Anthropic.PermissionDeniedError || error instanceof Anthropic.NotFoundError) return 'no-access';
    // Any other answer from Anthropic (busy, rate limited) means the key itself was accepted.
    if (error instanceof Anthropic.APIError && !(error instanceof Anthropic.APIConnectionError)) return 'ok';
    return 'offline';
  }
}
