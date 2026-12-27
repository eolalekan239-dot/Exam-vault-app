import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { Icon } from '@/components/icon';
import { Reveal } from '@/components/motion';
import { Screen, StackHeader } from '@/components/screen';
import { SocialGate } from '@/components/social';
import { AppText } from '@/components/text';
import { SectionHeader, TextField } from '@/components/ui';
import { useOrderCheckout } from '@/hooks/use-order-checkout';
import { loadCatalogue, myVerification, verificationConfig, type Catalogue, type MyVerification } from '@/services/applicant/orders';
import { CHECKOUT_UNOPENED, lengthWords, naira, pricePer } from '@/services/payments';
import { toSocialError } from '@/services/social/client';
import { useSocial } from '@/store/social-store';
import { createStyles, useTokens } from '@/theme';
import { moduleAccent, space } from '@/theme/tokens';
import { StatusPill } from '@/ui/badges';
import { Button } from '@/ui/button';
import { Card } from '@/ui/card';
import { Chip, ChipWrap } from '@/ui/chip';
import { SkeletonList } from '@/ui/skeleton';
import { StatusBanner } from '@/ui/status-banner';
import { STORE_BUILD, STORE_BUILD_NOTE } from '@/utils/storeBuild';

const ACCENT = moduleAccent.admission;

const day = (ms: number) => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });

const TIERS = {
  user: {
    key: 'verified_user',
    title: 'Verified User',
    about: 'SchoolVault checks that the account is really you, and records it as verified once it’s approved.',
  },
  institution: {
    key: 'verified_institution',
    title: 'Verified Institution',
    about: 'For a school, department, tutorial centre or student body: SchoolVault checks the account belongs to it, and records it as verified, with its name, once it’s approved.',
  },
} as const;

/** Paying for a verified badge (Verified User or Verified Institution) and sending the request for review. */
export default function VerifyScreen() {
  const { tier } = useLocalSearchParams<{ tier?: string }>();
  const which = tier === 'institution' ? 'institution' : 'user';
  return (
    <Screen header={<StackHeader title={TIERS[which].title} subtitle="Verified accounts" />}>
      <SocialGate needProfile={false} intro="Sign in to request a verified account.">
        {STORE_BUILD ? <StatusBanner tone="info" label={STORE_BUILD_NOTE} /> : <VerifyFlow tier={which} />}
      </SocialGate>
    </Screen>
  );
}

function VerifyFlow({ tier }: { tier: 'user' | 'institution' }) {
  const { color } = useTokens();
  const styles = useStyles();
  const { userId, profile } = useSocial();
  const info = TIERS[tier];
  const [catalogue, setCatalogue] = useState<Catalogue | null>(null);
  const [current, setCurrent] = useState<MyVerification | undefined>(undefined);
  const [name, setName] = useState(tier === 'user' ? (profile?.display_name ?? '') : '');
  const [linkSchool, setLinkSchool] = useState(false);
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const checkout = useOrderCheckout();
  const state = checkout.state;
  // Whether a badge is still running, measured from when the screen opened.
  const [now] = useState(() => Date.now());

  useEffect(() => {
    let alive = true;
    loadCatalogue().then((list) => alive && setCatalogue(list));
    if (userId) {
      myVerification(userId)
        .then((found) => alive && setCurrent(found))
        .catch((error) => {
          if (!alive) return;
          setCurrent(null);
          setProblem(toSocialError(error).message);
        });
    }
    return () => {
      alive = false;
    };
  }, [userId, state.phase]);

  if (!catalogue || current === undefined) return <SkeletonList count={3} />;
  const product = catalogue.products.find((p) => p.key === info.key);
  const price = product?.priceKobo ?? null;
  // How long one payment lasts comes from the product (the website plan is monthly), never a fixed "year".
  const length = lengthWords(product?.validityDays);
  const active = current?.status === 'approved' && current.tier === tier && (current.expiresAt ?? 0) > now;
  const waiting = current?.status === 'pending' && current.paid;
  const otherTier = current?.status === 'approved' && current.tier !== tier && (current.expiresAt ?? 0) > now;
  const school = profile?.school_id && profile.school_name ? { id: profile.school_id, name: profile.school_name } : null;
  const needsName = tier === 'institution' && !name.trim();
  const working = state.phase === 'starting';

  if (state.phase === 'done') {
    return (
      <Card style={styles.card}>
        <View style={styles.center} accessibilityLiveRegion="polite">
          <Icon name="checkCircle" size={36} color={color.success} />
          <AppText variant="heading" style={styles.centerText}>
            Paid: your request is in
          </AppText>
          <AppText variant="small" color={color.textMuted} style={styles.centerText}>
            SchoolVault reviews it and records your account as verified once it’s approved{length ? `, for ${length} from then` : ''}.
          </AppText>
        </View>
        <Button label="Back to Packages & access codes" icon="arrowRight" onPress={() => router.replace('/billing')} />
      </Card>
    );
  }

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
            {info.title}. {state.unopened ? CHECKOUT_UNOPENED : 'When you’re done, come back here: SchoolVault checks the payment for you.'}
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
          <View style={styles.row}>
            <Icon name="verified" size={22} color={color.text} />
            <AppText variant="title" style={styles.flex}>
              {info.title}
            </AppText>
          </View>
          <AppText variant="small" color={color.textMuted}>
            {info.about}
          </AppText>
          <AppText variant="caption" color={color.textMuted}>
            The verified badge isn’t shown on profiles and posts in this version of SchoolVault yet.
          </AppText>
          {price ? <AppText variant="heading">{pricePer(price, product?.validityDays)}</AppText> : <AppText variant="bodyStrong" color={color.textMuted}>Not on sale yet</AppText>}
        </Card>
      </Reveal>

      {current ? (
        <Card style={styles.card}>
          <View style={styles.row}>
            <AppText variant="bodyStrong" style={styles.flex}>
              Your verification
            </AppText>
            <StatusPill
              label={active ? `Verified until ${day(current.expiresAt ?? now)}` : waiting ? 'Waiting for review' : current.status === 'rejected' ? 'Not approved' : current.status === 'revoked' ? 'Removed' : current.status === 'approved' ? 'Ended' : 'Not paid yet'}
              tone={active ? 'success' : waiting ? 'warning' : 'neutral'}
            />
          </View>
          {current.displayName ? (
            <AppText variant="small" color={color.textMuted}>
              Name: {current.displayName}
            </AppText>
          ) : null}
        </Card>
      ) : null}
      {problem ? <StatusBanner tone="warning" label={problem} /> : null}

      {otherTier ? (
        <StatusBanner tone="info" label={`Your account is already verified as a ${current?.tier === 'institution' ? 'Verified Institution' : 'Verified User'}. Contact support to change it.`} />
      ) : waiting ? (
        <StatusBanner tone="info" label="Your request is paid for and waiting for review. You don't need to pay again." />
      ) : (
        <>
          <SectionHeader title={active ? (length ? `Renew for another ${length.replace(/^a /, '')}` : 'Renew') : 'Your request'} />
          <TextField
            icon={tier === 'institution' ? 'school' : 'person'}
            placeholder={tier === 'institution' ? 'The institution’s name' : 'Your name'}
            value={name}
            onChangeText={(text) => setName(text.slice(0, 120))}
            autoCapitalize="words"
            accessibilityLabel={tier === 'institution' ? 'Institution name' : 'Your name'}
          />
          {school ? (
            <ChipWrap>
              <Chip label={`Linked to ${school.name}`} icon={linkSchool ? 'check' : 'school'} selected={linkSchool} accent={ACCENT} onPress={() => setLinkSchool((v) => !v)} />
            </ChipWrap>
          ) : null}
          <TextField
            icon="info"
            placeholder={tier === 'institution' ? 'How we can confirm it (official email, website, your role)' : 'Anything that helps us confirm it’s you (optional)'}
            value={note}
            onChangeText={(text) => setNote(text.slice(0, 1000))}
            multiline
            accessibilityLabel="Note for the reviewer"
          />
          <AppText variant="caption" color={color.textMuted}>
            Don’t include passwords, card details or ID numbers. SchoolVault may contact you through your account’s email.
          </AppText>
          {state.phase === 'refused' || state.phase === 'failed' ? <StatusBanner tone="danger" label={state.message} /> : null}
          {price ? (
            <Button
              label={working ? 'Opening Paystack…' : `Pay ${naira(price)} with Paystack`}
              icon="lockOpen"
              loading={working}
              disabled={working || needsName}
              onPress={() =>
                void checkout.pay({
                  productKey: info.key,
                  title: info.title,
                  kind: 'verification',
                  config: verificationConfig({ displayName: name, schoolId: linkSchool ? school?.id : null, evidenceNote: note }),
                })
              }
            />
          ) : (
            <StatusBanner tone="info" label="Verified accounts aren't on sale yet." />
          )}
          {needsName ? (
            <AppText variant="caption" color={color.textMuted}>
              Write the institution’s name to continue.
            </AppText>
          ) : null}
        </>
      )}
    </>
  );
}

const useStyles = createStyles(() => ({
  card: { gap: space.sm },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
  center: { alignItems: 'center', gap: space.sm, paddingVertical: space.md },
  centerText: { textAlign: 'center' },
  flex: { flex: 1 },
}));
