/**
 * Paying for a pass or a bundle of codes with Paystack: starts the payment, opens Paystack's page,
 * and checks the payment when the student comes back to the app (or taps "I've paid, check now").
 * The pass itself is added on the server once Paystack confirms the payment.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { openCheckout, startCheckout, verifyPayment, type Product } from '@/services/payments';
import { PENDING_PAYMENT_KEY } from '@/services/pendingCheckout';
import { toSocialError } from '@/services/social/client';
import { haptic } from '@/utils/haptics';

const PENDING_KEY = PENDING_PAYMENT_KEY;

export type PendingPayment = { reference: string; productKey: string; at: number };

export type CheckoutState =
  | { phase: 'idle' }
  | { phase: 'starting'; product: Product }
  | { phase: 'waiting'; product: Product; reference: string; url: string; checking: boolean; note?: string; unopened?: boolean }
  | { phase: 'done'; product: Product; quantity: number }
  | { phase: 'failed'; product: Product; message: string; signedOut?: boolean };

/** A payment started on this phone that hasn't been confirmed yet (the app may have closed meanwhile). */
export async function pendingPayment(): Promise<PendingPayment | null> {
  try {
    const saved = JSON.parse((await AsyncStorage.getItem(PENDING_KEY)) ?? 'null') as PendingPayment | null;
    // Paystack's page expires; after a day the payment history is the place to look.
    return saved && typeof saved.reference === 'string' && Date.now() - saved.at < 24 * 3600 * 1000 ? saved : null;
  } catch {
    return null;
  }
}

export async function forgetPendingPayment() {
  await AsyncStorage.removeItem(PENDING_KEY).catch(() => {});
}

const NOT_YET = "Paystack hasn't confirmed it yet. If you've paid, wait a moment and check again.";

export function useCheckout() {
  const [state, setState] = useState<CheckoutState>({ phase: 'idle' });
  // Set when the student leaves for Paystack's page, so coming back triggers a check.
  const away = useRef(false);
  const current = useRef<CheckoutState>(state);
  useEffect(() => {
    current.current = state;
  }, [state]);

  const check = useCallback(async () => {
    const now = current.current;
    if (now.phase !== 'waiting' || now.checking) return;
    setState({ ...now, checking: true, note: undefined });
    try {
      const result = await verifyPayment(now.reference);
      if (result.state === 'success') {
        await forgetPendingPayment();
        haptic.success();
        setState({ phase: 'done', product: now.product, quantity: result.quantity ?? now.product.quantity });
        return;
      }
      if (result.state === 'failed' || result.state === 'abandoned') {
        await forgetPendingPayment();
        setState({
          phase: 'failed',
          product: now.product,
          message: result.state === 'abandoned' ? 'The payment was not completed. Nothing was charged.' : `The payment didn't go through${result.message ? `: ${result.message}` : ''}. Nothing was charged.`,
        });
        return;
      }
      setState({ ...now, checking: false, note: result.message ?? NOT_YET });
    } catch (error) {
      setState({ ...now, checking: false, note: toSocialError(error).message });
    }
  }, []);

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
    async (reference: string, url: string, product: Product) => {
      away.current = false;
      const opened = await openCheckout({ reference, url, amountKobo: product.priceKobo });
      const now = current.current;
      if (now.phase === 'waiting' && now.reference === reference && !!now.unopened !== !opened) {
        const next: CheckoutState = { ...now, unopened: !opened };
        current.current = next;
        setState(next);
      }
      if (!opened) return;
      // iOS waits here until the page is closed; Android returns at once and AppState reports the return.
      if (!away.current && current.current.phase === 'waiting' && AppState.currentState === 'active') {
        await new Promise((resolve) => setTimeout(resolve, 400));
        if (!away.current) void check();
      }
    },
    [check],
  );

  const buy = useCallback(
    async (product: Product) => {
      setState({ phase: 'starting', product });
      try {
        const checkout = await startCheckout(product);
        await AsyncStorage.setItem(PENDING_KEY, JSON.stringify({ reference: checkout.reference, productKey: product.key, at: Date.now() } satisfies PendingPayment)).catch(() => {});
        const waiting: CheckoutState = { phase: 'waiting', product, reference: checkout.reference, url: checkout.url, checking: false };
        current.current = waiting;
        setState(waiting);
        await open(checkout.reference, checkout.url, product);
      } catch (error) {
        const problem = toSocialError(error);
        setState({ phase: 'failed', product, message: problem.message, signedOut: problem.kind === 'signed_out' });
      }
    },
    [open],
  );

  /** Picks up a payment started earlier on this phone, to check it. */
  const resume = useCallback((reference: string, product: Product) => {
    const waiting: CheckoutState = { phase: 'waiting', product, reference, url: '', checking: false };
    current.current = waiting;
    setState(waiting);
    void check();
  }, [check]);

  const reopen = useCallback(() => {
    const now = current.current;
    if (now.phase === 'waiting' && now.url) void open(now.reference, now.url, now.product);
  }, [open]);

  const reset = useCallback(() => {
    away.current = false;
    setState({ phase: 'idle' });
  }, []);

  /** The pass arrived some other way (Paystack's webhook, seen through the live pass list). */
  const confirm = useCallback(() => {
    const now = current.current;
    if (now.phase !== 'waiting') return;
    void forgetPendingPayment();
    haptic.success();
    setState({ phase: 'done', product: now.product, quantity: now.product.quantity });
  }, []);

  return { state, buy, check, resume, reopen, reset, confirm };
}
