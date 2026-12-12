/**
 * Shares in one chat: those still waiting in the outbox (shown as "Sending…" messages) and each one
 * the moment it's delivered, so the chat shows it straight away instead of waiting for Realtime.
 */
import { useEffect, useEffectEvent, useMemo } from 'react';

import { outboxThread, type ThreadMessage } from '@/components/chat-thread';
import { targetKey, type ShareTarget } from '@/services/share/api';
import { autoBody, previewOf } from '@/services/share/model';
import { onShareDelivered, useOutbox, type DeliveredShare } from '@/services/share/outbox';

/** A delivered share, with the fields a chat row needs. */
export type DeliveredRow = { id: string; body: string; created_at: string; share_id: string; share_preview: unknown };

export function deliveredRow({ job, delivery, at }: DeliveredShare): DeliveredRow {
  const preview = previewOf(job.share);
  return { id: delivery.messageId, body: job.caption || autoBody(preview), created_at: new Date(at).toISOString(), share_id: job.share.id, share_preview: preview };
}

export function useChatShares(
  target: ShareTarget,
  me: { id: string; name: string; avatar?: string | null },
  onDelivered: (row: DeliveredRow) => void,
): ThreadMessage[] {
  const outbox = useOutbox();
  const key = targetKey(target);
  const deliver = useEffectEvent(onDelivered);
  useEffect(
    () =>
      onShareDelivered((item) => {
        if (item.job.userId === me.id && targetKey(item.delivery.target) === key) deliver(deliveredRow(item));
      }),
    [key, me.id],
  );
  return useMemo(() => outboxThread(outbox, me.id, target, me.name, me.avatar), [outbox, me.id, me.name, me.avatar, target]);
}
