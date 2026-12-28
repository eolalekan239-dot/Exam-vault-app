import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';

import { openUnlock } from '@/components/unlock-feature-modal';
import { freeDrillStatus, type FreeDrillStatus } from '@/services/applicant/bank';
import { refreshMistakeCount, useMistakeCount } from '@/services/applicant/mistake-count';
import { refreshPacks, useApplicantAccess } from '@/services/applicant/packs';
import { useEntitlements, type EntitlementKey } from '@/services/entitlements';
import { toSocialError } from '@/services/social/client';
import { useSocial } from '@/store/social-store';
import { createStyles } from '@/theme';
import { StatusPill } from '@/ui/badges';
import { StatusBanner } from '@/ui/status-banner';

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

/** Today's free drill, read from the server (so clearing the app doesn't reset it). Reloads when the screen comes back into view, with the student's packages. */
export function useFreeDrill() {
  const { userId, configured } = useSocial();
  const access = useApplicantAccess();
  const [status, setStatus] = useState<FreeDrillStatus | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  /** The server doesn't have the past-question tables yet (its setup SQL hasn't been run). */
  const [settingUp, setSettingUp] = useState(false);

  const load = useCallback(async () => {
    if (!userId || !configured) {
      setStatus(null);
      return;
    }
    void refreshPacks();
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

  /** A package or an older pass opens past questions for some exam. */
  const paid = access.has('questions');
  const left = status ? Math.max(0, status.limit - status.used) : null;
  /** No free drill is left today for this exam and subject (asking again for today's own subject gives it back). */
  const doneFor = (exam: string, subject: string) => left === 0 && !(status?.exam === exam && status?.subject === subject);
  return { signedIn: !!userId, configured, status, problem, settingUp, paid, left, doneFor, reload: load };
}

const openSimulator = () => router.push('/cbt');

/** The line above a practice screen: the pass or packages, or today's free drill, or signing in for one. */
export function DrillAccess({
  free,
  showUnlock = true,
}: {
  free: ReturnType<typeof useFreeDrill>;
  /** False when the screen has its own Unlock unlimited CBT button just below, so it isn't said twice. */
  showUnlock?: boolean;
}) {
  const passes = useEntitlements();
  const access = useApplicantAccess();
  const styles = useStyles();
  if (access.legacy) {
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
  if (access.activePacks.length) {
    const first = access.activePacks[0];
    const more = access.activePacks.length - 1;
    return (
      <StatusPill
        label={`${first.title}${first.expiresAt ? ` · until ${day(first.expiresAt)}` : ''}${more ? ` · +${more} more` : ''}`}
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
      detail={showUnlock ? 'Unlock unlimited CBT' : undefined}
      onPress={showUnlock ? () => openUnlock('cbt') : undefined}
    />
  );
}

/** "You have N weak-topic questions waiting in your Mistake Vault", live. Hidden when there are none. */
export function MistakeVaultBadge() {
  const count = useMistakeCount();
  const access = useApplicantAccess();
  const { userId } = useSocial();
  useFocusEffect(
    useCallback(() => {
      if (userId) void refreshMistakeCount();
    }, [userId]),
  );
  if (count <= 0) return null;
  const open = access.has('mistake_vault');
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

/** A problem starting a drill, with the one thing that fixes it. */
export function DrillProblemBanner({
  problem,
  onAi,
}: {
  problem: { text: string; action?: 'signIn' | 'ai' | 'simulator'; unlock?: Parameters<typeof openUnlock>[0] } | null;
  onAi?: () => void;
}) {
  if (!problem) return null;
  if (problem.unlock) {
    const feature = problem.unlock;
    return <StatusBanner tone="info" icon="lock" label={problem.text} detail="See packages" onPress={() => openUnlock(feature)} />;
  }
  if (problem.action === 'signIn') {
    return <StatusBanner tone="info" icon="login" label={problem.text} detail="Sign in" onPress={() => router.push({ pathname: '/social/account', params: { next: 'back' } })} />;
  }
  if (problem.action === 'simulator') return <StatusBanner tone="info" icon="clock" label={problem.text} detail="Open the UTME simulator" onPress={openSimulator} />;
  if (problem.action === 'ai') return <StatusBanner tone="warning" icon="sparkles" label={problem.text} detail={onAi ? 'Write an AI Practice Drill' : 'Open AI settings'} onPress={onAi ?? (() => router.push('/ai-settings'))} />;
  return <StatusBanner tone="danger" label={problem.text} />;
}

const useStyles = createStyles(() => ({
  pill: { alignSelf: 'flex-start' },
}));
