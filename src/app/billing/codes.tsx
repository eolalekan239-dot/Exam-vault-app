import { useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useRef, useState } from 'react';
import { Linking, Platform, View } from 'react-native';

import { CopyButton } from '@/components/copy-button';
import { Reveal } from '@/components/motion';
import { Screen, StackHeader } from '@/components/screen';
import { SocialGate } from '@/components/social';
import { AppText } from '@/components/text';
import { EmptyState, SectionHeader } from '@/components/ui';
import { openUnlock } from '@/components/unlock-feature-modal';
import { codeMessage, myCodes, subscribeToMyCodes, type AccessCode } from '@/services/payments';
import { toSocialError } from '@/services/social/client';
import { useSocial } from '@/store/social-store';
import { createStyles, useTokens } from '@/theme';
import { moduleAccent, space } from '@/theme/tokens';
import { StatusPill } from '@/ui/badges';
import { Button } from '@/ui/button';
import { Card } from '@/ui/card';
import { ChipBar } from '@/ui/chip';
import { SkeletonList } from '@/ui/skeleton';
import { StatusBanner } from '@/ui/status-banner';
import { haptic } from '@/utils/haptics';

const ACCENT = moduleAccent.admission;
type Filter = 'all' | 'unused' | 'redeemed';

const day = (ms: number) => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

/** Sends one code in a WhatsApp message (WhatsApp's web link when the app isn't installed). */
async function sendOnWhatsApp(code: string) {
  const text = encodeURIComponent(codeMessage(code));
  haptic.tap();
  if (Platform.OS !== 'web') {
    try {
      await Linking.openURL(`whatsapp://send?text=${text}`);
      return;
    } catch {
      // WhatsApp isn't installed: use the web link.
    }
  }
  await Linking.openURL(`https://wa.me/?text=${text}`).catch(() => {});
}

/**
 * My purchased codes: every SV-XXXX-XXXX code bought in bulk, by purchase, each with a copy
 * button, a WhatsApp button and whether it has been redeemed (updated live).
 */
export default function CodesScreen() {
  return (
    <Screen header={<StackHeader title="My purchased codes" subtitle="Complete Applicant Pass codes" />}>
      <SocialGate needProfile={false} intro="Sign in to see the codes you bought.">
        <Codes />
      </SocialGate>
    </Screen>
  );
}

function Codes() {
  const { color } = useTokens();
  const styles = useStyles();
  const { userId } = useSocial();
  const [codes, setCodes] = useState<AccessCode[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async () => {
    if (!userId) return;
    try {
      setCodes(await myCodes(userId));
      setProblem(null);
    } catch (error) {
      setProblem(toSocialError(error).message);
      setCodes((current) => current ?? []);
    }
  }, [userId]);

  // Loads while the screen is in view, and follows redemptions live.
  useFocusEffect(
    useCallback(() => {
      void load();
      if (!userId) return;
      // Several codes change at once when a purchase lands: reload once they settle.
      const stop = subscribeToMyCodes(userId, () => {
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => void load(), 600);
      });
      return () => {
        stop();
        if (timer.current) clearTimeout(timer.current);
      };
    }, [userId, load]),
  );

  const groups = useMemo(() => {
    const shown = (codes ?? []).filter((c) => filter === 'all' || c.status === filter);
    const byPurchase = new Map<string, AccessCode[]>();
    for (const code of shown) {
      const key = code.reference ?? 'other';
      byPurchase.set(key, [...(byPurchase.get(key) ?? []), code]);
    }
    return [...byPurchase.entries()].map(([reference, list]) => ({ reference, list: [...list].sort((a, b) => a.code.localeCompare(b.code)), at: Math.max(...list.map((c) => c.createdAt)) }));
  }, [codes, filter]);

  if (codes === null) return <SkeletonList count={4} />;
  const unused = codes.filter((c) => c.status === 'unused').length;
  const redeemed = codes.length - unused;

  if (!codes.length) {
    return (
      <>
        {problem ? <StatusBanner tone="warning" label={problem} /> : null}
        <EmptyState
          icon="ticket"
          title="No codes yet"
          body="Tutorial centres and study groups can buy Complete Applicant Pass codes in bulk, from ₦1,600 a code, and hand one to each student."
          action="Buy bulk codes"
          onAction={() => openUnlock('bulk')}
        />
      </>
    );
  }

  return (
    <>
      <Reveal>
        <Card variant="hero" accent={ACCENT} style={styles.summary}>
          <AppText variant="title">{unused} unused</AppText>
          <AppText variant="small" color={color.textMuted}>
            {redeemed} redeemed of {codes.length}. Each code works once: send one to each student. Badges update as students redeem them.
          </AppText>
          <View style={styles.actions}>
            <Button label="Buy more codes" icon="ticket" compact onPress={() => openUnlock('bulk')} />
          </View>
        </Card>
      </Reveal>
      {problem ? <StatusBanner tone="warning" label={problem} /> : null}
      <ChipBar
        items={[
          { value: 'all', label: `All ${codes.length}` },
          { value: 'unused', label: `Unused ${unused}` },
          { value: 'redeemed', label: `Redeemed ${redeemed}` },
        ]}
        value={filter}
        onChange={setFilter}
        accent={ACCENT}
        inset={0}
        accessibilityLabel="Show codes"
      />
      {groups.map((group) => (
        <View key={group.reference} style={styles.group}>
          <SectionHeader title={`${group.list.length} code${group.list.length === 1 ? '' : 's'} · bought ${day(group.at)}`} />
          {group.list.map((code) => (
            <Card key={code.id} style={styles.card}>
              <View style={styles.row}>
                <AppText variant="bodyStrong" style={styles.code} selectable accessibilityLabel={`Code ${code.code.split('').join(' ')}`}>
                  {code.code}
                </AppText>
                <StatusPill label={code.status === 'unused' ? 'Unused' : 'Redeemed'} tone={code.status === 'unused' ? 'success' : 'neutral'} icon={code.status === 'unused' ? 'ticket' : 'check'} />
              </View>
              {code.status === 'redeemed' && code.redeemedAt ? (
                <AppText variant="caption" color={color.textMuted}>
                  Redeemed {day(code.redeemedAt)}
                </AppText>
              ) : null}
              {code.status === 'unused' ? (
                <View style={styles.actions}>
                  <CopyButton text={code.code} />
                  <Button label="WhatsApp" icon="send" variant="secondary" compact onPress={() => void sendOnWhatsApp(code.code)} />
                </View>
              ) : null}
            </Card>
          ))}
        </View>
      ))}
    </>
  );
}

const useStyles = createStyles(() => ({
  summary: { gap: space.sm },
  group: { gap: space.sm },
  card: { gap: space.sm },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
  code: { letterSpacing: 1.2, flexShrink: 1 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, alignItems: 'center' },
}));
