import { useState } from 'react';
import { ScrollView, View } from 'react-native';

import { CourseLine } from '@/components/applicant/course-picker';
import { Icon } from '@/components/icon';
import { Reveal } from '@/components/motion';
import { Screen, StackHeader } from '@/components/screen';
import { Segmented } from '@/components/segmented';
import { AppText } from '@/components/text';
import { Card, Chip, TextField } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useAdmissionChoice } from '@/services/admissionChoice';
import { createStyles, useColors } from '@/theme';
import {
  aggregateScore,
  OLEVEL_GRADES,
  OLEVEL_SCALES,
  postUtmeNeeded,
  utmeNeeded,
  WEIGHT_PRESETS,
  type OlevelGrade,
  type OlevelScale,
  type Weights,
} from '@/utils/utme';
import { moduleAccent, space } from '@/theme/tokens';
import { courseById, olevelSubjects, subjectLabel } from '@/utils/admissionChoice';

const OLEVEL_ROWS = ['English Language', 'Mathematics', 'Subject 3', 'Subject 4', 'Subject 5'];

function num(text: string) {
  const n = parseFloat(text.replace(',', '.'));
  return Number.isFinite(n) ? n : 0;
}

/**
 * Aggregate score from UTME, Post-UTME and O'Level, checked against a cut-off. The student's course
 * (Course & subjects) labels the O'Level rows with the subjects it usually needs.
 */
export default function AggregateScreen() {
  const styles = useStyles();
  const colors = useColors();
  const [utme, setUtme] = useState('');
  const [post, setPost] = useState('');
  const [postMax, setPostMax] = useState('100');
  const [grades, setGrades] = useState<(OlevelGrade | undefined)[]>([undefined, undefined, undefined, undefined, undefined]);
  const [scale, setScale] = useState<OlevelScale>('four');
  const [preset, setPreset] = useState<string>(WEIGHT_PRESETS[0].id);
  const [weights, setWeights] = useState<Weights>(WEIGHT_PRESETS[0].weights);
  const [cutoff, setCutoff] = useState('');
  const { choice } = useAdmissionChoice();
  const course = courseById(choice.courseId);
  const usual = olevelSubjects(choice);

  const input = { utme: num(utme), post: num(post), postMax: num(postMax) || 100, olevel: grades, scale, weights };
  const score = aggregateScore(input);
  const weightSum = weights.utme + weights.post + weights.olevel;
  const target = num(cutoff);
  const hasCutoff = cutoff.trim() !== '' && target > 0;
  const postNeed = hasCutoff ? postUtmeNeeded(input, target) : null;
  const utmeNeed = hasCutoff ? utmeNeeded(input, target) : null;
  const above = score.total - target;
  const weakGrade = weights.olevel > 0 && grades.some((g) => g === 'D7' || g === 'E8' || g === 'F9');

  const setWeight = (part: keyof Weights, text: string) => {
    setPreset('custom');
    setWeights({ ...weights, [part]: Math.max(0, Math.min(100, Math.round(num(text)))) });
  };

  return (
    <Screen header={<StackHeader title="Aggregate calculator" subtitle="UTME · Post-UTME · O'Level" />}>
      <Reveal>
        <Card style={styles.card}>
          <AppText variant="caption" color={colors.textMuted}>
            Your school&apos;s formula
          </AppText>
          <View style={styles.wrap}>
            {WEIGHT_PRESETS.map((p) => (
              <Chip
                key={p.id}
                label={p.label}
                selected={preset === p.id}
                onPress={() => {
                  setPreset(p.id);
                  setWeights(p.weights);
                }}
              />
            ))}
            <Chip label="Custom" icon="edit" selected={preset === 'custom'} onPress={() => setPreset('custom')} />
          </View>
          {preset === 'custom' ? (
            <View style={styles.weights}>
              <WeightField label="UTME %" value={weights.utme} onChange={(t) => setWeight('utme', t)} />
              <WeightField label="Post-UTME %" value={weights.post} onChange={(t) => setWeight('post', t)} />
              <WeightField label="O'Level %" value={weights.olevel} onChange={(t) => setWeight('olevel', t)} />
            </View>
          ) : null}
          {weightSum !== 100 ? (
            <AppText variant="small" color={colors.danger}>
              The parts add up to {weightSum}, not 100.
            </AppText>
          ) : null}
        </Card>
      </Reveal>

      <Reveal index={1}>
        <Card style={styles.card}>
          <AppText variant="caption" color={colors.textMuted}>
            UTME score (out of 400)
          </AppText>
          <TextField icon="results" placeholder="e.g. 268" value={utme} onChangeText={setUtme} keyboardType="number-pad" maxLength={3} accessibilityLabel="UTME score" />
          {num(utme) > 400 ? (
            <AppText variant="small" color={colors.danger}>
              UTME scores are out of 400.
            </AppText>
          ) : null}
          {weights.post > 0 ? (
            <>
              <AppText variant="caption" color={colors.textMuted}>
                Post-UTME score
              </AppText>
              <View style={styles.inline}>
                <TextField
                  placeholder="e.g. 62"
                  value={post}
                  onChangeText={setPost}
                  keyboardType="decimal-pad"
                  maxLength={6}
                  style={styles.flex}
                  accessibilityLabel="Post-UTME score"
                />
                <AppText variant="small">out of</AppText>
                <TextField value={postMax} onChangeText={setPostMax} keyboardType="number-pad" maxLength={4} style={styles.small} accessibilityLabel="Post-UTME total marks" />
              </View>
            </>
          ) : null}
        </Card>
      </Reveal>

      {weights.olevel > 0 ? (
        <Reveal index={2}>
          <Card style={styles.card}>
            <AppText variant="caption" color={colors.textMuted}>
              O&apos;Level grades (five subjects for your course)
            </AppText>
            <CourseLine choice={choice} accent={moduleAccent.cbt} prompt="Choose your course to label these with its usual subjects" />
            <Segmented
              options={(Object.keys(OLEVEL_SCALES) as OlevelScale[]).map((key) => ({ value: key, label: OLEVEL_SCALES[key].label }))}
              value={scale}
              onChange={setScale}
            />
            {OLEVEL_ROWS.map((label, row) => (
              <View key={row} style={styles.gradeRow}>
                <AppText variant="smallStrong">{usual[row] ? subjectLabel(usual[row], 'ssce') : label}</AppText>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
                  {OLEVEL_GRADES.map((grade) => (
                    <Chip
                      key={grade}
                      label={grade}
                      selected={grades[row] === grade}
                      onPress={() => setGrades(grades.map((g, i) => (i === row ? (g === grade ? undefined : grade) : g)))}
                    />
                  ))}
                </ScrollView>
              </View>
            ))}
            {weakGrade ? (
              <AppText variant="small" color={colors.danger}>
                Most schools need at least a credit (C6) in each of the five subjects, so a D7, E8 or F9 there usually rules a candidate out.
              </AppText>
            ) : null}
          </Card>
        </Reveal>
      ) : null}

      <Reveal index={3}>
        <Card gradient accent={moduleAccent.cbt} style={styles.card}>
          <AppText variant="caption">Your aggregate</AppText>
          <AppText variant="display">
            {score.total.toFixed(2)} <AppText variant="small">/ 100</AppText>
          </AppText>
          <AppText variant="small">
            UTME {score.utme.toFixed(2)}
            {weights.post > 0 ? ` + Post-UTME ${score.post.toFixed(2)}` : ''}
            {weights.olevel > 0 ? ` + O'Level ${score.olevel.toFixed(2)}` : ''}
          </AppText>
          <AppText variant="caption" color={colors.textMuted}>
            Cut-off for {course ? course.name : 'your course'} (optional)
          </AppText>
          <TextField icon="flag" placeholder="e.g. 65" value={cutoff} onChangeText={setCutoff} keyboardType="decimal-pad" maxLength={6} accessibilityLabel="Cut-off mark" />
          {hasCutoff ? (
            <View style={styles.verdict}>
              <Icon name={above >= 0 ? 'checkCircle' : 'info'} size={18} color={above >= 0 ? colors.success : colors.danger} />
              <View style={styles.flex}>
                <AppText variant="bodyStrong" color={above >= 0 ? colors.success : colors.danger}>
                  {above >= 0 ? `${above.toFixed(2)} above the cut-off` : `${Math.abs(above).toFixed(2)} below the cut-off`}
                  {course ? ` for ${course.name}` : ''}
                </AppText>
                {weights.post > 0 ? (
                  <AppText variant="small">
                    {postNeed === null
                      ? 'Even full marks in the Post-UTME would not reach it with this UTME score.'
                      : postNeed === 0
                        ? 'Your UTME (and O’Level) already reach it before the Post-UTME.'
                        : `You need at least ${postNeed} of ${num(postMax) || 100} in the Post-UTME.`}
                  </AppText>
                ) : utmeNeed !== null && utmeNeed > 0 ? (
                  <AppText variant="small">With these grades, a UTME score of {utmeNeed} reaches it.</AppText>
                ) : null}
              </View>
            </View>
          ) : null}
        </Card>
      </Reveal>

      <View style={styles.note}>
        <Icon name="info" size={14} color={colors.textMuted} />
        <AppText variant="small" color={colors.textMuted} style={styles.flex}>
          Each school sets its own formula and cut-off every year. Check your school&apos;s admission or screening brief, and pick or set the same
          formula here.
        </AppText>
      </View>
    </Screen>
  );
}

function WeightField({ label, value, onChange }: { label: string; value: number; onChange: (text: string) => void }) {
  const styles = useStyles();
  return (
    <View style={styles.flex}>
      <AppText variant="small">{label}</AppText>
      <TextField value={String(value)} onChangeText={onChange} keyboardType="number-pad" maxLength={3} accessibilityLabel={label} />
    </View>
  );
}

const useStyles = createStyles(() => ({
  flex: { flex: 1 },
  card: { gap: Spacing.md },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  weights: { flexDirection: 'row', gap: Spacing.sm },
  inline: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  small: { width: 84 },
  gradeRow: { gap: space.sm },
  chips: { gap: space.sm },
  verdict: { flexDirection: 'row', gap: Spacing.sm, alignItems: 'flex-start' },
  note: { flexDirection: 'row', gap: space.sm, alignItems: 'flex-start' },
}));
