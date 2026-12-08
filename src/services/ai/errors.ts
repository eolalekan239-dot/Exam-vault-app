import { PROVIDERS, type ProviderId } from '@/services/ai/providers';

export type ErrorKind =
  /** The key is wrong, expired or not allowed. */
  | 'key'
  /** Too many requests, or the free daily limit is used up. */
  | 'quota'
  /** The account has no credit left (Pollinations). */
  | 'credit'
  /** The model doesn't exist or this key can't use it. */
  | 'model'
  /** The service is overloaded or failed: worth trying again. */
  | 'busy'
  | 'offline'
  /** The service isn't offered where the student is. */
  | 'region'
  /** Gemini wants its thought signatures back and the conversation can't give them. */
  | 'signature'
  /** The model doesn't take the thinking setting that was sent. */
  | 'thinking'
  | 'bad-request';

/** A provider said no, or couldn't be reached. `message` is the provider's own words. */
export class ProviderError extends Error {
  readonly provider: ProviderId;
  readonly kind: ErrorKind;
  readonly status?: number;
  /** Seconds the provider asked to wait, when it said. */
  readonly retryAfter?: number;
  /** A daily limit, not a per-minute one. */
  readonly daily?: boolean;

  constructor(provider: ProviderId, kind: ErrorKind, message: string, extra: { status?: number; retryAfter?: number; daily?: boolean } = {}) {
    super(message);
    this.name = 'ProviderError';
    this.provider = provider;
    this.kind = kind;
    this.status = extra.status;
    this.retryAfter = extra.retryAfter;
    this.daily = extra.daily;
  }
}

function seconds(value: string | null | undefined) {
  if (!value) return undefined;
  const n = parseFloat(value);
  return Number.isFinite(n) && n >= 0 ? n : undefined;
}

function parse(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}

type GoogleDetail = { reason?: string; retryDelay?: string; violations?: { quotaId?: string }[] };

/** Google's error replies: `{ error: { code, message, status, details } }`, sometimes in a list. */
export function googleError(status: number, body: string, retryAfter?: string | null): ProviderError {
  const parsed = parse(body) as { error?: { message?: string; status?: string; details?: GoogleDetail[] } } | { error?: { message?: string } }[] | null;
  const error = (Array.isArray(parsed) ? parsed[0]?.error : parsed?.error) as { message?: string; status?: string; details?: GoogleDetail[] } | undefined;
  const message = error?.message || body.slice(0, 200) || `HTTP ${status}`;
  let reason = '';
  let wait = seconds(retryAfter);
  let daily = false;
  for (const detail of error?.details ?? []) {
    if (detail?.reason) reason = detail.reason;
    if (typeof detail?.retryDelay === 'string') wait = seconds(detail.retryDelay) ?? wait;
    for (const v of detail?.violations ?? []) if (/per ?day/i.test(v?.quotaId ?? '')) daily = true;
  }
  const extra = { status, retryAfter: wait, daily };
  if (status === 400) {
    if (/API_KEY/.test(reason) || /api key (not valid|expired|invalid)/i.test(message)) return new ProviderError('gemini', 'key', message, extra);
    if (/location is not supported|not available in your (country|region)/i.test(message)) return new ProviderError('gemini', 'region', message, extra);
    if (/thought.?signature/i.test(message)) return new ProviderError('gemini', 'signature', message, extra);
    if (/thinking/i.test(message)) return new ProviderError('gemini', 'thinking', message, extra);
    return new ProviderError('gemini', 'bad-request', message, extra);
  }
  if (status === 401 || status === 403) return new ProviderError('gemini', 'key', message, extra);
  if (status === 404) return new ProviderError('gemini', 'model', message, extra);
  if (status === 429) return new ProviderError('gemini', 'quota', message, extra);
  if (status >= 500) return new ProviderError('gemini', 'busy', message, extra);
  return new ProviderError('gemini', 'bad-request', message, extra);
}

/** Pollinations' error replies: `{ status, success: false, error: { code, message } }`, or OpenAI's shape. */
export function pollinationsError(status: number, body: string, retryAfter?: string | null): ProviderError {
  const parsed = parse(body) as { error?: string | { message?: string; code?: string }; message?: string } | null;
  const error = parsed?.error;
  const message = (typeof error === 'string' ? error : error?.message) || parsed?.message || body.slice(0, 200) || `HTTP ${status}`;
  const extra = { status, retryAfter: seconds(retryAfter) };
  if (status === 402 || /insufficient|balance|budget/i.test(message)) return new ProviderError('pollinations', 'credit', message, extra);
  if (status === 401 || status === 403) return new ProviderError('pollinations', 'key', message, extra);
  if (status === 404 || (status === 400 && /model/i.test(message) && /not found|unknown|invalid|unsupported/i.test(message))) {
    return new ProviderError('pollinations', 'model', message, extra);
  }
  if (status === 429) return new ProviderError('pollinations', 'quota', message, extra);
  if (status >= 500) return new ProviderError('pollinations', 'busy', message, extra);
  return new ProviderError('pollinations', 'bad-request', message, extra);
}

const clip = (text: string, max: number) => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
};

/** What to show the student, and what fixes it: their key, or a change in AI settings. */
export type FailureText = { text: string; fix?: 'key' | 'settings' };

export function describeProviderError(error: ProviderError): FailureText {
  const name = PROVIDERS[error.provider].short;
  const gemini = error.provider === 'gemini';
  switch (error.kind) {
    case 'key':
      return gemini
        ? { text: "Google didn't accept your Gemini API key. Check it in AI settings, or make a new key in Google AI Studio.", fix: 'key' }
        : { text: "Pollinations didn't accept your key. In AI settings, paste a secret key (it starts with sk_) from enter.pollinations.ai.", fix: 'key' };
    case 'quota':
      if (gemini && error.daily) {
        return { text: "Your key has used today's free Gemini requests. The limit resets every day. You can also pick another model or service in AI settings.", fix: 'settings' };
      }
      return { text: `Too many requests on your ${name} key just now. Wait a minute and try again.` };
    case 'credit':
      return { text: 'Your Pollinations account is out of pollen. Top it up at enter.pollinations.ai, or switch to free Gemini in AI settings.', fix: 'settings' };
    case 'model':
      return { text: `That ${name} model isn't available on your key. Pick another model in AI settings.`, fix: 'settings' };
    case 'busy':
      return { text: `${name} is busy right now. Try again in a moment.` };
    case 'offline':
      return { text: `Can't reach ${name}. Check your internet connection and try again.` };
    case 'region':
      return { text: "Google's Gemini API isn't available where you are. You can switch to Pollinations in AI settings.", fix: 'settings' };
    case 'signature':
      return { text: "This chat can't continue on this model. Start a new chat." };
    case 'thinking':
    case 'bad-request':
      return { text: `${name} couldn't take that request: ${clip(error.message, 160)}` };
  }
}
