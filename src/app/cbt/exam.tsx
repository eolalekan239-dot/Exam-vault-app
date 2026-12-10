import { router, useLocalSearchParams, usePreventRemove } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View, type ScrollViewInstance } from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AskAiButton, AskAiInline } from '@/components/ai';
import { CalculatorSheet, QuestionGridSheet, QuestionView, SolutionCard, subjectShort, TimerPill } from '@/components/cbt';
import { Icon, type IconName } from '@/components/icon';
import { ProgressBar, Reveal, ScoreRing, stepEntering, VaultLoader } from '@/components/motion';
import { PressableScale } from '@/components/pressable-scale';
import { Screen, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { Badge, Card, Chip, EmptyState, GhostButton, PrimaryButton, IconButton, SectionHeader } from '@/components/ui';
import { Radius, Spacing } from '@/constants/theme';
import type { AiFocus } from '@/services/ai/types';
import { loadAllQuestions, subjectName } from '@/services/questionBank';
import { useStore } from '@/store/app-store';
import { createStyles, useColors, useMotion } from '@/theme';
import {
  attemptOf,
  bankItems,
  buildSession,
  clock,
  duration,
  scoreSession,
  type BankItem,
  type Session,
  type SessionSpec,
} from '@/utils/cbtSession';
import { confirmAction } from '@/utils/confirm';
import { haptic } from '@/utils/haptics';

type Params = {
  mode?: string;
  subjects?: string;
  count?: string;
  topic?: string;
  year?: string;
  pack?: string;
  keys?: string;
  bookmarks?: string;
  timed?: string;
};

function specFrom(params: Params, bookmarks: string[]): SessionSpec {
  const keys = params.bookmarks === '1' ? bookmarks : params.keys ? params.keys.split(',').filter(Boolean) : undefined;
  return {
    mode: params.mode === 'exam' ? 'exam' : 'practice',
    subjects: (params.subjects ?? '').split(',').filter(Boolean),
    count: Number(params.count) || undefined,
    topic: params.topic || undefined,
    year: Number(params.year) || undefined,
    packId: params.pack || undefined,
    keys,
    timed: params.timed === '1',
  };
}

type Run = { startedAt: number; deadline: number | null };
type Finished = { at: number; reason: 'submit' | 'time' };
type ReviewFilter = 'all' | 'wrong' | 'skipped' | 'flagged';

const REVIEW_PAGE = 15;

/**
 * The UTME simulator and practice sessions. Exam mode: Use of English and three subjects,
 * timed at the UTME's pace, answers checked at the end. Practice mode: each answer is
 * checked straight away, with the worked solution.
 */
export default function CbtSessionScreen() {
  const styles = useStyles();
  const colors = useColors();
  const level = useMotion();
  const insets = useSafeAreaInsets();
  const { data, dispatch } = useStore();
  const params = useLocalSearchParams<Params>();
  // What to practise is fixed when the screen opens, so bookmarking during review changes nothing.
  const [initial] = useState(() => ({ packs: data.packs, spec: specFrom(params, data.cbt.bookmarks) }));

  const [bank, setBank] = useState<BankItem[] | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [run, setRun] = useState<Run | null>(null);
  const [now, setNow] = useState(0);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const answersRef = useRef<Record<string, number>>({});
  const [flags, setFlags] = useState<string[]>([]);
  const [revealed, setRevealed] = useState<string[]>([]);
  const [index, setIndex] = useState(0);
  const [finished, setFinished] = useState<Finished | null>(null);
  const [sheet, setSheet] = useState<'grid' | 'calc' | null>(null);
  const [filter, setFilter] = useState<ReviewFilter>('all');
  const [reviewLimit, setReviewLimit] = useState(REVIEW_PAGE);
  const [leaving, setLeaving] = useState(false);
  const scrollRef = useRef<ScrollViewInstance>(null);

  useEffect(() => {
    let current = true;
    loadAllQuestions(initial.packs).then((list) => {
      if (!current) return;
      const items = bankItems(list);
      const built = buildSession(items, initial.spec);
      setBank(items);
      setSession(built);
      // Practice starts straight away; the exam waits on its instructions page.
      if (built.mode === 'practice' && built.questions.length) {
        const at = Date.now();
        setRun({ startedAt: at, deadline: built.minutes ? at + built.minutes * 60_000 : null });
        setNow(at);
      }
    });
    return () => {
      current = false;
    };
  }, [initial]);

  // The clock. It runs on real time, so it keeps going if the student leaves the app, as in
  // the real exam. When it runs out, the answers so far are submitted.
  useEffect(() => {
    if (!run || !session || finished) return;
    let warned = false;
    const timer = setInterval(() => {
      const t = Date.now();
      if (run.deadline !== null && t >= run.deadline) {
        clearInterval(timer);
        haptic.error();
        setFinished({ at: run.deadline, reason: 'time' });
        setSheet(null);
        const result = scoreSession(session.questions, answersRef.current);
        dispatch({ type: 'addCbtAttempt', attempt: attemptOf(session, result, (run.deadline - run.startedAt) / 1000, run.deadline, `cbt-${run.startedAt}`) });
        scrollRef.current?.scrollTo({ y: 0, animated: false });
        return;
      }
      if (run.deadline !== null && !warned && run.deadline - t <= 5 * 60_000) {
        warned = true;
        haptic.error();
      }
      setNow(t);
    }, 1000);
    return () => clearInterval(timer);
  }, [run, session, finished, dispatch]);

  const inProgress = !!run && !finished && !leaving && Object.keys(answers).length > 0;
  usePreventRemove(inProgress, ({ repeat }) => {
    confirmAction(
      session?.mode === 'exam' ? 'Leave the exam?' : 'Stop practising?',
      'Your answers in this session will not be saved.',
      'Leave',
    ).then((ok) => {
      if (!ok) return;
      setLeaving(true);
      repeat();
    });
  });

  const restart = (spec: SessionSpec) => {
    if (!bank) return;
    const built = buildSession(bank, spec);
    setSession(built);
    setAnswers({});
    answersRef.current = {};
    setFlags([]);
    setRevealed([]);
    setIndex(0);
    setFinished(null);
    setFilter('all');
    setReviewLimit(REVIEW_PAGE);
    setSheet(null);
    if (built.mode === 'practice' && built.questions.length) {
      const at = Date.now();
      setRun({ startedAt: at, deadline: built.minutes ? at + built.minutes * 60_000 : null });
      setNow(at);
    } else {
      setRun(null);
    }
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  };

  if (!session) {
    return (
      <Screen header={<StackHeader title={initial.spec.mode === 'exam' ? 'UTME simulator' : 'Practice'} backIcon="close" />}>
        <View style={styles.loader}>
          <VaultLoader label="Setting your questions…" />
        </View>
      </Screen>
    );
  }

  if (!session.questions.length) {
    return (
      <Screen header={<StackHeader title={session.title} backIcon="close" />}>
        <EmptyState
          icon="quiz"
          title="No questions for this yet"
          body="Add question packs (from ALOC, a link or a file) and they'll be ready here, even offline."
          action="Add question packs"
          onAction={() => router.replace('/cbt/packs')}
        />
      </Screen>
    );
  }

  const exam = session.mode === 'exam';
  const total = session.questions.length;

  // ---------- before the exam ----------
  if (!run) {
    const start = () => {
      haptic.success();
      const at = Date.now();
      setRun({ startedAt: at, deadline: session.minutes ? at + session.minutes * 60_000 : null });
      setNow(at);
    };
    return (
      <Screen header={<StackHeader title="UTME simulator" subtitle={session.subjects.map(subjectShort).join(' · ')} backIcon="close" />}>
        <Reveal>
          <Card gradient style={styles.intro}>
            <AppText variant="caption">Before you start</AppText>
            <AppText variant="title">
              {total} questions · {duration(session.minutes ?? 0)}
            </AppText>
            {session.subjects.map((subject) => (
              <View key={subject} style={styles.row}>
                <AppText variant="body" style={styles.flex}>
                  {subjectName(subject)}
                </AppText>
                <AppText variant="smallStrong">{session.questions.filter((q) => q.question.subject === subject).length} questions</AppText>
              </View>
            ))}
          </Card>
        </Reveal>
        <Reveal index={1} style={styles.rules}>
          <Rule icon="clock" text="The timer starts when you tap Start and keeps running if you leave the app, as in the real exam." />
          <Rule icon="grid" text="Answer in any order. The grid shows every question; flag the ones you want to come back to." />
          <Rule icon="calculator" text="A basic calculator is in the toolbar, like the one in the CBT centre." />
          <Rule icon="checkCircle" text="Submit when you're done. If time runs out, your answers are submitted for you." />
        </Reveal>
        {total < 180 ? (
          <Reveal index={2}>
            <AppText variant="small">
              The real UTME has 180 questions in 2 hours. This one keeps the same pace with the questions on your phone. Add question packs for longer papers.
            </AppText>
          </Reveal>
        ) : null}
        <Reveal index={3} style={styles.actions}>
          <PrimaryButton label="Start exam" icon="play" onPress={start} />
          <GhostButton label="Add question packs" icon="download" onPress={() => router.push('/cbt/packs')} />
        </Reveal>
      </Screen>
    );
  }

  // ---------- results and review ----------
  if (finished) {
    const result = scoreSession(session.questions, answers);
    const ratio = result.total ? result.correct / result.total : 0;
    const seconds = (finished.at - run.startedAt) / 1000;
    const wrongKeys = session.questions.filter((q) => answers[q.key] !== q.question.k).map((q) => q.key);
    const verdict = ratio >= 0.7 ? 'Excellent work!' : ratio >= 0.5 ? 'Good effort!' : 'Keep practising';
    const matches = (item: BankItem) => {
      const answer = answers[item.key];
      if (filter === 'wrong') return answer !== undefined && answer !== item.question.k;
      if (filter === 'skipped') return answer === undefined;
      if (filter === 'flagged') return flags.includes(item.key);
      return true;
    };
    const listed = session.questions.map((item, i) => ({ item, i })).filter(({ item }) => matches(item));
    const counts = {
      wrong: session.questions.filter((q) => answers[q.key] !== undefined && answers[q.key] !== q.question.k).length,
      skipped: session.questions.filter((q) => answers[q.key] === undefined).length,
      flagged: flags.length,
    };
    return (
      <Screen ref={scrollRef} header={<StackHeader title="Results" subtitle={session.title} backIcon="close" />}>
        <Reveal>
          <View style={styles.results}>
            <ScoreRing value={exam ? result.score / Math.max(1, result.maxScore) : ratio} size={156}>
              <AppText variant="display">{exam ? result.score : `${result.correct}/${result.total}`}</AppText>
              <AppText variant="small">{exam ? `out of ${result.maxScore}` : `${Math.round(ratio * 100)}%`}</AppText>
            </ScoreRing>
            <AppText variant="title">{verdict}</AppText>
            <AppText variant="small" style={styles.center}>
              {result.correct} of {result.total} correct · {clock(seconds)} used
              {finished.reason === 'time' ? ' · time ran out' : ''}
            </AppText>
          </View>
        </Reveal>
        <Reveal index={1}>
          <Card>
            {result.perSubject.map((row) => (
              <View key={row.subject} style={styles.subjectRow}>
                <View style={styles.row}>
                  <AppText variant="bodyStrong" style={styles.flex}>
                    {subjectName(row.subject)}
                  </AppText>
                  <AppText variant="smallStrong">
                    {row.correct}/{row.total}
                    {exam ? ` · ${row.score}/100` : ''}
                  </AppText>
                </View>
                <ProgressBar value={row.correct / Math.max(1, row.total)} color={row.correct / Math.max(1, row.total) >= 0.5 ? colors.success : colors.accentFill} />
              </View>
            ))}
          </Card>
        </Reveal>
        <Reveal index={2} style={styles.actions}>
          {wrongKeys.length && wrongKeys.length < total ? (
            <PrimaryButton
              label={`Practise the ${wrongKeys.length} you missed`}
              icon="retry"
              onPress={() => restart({ mode: 'practice', subjects: [], keys: wrongKeys })}
            />
          ) : null}
          <GhostButton label={exam ? 'New exam with new questions' : 'Practise again'} icon="refresh" onPress={() => restart(initial.spec)} />
          <GhostButton label="Back to CBT practice" onPress={() => router.back()} />
        </Reveal>

        <SectionHeader title="Review your answers" />
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
          <Chip label="All" count={total} selected={filter === 'all'} onPress={() => setFilter('all')} />
          <Chip label="Wrong" count={counts.wrong} selected={filter === 'wrong'} onPress={() => setFilter('wrong')} />
          <Chip label="Not answered" count={counts.skipped} selected={filter === 'skipped'} onPress={() => setFilter('skipped')} />
          {counts.flagged ? <Chip label="Flagged" count={counts.flagged} selected={filter === 'flagged'} onPress={() => setFilter('flagged')} /> : null}
        </ScrollView>
        {listed.length ? (
          listed.slice(0, reviewLimit).map(({ item, i }) => (
            <ReviewCard
              key={item.key}
              item={item}
              number={i + 1}
              total={total}
              picked={answers[item.key]}
              flagged={flags.includes(item.key)}
              bookmarked={data.cbt.bookmarks.includes(item.key)}
              onBookmark={() => dispatch({ type: 'toggleQuestionBookmark', id: item.key })}
              dataSaver={data.dataSaver}
            />
          ))
        ) : (
          <AppText variant="small">Nothing here.</AppText>
        )}
        {listed.length > reviewLimit ? (
          <GhostButton label={`Show ${Math.min(REVIEW_PAGE, listed.length - reviewLimit)} more`} onPress={() => setReviewLimit(reviewLimit + REVIEW_PAGE)} />
        ) : null}
      </Screen>
    );
  }

  // ---------- the session ----------
  const item = session.questions[Math.min(index, total - 1)];
  const picked = answers[item.key];
  const isRevealed = !exam && revealed.includes(item.key);
  // SchoolVault AI tutors in practice; it is hidden in the timed UTME simulator.
  const focus: AiFocus = {
    kind: 'question',
    packId: item.pack.id,
    questionId: item.question.id,
    position: `${index + 1} of ${total}`,
    chosen: picked,
    revealed: isRevealed,
  };
  const flagged = flags.includes(item.key);
  const answered = Object.keys(answers).length;
  const remaining = run.deadline !== null ? Math.max(0, (run.deadline - now) / 1000) : null;
  const isLast = index >= total - 1;

  const go = (next: number) => {
    setIndex(Math.max(0, Math.min(total - 1, next)));
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  };
  const choose = (option: number) => {
    if (isRevealed) return;
    const next = { ...answers, [item.key]: option };
    setAnswers(next);
    answersRef.current = next;
    if (!exam) {
      setRevealed([...revealed, item.key]);
      if (option === item.question.k) haptic.success();
      else haptic.error();
    }
  };
  const submit = async () => {
    const left = total - Object.keys(answersRef.current).length;
    const ok = await confirmAction(
      exam ? 'Submit your exam?' : 'Finish this practice?',
      left ? `${left} ${left === 1 ? 'question is' : 'questions are'} not answered yet.` : 'You have answered every question.',
      exam ? 'Submit' : 'Finish',
      false,
    );
    if (!ok) return;
    const at = Date.now();
    haptic.success();
    setFinished({ at, reason: 'submit' });
    setSheet(null);
    const result = scoreSession(session.questions, answersRef.current);
    dispatch({ type: 'addCbtAttempt', attempt: attemptOf(session, result, (at - run.startedAt) / 1000, at, `cbt-${run.startedAt}`) });
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  };

  return (
    <View style={styles.flex}>
      <Screen
        ref={scrollRef}
        header={
          <StackHeader
            title={session.title}
            subtitle={exam ? session.subjects.map(subjectShort).join(' · ') : `${answered} of ${total} answered`}
            backIcon="close"
            ai={exam ? false : focus}
            right={
              remaining !== null ? (
                <TimerPill seconds={remaining} />
              ) : (
                <AppText variant="smallStrong" color={colors.textSecondary}>
                  {index + 1}/{total}
                </AppText>
              )
            }
          />
        }
        contentStyle={{ paddingBottom: 120 + insets.bottom }}>
        {session.subjects.length > 1 ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
            {session.subjects.map((subject) => {
              const first = session.questions.findIndex((q) => q.question.subject === subject);
              const inSubject = session.questions.filter((q) => q.question.subject === subject);
              const done = inSubject.filter((q) => answers[q.key] !== undefined).length;
              return (
                <Chip
                  key={subject}
                  label={`${subjectShort(subject)} ${done}/${inSubject.length}`}
                  selected={item.question.subject === subject}
                  onPress={() => go(first)}
                />
              );
            })}
          </ScrollView>
        ) : null}
        <ProgressBar value={answered / total} />
        <Animated.View key={item.key} entering={stepEntering(level)} style={styles.question}>
          <QuestionView item={item} number={index + 1} total={total} picked={picked} reveal={isRevealed} onPick={choose} dataSaver={data.dataSaver} />
          {isRevealed ? <SolutionCard question={item.question} picked={picked} /> : null}
          {isRevealed ? <AskAiInline label="Explain it with SchoolVault AI" prompt="Explain this question step by step." focus={focus} /> : null}
        </Animated.View>
      </Screen>

      <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, Spacing.md) }]}>
        <IconButton icon="chevronLeft" label="Previous question" onPress={() => go(index - 1)} disabled={index === 0} size={46} />
        <Tool icon="flag" label={flagged ? 'Flagged' : 'Flag'} active={flagged} onPress={() => setFlags(flagged ? flags.filter((k) => k !== item.key) : [...flags, item.key])} />
        <Tool icon="grid" label="Questions" onPress={() => setSheet('grid')} />
        <Tool icon="calculator" label="Calculator" onPress={() => setSheet('calc')} />
        {isLast ? (
          <PrimaryButton label={exam ? 'Submit' : 'Finish'} onPress={submit} style={styles.submit} />
        ) : (
          <IconButton icon="chevronRight" label="Next question" onPress={() => go(index + 1)} size={46} />
        )}
      </View>

      <QuestionGridSheet
        visible={sheet === 'grid'}
        onClose={() => setSheet(null)}
        questions={session.questions}
        answers={answers}
        flags={flags}
        index={index}
        onJump={(i) => {
          setSheet(null);
          go(i);
        }}
        onSubmit={submit}
        submitLabel={exam ? 'Submit exam' : 'Finish practice'}
      />
      <CalculatorSheet visible={sheet === 'calc'} onClose={() => setSheet(null)} />
    </View>
  );
}

function Rule({ icon, text }: { icon: IconName; text: string }) {
  const styles = useStyles();
  const colors = useColors();
  return (
    <View style={styles.rule}>
      <Icon name={icon} size={16} color={colors.accent} />
      <AppText variant="small" style={styles.flex}>
        {text}
      </AppText>
    </View>
  );
}

function Tool({ icon, label, onPress, active }: { icon: IconName; label: string; onPress: () => void; active?: boolean }) {
  const styles = useStyles();
  const colors = useColors();
  return (
    <PressableScale
      scaleTo={0.92}
      onPress={() => {
        haptic.tap();
        onPress();
      }}
      accessibilityLabel={label}
      accessibilityState={{ selected: active }}
      style={styles.tool}>
      <Icon name={icon} size={20} color={active ? colors.danger : colors.text} />
      <AppText variant="small" color={active ? colors.danger : colors.textSecondary} numberOfLines={1}>
        {label}
      </AppText>
    </PressableScale>
  );
}

function ReviewCard({
  item,
  number,
  total,
  picked,
  flagged,
  bookmarked,
  onBookmark,
  dataSaver,
}: {
  item: BankItem;
  number: number;
  total: number;
  picked: number | undefined;
  flagged: boolean;
  bookmarked: boolean;
  onBookmark: () => void;
  dataSaver: boolean;
}) {
  const styles = useStyles();
  const colors = useColors();
  const right = picked === item.question.k;
  return (
    <View style={styles.review}>
      <View style={styles.row}>
        <Icon name={right ? 'checkCircle' : picked === undefined ? 'info' : 'wrong'} size={18} color={right ? colors.success : picked === undefined ? colors.textMuted : colors.danger} />
        <AppText variant="smallStrong" style={styles.flex}>
          {right ? 'Correct' : picked === undefined ? 'Not answered' : 'Wrong'}
        </AppText>
        {flagged ? <Badge label="Flagged" tone="danger" /> : null}
        <AskAiButton
          focus={{ kind: 'question', packId: item.pack.id, questionId: item.question.id, position: `${number} of ${total}`, chosen: picked, revealed: true }}
          size={34}
        />
        <IconButton
          icon={bookmarked ? 'bookmarkFill' : 'bookmark'}
          label={bookmarked ? 'Remove bookmark' : 'Bookmark this question'}
          onPress={onBookmark}
          color={bookmarked ? colors.accent : undefined}
          size={34}
        />
      </View>
      <QuestionView item={item} number={number} total={total} picked={picked} reveal dataSaver={dataSaver} />
      <SolutionCard question={item.question} picked={picked} />
    </View>
  );
}

const useStyles = createStyles((c) => ({
  flex: { flex: 1 },
  center: { textAlign: 'center' },
  loader: { alignItems: 'center', paddingVertical: Spacing.xxl },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  intro: { gap: Spacing.sm },
  rules: { gap: Spacing.md },
  rule: { flexDirection: 'row', gap: Spacing.md, alignItems: 'flex-start' },
  actions: { gap: Spacing.md },
  chips: { gap: Spacing.sm },
  question: { gap: Spacing.lg },
  results: { alignItems: 'center', gap: Spacing.sm, paddingVertical: Spacing.lg },
  subjectRow: { gap: 6 },
  review: {
    gap: Spacing.md,
    padding: Spacing.md,
    borderRadius: Radius.lg,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.border,
  },
  footer: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.sm,
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.sm,
    backgroundColor: c.bar,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: c.border,
  },
  tool: { alignItems: 'center', gap: 2, minWidth: 62, paddingVertical: 4 },
  submit: { minWidth: 96 },
}));
