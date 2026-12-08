import type AnthropicSDK from '@anthropic-ai/sdk';

/**
 * The Anthropic SDK, loaded from its CommonJS build.
 *
 * Its ES module build has import cycles. In development (Expo Go), Metro's React Refresh reads
 * every export of an ES module as soon as it has run, and one of those exports is still being
 * set up inside the cycle, so the app would stop at launch. The CommonJS build has the same code,
 * and an export read early there is only undefined for a moment. Types still come from the
 * package's own declarations.
 */
// eslint-disable-next-line @typescript-eslint/no-require-imports
export const Anthropic: typeof AnthropicSDK = require('@anthropic-ai/sdk').default;
