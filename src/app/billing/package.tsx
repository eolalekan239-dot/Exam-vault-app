import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';

import { freshExam, ScopePicker, type Papers } from '@/components/applicant/scope-picker';
import { Icon } from '@/components/icon';
import { Reveal } from '@/components/motion';
import { Screen, StackHeader } from '@/components/screen';
import { SocialGate } from '@/components/social';
import { AppText } from '@/components/text';
import { SectionHeader, TextField } from '@/components/ui';
import { useOrderCheckout, type OrderDraft } from '@/hooks/use-order-checkout';
import { useAdmissionChoice } from '@/services/admissionChoice';
import { preparePack, type PackProgress } from '@/services/applicant/bank';
import {
  loadCatalogue,
  loadVerifiedYears,
  priceOf,
  scopeConfig,
  scopeProblems,
  type Catalogue,
  type PackageExam,
  type PackageProduct,
  type Scope,
} from '@/services/applicant/orders';
import { CHECKOUT_UNOPENED, naira, redeemCode, redeemMessage, scopeOfferFor, type RedeemResult } from '@/services/payments';
import { toSocialError } from '@/services/social/client';
import { createStyles, useTokens } from '@/theme';
import { moduleAccent, space } from '@/theme/tokens';
import { Button } from '@/ui/button';
import { Card } from '@/ui/card';
import { Chip, ChipWrap } from '@/ui/chip';
import { SkeletonList } from '@/ui/skeleton';
import { StatusBanner } from '@/ui/status-banner';
import { haptic } from '@/utils/haptics';
import { STORE_BUILD, STORE_BUILD_NOTE } from '@/utils/storeBuild';

const ACCENT = moduleAccent.admission;
const QUANTITIES = [1, 5, 10, 20, 50, 100];

type Mode = { kind: 'pack'; productKey: string } | { kind: 'codes'; productKey: string } | { kind: 'redeem'; code: string };

const day = (ms: number) => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });

/**
 * A question package: choosing its exams, subjects and years and paying for it, buying codes for
 * students (?codes=1), or redeeming a package code with a choice (?code=SV-…).
 */
export default function PackageScreen() {
  const params = useLocalSearchParams<{ product?: string; code?: string; codes?: string; exam?: string }>();
  const { code, product, codes } = params;
  // One object per route, so the flow loads once.
  const mode = useMemo<Mode | null>(
    () => (code ? { kind: 'redeem', code: String(code) } : product ? { kind: codes === '1' ? 'codes' : 'pack', productKey: String(product) } : null),
    [code, product, codes],
  );
  const title = mode?.kind === 'redeem' ? 'Redeem a package code' : mode?.kind === 'codes' ? 'Codes for students' : 'Question package';
  return (
    <Screen header={<StackHeader title={title} subtitle="Applicant packages" />}>
      <SocialGate needProfile={false} intro="Sign in to buy a package or redeem a code. Packages stay on your account on any phone you sign in on.">
        {STORE_BUILD ? (
          <StatusBanner tone="info" label={STORE_BUILD_NOTE} />
        ) : mode ? (
          <PackageFlow mode={mode} exam={params.exam ? String(params.exam) : undefined} />
        ) : (
          <StatusBanner tone="warning" label="That package wasn't found." />
        )}
      </SocialGate>
    </Screen>
  );
}

type Offer = { product: PackageProduct; rules: PackageExam[]; reservedForYou: boolean };

function PackageFlow({ mode, exam }: { mode: Mode; exam?: string }) {
  const { color } = useTokens();
  const styles = useStyles();
  const [catalogue, setCatalogue] = useState<Catalogue | null>(null);
  const [offer, setOffer] = useState<Offer | null>(null);
  const [redeemed, setRedeemed] = useState<Extract<RedeemResult, { ok: true }> | null>(null);
  const [papers, setPapers] = useState<Papers | null>(null);
  const [scope, setScope] = useState<Scope | null>(null);
  const [quantity, setQuantity] = useState(10);
  const [typed, setTyped] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const checkout = useOrderCheckout();

  // The catalogue, and for a code its own terms (as it was paid for).
  useEffect(() => {
    let alive = true;
    void (async () => {
      const list = await loadCatalogue();
      if (!alive) return;
      setCatalogue(list);
      if (mode.kind !== 'redeem') {
        const product = list.products.find((p) => p.key === mode.productKey && p.type === 'package');
        if (product) setOffer({ product, rules: list.exams, reservedForYou: false });
        else setProblem("That package wasn't found.");
        return;
      }
      try {
        const answer = scopeOfferFor(mode.code) ?? (await redeemCode(mode.code));
        if (!alive) return;
        if (answer.ok) {
          // An older pass code is redeemed at once.
          setRedeemed(answer);
          return;
        }
        if (answer.reason !== 'choose_scope') {
          setProblem(redeemMessage(answer));
          return;
        }
        const known = list.products.find((p) => p.key === answer.terms.key);
        setOffer({
          product: {
            key: answer.terms.key,
            title: answer.terms.title,
            type: 'package',
            exams: answer.terms.exams,
            maxYears: answer.terms.maxYears,
            features: (known?.features ?? []) as PackageProduct['features'],
            validityDays: answer.terms.validityDays,
            maxOrderQuantity: 1,
            priceKobo: null,
            onSale: false,
          },
          rules: answer.exams.length ? answer.exams : list.exams,
          reservedForYou: answer.reservedForYou,
        });
      } catch (error) {
        if (alive) setProblem(toSocialError(error).message);
      }
    })();
    return () => {
      alive = false;
    };
  }, [mode]);

  // The verified past papers for the package's exams (not needed to buy codes).
  const product = offer?.product ?? null;
  const examsKey = product && mode.kind !== 'codes' ? product.exams.join(',') : '';
  useEffect(() => {
    if (!examsKey) return;
    let alive = true;
    loadVerifiedYears(examsKey.split(','))
      .then((found) => alive && setPapers(found))
      .catch((error) => {
        if (!alive) return;
        setPapers({});
        setProblem(toSocialError(error).message);
      });
    return () => {
      alive = false;
    };
  }, [examsKey]);

  // The starting choice: the package's one exam, or the exam the student came from, filled in from the
  // student's saved course or class once the verified papers are known (until the student changes it).
  const { choice: admission } = useAdmissionChoice();
  const start = useMemo<Scope | null>(() => {
    if (!offer) return null;
    const prefill = catalogue ? { choice: admission, papers, maxYears: offer.product.maxYears ?? 1, tracks: catalogue.tracks } : undefined;
    const usable = offer.rules.filter((r) => offer.product.exams.includes(r.exam) && r.available);
    if (offer.product.exams.length === 1) return { exams: usable.slice(0, 1).map((rule) => freshExam(rule, prefill)) };
    const first = usable.find((r) => r.exam === exam);
    return { exams: first ? [freshExam(first, prefill)] : [] };
  }, [offer, exam, catalogue, admission, papers]);
  const choice = useMemo<Scope>(() => scope ?? start ?? { exams: [] }, [scope, start]);

  const problems = useMemo(
    () => (offer && catalogue && papers && mode.kind !== 'codes' ? scopeProblems(offer.product, choice, { exams: offer.rules, tracks: catalogue.tracks, names: catalogue.names }, papers) : []),
    [offer, catalogue, papers, choice, mode.kind],
  );

  const state = checkout.state;
  if (redeemed) return <Redeemed result={redeemed} />;
  if (state.phase === 'done') return <Paid draft={state.draft} packId={state.result.packId ?? null} codes={state.result.codes} />;
  if (problem && !offer) return <StatusBanner tone="warning" label={problem} />;
  if (!catalogue || !offer || !product) return <SkeletonList count={3} />;

  const unavailable = mode.kind !== 'codes' && !product.exams.some((e) => offer.rules.find((r) => r.exam === e)?.available);
  const price = product.priceKobo;
  const order = mode.kind === 'codes' && price ? priceOf(price, quantity, catalogue.tiers) : null;
  const working = state.phase === 'starting' || busy;

  const pay = () => {
    if (mode.kind === 'redeem' || !price) return;
    const draft: OrderDraft =
      mode.kind === 'codes'
        ? { productKey: product.key, title: product.title, kind: 'codes', quantity }
        : { productKey: product.key, title: product.title, kind: 'pack', config: scopeConfig(choice) };
    void checkout.pay(draft);
  };

  const redeem = async () => {
    if (mode.kind !== 'redeem' || busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const result = await redeemCode(mode.code, scopeConfig(choice));
      if (result.ok) {
        haptic.success();
        setRedeemed(result);
      } else {
        haptic.error();
        setProblem(redeemMessage(result));
      }
    } catch (error) {
      setProblem(toSocialError(error).message);
    } finally {
      setBusy(false);
    }
  };

  if (state.phase === 'waiting') {
    return (
      <Card style={styles.card}>
        <View style={styles.center}>
          <Icon name={state.unopened ? 'warning' : 'clock'} size={30} color={state.unopened ? color.warning : color.textMuted} />
          <AppText variant="bodyStrong" style={styles.centerText}>
            {state.unopened ? 'Paystack’s page didn’t open' : 'Finish paying on Paystack’s page'}
          </AppText>
          <AppText variant="small" color={color.textMuted} style={styles.centerText}>
            {state.totalKobo ? `${naira(state.totalKobo)} for ` : ''}
            {state.draft.kind === 'codes' ? `${state.draft.quantity} ${state.draft.title} codes` : state.draft.title}. {state.unopened ? CHECKOUT_UNOPENED : 'When you’re done, come back here: SchoolVault checks the payment for you.'}
          </AppText>
          {state.note ? <StatusBanner tone="info" label={state.note} /> : null}
        </View>
        <Button label={state.checking ? 'Checking…' : 'I’ve paid, check now'} icon="refresh" loading={state.checking} disabled={state.checking} onPress={() => void checkout.check()} />
        <View style={styles.row}>
          {state.url ? <Button label="Open Paystack again" icon="openExternal" variant="secondary" compact onPress={checkout.reopen} /> : null}
          <Button label="Cancel" variant="ghost" compact onPress={checkout.reset} />
        </View>
      </Card>
    );
  }

  return (
    <>
      <Reveal>
        <Card variant="hero" accent={ACCENT} style={styles.card}>
          <AppText variant="title">{product.title}</AppText>
          <AppText variant="small" color={color.textMuted}>
            {summaryOf(product, mode.kind)}
          </AppText>
          {mode.kind === 'redeem' ? (
            <AppText variant="caption" color={color.textMuted}>
              Code {mode.code}
              {offer.reservedForYou ? ' · kept for you' : ''}
            </AppText>
          ) : price ? (
            <AppText variant="heading">{mode.kind === 'codes' ? `${naira(price)} a code` : naira(price)}</AppText>
          ) : (
            <AppText variant="bodyStrong" color={color.textMuted}>
              Not on sale yet
            </AppText>
          )}
        </Card>
      </Reveal>

      {mode.kind === 'codes' ? (
        <>
          <SectionHeader title="How many codes" />
          <ChipWrap>
            {QUANTITIES.filter((n) => n <= product.maxOrderQuantity).map((n) => (
              <Chip
                key={n}
                label={String(n)}
                selected={quantity === n && !typed}
                accent={ACCENT}
                onPress={() => {
                  setTyped('');
                  setQuantity(n);
                }}
              />
            ))}
          </ChipWrap>
          <TextField
            icon="ticket"
            placeholder={`Or type a number, up to ${product.maxOrderQuantity}`}
            keyboardType="number-pad"
            value={typed}
            onChangeText={(text) => {
              const digits = text.replace(/\D/g, '').slice(0, 3);
              setTyped(digits);
              const n = Number(digits);
              if (n >= 1) setQuantity(Math.min(n, product.maxOrderQuantity));
            }}
            accessibilityLabel="Number of codes"
          />
          <Card style={styles.card}>
            <AppText variant="bodyStrong">Bulk discount</AppText>
            {catalogue.tiers
              .filter((t) => t.discountKobo > 0)
              .map((t) => (
                <View key={t.minQuantity} style={styles.row}>
                  <Icon name="check" size={14} color={color.success} />
                  <AppText variant="small" color={color.textMuted} style={styles.flex}>
                    {t.minQuantity} codes or more: {naira(t.discountKobo)} off each{price ? ` (${naira(price - t.discountKobo)} a code)` : ''}
                  </AppText>
                </View>
              ))}
            <AppText variant="caption" color={color.textMuted}>
              Each code gives one student this package for a year from the day they redeem it. They choose their own exams, subjects and years when they redeem. You can keep a code for a particular student in My purchased codes.
            </AppText>
          </Card>
        </>
      ) : unavailable ? (
        <StatusBanner tone="info" label={offer.rules.find((r) => product.exams.includes(r.exam))?.reason ?? 'Not available yet.'} />
      ) : papers === null ? (
        <SkeletonList count={3} />
      ) : (
        <ScopePicker product={product} rules={offer.rules} catalogue={catalogue} papers={papers} scope={choice} onChange={setScope} />
      )}

      {problem ? <StatusBanner tone="danger" label={problem} /> : null}
      {state.phase === 'refused' ? <StatusBanner tone="danger" label={state.message} /> : null}
      {state.phase === 'failed' ? <StatusBanner tone="danger" label={state.message} /> : null}
      {mode.kind !== 'codes' && choice.exams.length && problems.length ? (
        <Card style={styles.card}>
          <AppText variant="bodyStrong">Before you {mode.kind === 'redeem' ? 'redeem' : 'pay'}</AppText>
          {problems.slice(0, 6).map((line) => (
            <View key={line} style={styles.row}>
              <Icon name="info" size={14} color={color.textMuted} />
              <AppText variant="small" color={color.textMuted} style={styles.flex}>
                {line}
              </AppText>
            </View>
          ))}
        </Card>
      ) : null}

      {mode.kind === 'redeem' ? (
        <Button label={busy ? 'Redeeming…' : 'Redeem code'} icon="key" loading={busy} disabled={busy || unavailable || !!problems.length || !choice.exams.length} onPress={() => void redeem()} />
      ) : price ? (
        <View style={styles.footer}>
          <Button
            label={state.phase === 'starting' ? 'Opening Paystack…' : `Pay ${naira(order?.totalKobo ?? price)} with Paystack`}
            icon="lockOpen"
            loading={working}
            disabled={working || (mode.kind === 'pack' && (unavailable || !!problems.length || !choice.exams.length)) || (mode.kind === 'codes' && !order)}
            onPress={pay}
          />
          {order && quantity > 1 ? (
            <AppText variant="caption" color={color.textMuted} style={styles.centerText}>
              {quantity} codes × {naira(order.unitKobo)}
              {order.discountKobo ? `, ${naira(order.discountKobo)} off each` : ''}
            </AppText>
          ) : null}
          <AppText variant="caption" color={color.textMuted} style={styles.centerText}>
            Card, bank transfer or USSD through Paystack. The price is checked again before you pay.
          </AppText>
        </View>
      ) : (
        <StatusBanner tone="info" label="This package isn't on sale yet. Older passes still work as before." />
      )}
    </>
  );
}

function summaryOf(product: PackageProduct, kind: Mode['kind']) {
  const years = product.maxYears ? `up to ${product.maxYears} verified past-paper years for each subject` : 'verified past papers';
  const extras = product.features.includes('cbt') ? ', timed CBT, the 180-question UTME mock, the Mistake Vault and the Points Calculator' : '';
  const lasts = product.validityDays ? ` It lasts ${product.validityDays === 365 ? 'a year' : `${product.validityDays} days`}${kind === 'pack' ? ' from the day you pay' : ' from the day it’s redeemed'}.` : '';
  const exams = product.exams.length > 1 ? 'Choose your exams and subjects, with ' : 'Choose your subjects, with ';
  return `${exams}${years}, full worked solutions${extras}.${lasts}`;
}

/** A redeemed code: a package (with its papers being prepared) or an older pass. */
function Redeemed({ result }: { result: Extract<RedeemResult, { ok: true }> }) {
  const { color } = useTokens();
  const styles = useStyles();
  return (
    <>
      <Card style={styles.card}>
        <View style={styles.center} accessibilityLiveRegion="polite">
          <Icon name="checkCircle" size={36} color={color.success} />
          <AppText variant="heading" style={styles.centerText}>
            {result.kind === 'pack' ? 'Your package is on' : 'Your pass is on'}
          </AppText>
          <AppText variant="small" color={color.textMuted} style={styles.centerText}>
            {result.expiresAt ? `It lasts until ${day(result.expiresAt)}.` : 'It is on your account.'}
          </AppText>
        </View>
      </Card>
      {result.packId ? <Preparing packId={result.packId} /> : <Button label="Start practising" icon="arrowRight" onPress={() => router.replace('/admission/practice')} />}
    </>
  );
}

/** A finished payment. */
function Paid({ draft, packId, codes }: { draft: OrderDraft; packId: string | null; codes?: number }) {
  const { color } = useTokens();
  const styles = useStyles();
  const bulk = draft.kind === 'codes';
  return (
    <>
      <Card style={styles.card}>
        <View style={styles.center} accessibilityLiveRegion="polite">
          <Icon name="checkCircle" size={36} color={color.success} />
          <AppText variant="heading" style={styles.centerText}>
            {bulk ? `Your ${codes ?? draft.quantity ?? ''} codes are ready` : `${draft.title} is on`}
          </AppText>
          <AppText variant="small" color={color.textMuted} style={styles.centerText}>
            {bulk ? 'Copy each one, send it on WhatsApp, or keep it for a student, from My purchased codes. Each code works once.' : 'It lasts a year from today.'}
          </AppText>
        </View>
      </Card>
      {bulk ? (
        <Button label="Open My purchased codes" icon="ticket" onPress={() => router.replace('/billing/codes')} />
      ) : packId ? (
        <Preparing packId={packId} />
      ) : (
        <Button label="Start practising" icon="arrowRight" onPress={() => router.replace('/admission/practice')} />
      )}
    </>
  );
}

/** Copies a package's papers into the question bank and says how far it got. */
function Preparing({ packId }: { packId: string }) {
  const { color } = useTokens();
  const styles = useStyles();
  const [progress, setProgress] = useState<PackProgress | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  const check = useCallback(async () => {
    setBusy(true);
    setProblem(null);
    try {
      setProgress(await preparePack(packId));
    } catch (error) {
      setProblem(toSocialError(error).message);
    } finally {
      setBusy(false);
    }
  }, [packId]);

  useEffect(() => {
    const timer = setTimeout(() => void check(), 0);
    return () => clearTimeout(timer);
  }, [check]);

  const ready = progress && progress.total > 0 && progress.ready >= progress.total;
  return (
    <Card style={styles.card}>
      <AppText variant="bodyStrong">{ready ? 'Your papers are ready' : 'Getting your papers ready'}</AppText>
      <AppText variant="small" color={color.textMuted}>
        {progress
          ? `${progress.ready} of ${progress.total} papers are in the question bank.${ready ? '' : ' The rest are being copied now and open in Practice as soon as they’re in. You can leave this screen.'}`
          : 'SchoolVault is copying your past papers into the question bank. You can leave this screen.'}
      </AppText>
      {problem ? <StatusBanner tone="warning" label={problem} /> : null}
      <View style={styles.row}>
        <Button label="Start practising" icon="arrowRight" compact onPress={() => router.replace('/admission/practice')} />
        {!ready ? <Button label={busy ? 'Checking…' : 'Check again'} icon="refresh" variant="secondary" compact loading={busy} disabled={busy} onPress={() => void check()} /> : null}
      </View>
    </Card>
  );
}

const useStyles = createStyles(() => ({
  card: { gap: space.sm },
  footer: { gap: space.sm },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
  center: { alignItems: 'center', gap: space.sm, paddingVertical: space.md },
  centerText: { textAlign: 'center' },
  flex: { flex: 1 },
}));
