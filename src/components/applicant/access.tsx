import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';

import { AppText } from '@/components/text';
import { TextField } from '@/components/ui';
import { openUnlock } from '@/components/unlock-feature-modal';
import { freeDrillStatus, type FreeDrillStatus } from '@/services/applicant/bank';
import { refreshMistakeCount, useMistakeCount } from '@/services/applicant/mistake-count';
import { useEntitlements, type EntitlementKey } from '@/services/entitlements';
import { appAlocKey, getAlocKey, setAlocKey } from '@/services/questionBank';
import { toSocialError } from '@/services/social/client';
import { useSocial } from '@/store/social-store';
import { createStyles, useTokens } from '@/theme';
import { space } from '@/theme/tokens';
import { StatusPill } from '@/ui/badges';
import { BottomSheet } from '@/ui/bottom-sheet';
import { Button } from '@/ui/button';
import { StatusBanner } from '@/ui/status-banner';
import { AUTOFILL_OFF } from '@/utils/autofill';
import { confirmAction } from '@/utils/confirm';
import { haptic } from '@/utils/haptics';
import { openPortal } from '@/utils/portal';

const day = (ms: number) => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });

/** When the next free drill opens: midnight UTC, in the phone's time. */
export function nextFreeDrillAt(resetsAt: number | null, now = Date.now()) {
  if (resetsAt && resetsAt > now) return resetsAt;
  const d = new Date(now);
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
}

export const timeOf = (ms: number) => new Date(ms).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });

/** When a pass ends, counting a Complete Applicant Pass that includes it. */
export function passEnds(passes: ReturnType<typeof useEntitlements>, key: EntitlementKey): number | null | undefined {
  const own = passes.endsAt(key);
  const all = key === 'applicant_all_access' ? undefined : passes.endsAt('applicant_all_access');
  if (own === null || all === null) return null;
  if (own === undefined) return all;
  if (all === undefined) return own;
  return Math.max(own, all);
}

/** What a student reads while the server doesn't have the past-question tables yet. */
export const DRILLS_SETTING_UP = 'Past-question drills are still being set up. Practise in the free UTME simulator meanwhile.';

/** Today's free drill, read from the server (so clearing the app doesn't reset it). Reloads when the screen comes back into view. */
export function useFreeDrill() {
  const { userId, configured } = useSocial();
  const passes = useEntitlements();
  const [status, setStatus] = useState<FreeDrillStatus | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  /** The server doesn't have the past-question tables yet (its setup SQL hasn't been run). */
  const [settingUp, setSettingUp] = useState(false);

  const load = useCallback(async () => {
    if (!userId || !configured) {
      setStatus(null);
      return;
    }
    try {
      setStatus(await freeDrillStatus());
      setProblem(null);
      setSettingUp(false);
    } catch (error) {
      const failure = toSocialError(error);
      setSettingUp(failure.kind === 'not_ready');
      setProblem(failure.kind === 'not_ready' ? null : failure.message);
    }
  }, [userId, configured]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const paid = passes.has('aloc_full_access');
  const left = status ? Math.max(0, status.limit - status.used) : null;
  return { signedIn: !!userId, configured, status, problem, settingUp, paid, left, reload: load };
}

const openSimulator = () => router.push('/cbt');

/** The line above a practice screen: the pass, or today's free drill, or signing in for one. */
export function DrillAccess({ free }: { free: ReturnType<typeof useFreeDrill> }) {
  const passes = useEntitlements();
  const styles = useStyles();
  if (free.paid) {
    const ends = passEnds(passes, 'aloc_full_access');
    return (
      <StatusPill
        label={`${passes.has('applicant_all_access') ? 'Complete Applicant Pass' : 'Exam & CBT Pack'}${ends ? ` · until ${day(ends)}` : ''}`}
        tone="success"
        icon="verified"
        style={styles.pill}
      />
    );
  }
  if (!free.configured) return null;
  if (!free.signedIn) {
    return (
      <StatusBanner
        tone="info"
        icon="login"
        label="Sign in for a free 10-question drill every day"
        detail="Sign in or create an account"
        onPress={() => router.push({ pathname: '/social/account', params: { next: 'back' } })}
      />
    );
  }
  if (free.settingUp) {
    return <StatusBanner tone="info" icon="clock" label="Past-question drills are still being set up" detail="Practise in the free UTME simulator meanwhile" onPress={openSimulator} />;
  }
  if (free.problem && !free.status) return <StatusBanner tone="warning" label={free.problem} />;
  if (free.left === null) return null;
  if (free.left > 0) {
    return <StatusBanner tone="success" icon="sparkles" label="Today's free drill is ready: 10 questions" detail="Worked solutions on the first 2. Answers checked as you go." />;
  }
  return (
    <StatusBanner
      tone="neutral"
      icon="clock"
      label={`Today's free drill is done. The next one opens at ${timeOf(nextFreeDrillAt(free.status?.resetsAt ?? null))}.`}
      detail="Unlock unlimited CBT"
      onPress={() => openUnlock('cbt')}
    />
  );
}

/** "You have N weak-topic questions waiting in your Mistake Vault", live. Hidden when there are none. */
export function MistakeVaultBadge() {
  const count = useMistakeCount();
  const passes = useEntitlements();
  const { userId } = useSocial();
  useFocusEffect(
    useCallback(() => {
      if (userId) void refreshMistakeCount();
    }, [userId]),
  );
  if (count <= 0) return null;
  const open = passes.has('mistake_de_bundle');
  return (
    <StatusBanner
      tone="warning"
      icon="target"
      label={`You have ${count} weak-topic question${count === 1 ? '' : 's'} waiting in your Mistake Vault`}
      detail={open ? 'Open the Mistake Vault' : 'Unlock timed weak-spot retakes'}
      onPress={() => (open ? router.push('/admission/mistakes') : openUnlock('mistakes'))}
    />
  );
}

/**
 * The student's own ALOC key, kept in secure storage on the phone and sent only to ALOC. Without
 * SchoolVault's shared key, new past questions need one; the bank still serves saved ones.
 */
export function AlocKeySheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { color } = useTokens();
  const styles = useStyles();
  const [saved, setSaved] = useState<boolean | null>(null);
  const [text, setText] = useState('');
  const [note, setNote] = useState<{ tone: 'success' | 'danger'; text: string } | null>(null);
  const shared = !!appAlocKey();

  useEffect(() => {
    if (!visible) return;
    let current = true;
    getAlocKey().then((key) => current && setSaved(!!key));
    return () => {
      current = false;
    };
  }, [visible]);

  const save = async () => {
    const key = text.trim();
    if (key.length < 8) {
      setNote({ tone: 'danger', text: 'That key looks too short. Copy the whole key from your ALOC dashboard.' });
      return;
    }
    await setAlocKey(key);
    haptic.success();
    setText('');
    setSaved(true);
    setNote({ tone: 'success', text: 'ALOC key saved in secure storage on this phone.' });
  };

  const remove = async () => {
    if (!(await confirmAction('Remove your ALOC key?', 'Questions already in SchoolVault stay available.', 'Remove'))) return;
    await setAlocKey(null);
    setSaved(false);
    setNote(null);
  };

  return (
    <BottomSheet visible={visible} onClose={onClose} title="Your own ALOC key" subtitle="Optional">
      <View style={styles.sheet}>
        <AppText variant="small" color={color.textMuted}>
          {shared
            ? 'SchoolVault fetches new past questions from ALOC for you. If you have your own free ALOC key, add it to use your own credits.'
            : 'New past questions come from ALOC. Add your own free ALOC key to fetch ones SchoolVault doesn’t have yet.'}{' '}
          The key stays in secure storage on this phone and is sent only to ALOC.
        </AppText>
        {saved ? (
          <>
            <StatusPill label="Your key is saved" tone="success" icon="key" style={styles.pill} />
            <Button label="Remove my ALOC key" variant="danger" compact onPress={() => void remove()} />
          </>
        ) : (
          <>
            <TextField icon="key" placeholder="Paste your ALOC API key" value={text} onChangeText={setText} secureTextEntry {...AUTOFILL_OFF} accessibilityLabel="ALOC API key" />
            <Button label="Save key" icon="lock" disabled={!text.trim()} onPress={() => void save()} />
            <Button label="Get a free key at aloc.com.ng" icon="openExternal" variant="ghost" onPress={() => openPortal('https://aloc.com.ng/docs', 'ALOC')} />
          </>
        )}
        {note ? <StatusBanner tone={note.tone} label={note.text} /> : null}
      </View>
    </BottomSheet>
  );
}

/** A problem starting a drill, with the one thing that fixes it. */
export function DrillProblemBanner({
  problem,
  onKey,
  onAi,
}: {
  problem: { text: string; action?: 'key' | 'signIn' | 'ai' | 'simulator'; unlock?: Parameters<typeof openUnlock>[0] } | null;
  onKey?: () => void;
  onAi?: () => void;
}) {
  if (!problem) return null;
  if (problem.unlock) {
    const feature = problem.unlock;
    return <StatusBanner tone="info" icon="lock" label={problem.text} detail="See passes" onPress={() => openUnlock(feature)} />;
  }
  if (problem.action === 'key' && onKey) return <StatusBanner tone="warning" icon="key" label={problem.text} detail="Add your own ALOC key" onPress={onKey} />;
  if (problem.action === 'signIn') {
    return <StatusBanner tone="info" icon="login" label={problem.text} detail="Sign in" onPress={() => router.push({ pathname: '/social/account', params: { next: 'back' } })} />;
  }
  if (problem.action === 'simulator') return <StatusBanner tone="info" icon="clock" label={problem.text} detail="Open the UTME simulator" onPress={openSimulator} />;
  if (problem.action === 'ai') return <StatusBanner tone="warning" icon="sparkles" label={problem.text} detail={onAi ? 'Write an AI Practice Drill' : 'Open AI settings'} onPress={onAi ?? (() => router.push('/ai-settings'))} />;
  return <StatusBanner tone="danger" label={problem.text} />;
}

const useStyles = createStyles(() => ({
  pill: { alignSelf: 'flex-start' },
  sheet: { gap: space.md },
}));
