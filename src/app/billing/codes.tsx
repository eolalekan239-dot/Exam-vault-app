import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Linking, Platform, ScrollView, View } from 'react-native';

import { CopyButton } from '@/components/copy-button';
import { Reveal } from '@/components/motion';
import { Screen, StackHeader } from '@/components/screen';
import { SocialGate } from '@/components/social';
import { AppText } from '@/components/text';
import { EmptyState, SectionHeader, TextField } from '@/components/ui';
import { openUnlock } from '@/components/unlock-feature-modal';
import { myReservedCodes, PACKAGE_PRODUCTS, reserveCode, type ReservedCode } from '@/services/applicant/orders';
import { ENTITLEMENT_LABEL, type EntitlementKey } from '@/services/entitlements';
import { codeMessage, myCodes, subscribeToMyCodes, type AccessCode } from '@/services/payments';
import { searchStudents } from '@/services/social/friends';
import { fetchAuthors } from '@/services/social/profiles';
import { toSocialError } from '@/services/social/client';
import type { AuthorSummary } from '@/services/social/types';
import { useSocial } from '@/store/social-store';
import { createStyles, useTokens } from '@/theme';
import { moduleAccent, radius, space } from '@/theme/tokens';
import { Avatar } from '@/ui/avatar';
import { StatusPill } from '@/ui/badges';
import { BottomSheet } from '@/ui/bottom-sheet';
import { Button } from '@/ui/button';
import { Card } from '@/ui/card';
import { ChipBar } from '@/ui/chip';
import { PressableScale } from '@/ui/pressable-scale';
import { SkeletonList } from '@/ui/skeleton';
import { StatusBanner } from '@/ui/status-banner';
import { haptic } from '@/utils/haptics';
import { STORE_BUILD, STORE_BUILD_NOTE } from '@/utils/storeBuild';

const ACCENT = moduleAccent.admission;
type Filter = 'all' | 'unused' | 'redeemed';

const day = (ms: number) => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

/** A code's name: its package, or the older pass it gives. */
function titleOf(code: Pick<AccessCode, 'entitlement' | 'isPackage'>) {
  if (code.isPackage) return PACKAGE_PRODUCTS.find((p) => p.key === code.entitlement)?.title ?? 'Question package';
  return ENTITLEMENT_LABEL[code.entitlement as EntitlementKey] ?? 'Complete Applicant Pass';
}

/** Sends one code in a WhatsApp message (WhatsApp's web link when the app isn't installed). */
async function sendOnWhatsApp(code: AccessCode) {
  const text = encodeURIComponent(codeMessage(code.code, titleOf(code), code.isPackage));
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
 * My purchased codes: every SV-XXXX-XXXX code bought in bulk, by purchase, each with a copy button,
 * a WhatsApp button, keeping a package code for a particular student, and whether it has been
 * redeemed (updated live). Codes another buyer kept for this student are at the top.
 */
export default function CodesScreen() {
  return (
    <Screen header={<StackHeader title="My purchased codes" subtitle="Package and pass codes" />}>
      <SocialGate needProfile={false} intro="Sign in to see the codes you bought.">
        {STORE_BUILD ? <StatusBanner tone="info" label={STORE_BUILD_NOTE} /> : <Codes />}
      </SocialGate>
    </Screen>
  );
}

function Codes() {
  const { color } = useTokens();
  const styles = useStyles();
  const { userId } = useSocial();
  const [codes, setCodes] = useState<AccessCode[] | null>(null);
  const [forMe, setForMe] = useState<ReservedCode[]>([]);
  const [people, setPeople] = useState<Record<string, AuthorSummary>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [keeping, setKeeping] = useState<AccessCode | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const load = useCallback(async () => {
    if (!userId) return;
    try {
      const [list, kept] = await Promise.all([myCodes(userId), myReservedCodes()]);
      setCodes(list);
      setForMe(kept);
      setProblem(null);
      const ids = [...new Set(list.map((c) => c.reservedFor).filter((id): id is string => !!id))];
      if (ids.length) {
        const found = await fetchAuthors(ids);
        setPeople(Object.fromEntries(found.map((p) => [p.id, p])));
      }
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

  const stopKeeping = async (code: AccessCode) => {
    const result = await reserveCode(code.id, null).catch((error) => ({ ok: false as const, message: toSocialError(error).message }));
    if (!result.ok) setProblem(result.message);
    else {
      haptic.success();
      void load();
    }
  };

  if (codes === null) return <SkeletonList count={4} />;
  const unused = codes.filter((c) => c.status === 'unused').length;
  const redeemed = codes.length - unused;

  const keptForYou = forMe.length ? (
    <>
      <Reveal>
        <SectionHeader title="Codes kept for you" />
      </Reveal>
      {forMe.map((code) => (
        <Card key={code.id} style={styles.card}>
          <View style={styles.row}>
            <AppText variant="bodyStrong" style={styles.flex}>
              {code.title}
            </AppText>
            <StatusPill label="For you" tone="success" icon="ticket" />
          </View>
          <AppText variant="caption" color={color.textMuted}>
            {code.code}
            {code.batch ? ` · ${code.batch}` : ''}
          </AppText>
          <Button label="Redeem and choose subjects" icon="key" compact onPress={() => router.push({ pathname: '/billing/package', params: { code: code.code } })} />
        </Card>
      ))}
    </>
  ) : null;

  if (!codes.length) {
    return (
      <>
        {keptForYou}
        {problem ? <StatusBanner tone="warning" label={problem} /> : null}
        <EmptyState
          icon="ticket"
          title="No codes bought yet"
          body="Tutorial centres and study groups can buy package codes and hand one to each student. 10 or more codes cost less each."
          action="Buy codes"
          onAction={() => openUnlock('bulk')}
        />
      </>
    );
  }

  return (
    <>
      {keptForYou}
      <Reveal>
        <Card variant="hero" accent={ACCENT} style={styles.summary}>
          <AppText variant="title">{unused} unused</AppText>
          <AppText variant="small" color={color.textMuted}>
            {redeemed} redeemed of {codes.length}. Each code works once: send one to each student, or keep it for one student so only they can redeem it. Badges update as students redeem them.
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
          <SectionHeader title={`${group.list.length} ${titleOf(group.list[0])} code${group.list.length === 1 ? '' : 's'} · bought ${day(group.at)}`} />
          {group.list.map((code) => {
            const kept = code.reservedFor ? people[code.reservedFor] : undefined;
            return (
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
                {code.status === 'unused' && code.reservedFor ? (
                  <AppText variant="caption" color={color.textMuted}>
                    Kept for {kept ? `${kept.display_name} (@${kept.username})` : 'a student'}: only they can redeem it.
                  </AppText>
                ) : null}
                {code.status === 'unused' ? (
                  <View style={styles.actions}>
                    <CopyButton text={code.code} />
                    <Button label="WhatsApp" icon="send" variant="secondary" compact onPress={() => void sendOnWhatsApp(code)} />
                    {code.isPackage ? (
                      code.reservedFor ? (
                        <Button label="Stop keeping" icon="close" variant="ghost" compact onPress={() => void stopKeeping(code)} />
                      ) : (
                        <Button label="Keep for a student" icon="personAdd" variant="ghost" compact onPress={() => setKeeping(code)} />
                      )
                    ) : null}
                  </View>
                ) : null}
              </Card>
            );
          })}
        </View>
      ))}
      <KeepSheet
        code={keeping}
        onClose={() => setKeeping(null)}
        onKept={() => {
          setKeeping(null);
          void load();
        }}
      />
    </>
  );
}

/** Finding a student by @username to keep a package code for them. */
function KeepSheet({ code, onClose, onKept }: { code: AccessCode | null; onClose: () => void; onKept: () => void }) {
  const { color } = useTokens();
  const styles = useStyles();
  const { userId } = useSocial();
  const [text, setText] = useState('');
  const [found, setFound] = useState<{ term: string; list: AuthorSummary[] }>({ term: '', list: [] });
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  useEffect(() => {
    const term = text.trim();
    if (!userId || term.length < 2) return;
    let alive = true;
    const timer = setTimeout(() => {
      searchStudents(term, userId)
        .then((list) => alive && setFound({ term, list }))
        .catch((error) => alive && setProblem(toSocialError(error).message));
    }, 300);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [text, userId]);

  const keep = async (student: AuthorSummary) => {
    if (!code || busy) return;
    setBusy(student.id);
    setProblem(null);
    try {
      const result = await reserveCode(code.id, student.id);
      if (result.ok) {
        haptic.success();
        setText('');
        setFound({ term: '', list: [] });
        onKept();
      } else setProblem(result.message);
    } catch (error) {
      setProblem(toSocialError(error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <BottomSheet
      visible={!!code}
      onClose={onClose}
      title="Keep for a student"
      subtitle={code ? `${code.code}: only the student you choose can redeem it. You can stop keeping it while it's unused.` : undefined}
      snapPoints={[0.8]}>
      {/* The matches scroll under the search box, above the keyboard; a tap on one works with the keyboard up. */}
      <ScrollView contentContainerStyle={styles.list} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <TextField icon="search" placeholder="Their @username or name" value={text} onChangeText={setText} autoCapitalize="none" autoCorrect={false} accessibilityLabel="Find a student" />
        {problem ? <StatusBanner tone="warning" label={problem} /> : null}
        {text.trim().length >= 2 && found.term === text.trim() && !found.list.length ? (
          <AppText variant="small" color={color.textMuted}>
            No students found yet. They need a SchoolVault profile.
          </AppText>
        ) : null}
        {(found.term === text.trim() ? found.list : []).map((student) => (
          <PressableScale key={student.id} onPress={() => void keep(student)} disabled={!!busy} accessibilityRole="button" accessibilityLabel={`Keep for ${student.display_name}, @${student.username}`} style={styles.person}>
            <Avatar name={student.display_name} url={student.avatar_url} size={36} />
            <View style={styles.flex}>
              <AppText variant="bodyStrong">{student.display_name}</AppText>
              <AppText variant="caption" color={color.textMuted}>
                @{student.username}
                {student.school_name ? ` · ${student.school_name}` : ''}
              </AppText>
            </View>
            {busy === student.id ? <AppText variant="caption">Keeping…</AppText> : null}
          </PressableScale>
        ))}
      </ScrollView>
    </BottomSheet>
  );
}

const useStyles = createStyles((c) => ({
  summary: { gap: space.sm },
  group: { gap: space.sm },
  card: { gap: space.sm },
  list: { gap: space.sm },
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
  code: { letterSpacing: 1.2, flexShrink: 1 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, alignItems: 'center' },
  person: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.sm, borderRadius: radius.input, backgroundColor: c.surfaceRaised },
}));
