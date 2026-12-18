import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';

import { Reveal } from '@/components/motion';
import { Screen, StackHeader } from '@/components/screen';
import { SocialGate } from '@/components/social';
import { AppText } from '@/components/text';
import { ListRow, SectionHeader } from '@/components/ui';
import { INCLUDES, openUnlock, RedeemForm, useProducts } from '@/components/unlock-feature-modal';
import { pendingPayment, useCheckout, type PendingPayment } from '@/hooks/use-checkout';
import { ENTITLEMENT_LABEL, useEntitlements, type EntitlementKey } from '@/services/entitlements';
import { myCodes, myPayments, naira, productOf, type Payment, type ProductKey } from '@/services/payments';
import { toSocialError } from '@/services/social/client';
import { useSocial } from '@/store/social-store';
import { createStyles, useTokens } from '@/theme';
import { moduleAccent, space } from '@/theme/tokens';
import { StatusPill, type Tone } from '@/ui/badges';
import { Button } from '@/ui/button';
import { Card } from '@/ui/card';
import { SkeletonList } from '@/ui/skeleton';
import { StatusBanner } from '@/ui/status-banner';

const ACCENT = moduleAccent.admission;
const KEYS: EntitlementKey[] = ['applicant_all_access', 'aloc_full_access', 'mistake_de_bundle'];

const STATUS: Record<string, { label: string; tone: Tone }> = {
  success: { label: 'Paid', tone: 'success' },
  pending: { label: 'Not finished', tone: 'warning' },
  abandoned: { label: 'Not finished', tone: 'neutral' },
  failed: { label: 'Failed', tone: 'danger' },
  reversed: { label: 'Reversed', tone: 'danger' },
  init_failed: { label: "Didn't start", tone: 'neutral' },
  amount_mismatch: { label: 'Check with support', tone: 'danger' },
  paid_unknown_product: { label: 'Check with support', tone: 'danger' },
};

const day = (ms: number) => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

/**
 * Passes & access codes: the student's Applicant passes, buying or renewing one, redeeming a code,
 * bulk codes for tutorial centres, and their Paystack payments.
 */
export default function BillingScreen() {
  return (
    <Screen header={<StackHeader title="Passes & access codes" subtitle="Applicant passes" />}>
      <SocialGate needProfile={false} intro="Sign in to buy a pass, redeem a code, or see the codes you bought. Passes stay on your account on any phone.">
        <Billing />
      </SocialGate>
    </Screen>
  );
}

function Billing() {
  const { color } = useTokens();
  const styles = useStyles();
  const { userId } = useSocial();
  const passes = useEntitlements();
  const products = useProducts();
  const checkout = useCheckout();
  const [payments, setPayments] = useState<Payment[] | null>(null);
  const [unusedCodes, setUnusedCodes] = useState<number | null>(null);
  const [pending, setPending] = useState<PendingPayment | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [redeemed, setRedeemed] = useState<string | null>(null);
  // Payments older than a week can't be checked again: measured from when the screen opened.
  const [openedAt] = useState(() => Date.now());

  const load = useCallback(async () => {
    if (!userId) return;
    setProblem(null);
    try {
      const [list, codes] = await Promise.all([myPayments(userId), myCodes(userId)]);
      setPayments(list);
      setUnusedCodes(codes.filter((c) => c.status === 'unused').length);
    } catch (error) {
      setPayments([]);
      setProblem(toSocialError(error).message);
    }
  }, [userId]);

  useFocusEffect(
    useCallback(() => {
      void load();
      pendingPayment().then(setPending);
    }, [load]),
  );

  // A payment checked here: refresh the lists once it settles.
  const settled = checkout.state.phase === 'done' || checkout.state.phase === 'failed';
  const { refresh } = passes;
  useEffect(() => {
    if (!settled) return;
    void refresh();
    const timer = setTimeout(() => {
      void load();
      pendingPayment().then(setPending);
    }, 0);
    return () => clearTimeout(timer);
  }, [settled, load, refresh]);

  const check = (reference: string, key: ProductKey | null) => checkout.resume(reference, productOf(key ?? 'applicant_all_access', products));
  const state = checkout.state;

  return (
    <>
      {passes.offline ? <StatusBanner tone="warning" label="You're offline" detail="These are the passes this phone last confirmed." /> : null}

      <Reveal>
        <SectionHeader title="Your passes" action="Refresh" onAction={() => void passes.refresh()} />
      </Reveal>
      {passes.loading && !passes.held.length ? <SkeletonList count={2} /> : null}
      {KEYS.map((key) => {
        const own = passes.endsAt(key);
        const active = passes.has(key);
        const included = active && own === undefined;
        return (
          <Card key={key} style={styles.card}>
            <View style={styles.head}>
              <AppText variant="bodyStrong" style={styles.flex}>
                {ENTITLEMENT_LABEL[key]}
              </AppText>
              <StatusPill
                label={!active ? 'Not active' : included ? 'In your Complete Pass' : own ? `Until ${day(own)}` : 'Active'}
                tone={active ? 'success' : 'neutral'}
              />
            </View>
            <AppText variant="small" color={color.textMuted}>
              {INCLUDES[key].join(' · ')}
            </AppText>
          </Card>
        );
      })}
      <View style={styles.actions}>
        <Button label="Buy or renew a pass" icon="lockOpen" onPress={() => openUnlock('pass')} />
      </View>

      {pending && state.phase === 'idle' ? (
        <StatusBanner
          tone="info"
          label="A payment you started hasn't been confirmed"
          detail="Tap to check it with Paystack"
          onPress={() => check(pending.reference, pending.productKey as ProductKey)}
        />
      ) : null}
      {state.phase === 'waiting' ? (
        <StatusBanner tone="info" label={state.checking ? 'Checking with Paystack…' : (state.note ?? 'Checking with Paystack…')} detail={state.checking ? undefined : 'Tap to check again'} onPress={state.checking ? undefined : () => void checkout.check()} />
      ) : null}
      {state.phase === 'done' ? (
        <StatusBanner tone="success" label={state.product.quantity > 1 ? `Your ${state.quantity} codes are ready` : `${state.product.title} is on your account`} />
      ) : null}
      {state.phase === 'failed' ? <StatusBanner tone="danger" label={state.message} /> : null}

      <Reveal index={1}>
        <SectionHeader title="Redeem a code" />
      </Reveal>
      <Card style={styles.card}>
        <RedeemForm
          onRedeemed={(result) => {
            setRedeemed(`${ENTITLEMENT_LABEL[result.entitlement as EntitlementKey] ?? 'Your pass'} is on${result.expiresAt ? ` until ${day(result.expiresAt)}` : ''}.`);
            void passes.refresh();
          }}
        />
        {redeemed ? <StatusBanner tone="success" label={redeemed} /> : null}
      </Card>

      <Reveal index={2}>
        <SectionHeader title="Tutorial centres & study groups" />
      </Reveal>
      <Card style={styles.card}>
        <AppText variant="bodyStrong">Buy bulk codes</AppText>
        <AppText variant="small" color={color.textMuted}>
          5 codes at ₦2,200 each, 10 at ₦2,000, 25 at ₦1,800 or 50 at ₦1,600. Each gives one student the Complete Applicant Pass for a year.
        </AppText>
        <View style={styles.actions}>
          <Button label="Buy bulk codes" icon="ticket" compact onPress={() => openUnlock('bulk')} />
        </View>
      </Card>
      <ListRow
        icon="ticket"
        accent={ACCENT}
        title="My purchased codes"
        subtitle={unusedCodes === null ? 'Copy or send each code on WhatsApp' : unusedCodes ? `${unusedCodes} unused · copy or send on WhatsApp` : 'Copy or send each code on WhatsApp'}
        onPress={() => router.push('/billing/codes')}
      />

      <Reveal index={3}>
        <SectionHeader title="Payments" />
      </Reveal>
      {payments === null ? <SkeletonList count={2} /> : null}
      {problem ? <StatusBanner tone="warning" label={problem} /> : null}
      {payments && !payments.length && !problem ? (
        <AppText variant="small" color={color.textMuted}>
          No payments yet.
        </AppText>
      ) : null}
      {payments?.map((payment) => {
        const status = STATUS[payment.status] ?? { label: payment.status || 'Unknown', tone: 'neutral' as Tone };
        const product = payment.productKey ? productOf(payment.productKey as ProductKey, products) : null;
        const canCheck = payment.status === 'pending' && openedAt - payment.createdAt < 7 * 24 * 3600 * 1000;
        return (
          <Card key={payment.reference} style={styles.card}>
            <View style={styles.head}>
              <AppText variant="bodyStrong" style={styles.flex}>
                {product?.title ?? 'Payment'}
              </AppText>
              <StatusPill label={status.label} tone={status.tone} />
            </View>
            <AppText variant="caption" color={color.textMuted}>
              {naira(payment.amountKobo)} · {day(payment.createdAt)} · {payment.reference}
            </AppText>
            {canCheck ? <Button label="Check this payment" icon="refresh" variant="secondary" compact onPress={() => check(payment.reference, payment.productKey as ProductKey)} /> : null}
          </Card>
        );
      })}
      <AppText variant="caption" color={color.textMuted}>
        Payments go through Paystack. SchoolVault never sees your card details.
      </AppText>
    </>
  );
}

const useStyles = createStyles(() => ({
  card: { gap: space.sm },
  head: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  flex: { flex: 1 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
}));
