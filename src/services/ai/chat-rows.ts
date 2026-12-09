import type { ChatItem } from '@/services/ai/types';

/** The chat's items by type. */
export type ChatRows = {
  user: Extract<ChatItem, { type: 'user' }>;
  answer: Extract<ChatItem, { type: 'assistant' }>;
  action: Extract<ChatItem, { type: 'action' }>;
  chip: Extract<ChatItem, { type: 'app' }>;
  notice: Extract<ChatItem, { type: 'notice' }>;
};

/**
 * One reply bubble: what the assistant wrote, then the changes it made (cards with Undo), then
 * the screens it opened or offers (chips), each in the order they came. `id` is its first item's.
 */
export type Reply = { id: string; texts: ChatRows['answer'][]; actions: ChatRows['action'][]; chips: ChatRows['chip'][] };

export type Row = { kind: 'user'; item: ChatRows['user'] } | { kind: 'notice'; item: ChatRows['notice'] } | { kind: 'reply'; reply: Reply };

/**
 * Groups the chat into the student's messages, the app's notices and reply bubbles: the answer
 * texts, change cards and chips between two of the others make one reply.
 */
export function chatRows(items: ChatItem[]): Row[] {
  const rows: Row[] = [];
  let reply: Reply | null = null;
  for (const item of items) {
    if (item.type === 'user' || item.type === 'notice') {
      reply = null;
      rows.push(item.type === 'user' ? { kind: 'user', item } : { kind: 'notice', item });
      continue;
    }
    if (!reply) {
      reply = { id: item.id, texts: [], actions: [], chips: [] };
      rows.push({ kind: 'reply', reply });
    }
    if (item.type === 'assistant') reply.texts.push(item);
    else if (item.type === 'action') reply.actions.push(item);
    else reply.chips.push(item);
  }
  return rows;
}
