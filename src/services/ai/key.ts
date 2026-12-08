import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

const CLAUDE_KEY = 'claude-api-key';
/** The web has no secure storage: there the key is kept only until the page closes. */
let webKey: string | null = null;

/** The student's own Claude API key, kept in the phone's secure storage. It never leaves the phone except to Anthropic. */
export async function getClaudeKey(): Promise<string | null> {
  if (Platform.OS === 'web') return webKey;
  return SecureStore.getItemAsync(CLAUDE_KEY).catch(() => null);
}

export async function setClaudeKey(key: string | null) {
  const value = key?.trim() || null;
  if (Platform.OS === 'web') {
    webKey = value;
    return;
  }
  if (value) await SecureStore.setItemAsync(CLAUDE_KEY, value, { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
  else await SecureStore.deleteItemAsync(CLAUDE_KEY).catch(() => {});
}

/** What's wrong with a pasted key, if anything is plainly wrong. Anthropic checks the rest. */
export function keyProblem(key: string): string | null {
  const value = key.trim();
  if (!value) return 'Paste your key first.';
  if (/\s/.test(value)) return 'A key has no spaces in it. Copy it again.';
  if (value.length < 20) return 'That key looks too short. Copy the whole key.';
  return null;
}

/** "sk-ant-…a1b2": enough to recognise the key without showing it. */
export function maskKey(key: string) {
  const value = key.trim();
  return value.length > 12 ? `${value.slice(0, 7)}…${value.slice(-4)}` : '…';
}
