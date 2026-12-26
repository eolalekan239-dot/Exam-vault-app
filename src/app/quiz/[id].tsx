import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AskAiButton, AskAiInline } from '@/components/ai';
import { Icon } from '@/components/icon';
import { ProgressBar, Reveal, revealEntering, ScoreRing, stepEntering, stepExiting, useShake } from '@/components/motion';
import { QuizOption, type OptionState } from '@/components/quiz-option';
import { Screen, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { Card, EmptyState, GhostButton, PrimaryButton } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { getCourse, getQuiz } from '@/data/catalog';
import type { AiFocus } from '@/services/ai/types';
import { useStore } from '@/store/app-store';
import { haptic } from '@/utils/haptics';
import { openPortal } from '@/utils/portal';
import { CODE_PRICE_NAIRA, CODE_USES, SHOW_PARTNER_WEBSITE, Website } from '@/utils/website';
import { createStyles, useColors, useMotion, useTokens } from '@/theme';
import { type as t, moduleAccent, size } from '@/theme/tokens';

function shuffled(n: number) {
  const order = Array.from({ length: n }, (_, i) => i);
  for (let i = n - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

export default function QuizScreen() {
  const { accents } = useTokens();
  const CBT = accents[moduleAccent.cbt];
  const colors = useColors();
  const styles = useStyles();
  const { id } = useLocalSearchParams<{ id: string }>();
  const course = getCourse(id);
  const items = course ? getQuiz(course.id) : [];
  const { data, dispatch } = useStore();
  const insets = useSafeAreaInsets();
  const shake = useShake();
  const level = useMotion();

  const [order, setOrder] = useState(() => shuffled(items.length));
  const [step, setStep] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [answers, setAnswers] = useState<number[]>([]);
  const finished = items.length > 0 && step >= items.length;

  if (!course || !items.length) {
    return (
      <Screen header={<StackHeader title="Quiz Mode" />}>
        <EmptyState icon="quiz" title="No practice questions for this course yet" />
      </Screen>
    );
  }

  const score = answers.filter((a, i) => a === items[order[i]].k).length;

  if (finished) {
    const best = data.quiz[course.id]?.best ?? score;
    const ratio = score / items.length;
    const verdict = ratio >= 0.8 ? 'Excellent work!' : ratio >= 0.5 ? 'Good effort!' : 'Keep practising';
    return (
      <Screen header={<StackHeader title="Results" subtitle={course.code} backIcon="close" />}>
        <Reveal>
          <View style={styles.results}>
            <ScoreRing value={ratio} size={150}>
              <AppText variant="display">
                {score}/{items.length}
              </AppText>
              <AppText variant="small">{Math.round(ratio * 100)}%</AppText>
            </ScoreRing>
            <AppText variant="title">{verdict}</AppText>
            <AppText variant="small">Best score for {course.code}: {best}/{items.length}</AppText>
          </View>
        </Reveal>
        <Reveal index={1} style={styles.actions}>
          <PrimaryButton
            label="Try again"
            icon="retry"
            onPress={() => {
              setOrder(shuffled(items.length));
              setStep(0);
              setPicked(null);
              setSubmitted(false);
              setAnswers([]);
            }}
          />
          <GhostButton label={`Back to ${course.code}`} onPress={() => router.back()} />
        </Reveal>
        {SHOW_PARTNER_WEBSITE ? (
          <Reveal index={2}>
            <Card>
              <AppText variant="heading">Want the real papers?</AppText>
              <AppText variant="small">
                Full past questions and marking schemes are on SchoolVault. ₦{CODE_PRICE_NAIRA} opens {CODE_USES} papers.
              </AppText>
              <GhostButton label="Unlock papers" icon="lockOpen" onPress={() => openPortal(Website.course(course.slug), course.code)} />
            </Card>
          </Reveal>
        ) : null}
        <AppText variant="heading">Review</AppText>
        {answers.map((answer, i) => {
          const item = items[order[i]];
          const right = answer === item.k;
          return (
            <Reveal key={i} index={3 + i}>
              <Card>
                <View style={styles.reviewHead}>
                  <Icon name={right ? 'checkCircle' : 'wrong'} size={18} color={right ? colors.success : colors.danger} />
                  <AppText variant="smallStrong" style={styles.grow}>
                    Question {i + 1}
                  </AppText>
                  <AskAiButton
                    focus={{ kind: 'quiz', courseId: course.id, index: order[i], position: `${i + 1} of ${items.length}`, chosen: answer, revealed: true }}
                    size={34}
                  />
                </View>
                <AppText variant="body">{item.q}</AppText>
                {!right ? <AppText variant="small" color={colors.danger}>Your answer: {item.o[answer]}</AppText> : null}
                <AppText variant="smallStrong" color={colors.success}>
                  Answer: {item.o[item.k]}
                </AppText>
              </Card>
            </Reveal>
          );
        })}
      </Screen>
    );
  }

  const item = items[order[step]];
  const isLast = step === items.length - 1;
  const correct = picked === item.k;
  // What SchoolVault AI sees: the answer only once it's submitted.
  const focus: AiFocus = {
    kind: 'quiz',
    courseId: course.id,
    index: order[step],
    position: `${step + 1} of ${items.length}`,
    chosen: submitted && picked !== null ? picked : undefined,
    revealed: submitted,
  };

  const stateFor = (i: number): OptionState => {
    if (!submitted) return picked === i ? 'selected' : 'idle';
    if (i === item.k) return 'correct';
    if (i === picked) return 'wrong';
    return 'dim';
  };

  const submit = () => {
    if (picked === null) return;
    setSubmitted(true);
    setAnswers([...answers, picked]);
    if (picked === item.k) haptic.success();
    else {
      haptic.error();
      shake.shake();
    }
  };

  const next = () => {
    if (isLast) {
      const finalScore = [...answers].filter((a, i) => a === items[order[i]].k).length;
      dispatch({ type: 'quiz', courseId: course.id, score: finalScore, total: items.length });
    }
    setStep(step + 1);
    setPicked(null);
    setSubmitted(false);
  };

  return (
    <View style={styles.flex}>
      <Screen
        header={
          <StackHeader
            title="Quiz Mode"
            subtitle={course.code}
            backIcon="close"
            ai={focus}
            right={
              <AppText variant="smallStrong" color={colors.textSecondary}>
                {step + 1}/{items.length}
              </AppText>
            }
          />
        }
        contentStyle={{ paddingBottom: size.dockClearance + insets.bottom }}>
        <ProgressBar value={(step + (submitted ? 1 : 0)) / items.length} />
        <Animated.View key={step} entering={stepEntering(level)} exiting={stepExiting(level)} style={styles.question}>
          <AppText variant="caption" color={colors.textMuted}>
            Question {step + 1} of {items.length}
          </AppText>
          <AppText variant="heading" style={styles.questionText}>
            {item.q}
          </AppText>
          <Animated.View style={[styles.options, shake.style]}>
            {item.o.map((text, i) => (
              <QuizOption key={i} index={i} text={text} state={stateFor(i)} disabled={submitted} onPress={() => setPicked(i)} />
            ))}
          </Animated.View>
          {submitted ? (
            <Animated.View entering={revealEntering(level)}>
              <Card style={correct ? styles.good : styles.bad}>
                <View style={styles.reviewHead}>
                  <Icon name={correct ? 'checkCircle' : 'lightbulb'} size={18} color={correct ? colors.success : CBT.fg} />
                  <AppText variant="bodyStrong" color={correct ? colors.success : colors.text}>
                    {correct ? 'Correct!' : `The answer is ${item.o[item.k]}`}
                  </AppText>
                </View>
                <AppText variant="caption" color={colors.textMuted}>
                  Worked solution
                </AppText>
                {item.s.map((line, i) => (
                  <Animated.View key={i} entering={revealEntering(level, i + 1)}>
                    <AppText variant="mono">{line}</AppText>
                  </Animated.View>
                ))}
                <AskAiInline label="Explain it with SchoolVault AI" prompt="Explain this question step by step." focus={focus} />
              </Card>
            </Animated.View>
          ) : null}
        </Animated.View>
      </Screen>
      <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, Spacing.lg) }]}>
        {submitted ? (
          <PrimaryButton label={isLast ? 'See results' : 'Next question'} icon="arrowRight" onPress={next} />
        ) : (
          <PrimaryButton label="Submit" onPress={submit} disabled={picked === null} />
        )}
      </View>
    </View>
  );
}

const useStyles = createStyles((c) => ({
  flex: { flex: 1, backgroundColor: c.background },
  question: { gap: Spacing.md },
  questionText: { lineHeight: t.question.lineHeight },
  options: { gap: Spacing.sm },
  good: { borderColor: c.success },
  bad: { borderColor: c.borderStrong },
  reviewHead: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  grow: { flex: 1 },
  results: { alignItems: 'center', gap: Spacing.sm, paddingVertical: Spacing.lg },
  actions: { gap: Spacing.md },
  footer: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.md,
    backgroundColor: c.bar,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: c.border,
  },
}));
