/**
 * The AI services SchoolVault AI can answer with. Each student brings their own key: Google
 * Gemini's free tier by default, or Pollinations, which bills each answer in "pollen" credits.
 * Requests go from the phone straight to the provider; there is no SchoolVault server in between.
 */
export type ProviderId = 'gemini' | 'pollinations';

export const PROVIDER_IDS: ProviderId[] = ['gemini', 'pollinations'];

export type ModelOption = {
  id: string;
  label: string;
  note?: string;
  /** False when the model can't use the app's tools: it can only chat. */
  tools?: boolean;
  /** Pollinations models that need paid pollen, not the free daily grant. */
  paid?: boolean;
};

export type ProviderInfo = {
  id: ProviderId;
  name: string;
  short: string;
  keyName: string;
  keyUrl: string;
  keySite: string;
  keyPlaceholder: string;
  cost: string;
  privacy: string;
  models: ModelOption[];
  defaultModel: string;
};

export const PROVIDERS: Record<ProviderId, ProviderInfo> = {
  gemini: {
    id: 'gemini',
    name: 'Google Gemini',
    short: 'Gemini',
    keyName: 'Gemini API key',
    keyUrl: 'https://aistudio.google.com/apikey',
    keySite: 'Google AI Studio',
    keyPlaceholder: 'Paste your Gemini API key',
    cost: 'Free with a Google account, up to a daily limit.',
    privacy:
      "On Gemini's free tier, Google may use what you send and its answers to improve its products, and people may review them. Don't send passwords, your portal login or private details.",
    models: [
      { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', note: 'Smartest free model. Reads PDFs, slides and pictures.' },
      { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', note: 'Fast, and free.' },
      { id: 'gemini-3.6-flash', label: 'Gemini 3.6 Flash', note: 'Fast, and free.' },
      { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite', note: 'Lightest. Use it when the others hit their limit.' },
    ],
    defaultModel: 'gemini-4-hydrogen',
  },
  pollinations: {
    id: 'pollinations',
    name: 'Pollinations',
    short: 'Pollinations',
    keyName: 'Pollinations secret key',
    keyUrl: 'https://enter.pollinations.ai/keys',
    keySite: 'enter.pollinations.ai',
    keyPlaceholder: 'Paste your secret key (sk_…)',
    cost: 'Each answer uses a little "pollen" from your Pollinations account.',
    privacy: 'Pollinations passes what you send to the model you pick. Don’t send passwords, your portal login or private details.',
    models: [
      { id: 'openai/gpt-5.4-nano', label: 'GPT-5.4 nano', note: 'Fast and cheap.', tools: true },
      { id: 'openai/gpt-6-luna', label: 'GPT-6 Luna', note: 'Newer, and cheap.', tools: true },
      { id: 'deepseek/deepseek-v4.1-flash', label: 'DeepSeek V4.1 Flash', note: 'Good at maths and science.', tools: true },
      { id: 'openai/gpt-5.4-mini', label: 'GPT-5.4 mini', note: 'Smarter, uses more pollen.', tools: true },
    ],
    defaultModel: 'openai/gpt-5.4-nano',
  },
};

/** The free Gemini models, in the order SchoolVault AI tries them when one reaches its limit. */
export const GEMINI_FREE_MODELS = PROVIDERS.gemini.models.map((m) => m.id);

/** "Gemini 4 Hydrogen" for a known model; a readable form of any other id. */
export function modelLabel(provider: ProviderId, model: string) {
  const known = PROVIDERS[provider].models.find((m) => m.id === model);
  if (known) return known.label;
  const bare = model.replace(/^models\//, '').replace(/^[\w-]+\//, '');
  return bare
    .split('-')
    .map((part) => (/^(gpt|glm|vl|it|ai)$/i.test(part) ? part.toUpperCase() : part.charAt(0).toUpperCase() + part.slice(1)))
    .join(' ');
}

/** Gemini models that take a thinking level: the 3.x Flash line from 3.6, and Gemini 4. */
export function takesThinkingLevel(model: string) {
  return /^gemini-(4|3\.[6-9])/.test(model) && !/lite/.test(model);
}
