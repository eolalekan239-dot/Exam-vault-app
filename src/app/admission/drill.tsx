import { router, useLocalSearchParams, usePreventRemove } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import { AskAiInline } from '@/components/ai';
import { QuestionGridSheet, QuestionView, SolutionCard, TimerPill } from '@/components/cbt';
import { Icon } from '@/components/icon';
import { ProgressBar, Reveal, ScoreRing, stepEntering } from '@/components/motion';
import { Screen, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { EmptyState, IconButton, SectionHeader } from '@/components/ui';
import { openUnlock } from '@/components/unlock-feature-modal';
import { useAiWriter } from '@/hooks/use-ai-writer';
import type { AiFocus } from '@/services/ai/types';
import { explanationsFor, logAnswers, saveExplanation, type DrillQuestion } from '@/services/applicant/bank';
import { EXPLAIN_SYSTEM, explainPrompt, stepsFromText } from '@/services/applicant/drills';
import { EXAM_LABEL, type ApplicantExam } from '@/services/applicant/exams';
import { refreshMistakeCount, useMistakeCount } from '@/services/applicant/mistake-count';
import { OfflineLocked, offlineSupported, saveOfflinePack } from '@/services/applicant/offline';
import { drillPackId, FREE_SOLUTIONS, getDrill, setSolution, type DrillSession } from '@/services/applicant/session';
import { useApplicantAccess } from '@/services/applicant/packs';
import { makePackMeta } from '@/services/questionBank';
import { useStore } from '@/store/app-store';
import { createStyles, useMotion, useTokens } from '@/theme';
import { alpha, moduleAccent, radius, space } from '@/theme/tokens';
import { StatusPill } from '@/ui/badges';
import { Button } from '@/ui/button';
import { Card } from '@/ui/card';
import { StatusBanner } from '@/ui/status-banner';
import type { BankItem } from '@/utils/cbtSession';
import { confirmAction } from '@/utils/confirm';
import { haptic } from '@/utils/haptics';
import { STORE_BUILD } from '@/utils/storeBuild';

const ACCENT = moduleAccent.admission;
const REVIEW_PAGE = 15;

type Finished = { at: number; reason: 'submit' | 'time' };

/** When the next free drill opens: midnight UTC, in the phone's time. */
function nextFreeDrill(now = Date.now()) {
  const d = new Date(now);
  const next = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
  return new Date(next).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

/**
 * An Applicant drill: the daily free drill (answers checked as you go, worked solutions on its
 * first two questions), a pass holder's practice or timed set, an offline pack, or a Mistake Vault
 * retake. Answers go to the Mistake Vault when it ends.
 */
export default function DrillScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [session] = useState(() => getDrill(id));
  if (!session || !session.items.length) {
    return (
      <Screen header={<StackHeader title="Drill" />}>
        <EmptyState
          icon="timer"
          title="This drill has ended"
          body="Drills aren't kept once SchoolVault closes. Start a new one from Exam practice."
          action="Exam practice"
          onAction={() => router.replace('/admission/practice')}
        />
      </Screen>
    );
  }
  return <Drill session={session} />;
}

function Drill({ session }: { session: DrillSession }) {
  const { color, accents } = useTokens();
  const tone = accents[ACCENT];
  const styles = useStyles();
  const level = useMotion();
  const { data } = useStore();
  const access = useApplicantAccess();
  /** The question's worked solution comes with an older pass or a package for its paper. */
  const explained = (d: DrillQuestion) => access.explains(d.exam || session.exam, d.question.subject, d.question.year);

  const [items, setItems] = useState(session.items);
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [checked, setChecked] = useState<string[]>([]);
  const [aiSolved, setAiSolved] = useState<string[]>([]);
  const [startedAt] = useState(() => Date.now());
  const [now, setNow] = useState(startedAt);
  const [finished, setFinished] = useState<Finished | null>(null);
  const [grid, setGrid] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const logged = useRef(false);
  const fetched = useRef(false);

  const total = items.length;
  const deadline = session.timed && session.minutes ? startedAt + session.minutes * 60_000 : null;
  const remaining = deadline !== null ? Math.max(0, Math.round((deadline - now) / 1000)) : null;
  const pack = useMemo(
    () =>
      makePackMeta(
        drillPackId(session.id),
        session.title,
        session.items.map((d) => d.question),
        'bank',
        undefined,
        session.exam.toLowerCase(),
      ),
    [session],
  );
  const bankItems: BankItem[] = useMemo(() => items.map((d) => ({ key: d.hash, pack, question: d.question })), [items, pack]);

  /** Whether the worked solution of question i may be shown (or written). */
  const canSee = (i: number, d: DrillQuestion) =>
    explained(d) || i < session.solutionsShown || (session.kind === 'retake' && !!d.question.s?.length) || aiSolved.includes(d.hash);

  const putSteps = useCallback(
    (found: Record<string, string[]>) => {
      for (const [hash, steps] of Object.entries(found)) setSolution(session.id, hash, steps);
      setItems((list) => list.map((d) => (found[d.hash] ? { ...d, hasExplanation: true, question: { ...d.question, s: found[d.hash] } } : d)));
    },
    [session.id],
  );

  // With a pass or a package for these papers (bought before or during the drill): fetch the saved
  // worked solutions they're missing; the server sends only those the student's holdings cover.
  // Mistake Vault questions don't record whether the bank has one, so a retake asks for all of them.
  const retake = session.kind === 'retake';
  const missing = items.filter((d) => explained(d) && !d.question.s?.length && (d.hasExplanation || retake)).map((d) => d.hash);
  const missingKey = missing.join(',');
  useEffect(() => {
    if (!missingKey || fetched.current) return;
    fetched.current = true;
    explanationsFor(missingKey.split(','))
      .then(putSteps)
      .catch(() => {
        fetched.current = false;
      });
  }, [missingKey, putSteps]);

  // The clock, in a timed drill: when it runs out, the drill ends.
  useEffect(() => {
    if (deadline === null || finished) return;
    const timer = setInterval(() => {
      const t = Date.now();
      setNow(t);
      if (t >= deadline) {
        haptic.error();
        setFinished((current) => current ?? { at: t, reason: 'time' });
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [deadline, finished]);

  const sendAnswers = useCallback(() => {
    if (logged.current) return;
    logged.current = true;
    const list = items.filter((d) => answers[d.hash] !== undefined).map((d) => ({ item: d, correct: answers[d.hash] === d.question.k }));
    if (!list.length) return;
    logAnswers(list)
      .then(() => refreshMistakeCount())
      .catch(() => {
        // Offline or not set up: the drill still counts; the vault misses these.
      });
  }, [items, answers]);

  const finish = useCallback(
    (reason: Finished['reason']) => {
      setFinished((current) => current ?? { at: Date.now(), reason });
    },
    [],
  );

  useEffect(() => {
    if (finished) sendAnswers();
  }, [finished, sendAnswers]);

  usePreventRemove(!finished && !leaving, ({ repeat }) => {
    confirmAction(
      session.kind === 'free' ? 'Leave the free drill?' : 'Leave this drill?',
      session.kind === 'free'
        ? "Today's free drill ends if you leave. Questions you got wrong so far go to your Mistake Vault."
        : 'Questions you got wrong so far go to your Mistake Vault.',
      'Leave',
    ).then((ok) => {
      if (!ok) return;
      sendAnswers();
      setLeaving(true);
      repeat();
    });
  });

  if (finished) {
    return <Results session={session} items={items} bankItems={bankItems} answers={answers} finished={finished} canSee={canSee} onSteps={putSteps} onAiSolved={(hash) => setAiSolved((list) => [...list, hash])} aiSolved={aiSolved} />;
  }

  const d = items[Math.min(index, total - 1)];
  const item = bankItems[Math.min(index, total - 1)];
  const picked = answers[d.hash];
  const isChecked = !session.timed && checked.includes(d.hash);
  const answered = Object.keys(answers).length;
  const isLast = index >= total - 1;
  const visible = canSee(index, d);
  const focus: AiFocus = { kind: 'question', packId: pack.id, questionId: d.question.id, position: `${index + 1} of ${total}`, chosen: picked, revealed: isChecked };

  const pick = (option: number) => {
    if (isChecked) return;
    haptic.select();
    setAnswers((current) => ({ ...current, [d.hash]: option }));
    if (!session.timed) {
      setChecked((current) => [...current, d.hash]);
      if (option === d.question.k) haptic.success();
      else haptic.error();
    }
  };

  const submit = async () => {
    const left = total - answered;
    if (session.timed) {
      const ok = await confirmAction(
        'Submit your answers?',
        left ? `${left} ${left === 1 ? 'question is' : 'questions are'} not answered yet.` : 'You have answered every question.',
        'Submit',
        false,
      );
      if (!ok) return;
    }
    haptic.success();
    finish('submit');
  };

  const subtitle = `${EXAM_LABEL[session.exam]} · ${
    session.kind === 'free' ? 'Free daily drill' : session.kind === 'retake' ? 'Mistake Vault retake' : session.timed ? 'Timed' : 'Practice'
  }`;

  return (
    <Screen
      header={
        <StackHeader
          title={session.title}
          subtitle={subtitle}
          backIcon="close"
          ai={session.timed ? false : focus}
          right={
            <View style={styles.headerRight}>
              {remaining !== null ? <TimerPill seconds={remaining} /> : null}
              <IconButton icon="grid" label="All questions" size={40} onPress={() => setGrid(true)} />
            </View>
          }
        />
      }>
      <View style={styles.progressRow}>
        <ProgressBar value={(session.timed ? answered : checked.length) / total} color={tone.solid} style={styles.flex} />
        <AppText variant="caption" color={color.textMuted}>
          {index + 1}/{total}
        </AppText>
      </View>
      {session.kind === 'free' ? (
        <StatusPill
          label={index < FREE_SOLUTIONS ? 'Worked solution included' : 'Answer shown · solution locked'}
          tone={index < FREE_SOLUTIONS ? 'success' : 'neutral'}
          icon={index < FREE_SOLUTIONS ? 'checkCircle' : 'lock'}
          style={styles.pill}
        />
      ) : null}
      {d.ai ? <StatusPill label="AI Practice Drill · written by SchoolVault AI" tone="info" icon="sparkles" style={styles.pill} /> : null}

      <Animated.View key={d.hash} entering={stepEntering(level)} style={styles.question}>
        <QuestionView item={item} number={index + 1} total={total} picked={picked} reveal={isChecked} onPick={pick} dataSaver={data.dataSaver} />
      </Animated.View>

      {isChecked ? (
        visible ? (
          <View style={styles.solution}>
            <SolutionCard question={d.question} picked={picked} />
            {aiSolved.includes(d.hash) ? <AiNote /> : null}
            {!d.question.s?.length ? (
              <WriteSolution
                item={d}
                exam={session.exam}
                onSteps={(steps) => {
                  putSteps({ [d.hash]: steps });
                  setAiSolved((list) => [...list, d.hash]);
                }}
              />
            ) : null}
            <AskAiInline label="Ask SchoolVault AI about it" prompt="Explain this question step by step." focus={focus} />
          </View>
        ) : (
          <LockedSolution right={picked === d.question.k} answer={`${String.fromCharCode(65 + d.question.k)}: ${d.question.o[d.question.k]}`} />
        )
      ) : null}

      <View style={styles.nav}>
        <Button label="Previous" icon="back" variant="secondary" compact disabled={index === 0} onPress={() => setIndex((i) => Math.max(0, i - 1))} />
        {isLast ? (
          <Button label={session.timed ? 'Submit' : 'See results'} icon="checkCircle" compact disabled={!session.timed && !isChecked} onPress={submit} />
        ) : (
          <Button
            label="Next"
            iconRight="forward"
            compact
            disabled={!session.timed && !isChecked}
            onPress={() => {
              haptic.tap();
              setIndex((i) => Math.min(total - 1, i + 1));
            }}
          />
        )}
      </View>
      {!session.timed && !isChecked ? (
        <AppText variant="caption" color={color.textMuted} style={styles.center}>
          Pick an answer to check it.
        </AppText>
      ) : null}

      <QuestionGridSheet
        visible={grid}
        onClose={() => setGrid(false)}
        questions={bankItems}
        answers={answers}
        flags={[]}
        index={index}
        onJump={(i) => {
          setIndex(i);
          setGrid(false);
        }}
        onSubmit={() => {
          setGrid(false);
          void submit();
        }}
        submitLabel={session.timed ? 'Submit answers' : 'See results'}
      />
    </Screen>
  );
}

/** Where a free drill's solutions stop: the answer is shown, the working is locked. */
function LockedSolution({ right, answer }: { right: boolean; answer: string }) {
  const { color, accents } = useTokens();
  const styles = useStyles();
  return (
    <Card style={styles.locked} accessibilityLabel="Worked solution locked">
      <View style={styles.lockedHead}>
        <Icon name={right ? 'checkCircle' : 'info'} size={18} color={right ? color.success : accents[ACCENT].fg} />
        <AppText variant="bodyStrong" color={right ? color.success : color.text} style={styles.flex}>
          {right ? 'Correct!' : `The answer is ${answer}`}
        </AppText>
      </View>
      <View style={styles.blurBox} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        {[0.94, 0.8, 0.88, 0.6].map((width, i) => (
          <View key={i} style={[styles.blurLine, { width: `${Math.round(width * 100)}%` }]} />
        ))}
        <View style={styles.lockBadge}>
          <Icon name="lock" size={14} color={accents[ACCENT].fg} />
          <AppText variant="smallStrong">Step-by-step solution locked</AppText>
        </View>
      </View>
      <AppText variant="small" color={color.textMuted}>
        Your free drill shows the worked solutions for questions 1 and 2. A package for the paper shows them for every question.
      </AppText>
      <Button label={STORE_BUILD ? 'About full solutions' : 'Unlock Full Solutions & Unlimited CBT'} icon="lockOpen" onPress={() => openUnlock('solutions')} />
    </Card>
  );
}

function AiNote() {
  const { color } = useTokens();
  return (
    <AppText variant="caption" color={color.textMuted}>
      Worked solution written by SchoolVault AI and shared with other students. Check it against your textbook.
    </AppText>
  );
}

/** For a question with no worked solution yet: SchoolVault AI writes one, and the bank keeps it. */
function WriteSolution({ item, exam, onSteps }: { item: DrillQuestion; exam: ApplicantExam; onSteps: (steps: string[]) => void }) {
  const writer = useAiWriter();
  const [problem, setProblem] = useState<string | null>(null);
  const styles = useStyles();
  const write = async () => {
    setProblem(null);
    const text = await writer.write({ system: EXPLAIN_SYSTEM, prompt: explainPrompt(item.question, exam), maxOutputTokens: 1200 });
    if (!text) return;
    const steps = stepsFromText(text);
    writer.reset();
    if (!steps.length) {
      setProblem("SchoolVault AI didn't explain it clearly. Try again.");
      return;
    }
    haptic.success();
    onSteps(steps);
    void saveExplanation(item.hash, steps);
  };
  return (
    <View style={styles.writer}>
      <Button
        label={writer.phase === 'running' ? 'Writing the solution…' : 'Write the worked solution with SchoolVault AI'}
        icon="sparkles"
        variant="secondary"
        loading={writer.phase === 'running'}
        onPress={() => void write()}
      />
      {writer.phase === 'running' && writer.text ? (
        <AppText variant="small" selectable>
          {writer.text}
        </AppText>
      ) : null}
      {writer.phase === 'failed' ? (
        <StatusBanner
          tone="danger"
          label={writer.failure?.text ?? 'Something went wrong. Try again.'}
          detail={writer.failure?.fix ? 'Open AI settings' : undefined}
          onPress={writer.failure?.fix ? () => router.push('/ai-settings') : undefined}
        />
      ) : null}
      {problem ? <StatusBanner tone="warning" label={problem} /> : null}
    </View>
  );
}

function Results({
  session,
  items,
  bankItems,
  answers,
  finished,
  canSee,
  onSteps,
  onAiSolved,
  aiSolved,
}: {
  session: DrillSession;
  items: DrillQuestion[];
  bankItems: BankItem[];
  answers: Record<string, number>;
  finished: Finished;
  canSee: (i: number, d: DrillQuestion) => boolean;
  onSteps: (found: Record<string, string[]>) => void;
  onAiSolved: (hash: string) => void;
  aiSolved: string[];
}) {
  const { color, accents } = useTokens();
  const styles = useStyles();
  const { data } = useStore();
  const access = useApplicantAccess();
  const mistakes = useMistakeCount();
  const [shown, setShown] = useState(REVIEW_PAGE);
  const [filter, setFilter] = useState<'all' | 'wrong'>('all');
  const [offline, setOffline] = useState<{ state: 'idle' | 'saving' | 'saved' } | { state: 'failed'; message: string }>({ state: 'idle' });

  const total = items.length;
  const correct = items.filter((d) => answers[d.hash] === d.question.k).length;
  const ratio = total ? correct / total : 0;
  const verdict = ratio >= 0.8 ? 'Excellent work!' : ratio >= 0.5 ? 'Good effort!' : 'Keep practising';
  const subject = items[0]?.question.subject;
  const free = session.kind === 'free' && !(subject && access.covers(session.exam, subject));
  const vaultOpen = access.has('mistake_vault');
  // Encrypted offline packs come with the older passes only; packages are practised online.
  const canSaveOffline = session.kind === 'paid' && offlineSupported() && access.has('offline') && !!access.uid;
  const review = items.map((d, i) => ({ d, i })).filter(({ d }) => filter === 'all' || answers[d.hash] !== d.question.k);

  const saveOffline = async () => {
    if (!access.uid) return;
    setOffline({ state: 'saving' });
    try {
      await saveOfflinePack(access.uid, { title: session.title, exam: session.exam, questions: items });
      haptic.success();
      setOffline({ state: 'saved' });
    } catch (error) {
      setOffline({ state: 'failed', message: error instanceof OfflineLocked ? error.message : "It couldn't be saved on this phone. Try again." });
    }
  };

  return (
    <Screen header={<StackHeader title="Results" subtitle={session.title} backIcon="close" />}>
      <Reveal>
        <View style={styles.results}>
          <ScoreRing value={ratio} size={150}>
            <AppText variant="display">
              {correct}/{total}
            </AppText>
            <AppText variant="small">{Math.round(ratio * 100)}%</AppText>
          </ScoreRing>
          <AppText variant="title">{verdict}</AppText>
          {finished.reason === 'time' ? (
            <AppText variant="small" color={color.textMuted}>
              Time ran out, so your answers were submitted.
            </AppText>
          ) : null}
        </View>
      </Reveal>

      {mistakes > 0 ? (
        <Reveal index={1}>
          <StatusBanner
            tone="warning"
            icon="target"
            label={`You have ${mistakes} weak-topic question${mistakes === 1 ? '' : 's'} waiting in your Mistake Vault`}
            detail={vaultOpen ? 'Open the Mistake Vault' : 'Retake them against the clock'}
            onPress={() => (vaultOpen ? router.push('/admission/mistakes') : openUnlock('mistakes'))}
          />
        </Reveal>
      ) : null}

      {free ? (
        <Reveal index={2}>
          <Card variant="hero" accent={ACCENT} style={styles.card}>
            <AppText variant="title">{STORE_BUILD ? 'Full solutions come with a package' : 'Unlock Full Solutions & Unlimited CBT'}</AppText>
            <AppText variant="small" color={color.textMuted}>
              A question package opens sets of up to 100 questions with worked solutions, from the subjects and years you choose. The Complete Applicant Package adds
              timed CBT, the UTME mock, the Mistake Vault and the Points Calculator.
            </AppText>
            <Button label={STORE_BUILD ? 'About packages' : 'See packages'} icon="lockOpen" onPress={() => openUnlock('solutions')} />
            <AppText variant="caption" color={color.textMuted}>
              Your next free drill opens at {nextFreeDrill(finished.at)}.
            </AppText>
          </Card>
        </Reveal>
      ) : null}

      <Reveal index={3} style={styles.actions}>
        {canSaveOffline && offline.state !== 'saved' ? (
          <Button label="Save for offline" icon="download" variant="secondary" loading={offline.state === 'saving'} onPress={() => void saveOffline()} />
        ) : null}
        <Button label={session.kind === 'retake' ? 'Back to the Mistake Vault' : 'Practise another set'} icon="retry" onPress={() => router.back()} />
      </Reveal>
      {offline.state === 'saved' ? <StatusBanner tone="success" label="Saved for offline practice, encrypted on this phone." /> : null}
      {offline.state === 'failed' ? <StatusBanner tone="danger" label={offline.message} /> : null}

      <SectionHeader title="Review" />
      <View style={styles.filters}>
        <Button label="All" variant={filter === 'all' ? 'primary' : 'secondary'} compact pill onPress={() => setFilter('all')} />
        <Button label={`Wrong or skipped ${total - correct}`} variant={filter === 'wrong' ? 'primary' : 'secondary'} compact pill onPress={() => setFilter('wrong')} />
      </View>
      {review.slice(0, shown).map(({ d, i }) => {
        const picked = answers[d.hash];
        const visible = canSee(i, d);
        return (
          <Card key={d.hash} style={styles.card}>
            <QuestionView item={bankItems[i]} number={i + 1} total={total} picked={picked} reveal dataSaver={data.dataSaver} />
            {visible ? (
              <>
                <SolutionCard question={d.question} picked={picked} />
                {aiSolved.includes(d.hash) ? <AiNote /> : null}
                {!d.question.s?.length ? (
                  <WriteSolution
                    item={d}
                    exam={session.exam}
                    onSteps={(steps) => {
                      onSteps({ [d.hash]: steps });
                      onAiSolved(d.hash);
                    }}
                  />
                ) : null}
              </>
            ) : (
              <LockedSolution right={picked === d.question.k} answer={`${String.fromCharCode(65 + d.question.k)}: ${d.question.o[d.question.k]}`} />
            )}
          </Card>
        );
      })}
      {review.length > shown ? <Button label={`Show ${Math.min(REVIEW_PAGE, review.length - shown)} more`} variant="ghost" onPress={() => setShown((n) => n + REVIEW_PAGE)} /> : null}
      {!review.length ? (
        <AppText variant="small" color={accents[ACCENT].fg} style={styles.center}>
          Nothing wrong or skipped. Well done!
        </AppText>
      ) : null}
    </Screen>
  );
}

const useStyles = createStyles((c) => ({
  flex: { flex: 1 },
  center: { textAlign: 'center' },
  headerRight: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  progressRow: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  pill: { alignSelf: 'flex-start' },
  question: { gap: space.md },
  solution: { gap: space.sm },
  nav: { flexDirection: 'row', justifyContent: 'space-between', gap: space.sm, marginTop: space.sm },
  card: { gap: space.md },
  writer: { gap: space.sm },
  locked: { gap: space.md },
  lockedHead: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  blurBox: {
    gap: space.sm,
    padding: space.md,
    borderRadius: radius.input,
    backgroundColor: c.surfaceRaised,
    overflow: 'hidden',
    justifyContent: 'center',
  },
  blurLine: { height: 10, borderRadius: 5, backgroundColor: alpha(c.text, 0.1) },
  lockBadge: {
    position: 'absolute',
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
    borderRadius: radius.pill,
    backgroundColor: c.surface,
  },
  results: { alignItems: 'center', gap: space.sm, paddingVertical: space.md },
  actions: { gap: space.sm },
  filters: { flexDirection: 'row', gap: space.sm, flexWrap: 'wrap' },
}));
