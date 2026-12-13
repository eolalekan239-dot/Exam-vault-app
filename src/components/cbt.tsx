import { useState, type ReactNode } from 'react';
import { ScrollView, View } from 'react-native';

import { Icon } from '@/components/icon';
import { PressableScale } from '@/components/pressable-scale';
import { QuizOption, type OptionState } from '@/components/quiz-option';
import { RemoteImage } from '@/components/remote-image';
import { Sheet } from '@/components/sheet';
import { AppText } from '@/components/text';
import { Card, PrimaryButton } from '@/components/ui';
import { Radius, Spacing } from '@/constants/theme';
import { subjectName, SUBJECTS, type BankQuestion } from '@/services/questionBank';
import { createStyles, useColors, useTokens } from '@/theme';
import { CALC_START, pendingLabel, pressKey, type CalcKey } from '@/utils/calculator';
import { clock, type BankItem } from '@/utils/cbtSession';
import { haptic } from '@/utils/haptics';
import { type as t, moduleAccent, space, tint } from '@/theme/tokens';

export function subjectShort(slug: string) {
  return SUBJECTS.find((s) => s.slug === slug)?.short ?? slug.slice(0, 3).toUpperCase();
}

/** Time left, in the header. Turns red in the last five minutes. */
export function TimerPill({ seconds }: { seconds: number }) {
  const { accents } = useTokens();
  const CBT = accents[moduleAccent.cbt];
  const styles = useStyles();
  const colors = useColors();
  const low = seconds <= 5 * 60;
  return (
    <View
      style={[styles.timer, low && { backgroundColor: colors.dangerSoft, borderColor: colors.danger }]}
      accessibilityRole="timer"
      accessibilityLabel={`${Math.ceil(seconds / 60)} minutes left`}>
      <Icon name="clock" size={13} color={low ? colors.danger : CBT.fg} />
      <AppText variant="smallStrong" color={low ? colors.danger : colors.text} style={styles.timerText}>
        {clock(seconds)}
      </AppText>
    </View>
  );
}

/** A comprehension passage or section instruction. Long ones fold until opened. */
export function Passage({ text }: { text: string }) {
  const { accents } = useTokens();
  const CBT = accents[moduleAccent.cbt];
  const styles = useStyles();
  const colors = useColors();
  const long = text.length > 420;
  const [open, setOpen] = useState(!long);
  return (
    <View style={styles.passage}>
      <AppText variant="caption" color={colors.textMuted}>
        Read the passage
      </AppText>
      <AppText variant="body" selectable numberOfLines={open ? undefined : 6}>
        {text}
      </AppText>
      {long ? (
        <PressableScale onPress={() => setOpen(!open)} hitSlop={8} accessibilityLabel={open ? 'Fold the passage' : 'Show the whole passage'}>
          <AppText variant="smallStrong" color={CBT.fg}>
            {open ? 'Fold passage' : 'Show the whole passage'}
          </AppText>
        </PressableScale>
      ) : null}
    </View>
  );
}

/** A question with its passage, diagram and options. */
export function QuestionView({
  item,
  number,
  total,
  picked,
  reveal,
  onPick,
  dataSaver,
}: {
  item: BankItem;
  number: number;
  total: number;
  picked: number | undefined;
  /** Show which option is right (practice mode, and the review). */
  reveal: boolean;
  onPick?: (option: number) => void;
  dataSaver: boolean;
}) {
  const styles = useStyles();
  const colors = useColors();
  const q = item.question;
  const stateFor = (i: number): OptionState => {
    if (!reveal) return picked === i ? 'selected' : 'idle';
    if (i === q.k) return 'correct';
    if (i === picked) return 'wrong';
    return 'dim';
  };
  return (
    <View style={styles.question}>
      {q.passage ? <Passage text={q.passage} /> : null}
      <AppText variant="caption" color={colors.textMuted}>
        Question {number} of {total} · {subjectName(q.subject)}
        {q.exam && q.year ? ` · ${q.exam.replace('_', '-').toUpperCase()} ${q.year}` : ''}
      </AppText>
      <AppText variant="heading" selectable style={styles.questionText}>
        {q.q}
      </AppText>
      {q.image ? <RemoteImage src={q.image} dataSaver={dataSaver} label="diagram" /> : null}
      <View style={styles.options} accessibilityRole="radiogroup">
        {q.o.map((text, i) => (
          <QuizOption key={i} index={i} text={text} state={stateFor(i)} disabled={!onPick || reveal} onPress={() => onPick?.(i)} />
        ))}
      </View>
    </View>
  );
}

/** The right answer and the worked solution, step by step. */
export function SolutionCard({ question, picked }: { question: BankQuestion; picked: number | undefined }) {
  const { accents } = useTokens();
  const CBT = accents[moduleAccent.cbt];
  const styles = useStyles();
  const colors = useColors();
  const right = picked === question.k;
  const letter = String.fromCharCode(65 + question.k);
  return (
    <Card style={right ? styles.good : styles.neutral}>
      <View style={styles.row}>
        <Icon name={right ? 'checkCircle' : picked === undefined ? 'info' : 'lightbulb'} size={18} color={right ? colors.success : CBT.fg} />
        <AppText variant="bodyStrong" color={right ? colors.success : colors.text} style={styles.flex}>
          {right ? 'Correct!' : `${picked === undefined ? 'Not answered. ' : ''}The answer is ${letter}: ${question.o[question.k]}`}
        </AppText>
      </View>
      {question.s?.length ? (
        <View style={styles.steps}>
          <AppText variant="caption" color={colors.textMuted}>
            Step by step
          </AppText>
          {question.s.map((line, i) => (
            <View key={i} style={styles.step}>
              <View style={styles.stepDot}>
                <AppText variant="caption" color={colors.onAccent}>
                  {i + 1}
                </AppText>
              </View>
              <AppText variant="body" selectable style={styles.flex}>
                {line}
              </AppText>
            </View>
          ))}
        </View>
      ) : (
        <AppText variant="small">No worked solution came with this question.</AppText>
      )}
      {question.topic ? <AppText variant="small">Topic: {question.topic}</AppText> : null}
    </Card>
  );
}

const CALC_ROWS: CalcKey[][] = [
  ['C', '√', '%', '÷'],
  ['7', '8', '9', '×'],
  ['4', '5', '6', '−'],
  ['1', '2', '3', '+'],
  ['±', '0', '.', '='],
];

/** The simulator's basic calculator, as in the UTME CBT software. */
export function CalculatorSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  const { accents } = useTokens();
  const CBT = accents[moduleAccent.cbt];
  const styles = useStyles();
  const colors = useColors();
  const [state, setState] = useState(CALC_START);
  const press = (key: CalcKey) => {
    haptic.tap();
    setState((s) => pressKey(s, key));
  };
  return (
    <Sheet visible={visible} onClose={onClose} title="Calculator">
      <View style={styles.display}>
        <AppText variant="small" numberOfLines={1}>
          {pendingLabel(state) || ' '}
        </AppText>
        <View style={styles.row}>
          <AppText
            variant="display"
            numberOfLines={1}
            adjustsFontSizeToFit
            style={styles.displayText}
            color={state.error ? colors.danger : colors.text}
            accessibilityLiveRegion="polite">
            {state.display}
          </AppText>
          <PressableScale onPress={() => press('⌫')} accessibilityLabel="Delete last digit" hitSlop={8} style={styles.backspace}>
            <Icon name="back" size={18} color={colors.textSecondary} />
          </PressableScale>
        </View>
      </View>
      <View style={styles.keys}>
        {CALC_ROWS.map((row, r) => (
          <View key={r} style={styles.keyRow}>
            {row.map((key) => {
              const op = ['÷', '×', '−', '+'].includes(key);
              const equals = key === '=';
              return (
                <PressableScale
                  key={key}
                  scaleTo={0.92}
                  onPress={() => press(key)}
                  accessibilityLabel={KEY_LABELS[key] ?? key}
                  style={[styles.key, op && styles.keyOp, equals && styles.keyEquals]}>
                  <AppText variant="title" color={equals ? colors.onAccent : op ? CBT.fg : colors.text}>
                    {key}
                  </AppText>
                </PressableScale>
              );
            })}
          </View>
        ))}
      </View>
    </Sheet>
  );
}

const KEY_LABELS: Partial<Record<CalcKey, string>> = {
  C: 'Clear',
  '√': 'Square root',
  '%': 'Percent',
  '÷': 'Divide',
  '×': 'Multiply',
  '−': 'Minus',
  '+': 'Plus',
  '=': 'Equals',
  '±': 'Change sign',
  '.': 'Decimal point',
};

/** Every question as a numbered square: answered, flagged, not answered, and where you are. */
export function QuestionGridSheet({
  visible,
  onClose,
  questions,
  answers,
  flags,
  index,
  onJump,
  onSubmit,
  submitLabel = 'Submit exam',
  header,
}: {
  visible: boolean;
  onClose: () => void;
  questions: BankItem[];
  answers: Record<string, number>;
  flags: string[];
  index: number;
  onJump: (index: number) => void;
  onSubmit?: () => void;
  submitLabel?: string;
  /** Shown above the legend: the session's numbers. */
  header?: ReactNode;
}) {
  const styles = useStyles();
  const colors = useColors();
  const subjects = [...new Set(questions.map((q) => q.question.subject))];
  const answered = questions.filter((q) => answers[q.key] !== undefined).length;
  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title={`${answered} of ${questions.length} answered`}
      footer={onSubmit ? <PrimaryButton label={submitLabel} icon="checkCircle" onPress={onSubmit} /> : null}>
      {header}
      <View style={styles.legend}>
        <Legend swatch={<View style={[styles.swatch, styles.cellAnswered]} />} label="Answered" />
        <Legend swatch={<View style={[styles.swatch, styles.cellFlagged]} />} label="Flagged" />
        <Legend swatch={<View style={styles.swatch} />} label="Not answered" />
        <Legend swatch={<View style={[styles.swatch, styles.cellCurrent]} />} label="Current" />
      </View>
      <ScrollView style={styles.gridScroll} contentContainerStyle={styles.gridContent}>
        {subjects.map((subject) => {
          const items = questions.map((q, i) => ({ q, i })).filter(({ q }) => q.question.subject === subject);
          const done = items.filter(({ q }) => answers[q.key] !== undefined).length;
          return (
            <View key={subject} style={styles.gridGroup}>
              <AppText variant="smallStrong">
                {subjectName(subject)}{' '}
                <AppText variant="small" color={colors.textMuted}>
                  {done}/{items.length}
                </AppText>
              </AppText>
              <View style={styles.grid}>
                {items.map(({ q, i }) => {
                  const isAnswered = answers[q.key] !== undefined;
                  const flagged = flags.includes(q.key);
                  return (
                    <PressableScale
                      key={q.key}
                      scaleTo={0.9}
                      onPress={() => onJump(i)}
                      accessibilityLabel={`Question ${i + 1}${isAnswered ? ', answered' : ', not answered'}${flagged ? ', flagged' : ''}`}
                      style={[styles.cell, isAnswered && styles.cellAnswered, flagged && styles.cellFlagged, i === index && styles.cellCurrent]}>
                      <AppText variant="smallStrong" color={isAnswered ? colors.onAccent : colors.text}>
                        {i + 1}
                      </AppText>
                      {flagged ? (
                        <View style={styles.flagDot}>
                          <Icon name="flag" size={8} color={colors.text} />
                        </View>
                      ) : null}
                    </PressableScale>
                  );
                })}
              </View>
            </View>
          );
        })}
      </ScrollView>
    </Sheet>
  );
}

function Legend({ swatch, label }: { swatch: ReactNode; label: string }) {
  const styles = useStyles();
  return (
    <View style={styles.legendItem}>
      {swatch}
      <AppText variant="small">{label}</AppText>
    </View>
  );
}

const STEP_DOT = 20;

const useStyles = createStyles((c, _scheme, { accents }) => ({
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  timer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    paddingHorizontal: Spacing.md,
    height: 34,
    borderRadius: Radius.pill,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.border,
  },
  timerText: { fontVariant: ['tabular-nums'] },
  passage: { gap: Spacing.sm, padding: Spacing.md, borderRadius: Radius.md, backgroundColor: c.surfaceRaised, borderLeftWidth: 3, borderLeftColor: accents[moduleAccent.cbt].solid },
  question: { gap: Spacing.md },
  questionText: { lineHeight: t.question.lineHeight },
  options: { gap: Spacing.sm },
  good: { borderColor: c.success },
  neutral: { borderColor: c.borderStrong },
  steps: { gap: Spacing.sm },
  step: { flexDirection: 'row', gap: Spacing.sm, alignItems: 'flex-start' },
  stepDot: { width: STEP_DOT, height: STEP_DOT, borderRadius: STEP_DOT / 2, alignItems: 'center', justifyContent: 'center', backgroundColor: c.accentFill, marginTop: (t.body.lineHeight - STEP_DOT) / 2 },
  display: { padding: Spacing.md, borderRadius: Radius.md, backgroundColor: c.surfaceRaised, gap: space.xxs },
  displayText: { flex: 1, textAlign: 'right', fontVariant: ['tabular-nums'] },
  backspace: { padding: Spacing.xs },
  keys: { gap: Spacing.sm },
  keyRow: { flexDirection: 'row', gap: Spacing.sm },
  key: {
    flex: 1,
    height: 54,
    borderRadius: Radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.surfaceRaised,
    borderWidth: 1,
    borderColor: c.border,
  },
  keyOp: { backgroundColor: tint(moduleAccent.cbt, 0.18) },
  keyEquals: { backgroundColor: c.accentFill, borderColor: c.accentFill },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.md },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  swatch: { width: 14, height: 14, borderRadius: 4, borderWidth: 1, borderColor: c.borderStrong, backgroundColor: c.surfaceRaised },
  gridScroll: { flexGrow: 0 },
  gridContent: { gap: Spacing.lg, paddingBottom: Spacing.sm },
  gridGroup: { gap: Spacing.sm },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  cell: {
    width: 42,
    height: 42,
    borderRadius: Radius.sm,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.surfaceRaised,
    borderWidth: 1,
    borderColor: c.border,
  },
  cellAnswered: { backgroundColor: c.accentFill, borderColor: c.accentFill },
  cellFlagged: { borderColor: c.danger, borderWidth: 2 },
  cellCurrent: { borderColor: c.text, borderWidth: 2 },
  flagDot: { position: 'absolute', top: 2, right: 2 },
}));
