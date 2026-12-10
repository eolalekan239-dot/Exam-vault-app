import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { useEffect, useSyncExternalStore } from 'react';
import { Platform } from 'react-native';

import { wakeModels, type Setup } from '@/services/ai/llm';
import { PROVIDERS, type ProviderId } from '@/services/ai/providers';

/**
 * SchoolVault AI's settings: which service answers, which model, and the student's own keys.
 * Keys live in the phone's secure storage and are sent only to their own service. The web has
 * no secure storage, so there a key is kept only until the page closes.
 */
export type AiSettings = {
  provider: ProviderId;
  gemini: string;
  pollinations: string;
  /** Whether the chosen Pollinations model can use the app's tools. */
  pollinationsTools: boolean;
};

export type AiConfig = { loaded: boolean; settings: AiSettings; keys: Record<ProviderId, string | null> };

const SETTINGS_KEY = 'examvault:ai:settings';
const SECURE_KEYS: Record<ProviderId, string> = { gemini: 'ai-key-gemini', pollinations: 'ai-key-pollinations' };
/** Where an earlier version kept a Claude key. SchoolVault AI no longer uses it, so it is removed from the phone. */
const RETIRED_KEYS = ['claude-api-key'];

export const DEFAULT_AI_SETTINGS: AiSettings = {
  provider: 'gemini',
  gemini: PROVIDERS.gemini.defaultModel,
  pollinations: PROVIDERS.pollinations.defaultModel,
  pollinationsTools: true,
};

const webKeys: Record<ProviderId, string | null> = { gemini: null, pollinations: null };
let config: AiConfig = { loaded: false, settings: DEFAULT_AI_SETTINGS, keys: { gemini: null, pollinations: null } };
let loading: Promise<AiConfig> | null = null;
const listeners = new Set<() => void>();

function publish(next: AiConfig) {
  config = next;
  listeners.forEach((listener) => listener());
}

async function readKey(provider: ProviderId) {
  if (Platform.OS === 'web') return webKeys[provider];
  return SecureStore.getItemAsync(SECURE_KEYS[provider]).catch(() => null);
}

function readSettings(raw: string | null): AiSettings {
  try {
    const saved = raw ? (JSON.parse(raw) as Partial<AiSettings>) : {};
    return {
      provider: saved.provider === 'pollinations' ? 'pollinations' : 'gemini',
      gemini: typeof saved.gemini === 'string' && saved.gemini ? saved.gemini : DEFAULT_AI_SETTINGS.gemini,
      pollinations: typeof saved.pollinations === 'string' && saved.pollinations ? saved.pollinations : DEFAULT_AI_SETTINGS.pollinations,
      pollinationsTools: saved.pollinationsTools !== false,
    };
  } catch {
    return DEFAULT_AI_SETTINGS;
  }
}

/** Loads the settings and keys once; later calls get the same answer. */
export function loadAiConfig(): Promise<AiConfig> {
  if (config.loaded) return Promise.resolve(config);
  loading ??= (async () => {
    const [raw, gemini, pollinations] = await Promise.all([AsyncStorage.getItem(SETTINGS_KEY).catch(() => null), readKey('gemini'), readKey('pollinations')]);
    if (Platform.OS !== 'web') for (const key of RETIRED_KEYS) SecureStore.deleteItemAsync(key).catch(() => {});
    publish({ loaded: true, settings: readSettings(raw), keys: { gemini, pollinations } });
    return config;
  })();
  return loading;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const snapshot = () => config;

/** The settings and keys, kept up to date on every screen that shows them. */
export function useAiConfig(): AiConfig {
  useEffect(() => {
    loadAiConfig();
  }, []);
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}

export async function updateAiSettings(patch: Partial<AiSettings>) {
  const current = await loadAiConfig();
  const settings = { ...current.settings, ...patch };
  publish({ ...current, settings });
  await AsyncStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)).catch(() => {});
}

export async function setAiKey(provider: ProviderId, key: string | null) {
  const current = await loadAiConfig();
  const value = key?.trim() || null;
  if (Platform.OS === 'web') webKeys[provider] = value;
  else if (value) await SecureStore.setItemAsync(SECURE_KEYS[provider], value, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
  else await SecureStore.deleteItemAsync(SECURE_KEYS[provider]).catch(() => {});
  // A new key has its own limits: models that reached the old key's limit may answer again.
  wakeModels();
  publish({ ...current, keys: { ...current.keys, [provider]: value } });
}

/** The service, model and key to answer with now, or null when the chosen service has no key. */
export function activeSetup(value: AiConfig): Setup | null {
  const { provider } = value.settings;
  const key = value.keys[provider];
  if (!key) return null;
  return provider === 'gemini'
    ? { provider, key, model: value.settings.gemini, tools: true }
    : { provider, key, model: value.settings.pollinations, tools: value.settings.pollinationsTools };
}

/** Gemini on the student's key, whichever service they chose: only Gemini reads pictures and scanned PDFs. */
export function geminiSetup(value: AiConfig): Setup | null {
  const key = value.keys.gemini;
  return key ? { provider: 'gemini', key, model: value.settings.gemini, tools: false } : null;
}

/** What's plainly wrong with a pasted key, if anything. The service checks the rest. */
export function keyProblem(provider: ProviderId, key: string): string | null {
  const value = key.trim();
  if (!value) return 'Paste your key first.';
  if (/\s/.test(value)) return 'A key has no spaces in it. Copy it again.';
  if (provider === 'pollinations' && value.startsWith('pk_')) return 'That is a publishable key (pk_…). Paste a secret key: it starts with sk_.';
  if (provider === 'gemini' && /^(sk[-_]|pk_)/.test(value)) return 'That looks like a key for another service. Gemini keys come from Google AI Studio.';
  if (value.length < 20) return 'That key looks too short. Copy the whole key.';
  return null;
}

/** "AIzaSy…a1b2": enough to recognise the key without showing it. */
export function maskKey(key: string) {
  const value = key.trim();
  return value.length > 12 ? `${value.slice(0, 6)}…${value.slice(-4)}` : '…';
}
