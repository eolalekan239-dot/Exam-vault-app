/**
 * A Paystack payment or order the student left the app to pay, kept on the phone until it is
 * confirmed so coming back can check it. The checkout hooks (hooks/use-checkout.ts and
 * hooks/use-order-checkout.ts) write and read these; sign-out clears them without loading the
 * hooks. Paystack's confirmation still reaches the server and fulfils the purchase either way.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

/** A pass bought through `useCheckout`. */
export const PENDING_PAYMENT_KEY = 'sv-pending-payment:v1';
/** A package, codes or verification bought through `useOrderCheckout`. */
export const PENDING_ORDER_KEY = 'sv-pending-order:v1';

/** Forgets both, for sign-out: what one account left unconfirmed isn't checked for the next. */
export async function forgetPendingCheckouts(): Promise<void> {
  await Promise.all([PENDING_PAYMENT_KEY, PENDING_ORDER_KEY].map((key) => AsyncStorage.removeItem(key).catch(() => {})));
}
