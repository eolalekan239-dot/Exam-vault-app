import AsyncStorage from '@react-native-async-storage/async-storage';

import type { MessageParam } from '@/services/ai/agent';
import { CHAT_VERSION } from '@/services/ai/prompt';
import type { ChatItem } from '@/services/ai/types';

const CHAT_KEY = 'examvault:ai:chat';

/**
 * The conversation, saved on the phone: `messages` exactly as sent to Claude (its reasoning
 * blocks included, which later requests must send back unchanged) and `items` as the chat shows them.
 */
export type SavedChat = { version: number; messages: MessageParam[]; items: ChatItem[]; updatedAt: number };

/** Past this size (in characters) a chat is slow and costly: the app suggests a new one. */
export const LONG_CHAT = 200_000;
/** Past this, the chat is full and only a new chat continues. */
export const FULL_CHAT = 600_000;

export function chatSize(messages: MessageParam[]) {
  return JSON.stringify(messages).length;
}

/** The saved chat, or null when there is none or it was made for different instructions. */
export async function loadChat(): Promise<SavedChat | null> {
  try {
    const raw = await AsyncStorage.getItem(CHAT_KEY);
    if (!raw) return null;
    const chat = JSON.parse(raw) as SavedChat;
    if (chat.version !== CHAT_VERSION || !Array.isArray(chat.messages) || !Array.isArray(chat.items)) return null;
    return chat;
  } catch {
    return null;
  }
}

export async function saveChat(messages: MessageParam[], items: ChatItem[], now: number) {
  const chat: SavedChat = { version: CHAT_VERSION, messages, items, updatedAt: now };
  await AsyncStorage.setItem(CHAT_KEY, JSON.stringify(chat)).catch(() => {});
}

export async function clearChat() {
  await AsyncStorage.removeItem(CHAT_KEY).catch(() => {});
}
