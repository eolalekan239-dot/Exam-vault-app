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
import { pendingOrder, useOrderCheckout, type PendingOrder } from '@/hooks/use-order-checkout';
import { preparePack } from '@/services/applicant/bank';
import { loadCatalogue, myReservedCodes, nameOf, type Catalogue } from '@/services/applicant/orders';
import { refreshPacks, useApplicantAccess, type Pack } from '@/services/applicant/packs';
import { ENTITLEMENT_LABEL, useEntitlements, type EntitlementKey } from '@/services/entitlements';
import { BULK_KEYS, eachPrice, myCodes, myPayments, naira, pricePer, productOf, PRODUCTS, type Payment, type ProductKey } from '@/services/payments';
import { toSocialError } from '@/services/social/client';
import { useSocial } from '@/store/social-store';
import { createStyles, useTokens } from '@/theme';
import { moduleAccent, space } from '@/theme/tokens';
import { StatusPill, type Tone } from '@/ui/badges';
import { Button } from '@/ui/button';
import { Card } from '@/ui/card';
import { SkeletonList } from '@/ui/skeleton';
import { StatusBanner } from '@/ui/status-banner';
import { STORE_BUILD, STORE_BUILD_NOTE } from '@/utils/storeBuild';

const ACCENT = moduleAccent.admission;
const KEYS: EntitlementKey[] = ['applicant_all_access', 'aloc_full_access', 'mistake_de_bundle'];

const STATUS: Record<string, { label: string; tone: Tone }> = {
  success: { label: 'Paid', tone: 'success' },
  pending: { label: 'Not finished', tone: 'warning' },
  abandoned: { label: 'Not finished', tone: 'neutral' },
  failed: { label: 'Failed', tone: 'danger' },
  reversed: { label: 'Reversed', tone: 'danger' },
  refunded: { label: 'Refunded', tone: 'neutral' },
  init_failed: { label: "Didn't start", tone: 'neutral' },
  amount_mismatch: { label: 'Check with support', tone: 'danger' },
  paid_unknown_product: { label: 'Check with support', tone: 'danger' },
  pass_unknown_product: { label: 'Check with support', tone: 'danger' },
};

const day = (ms: number) => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

/**
 * Packages & access codes: the student's question packages and older passes, buying a package,
 * redeeming a code, codes for tutorial centres, verified badges and their Paystack payments. A store
 * build shows only what the account already has.
 */
export default function BillingScreen() {
  return (
    <Screen header={<StackHeader title={STORE_BUILD ? 'My packages' : 'Packages & access codes'} subtitle="Applicant packages" />}>
      <SocialGate
        needProfile={false}
        intro={STORE_BUILD ? 'Sign in to see the packages on your account.' : 'Sign in to buy a package, redeem a code, or see the codes you bought. Packages stay on your account on any phone.'}>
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
  const access = useApplicantAccess();
  const products = useProducts();
  const checkout = useCheckout();
  const orders = useOrderCheckout();
  const [catalogue, setCatalogue] = useState<Catalogue | null>(null);
  const [payments, setPayments] = useState<Payment[] | null>(null);
  const [unusedCodes, setUnusedCodes] = useState<number | null>(null);
  const [keptForYou, setKeptForYou] = useState(0);
  const [pending, setPending] = useState<PendingPayment | null>(null);
  const [pendingNew, setPendingNew] = useState<PendingOrder | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [redeemed, setRedeemed] = useState<string | null>(null);
  // Payments older than a week can't be checked again: measured from when the screen opened.
  const [openedAt] = useState(() => Date.now());

  const load = useCallback(async () => {
    if (!userId || STORE_BUILD) return;
    setProblem(null);
    try {
      const [list, codes, kept] = await Promise.all([myPayments(userId), myCodes(userId), myReservedCodes()]);
      setPayments(list);
      setUnusedCodes(codes.filter((c) => c.status === 'unused').length);
      setKeptForYou(kept.length);
    } catch (error) {
      setPayments([]);
      setProblem(toSocialError(error).message);
    }
  }, [userId]);

  useFocusEffect(
    useCallback(() => {
      void load();
      void refreshPacks();
      loadCatalogue().then(setCatalogue);
      if (STORE_BUILD) return;
      pendingPayment().then(setPending);
      pendingOrder().then(setPendingNew);
    }, [load]),
  );

  // A payment checked here: refresh the lists once it settles.
  const settled = checkout.state.phase === 'done' || checkout.state.phase === 'failed' || orders.state.phase === 'done' || orders.state.phase === 'failed';
  const { refresh } = passes;
  useEffect(() => {
    if (!settled) return;
    void refresh();
    const timer = setTimeout(() => {
      void load();
      pendingPayment().then(setPending);
      pendingOrder().then(setPendingNew);
    }, 0);
    return () => clearTimeout(timer);
  }, [settled, load, refresh]);

  const packagesOnSale = !!catalogue?.live && catalogue.products.some((p) => p.type === 'package' && p.onSale);
  const legacyHeld = KEYS.some((key) => passes.has(key));
  const packs = access.packs;
  const state = checkout.state;
  const order = orders.state;

  const titleOf = (key: string | null) => {
    if (!key) return 'Payment';
    const found = catalogue?.products.find((p) => p.key === key);
    if (found) return found.title;
    return PRODUCTS.some((p) => p.key === key) ? productOf(key as ProductKey, products).title : 'Payment';
  };
  const checkPayment = (payment: Payment) => {
    const known = catalogue?.products.find((p) => p.key === payment.productKey);
    if (known) {
      orders.resume({ reference: payment.reference, productKey: known.key, title: known.title, kind: known.type === 'verification' ? 'verification' : payment.quantity > 1 ? 'codes' : 'pack', at: payment.createdAt });
      return;
    }
    checkout.resume(payment.reference, productOf((payment.productKey ?? 'applicant_all_access') as ProductKey, products));
  };

  return (
    <>
      {passes.offline ? <StatusBanner tone="warning" label="You're offline" detail="These are the packages and passes this phone last confirmed." /> : null}
      {STORE_BUILD ? <StatusBanner tone="info" label={STORE_BUILD_NOTE} /> : null}

      <Reveal>
        <SectionHeader title="Your packages" action="Refresh" onAction={() => void Promise.all([passes.refresh(), refreshPacks()])} />
      </Reveal>
      {access.loading && !packs.length ? <SkeletonList count={1} /> : null}
      {!access.loading && !packs.length ? (
        <AppText variant="small" color={color.textMuted}>
          No question packages yet.
        </AppText>
      ) : null}
      {packs.map((pack) => (
        <PackCard key={pack.id} pack={pack} catalogue={catalogue} />
      ))}

      {legacyHeld || !packagesOnSale ? (
        <>
          <Reveal index={1}>
            <SectionHeader title="Older passes" />
          </Reveal>
          {passes.loading && !passes.held.length ? <SkeletonList count={2} /> : null}
          {KEYS.filter((key) => passes.has(key) || (!packagesOnSale && !STORE_BUILD)).map((key) => {
            const own = passes.endsAt(key);
            const active = passes.has(key);
            const included = active && own === undefined;
            return (
              <Card key={key} style={styles.card}>
                <View style={styles.head}>
                  <AppText variant="bodyStrong" style={styles.flex}>
                    {ENTITLEMENT_LABEL[key]}
                  </AppText>
                  <StatusPill label={!active ? 'Not active' : included ? 'In your Complete Pass' : own ? `Until ${day(own)}` : 'Active'} tone={active ? 'success' : 'neutral'} />
                </View>
                <AppText variant="small" color={color.textMuted}>
                  {INCLUDES[key].join(' · ')}
                </AppText>
              </Card>
            );
          })}
          {!packagesOnSale && !STORE_BUILD ? (
            <View style={styles.actions}>
              <Button label="Buy or renew a pass" icon="lockOpen" onPress={() => openUnlock('pass')} />
            </View>
          ) : null}
        </>
      ) : null}

      {STORE_BUILD ? null : (
        <>
          {keptForYou ? (
            <StatusBanner
              tone="success"
              label={keptForYou === 1 ? 'A package code was kept for you' : `${keptForYou} package codes were kept for you`}
              detail="Tap to redeem it and choose your subjects"
              onPress={() => router.push('/billing/codes')}
            />
          ) : null}
          {pending && state.phase === 'idle' ? (
            <StatusBanner tone="info" label="A payment you started hasn't been confirmed" detail="Tap to check it with Paystack" onPress={() => checkout.resume(pending.reference, productOf(pending.productKey as ProductKey, products))} />
          ) : null}
          {pendingNew && order.phase === 'idle' ? (
            <StatusBanner tone="info" label={`Your ${pendingNew.title} payment hasn't been confirmed`} detail="Tap to check it with Paystack" onPress={() => orders.resume(pendingNew)} />
          ) : null}
          {state.phase === 'waiting' ? (
            <StatusBanner tone="info" label={state.checking ? 'Checking with Paystack…' : (state.note ?? 'Checking with Paystack…')} detail={state.checking ? undefined : 'Tap to check again'} onPress={state.checking ? undefined : () => void checkout.check()} />
          ) : null}
          {order.phase === 'waiting' ? (
            <StatusBanner tone="info" label={order.checking ? 'Checking with Paystack…' : (order.note ?? 'Checking with Paystack…')} detail={order.checking ? undefined : 'Tap to check again'} onPress={order.checking ? undefined : () => void orders.check()} />
          ) : null}
          {state.phase === 'done' ? <StatusBanner tone="success" label={state.product.quantity > 1 ? `Your ${state.quantity} codes are ready` : `${state.product.title} is on your account`} /> : null}
          {order.phase === 'done' ? (
            <StatusBanner
              tone="success"
              label={order.result.kind === 'codes' ? `Your ${order.result.codes ?? ''} codes are ready` : order.result.kind === 'verification' ? 'Paid: your verification request is in' : `${order.draft.title} is on your account`}
            />
          ) : null}
          {state.phase === 'failed' ? <StatusBanner tone="danger" label={state.message} /> : null}
          {order.phase === 'failed' ? <StatusBanner tone="danger" label={order.message} /> : null}

          {packagesOnSale && catalogue ? (
            <>
              <Reveal index={2}>
                <SectionHeader title="Buy a package" />
              </Reveal>
              {catalogue.products
                .filter((p) => p.type === 'package' && p.onSale && p.exams.some((e) => catalogue.exams.find((r) => r.exam === e)?.available))
                .map((p) => (
                  <ListRow
                    key={p.key}
                    icon={p.features.includes('cbt') ? 'star' : 'book'}
                    accent={ACCENT}
                    title={p.title}
                    subtitle={`${p.priceKobo ? naira(p.priceKobo) : 'Not on sale yet'} · ${p.features.includes('cbt') ? `every exam, ${p.maxYears} years a subject, CBT and the UTME mock` : `${p.maxYears} years a subject, full solutions`}`}
                    onPress={() => router.push({ pathname: '/billing/package', params: { product: p.key } })}
                  />
                ))}
              {catalogue.exams.some((e) => !e.available) ? (
                <AppText variant="caption" color={color.textMuted}>
                  Not available yet: {catalogue.exams.filter((e) => !e.available).map((e) => e.title).join(', ')}. Their past papers haven’t been verified.
                </AppText>
              ) : null}
            </>
          ) : null}

          <Reveal index={3}>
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

          <Reveal index={4}>
            <SectionHeader title="Tutorial centres & study groups" />
          </Reveal>
          <Card style={styles.card}>
            <AppText variant="bodyStrong">Buy codes for your students</AppText>
            <AppText variant="small" color={color.textMuted}>
              {packagesOnSale && catalogue ? bulkLine(catalogue) : legacyBulkLine(products)}
            </AppText>
            <View style={styles.actions}>
              <Button label="Buy codes" icon="ticket" compact onPress={() => openUnlock('bulk')} />
            </View>
          </Card>
          <ListRow
            icon="ticket"
            accent={ACCENT}
            title="My purchased codes"
            subtitle={unusedCodes ? `${unusedCodes} unused · copy, send on WhatsApp or keep for a student` : 'Copy, send on WhatsApp or keep for a student'}
            onPress={() => router.push('/billing/codes')}
          />

          <Reveal index={5}>
            <SectionHeader title="Verified accounts" />
          </Reveal>
          {(['user', 'institution'] as const).map((tier) => {
            const p = catalogue?.products.find((x) => x.key === (tier === 'user' ? 'verified_user' : 'verified_institution'));
            return (
              <ListRow
                key={tier}
                icon="verified"
                accent={ACCENT}
                title={tier === 'user' ? 'Verified User' : 'Verified Institution'}
                subtitle={`${p?.priceKobo ? pricePer(p.priceKobo, p.validityDays) : 'Not on sale yet'} · ${tier === 'user' ? 'SchoolVault confirms it’s you' : 'for schools, departments and tutorial centres'}`}
                onPress={() => router.push({ pathname: '/billing/verify', params: { tier } })}
              />
            );
          })}

          <Reveal index={6}>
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
            const canCheck = payment.status === 'pending' && openedAt - payment.createdAt < 7 * 24 * 3600 * 1000;
            return (
              <Card key={payment.reference} style={styles.card}>
                <View style={styles.head}>
                  <AppText variant="bodyStrong" style={styles.flex}>
                    {titleOf(payment.productKey)}
                    {payment.quantity > 1 ? ` × ${payment.quantity}` : ''}
                  </AppText>
                  <StatusPill label={status.label} tone={status.tone} />
                </View>
                <AppText variant="caption" color={color.textMuted}>
                  {naira(payment.amountKobo)} · {day(payment.createdAt)} · {payment.reference}
                </AppText>
                {canCheck ? <Button label="Check this payment" icon="refresh" variant="secondary" compact onPress={() => checkPayment(payment)} /> : null}
              </Card>
            );
          })}
          <AppText variant="caption" color={color.textMuted}>
            Payments go through Paystack. SchoolVault never sees your card details.
          </AppText>
        </>
      )}
    </>
  );
}

function bulkLine(catalogue: Catalogue) {
  const complete = catalogue.products.find((p) => p.key === 'applicant_complete');
  const tiers = catalogue.tiers.filter((t) => t.discountKobo > 0);
  const base = complete?.priceKobo;
  const offs = tiers.map((t) => `${t.minQuantity}+ codes: ${naira(t.discountKobo)} off each${base ? ` (${naira(base - t.discountKobo)})` : ''}`).join(' · ');
  return `Package codes for each student: they choose their own exams, subjects and years when they redeem, and it lasts a year from then. ${offs ? `${offs}.` : ''}`;
}

function legacyBulkLine(products: ReturnType<typeof useProducts>) {
  const list = BULK_KEYS.map((key) => productOf(key, products)).map((p) => `${p.quantity} codes at ${eachPrice(p)} each`);
  return `${list.join(', ')}. Each gives one student the Complete Applicant Pass for a year.`;
}

/** One question package: what it covers, until when, and how many of its papers are ready. */
function PackCard({ pack, catalogue }: { pack: Pack; catalogue: Catalogue | null }) {
  const { color } = useTokens();
  const styles = useStyles();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const ready = pack.papers.filter((p) => p.state === 'ready').length;
  const total = pack.papers.filter((p) => p.state !== 'withdrawn').length;
  const withdrawn = pack.papers.filter((p) => p.state === 'withdrawn').length;
  const examTitle = (exam: string) => catalogue?.exams.find((e) => e.exam === exam)?.title ?? exam;

  const prepare = async () => {
    setBusy(true);
    setNote(null);
    try {
      const progress = await preparePack(pack.id);
      await refreshPacks();
      setNote(`${progress.ready} of ${progress.total} papers are ready.`);
    } catch (error) {
      setNote(toSocialError(error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card style={styles.card}>
      <View style={styles.head}>
        <AppText variant="bodyStrong" style={styles.flex}>
          {pack.title}
        </AppText>
        <StatusPill label={pack.active ? (pack.expiresAt ? `Until ${day(pack.expiresAt)}` : 'Active') : pack.status === 'refunded' ? 'Refunded' : 'Ended'} tone={pack.active ? 'success' : 'neutral'} />
      </View>
      {pack.exams.map((e) => (
        <AppText key={e.exam} variant="small" color={color.textMuted}>
          {examTitle(e.exam)}: {e.subjects.map((s) => `${catalogue ? nameOf(catalogue, s.subject) : s.subject} (${[...s.years].sort((a, b) => b - a).join(', ')})`).join(' · ')}
        </AppText>
      ))}
      {pack.active && total ? (
        <AppText variant="caption" color={color.textMuted}>
          {ready} of {total} papers ready{withdrawn ? ` · ${withdrawn} withdrawn (not available from the source)` : ''}
        </AppText>
      ) : null}
      {note ? <StatusBanner tone="info" label={note} /> : null}
      {pack.active && ready < total ? <Button label={busy ? 'Getting papers ready…' : 'Get my papers ready'} icon="refresh" variant="secondary" compact loading={busy} disabled={busy} onPress={() => void prepare()} /> : null}
    </Card>
  );
}

const useStyles = createStyles(() => ({
  card: { gap: space.sm },
  head: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  flex: { flex: 1 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
}));
