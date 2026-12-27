/**
 * Paying for a question package, package codes or a verified account with Paystack: opens the
 * order (once per purchase: tapping Pay again gives the same order and page), opens Paystack's
 * page, and checks the payment when the student comes back (or taps "Check now"). What was bought
 * is added on the server once Paystack confirms the payment.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { checkOrder, newIdempotencyKey, startOrder, type OrderCheck, type OrderKind } from '@/services/applicant/orders';
import { openCheckout } from '@/services/payments';
import { PENDING_ORDER_KEY } from '@/services/pendingCheckout';
import { toSocialError } from '@/services/social/client';
import { haptic } from '@/utils/haptics';

const PENDING_KEY = PENDING_ORDER_KEY;

export type PendingOrder = { reference: string; productKey: string; kind: OrderKind; title: string; at: number };

export type OrderDraft = { productKey: string; title: string; kind: OrderKind; quantity?: number; config?: Record<string, unknown> | null };

export type OrderState =
  | { phase: 'idle' }
  | { phase: 'starting'; draft: OrderDraft }
  | { phase: 'refused'; draft: OrderDraft; reason: string; message: string; maxQuantity?: number }
  | { phase: 'waiting'; draft: OrderDraft; reference: string; url: string | null; totalKobo: number | null; checking: boolean; note?: string; unopened?: boolean }
  | { phase: 'done'; draft: OrderDraft; reference: string; result: OrderCheck }
  | { phase: 'failed'; draft: OrderDraft; message: string; signedOut?: boolean };

/** An order started on this phone that hasn't been confirmed yet (the app may have closed meanwhile). */
export async function pendingOrder(): Promise<PendingOrder | null> {
  try {
    const saved = JSON.parse((await AsyncStorage.getItem(PENDING_KEY)) ?? 'null') as PendingOrder | null;
    return saved && typeof saved.reference === 'string' && Date.now() - saved.at < 24 * 3600 * 1000 ? saved : null;
  } catch {
    return null;
  }
}

export async function forgetPendingOrder() {
  await AsyncStorage.removeItem(PENDING_KEY).catch(() => {});
}

const NOT_YET = "Paystack hasn't confirmed it yet. If you've paid, wait a moment and check again.";

export function useOrderCheckout() {
  const [state, setState] = useState<OrderState>({ phase: 'idle' });
  const current = useRef<OrderState>(state);
  // Set when the student leaves for Paystack's page, so coming back triggers a check.
  const away = useRef(false);
  // One idempotency key per thing being bought: the same choice, tapped twice, is the same order.
  const keys = useRef(new Map<string, string>());

  const put = useCallback((next: OrderState) => {
    current.current = next;
    setState(next);
  }, []);

  const check = useCallback(async () => {
    const now = current.current;
    if (now.phase !== 'waiting' || now.checking) return;
    put({ ...now, checking: true, note: undefined });
    try {
      const result = await checkOrder(now.reference);
      if (result.state === 'success') {
        await forgetPendingOrder();
        haptic.success();
        put({ phase: 'done', draft: now.draft, reference: now.reference, result });
        return;
      }
      if (result.state === 'failed' || result.state === 'abandoned') {
        await forgetPendingOrder();
        put({
          phase: 'failed',
          draft: now.draft,
          message: result.state === 'abandoned' ? 'The payment was not completed. Nothing was charged.' : `The payment didn't go through${result.message ? `: ${result.message}` : ''}.`,
        });
        return;
      }
      put({ ...now, checking: false, note: result.message ?? NOT_YET });
    } catch (error) {
      put({ ...now, checking: false, note: toSocialError(error).message });
    }
  }, [put]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (next) => {
      if (next !== 'active') {
        if (current.current.phase === 'waiting') away.current = true;
        return;
      }
      if (away.current && current.current.phase === 'waiting') {
        away.current = false;
        void check();
      }
    });
    return () => subscription.remove();
  }, [check]);

  const open = useCallback(
    async (reference: string, url: string) => {
      away.current = false;
      const opened = await openCheckout({ reference, url, amountKobo: 0 });
      const now = current.current;
      if (now.phase === 'waiting' && now.reference === reference && !!now.unopened !== !opened) put({ ...now, unopened: !opened });
      if (!opened) return;
      // iOS waits here until the page is closed; Android returns at once and AppState reports the return.
      if (!away.current && current.current.phase === 'waiting' && AppState.currentState === 'active') {
        await new Promise((resolve) => setTimeout(resolve, 400));
        if (!away.current) void check();
      }
    },
    [check, put],
  );

  const pay = useCallback(
    async (draft: OrderDraft) => {
      const id = JSON.stringify([draft.productKey, draft.kind, draft.quantity ?? 1, draft.config ?? null]);
      let key = keys.current.get(id);
      if (!key) {
        key = newIdempotencyKey();
        keys.current.set(id, key);
      }
      put({ phase: 'starting', draft });
      try {
        const order = await startOrder({ productKey: draft.productKey, kind: draft.kind, quantity: draft.quantity, config: draft.config, idempotencyKey: key });
        if (!order.ok) {
          // A failed or reversed order can't be paid again: the next tap opens a new one.
          if (order.reason === 'start_over') keys.current.delete(id);
          haptic.error();
          put({ phase: 'refused', draft, reason: order.reason, message: order.message, maxQuantity: order.maxQuantity });
          return;
        }
        await AsyncStorage.setItem(PENDING_KEY, JSON.stringify({ reference: order.reference, productKey: draft.productKey, kind: draft.kind, title: draft.title, at: Date.now() } satisfies PendingOrder)).catch(() => {});
        const waiting: OrderState = { phase: 'waiting', draft, reference: order.reference, url: order.url, totalKobo: order.totalKobo || null, checking: false };
        put(waiting);
        if (order.url && order.status !== 'paid' && order.status !== 'fulfilled') await open(order.reference, order.url);
        else void check();
      } catch (error) {
        const problem = toSocialError(error);
        put({ phase: 'failed', draft, message: problem.message, signedOut: problem.kind === 'signed_out' });
      }
    },
    [check, open, put],
  );

  /** Picks up an order started earlier on this phone, to check it. */
  const resume = useCallback(
    (pending: PendingOrder) => {
      put({ phase: 'waiting', draft: { productKey: pending.productKey, title: pending.title, kind: pending.kind }, reference: pending.reference, url: null, totalKobo: null, checking: false });
      void check();
    },
    [check, put],
  );

  const reopen = useCallback(() => {
    const now = current.current;
    if (now.phase === 'waiting' && now.url) void open(now.reference, now.url);
  }, [open]);

  const reset = useCallback(() => {
    away.current = false;
    put({ phase: 'idle' });
  }, [put]);

  return { state, pay, check, resume, reopen, reset };
}
