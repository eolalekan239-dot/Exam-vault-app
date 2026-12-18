/**
 * UnlockFeatureModal: the sheet a locked Applicant feature opens. It offers the passes that unlock
 * it (paid with Paystack), redeeming an SV-XXXX-XXXX access code, and bulk codes for tutorial
 * centres. Open it from anywhere with `openUnlock('solutions')`; UnlockFeatureHost (in the root
 * layout) shows it.
 */
import { router } from 'expo-router';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { View } from 'react-native';

import { Icon } from '@/components/icon';
import { AppText } from '@/components/text';
import { TextField } from '@/components/ui';
import { useCheckout } from '@/hooks/use-checkout';
import { ENTITLEMENT_LABEL, useEntitlements, type EntitlementKey } from '@/services/entitlements';
import { BULK_KEYS, cleanCode, eachPrice, loadProducts, naira, productOf, PRODUCTS, redeemCode, REDEEM_MESSAGE, type Product, type ProductKey } from '@/services/payments';
import { toSocialError } from '@/services/social/client';
import { useSocial } from '@/store/social-store';
import { createStyles, useTokens } from '@/theme';
import { moduleAccent, radius, space, tint } from '@/theme/tokens';
import { StatusPill } from '@/ui/badges';
import { BottomSheet } from '@/ui/bottom-sheet';
import { Button } from '@/ui/button';
import { ChipBar } from '@/ui/chip';
import { PressableScale } from '@/ui/pressable-scale';
import { StatusBanner } from '@/ui/status-banner';
import { haptic } from '@/utils/haptics';

const ACCENT = moduleAccent.admission;

export type UnlockFeature = 'solutions' | 'cbt' | 'offline' | 'mistakes' | 'points' | 'bulk' | 'pass';

const FEATURES: Record<UnlockFeature, { title: string; detail: string; needs: EntitlementKey; offer?: ProductKey[] }> = {
  solutions: {
    title: 'Unlock Full Solutions & Unlimited CBT',
    detail: 'Step-by-step solutions for every question, and as many drills and timed CBTs as you like.',
    needs: 'aloc_full_access',
  },
  cbt: {
    title: 'Unlimited CBT practice',
    detail: "You've used today's free 10-question drill. A pass gives you unlimited drills, timed CBT and full solutions.",
    needs: 'aloc_full_access',
  },
  offline: {
    title: 'Practise offline',
    detail: 'Save packs on this phone, locked to your account, and practise without data.',
    needs: 'aloc_full_access',
  },
  mistakes: {
    title: 'Weak-Topic Mistake Vault',
    detail: 'Every question you miss, sorted by subject and topic, with timed retakes until you master them.',
    needs: 'mistake_de_bundle',
  },
  points: {
    title: 'Direct Entry & Foundation Points',
    detail: 'Turn IJMB, JUPEB, NCE, ND/HND and A-Level grades into points, add UTME and Post-UTME, and compare courses.',
    needs: 'mistake_de_bundle',
  },
  pass: {
    title: 'Applicant passes',
    detail: 'Pick a pass. Each lasts a year from the day you pay, and buying again adds another year.',
    needs: 'applicant_all_access',
    offer: ['applicant_all_access', 'aloc_full_access', 'mistake_de_bundle'],
  },
  bulk: {
    title: 'Codes for your students',
    detail: 'Buy Complete Applicant Pass codes in bulk for a tutorial centre or study group.',
    needs: 'applicant_all_access',
  },
};

/** What each pass includes, in the order shown. */
export const INCLUDES: Record<EntitlementKey, string[]> = {
  applicant_all_access: [
    'Unlimited CBT and past questions: JAMB, WAEC, NECO, Post-UTME, IJMB, JUPEB, NCE, Pre-Degree',
    'Step-by-step worked solutions',
    'Offline packs, locked to your account',
    'Mistake Vault and timed retakes',
    'Direct Entry & Foundation Points Calculator',
  ],
  aloc_full_access: ['Full timed CBT, many subjects and years at once', 'Step-by-step worked solutions', 'Offline packs, locked to your account'],
  mistake_de_bundle: ['Weak-Topic Mistake Vault and timed retakes', 'Direct Entry & Foundation Points Calculator'],
};

/** The passes that unlock each pass's features, best value first. */
const OFFERS: Record<EntitlementKey, ProductKey[]> = {
  applicant_all_access: ['applicant_all_access'],
  aloc_full_access: ['applicant_all_access', 'aloc_full_access'],
  mistake_de_bundle: ['applicant_all_access', 'mistake_de_bundle'],
};

// ---------- opening it from anywhere ----------

type Request = { feature: UnlockFeature; onUnlocked?: () => void; id: number };
/** The last request stays while the sheet slides away, so its content doesn't vanish mid-close. */
type Sheet = { last: Request | null; open: boolean };
let sheet: Sheet = { last: null, open: false };
let requests = 0;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

/** Opens the unlock sheet for a feature. `onUnlocked` runs when the student closes it with the pass. */
export function openUnlock(feature: UnlockFeature, options: { onUnlocked?: () => void } = {}) {
  sheet = { last: { feature, onUnlocked: options.onUnlocked, id: ++requests }, open: true };
  haptic.tap();
  emit();
}

function closeUnlock() {
  if (!sheet.open) return;
  sheet = { ...sheet, open: false };
  emit();
}

function useSheet() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => sheet,
    () => sheet,
  );
}

/** Mounted once, in the root layout. */
export function UnlockFeatureHost() {
  const { last, open } = useSheet();
  if (!last) return null;
  return <UnlockFeatureModal key={last.id} visible={open} feature={last.feature} onUnlocked={last.onUnlocked} onClose={closeUnlock} />;
}

// ---------- the sheet ----------

type Tab = 'buy' | 'code' | 'bulk';

export function UnlockFeatureModal({ visible, feature, onClose, onUnlocked }: { visible: boolean; feature: UnlockFeature; onClose: () => void; onUnlocked?: () => void }) {
  const styles = useStyles();
  const { color } = useTokens();
  const info = FEATURES[feature];
  const { userId, configured } = useSocial();
  const passes = useEntitlements();
  const unlocked = passes.has(info.needs);
  const products = useProducts();
  const [tab, setTab] = useState<Tab>(feature === 'bulk' ? 'bulk' : 'buy');
  const offerKeys = info.offer ?? OFFERS[info.needs];
  const [choice, setChoice] = useState<ProductKey>(offerKeys[0]);
  const [bundle, setBundle] = useState<ProductKey>('applicant_bulk_10');
  const checkout = useCheckout();
  const [redeemed, setRedeemed] = useState<{ entitlement: string; expiresAt: number | null } | null>(null);
  const heldBefore = useRef(false);
  const state = checkout.state;

  // A pass bought here can also arrive through the live pass list (Paystack's webhook).
  const waitingFor = state.phase === 'waiting' && state.product.quantity === 1 ? state.product.entitlement : null;
  const arrived = waitingFor ? passes.has(waitingFor) : false;
  const { confirm } = checkout;
  useEffect(() => {
    if (arrived && !heldBefore.current) confirm();
  }, [arrived, confirm]);

  const close = () => {
    const done = state.phase === 'done' || !!redeemed;
    onClose();
    if (done && onUnlocked && (unlocked || state.phase === 'done' || redeemed)) setTimeout(onUnlocked, 300);
  };

  const pay = (product: Product) => {
    heldBefore.current = product.quantity === 1 && passes.has(product.entitlement);
    void checkout.buy(product);
  };

  const offer = offerKeys.map((key) => productOf(key, products));
  const bundles = BULK_KEYS.map((key) => productOf(key, products));
  const selected = tab === 'bulk' ? productOf(bundle, products) : productOf(choice, products);
  const busy = state.phase === 'starting' || state.phase === 'waiting';

  let body: React.ReactNode;
  let footer: React.ReactNode = null;
  if (!configured) {
    body = <StatusBanner tone="info" label="Passes aren't available in this version of SchoolVault yet." />;
  } else if (!userId) {
    body = (
      <View style={styles.center}>
        <Icon name="lock" size={28} color={color.textMuted} />
        <AppText variant="bodyStrong" style={styles.centerText}>
          Sign in to unlock
        </AppText>
        <AppText variant="small" color={color.textMuted} style={styles.centerText}>
          Passes and codes are added to your SchoolVault account, so they work on any phone you sign in on.
        </AppText>
      </View>
    );
    footer = (
      <Button
        label="Sign in"
        icon="login"
        onPress={() => {
          onClose();
          setTimeout(() => router.push({ pathname: '/social/account', params: { next: 'back' } }), 250);
        }}
      />
    );
  } else if (state.phase === 'done' || redeemed) {
    const quantity = state.phase === 'done' ? state.quantity : 1;
    const bulk = state.phase === 'done' && state.product.quantity > 1;
    const key = (state.phase === 'done' ? state.product.entitlement : redeemed?.entitlement) as EntitlementKey;
    const ends = passes.endsAt(key) ?? redeemed?.expiresAt ?? null;
    body = (
      <View style={styles.center} accessibilityLiveRegion="polite">
        <Icon name="checkCircle" size={36} color={color.success} />
        <AppText variant="heading" style={styles.centerText}>
          {bulk ? `Your ${quantity} codes are ready` : `${ENTITLEMENT_LABEL[key] ?? 'Your pass'} is on`}
        </AppText>
        <AppText variant="small" color={color.textMuted} style={styles.centerText}>
          {bulk
            ? 'Copy each one, or send it on WhatsApp, from My purchased codes. Each code works once.'
            : ends
              ? `It lasts until ${new Date(ends).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}.`
              : 'Enjoy unlimited practice.'}
        </AppText>
      </View>
    );
    footer = bulk ? (
      <Button
        label="Open My purchased codes"
        icon="ticket"
        onPress={() => {
          onClose();
          setTimeout(() => router.push('/billing/codes'), 250);
        }}
      />
    ) : (
      <Button label="Continue" icon="arrowRight" onPress={close} />
    );
  } else if (state.phase === 'waiting') {
    body = (
      <View style={styles.center}>
        <Icon name="clock" size={30} color={color.textMuted} />
        <AppText variant="bodyStrong" style={styles.centerText}>
          Finish paying on Paystack’s page
        </AppText>
        <AppText variant="small" color={color.textMuted} style={styles.centerText}>
          {naira(state.product.priceKobo)} for {state.product.title}. When you’re done, come back here: SchoolVault checks the payment for you.
        </AppText>
        {state.note ? <StatusBanner tone="info" label={state.note} /> : null}
      </View>
    );
    footer = (
      <View style={styles.footer}>
        <Button label={state.checking ? 'Checking…' : 'I’ve paid, check now'} icon="refresh" loading={state.checking} disabled={state.checking} onPress={() => void checkout.check()} />
        <View style={styles.row}>
          {state.url ? <Button label="Open Paystack again" icon="openExternal" variant="secondary" compact onPress={checkout.reopen} /> : null}
          <Button label="Cancel" variant="ghost" compact onPress={checkout.reset} />
        </View>
      </View>
    );
  } else if (unlocked && tab !== 'bulk' && feature !== 'pass') {
    body = (
      <View style={styles.center}>
        <Icon name="checkCircle" size={36} color={color.success} />
        <AppText variant="bodyStrong" style={styles.centerText}>
          You already have this
        </AppText>
      </View>
    );
    footer = <Button label="Continue" icon="arrowRight" onPress={close} />;
  } else {
    body = (
      <View style={styles.body}>
        <ChipBar
          items={[
            { value: 'buy', label: 'Buy a pass' },
            { value: 'code', label: 'Have a code?' },
            { value: 'bulk', label: 'Bulk codes' },
          ]}
          value={tab}
          onChange={setTab}
          accent={ACCENT}
          inset={0}
          accessibilityLabel="How to unlock"
        />
        {tab === 'buy' ? <PassPicker products={offer} value={choice} onChange={setChoice} /> : null}
        {tab === 'code' ? <RedeemForm onRedeemed={(r) => setRedeemed(r)} /> : null}
        {tab === 'bulk' ? <BulkPicker bundles={bundles} value={bundle} onChange={setBundle} /> : null}
        {state.phase === 'failed' ? <StatusBanner tone="danger" label={state.message} /> : null}
      </View>
    );
    footer =
      tab === 'code' ? null : (
        <View style={styles.footer}>
          <Button
            label={state.phase === 'starting' ? 'Opening Paystack…' : `Pay ${naira(selected.priceKobo)} with Paystack`}
            icon="lockOpen"
            loading={busy}
            disabled={busy}
            onPress={() => pay(selected)}
          />
          <AppText variant="caption" color={color.textMuted} style={styles.centerText}>
            Card, bank transfer or USSD through Paystack. {tab === 'bulk' ? 'Codes last a year once redeemed.' : 'Your pass lasts a year.'}
          </AppText>
        </View>
      );
  }

  return (
    <BottomSheet visible={visible} onClose={close} title={info.title} subtitle={info.detail} footer={footer} snapPoints={[0.88]}>
      {body}
    </BottomSheet>
  );
}

/** Today's prices from the server (the defaults when offline). */
export function useProducts() {
  const [products, setProducts] = useState<Product[]>(PRODUCTS);
  useEffect(() => {
    let alive = true;
    loadProducts().then((list) => alive && setProducts(list));
    return () => {
      alive = false;
    };
  }, []);
  return products;
}

/** The passes on offer, as cards to pick from. */
export function PassPicker({ products, value, onChange }: { products: Product[]; value: ProductKey; onChange: (key: ProductKey) => void }) {
  const styles = useStyles();
  const { accents, color } = useTokens();
  return (
    <View style={styles.list} accessibilityRole="radiogroup">
      {products.map((product, i) => {
        const selected = product.key === value;
        return (
          <PressableScale
            key={product.key}
            onPress={() => onChange(product.key)}
            accessibilityRole="radio"
            accessibilityState={{ selected }}
            accessibilityLabel={`${product.title}, ${naira(product.priceKobo)}`}
            style={[styles.option, selected && { backgroundColor: tint(ACCENT, 0.16) }]}>
            <View style={styles.optionHead}>
              <Icon name={selected ? 'checkCircle' : 'circle'} size={20} color={selected ? accents[ACCENT].fg : color.textMuted} />
              <AppText variant="bodyStrong" style={styles.flex}>
                {product.title}
              </AppText>
              <AppText variant="bodyStrong">{naira(product.priceKobo)}</AppText>
            </View>
            {i === 0 && products.length > 1 ? <StatusPill label="Best value: everything for applicants" accent={ACCENT} icon="star" style={styles.pill} /> : null}
            {(INCLUDES[product.entitlement as EntitlementKey] ?? []).map((line) => (
              <View key={line} style={styles.include}>
                <Icon name="check" size={14} color={color.success} />
                <AppText variant="small" color={color.textMuted} style={styles.flex}>
                  {line}
                </AppText>
              </View>
            ))}
          </PressableScale>
        );
      })}
    </View>
  );
}

/** Bundles of Complete Applicant Pass codes. */
export function BulkPicker({ bundles, value, onChange }: { bundles: Product[]; value: ProductKey; onChange: (key: ProductKey) => void }) {
  const styles = useStyles();
  const { accents, color } = useTokens();
  return (
    <View style={styles.list}>
      <AppText variant="small" color={color.textMuted}>
        Each code gives one student the Complete Applicant Pass for a year. Your codes appear in Passes & access codes, ready to copy or send on WhatsApp.
      </AppText>
      <View accessibilityRole="radiogroup" style={styles.list}>
        {bundles.map((product) => {
          const selected = product.key === value;
          return (
            <PressableScale
              key={product.key}
              onPress={() => onChange(product.key)}
              accessibilityRole="radio"
              accessibilityState={{ selected }}
              accessibilityLabel={`${product.quantity} codes, ${eachPrice(product)} each, ${naira(product.priceKobo)} in all`}
              style={[styles.option, styles.bundle, selected && { backgroundColor: tint(ACCENT, 0.16) }]}>
              <Icon name={selected ? 'checkCircle' : 'circle'} size={20} color={selected ? accents[ACCENT].fg : color.textMuted} />
              <View style={styles.flex}>
                <AppText variant="bodyStrong">{product.quantity} codes</AppText>
                <AppText variant="caption" color={color.textMuted}>
                  {eachPrice(product)} each
                </AppText>
              </View>
              <AppText variant="bodyStrong">{naira(product.priceKobo)}</AppText>
            </PressableScale>
          );
        })}
      </View>
    </View>
  );
}

/** Typing in an SV-XXXX-XXXX code. */
export function RedeemForm({ onRedeemed }: { onRedeemed: (result: { entitlement: string; expiresAt: number | null }) => void }) {
  const styles = useStyles();
  const { color } = useTokens();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const clean = cleanCode(code);

  const redeem = async () => {
    if (!clean || busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const result = await redeemCode(clean);
      if (result.ok) {
        haptic.success();
        setCode('');
        onRedeemed({ entitlement: result.entitlement, expiresAt: result.expiresAt });
      } else {
        haptic.error();
        setProblem(REDEEM_MESSAGE[result.reason]);
      }
    } catch (error) {
      setProblem(toSocialError(error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={styles.list}>
      <AppText variant="small" color={color.textMuted}>
        Got a code from your tutorial centre or a friend? Type it in. Each code works once.
      </AppText>
      <TextField
        icon="key"
        placeholder="SV-XXXX-XXXX"
        value={code}
        onChangeText={(text) => {
          setCode(text.toUpperCase().slice(0, 16));
          if (problem) setProblem(null);
        }}
        autoCapitalize="characters"
        autoCorrect={false}
        autoComplete="off"
        returnKeyType="done"
        onSubmitEditing={redeem}
        accessibilityLabel="Access code"
        inputStyle={styles.code}
      />
      {problem ? <StatusBanner tone="danger" label={problem} /> : null}
      <Button label={busy ? 'Checking…' : 'Redeem code'} icon="key" loading={busy} disabled={!clean || busy} onPress={redeem} />
    </View>
  );
}

const useStyles = createStyles((c) => ({
  body: { gap: space.md },
  list: { gap: space.sm },
  footer: { gap: space.sm },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, justifyContent: 'center' },
  center: { alignItems: 'center', gap: space.sm, paddingVertical: space.lg },
  centerText: { textAlign: 'center' },
  flex: { flex: 1 },
  option: { gap: space.xs, padding: space.md, borderRadius: radius.input, backgroundColor: c.surfaceRaised },
  optionHead: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  bundle: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  include: { flexDirection: 'row', alignItems: 'flex-start', gap: space.xs, paddingLeft: space.xl + space.xxs },
  pill: { alignSelf: 'flex-start', marginLeft: space.xl + space.xxs },
  code: { letterSpacing: 1.5 },
}));
