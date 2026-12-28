import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ScrollView, View } from 'react-native';

import { CoursePickRow } from '@/components/applicant/course-picker';
import { Icon } from '@/components/icon';
import { Reveal } from '@/components/motion';
import { Screen, StackHeader } from '@/components/screen';
import { Segmented } from '@/components/segmented';
import { AppText } from '@/components/text';
import { IconButton, ListRow, SectionHeader, TextField } from '@/components/ui';
import { openUnlock } from '@/components/unlock-feature-modal';
import { useAdmissionChoice } from '@/services/admissionChoice';
import { useApplicantAccess } from '@/services/applicant/packs';
import { createStyles, useTokens } from '@/theme';
import { moduleAccent, space } from '@/theme/tokens';
import { StatusPill } from '@/ui/badges';
import { Button } from '@/ui/button';
import { Card } from '@/ui/card';
import { Chip, ChipBar, ChipWrap } from '@/ui/chip';
import { StatusBanner } from '@/ui/status-banner';
import { aLevelSubjects, courseById, EMPTY_CHOICE, olevelSubjects, subjectLabel, withCourse } from '@/utils/admissionChoice';
import { confirmAction } from '@/utils/confirm';
import { haptic } from '@/utils/haptics';
import {
  checkDiploma,
  checkSubjects,
  DIPLOMA_BANDS,
  DIPLOMA_MINIMUM_RANK,
  gradesFor,
  isDiplomaRoute,
  loadComparisons,
  POINTS_ROUTES,
  rankComparisons,
  removeComparison,
  saveComparison,
  type Comparison,
  type DeResult,
  type LetterGrade,
  type PointsRoute,
} from '@/utils/points';
import { STORE_BUILD } from '@/utils/storeBuild';
import { aggregateScore, OLEVEL_GRADES, OLEVEL_SCALES, postUtmeNeeded, WEIGHT_PRESETS, type OlevelGrade, type OlevelScale, type Weights } from '@/utils/utme';

const ACCENT = moduleAccent.admission;
const OLEVEL_ROWS = ['English Language', 'Mathematics', 'Subject 3', 'Subject 4', 'Subject 5'];
type Tab = 'de' | 'utme';

/**
 * The course a result is checked against, picked here so several can be compared: it starts as
 * the student's course from Course & subjects. Its usual subjects label the grade rows.
 */
function useCourseTarget() {
  const { choice, loaded } = useAdmissionChoice();
  const [courseId, setCourseId] = useState<string | null>(null);
  const [school, setSchool] = useState('');
  const [started, setStarted] = useState(false);
  if (loaded && !started) {
    setStarted(true);
    if (courseId === null) setCourseId(choice.courseId);
  }
  const course = courseById(courseId);
  const subjects = course && course.id === choice.courseId ? choice : course ? withCourse(EMPTY_CHOICE, course.id).choice : EMPTY_CHOICE;
  return { courseId, setCourseId, course, school, setSchool, subjects, label: [course?.name, school.trim()].filter(Boolean).join(', ') };
}

function num(text: string) {
  const n = parseFloat(text.replace(',', '.'));
  return Number.isFinite(n) ? n : NaN;
}

const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2));

/**
 * Direct Entry & Foundation Points Calculator (Complete Applicant Package, or an older pass): IJMB,
 * JUPEB and A-Level grades as points, NCE, ND and HND CGPAs as a class, and the UTME + Post-UTME
 * aggregate, each checked against the course the student wants, with comparisons saved on the phone.
 * The free Direct Entry checker and aggregate calculator stay free.
 */
export default function PointsScreen() {
  const access = useApplicantAccess();
  const entitled = access.has('aggregate_calculator');
  return (
    <Screen header={<StackHeader title="Points calculator" subtitle="Direct Entry · UTME + Post-UTME" />}>
      {entitled ? <Calculator /> : access.loading ? <Checking /> : <Teaser />}
    </Screen>
  );
}

function Checking() {
  const { color } = useTokens();
  return (
    <AppText variant="small" color={color.textMuted}>
      Checking your packages…
    </AppText>
  );
}

function Teaser() {
  const { color } = useTokens();
  const styles = useStyles();
  return (
    <>
      <Reveal>
        <Card variant="hero" accent={ACCENT} style={styles.card}>
          <AppText variant="eyebrow" color={color.textMuted}>
            Complete Applicant Package
          </AppText>
          <AppText variant="title">Know your points before you apply</AppText>
          <AppText variant="small" color={color.textMuted}>
            Turn IJMB, JUPEB, A-Level, NCE, ND and HND results into points or a class, add your UTME and Post-UTME, and check them against the
            course you want. Save each course to compare your chances.
          </AppText>
          <View style={styles.sample}>
            <StatusPill label="JUPEB · A B B = 13 of 15 points" tone="accent" icon="calculator" />
            <StatusPill label="Law, your school: 2 points to spare" tone="success" icon="checkCircle" />
          </View>
          <Button label={STORE_BUILD ? 'About the Points Calculator' : 'Unlock the Points Calculator'} icon="lockOpen" onPress={() => openUnlock('points')} />
          <AppText variant="caption" color={color.textMuted}>
            Comes with the Complete Applicant Package. Older Mistake Vault & Direct Entry Points passes still open it.
          </AppText>
        </Card>
      </Reveal>
      <SectionHeader title="Free tools" />
      <ListRow
        icon="checklist"
        accent={ACCENT}
        title="Direct Entry checker"
        subtitle="Does my A-Level, IJMB, JUPEB, NCE or diploma meet JAMB's minimum?"
        onPress={() => router.push('/admission/direct-entry')}
      />
      <ListRow icon="calculator" accent={moduleAccent.cbt} title="Aggregate calculator" subtitle="UTME + Post-UTME + O'Level" onPress={() => router.push('/cbt/aggregate')} />
    </>
  );
}

function Calculator() {
  const { color } = useTokens();
  const styles = useStyles();
  const [tab, setTab] = useState<Tab>('de');
  const [saved, setSaved] = useState<Comparison[]>([]);

  useFocusEffect(
    useCallback(() => {
      let live = true;
      void loadComparisons().then((list) => live && setSaved(list));
      return () => {
        live = false;
      };
    }, []),
  );

  const save = async (entry: Omit<Comparison, 'id' | 'savedAt'>) => {
    setSaved(await saveComparison(entry));
    haptic.success();
  };
  const remove = async (item: Comparison) => {
    if (!(await confirmAction(`Remove “${item.label}”?`, 'It is removed from your saved comparisons on this phone.', 'Remove'))) return;
    setSaved(await removeComparison(item.id));
  };

  return (
    <>
      <ChipBar
        items={[
          { value: 'de', label: 'Direct Entry points' },
          { value: 'utme', label: 'UTME + Post-UTME' },
        ]}
        value={tab}
        onChange={setTab}
        accent={ACCENT}
        inset={0}
        accessibilityLabel="Calculator"
      />
      {tab === 'de' ? <DirectEntry onSave={save} /> : <Aggregate onSave={save} />}
      <Comparisons list={saved} onRemove={remove} />
      <View style={styles.note}>
        <Icon name="info" size={14} color={color.textMuted} />
        <AppText variant="small" color={color.textMuted} style={styles.flex}>
          Each university sets the points, class and cut-off it accepts for each course, and they change every year. Use the figures in your
          school&apos;s admission or screening brief; this does the arithmetic.
        </AppText>
      </View>
    </>
  );
}

// ---------- Direct Entry ----------

function DirectEntry({ onSave }: { onSave: (entry: Omit<Comparison, 'id' | 'savedAt'>) => Promise<void> }) {
  const { color } = useTokens();
  const styles = useStyles();
  const [route, setRoute] = useState<PointsRoute>('jupeb');
  const [grades, setGrades] = useState<(LetterGrade | null)[]>([null, null, null]);
  const [cgpa, setCgpa] = useState('');
  const [rank, setRank] = useState<number | null>(null);
  const [olevel, setOlevel] = useState<boolean | null>(null);
  const target = useCourseTarget();
  const course = target.label;
  const usual = aLevelSubjects(target.subjects);
  const [targetPoints, setTargetPoints] = useState('');
  const [targetRank, setTargetRank] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);

  const diploma = isDiplomaRoute(route);
  const meta = POINTS_ROUTES.find((r) => r.value === route)!;
  const typedCgpa = num(cgpa);
  const cgpaValue = cgpa.trim() && Number.isFinite(typedCgpa) ? typedCgpa : null;
  const pointsTarget = num(targetPoints);
  const result: DeResult = diploma
    ? checkDiploma(route, { cgpa: cgpaValue, rank }, targetRank)
    : checkSubjects(route, grades, targetPoints.trim() && Number.isFinite(pointsTarget) ? pointsTarget : null);
  const entered = diploma ? cgpaValue !== null || rank !== null : grades.some(Boolean);
  const cgpaOff = diploma && cgpa.trim() !== '' && (cgpaValue === null || cgpaValue > DIPLOMA_BANDS[route].max || cgpaValue < 0);
  const minimumClass = diploma ? DIPLOMA_BANDS[route].bands.find((b) => b.rank === DIPLOMA_MINIMUM_RANK[route])?.label : null;
  const classRank = diploma ? (DIPLOMA_BANDS[route].bands.find((b) => b.label === result.className)?.rank ?? 0) : 0;
  const eligible = entered && result.generalMinimum && olevel !== false && result.targetMet !== false;

  const chooseRoute = (next: PointsRoute) => {
    setRoute(next);
    setTargetRank(null);
    setRank(null);
    setCgpa('');
    if (!isDiplomaRoute(next)) setGrades((g) => (next === 'alevel' ? g : g.slice(0, 3).map((x) => (x === 'A*' ? 'A' : x))));
  };

  const summary = diploma
    ? `${meta.label} · ${result.className ?? 'below a pass'}${cgpaValue !== null ? ` (CGPA ${fmt(cgpaValue)})` : ''}`
    : `${meta.label} · ${grades.filter(Boolean).join(' ')} = ${result.score} of ${result.max} points`;

  const save = async () => {
    setSaving(true);
    try {
      await onSave({
        kind: 'de',
        label: course.trim() || `${meta.label} result`,
        summary,
        // A diploma saves its CGPA, or its class rank (out of 4) when only the class was picked.
        score: diploma ? (cgpaValue ?? classRank) : result.score,
        max: diploma ? (cgpaValue !== null ? DIPLOMA_BANDS[route].max : 4) : result.max,
        target: diploma ? targetRank : Number.isFinite(pointsTarget) && targetPoints.trim() ? pointsTarget : null,
        met: result.targetMet === null ? null : eligible,
        margin: result.margin,
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <SectionHeader title="Your qualification" />
      <ChipBar items={POINTS_ROUTES.map((r) => ({ value: r.value, label: r.label }))} value={route} onChange={chooseRoute} accent={ACCENT} inset={0} accessibilityLabel="Qualification" />
      <AppText variant="caption" color={color.textMuted}>
        {meta.detail}
      </AppText>

      {diploma ? (
        <Card style={styles.card}>
          <AppText variant="smallStrong">Final CGPA (out of {DIPLOMA_BANDS[route].max.toFixed(1)})</AppText>
          <TextField icon="results" placeholder={route === 'nce' ? 'e.g. 3.80' : 'e.g. 3.21'} value={cgpa} onChangeText={setCgpa} keyboardType="decimal-pad" maxLength={4} accessibilityLabel="Final CGPA" />
          {cgpaOff ? (
            <AppText variant="small" color={color.danger}>
              {meta.label} CGPAs run from 0 to {DIPLOMA_BANDS[route].max.toFixed(2)}.
            </AppText>
          ) : null}
          <AppText variant="smallStrong">{cgpaValue !== null ? 'Your class' : 'Or pick your class'}</AppText>
          <ChipWrap>
            {DIPLOMA_BANDS[route].bands.map((b) => {
              const fromCgpa = cgpaValue !== null && result.className === b.label;
              return (
                <Chip
                  key={b.label}
                  label={`${b.label} · ${b.from.toFixed(2)}+`}
                  selected={cgpaValue !== null ? fromCgpa : rank === b.rank}
                  accent={ACCENT}
                  onPress={() => {
                    setCgpa('');
                    setRank(rank === b.rank ? null : b.rank);
                  }}
                />
              );
            })}
          </ChipWrap>
        </Card>
      ) : (
        <Card style={styles.card}>
          <AppText variant="smallStrong">Your grades{route === 'alevel' ? ' (best three count)' : ''}</AppText>
          {grades.map((grade, row) => (
            <View key={row} style={styles.gradeRow}>
              <View style={styles.rowHead}>
                <AppText variant="small">{usual[row] ? subjectLabel(usual[row]) : `Subject ${row + 1}`}</AppText>
                {row >= 3 ? (
                  <IconButton icon="close" label={`Remove subject ${row + 1}`} size={30} onPress={() => setGrades(grades.filter((_, i) => i !== row))} />
                ) : null}
              </View>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
                {gradesFor(route).map((g) => (
                  <Chip key={g} label={g} selected={grade === g} accent={ACCENT} onPress={() => setGrades(grades.map((x, i) => (i === row ? (x === g ? null : g) : x)))} />
                ))}
              </ScrollView>
            </View>
          ))}
          {route === 'alevel' && grades.length < 4 ? <Chip label="Add a 4th subject" icon="plus" onPress={() => setGrades([...grades, null])} style={styles.self} /> : null}
          <AppText variant="caption" color={color.textMuted}>
            A = 5, B = 4, C = 3, D = 2, E = 1{route === 'alevel' ? ', and A* counts as an A' : ''}. Most schools count three subjects, out of 15.
          </AppText>
        </Card>
      )}

      <Card style={styles.card}>
        <AppText variant="smallStrong">Five O&apos;Level credits, including English and Mathematics?</AppText>
        <ChipWrap>
          <Chip label="Yes" icon="checkCircle" selected={olevel === true} accent={ACCENT} onPress={() => setOlevel(olevel === true ? null : true)} />
          <Chip label="Not yet" selected={olevel === false} accent={ACCENT} onPress={() => setOlevel(olevel === false ? null : false)} />
        </ChipWrap>
      </Card>

      <Card style={styles.card}>
        <AppText variant="smallStrong">The course you want (optional)</AppText>
        <CoursePickRow inline courseId={target.courseId} onPick={(c) => target.setCourseId(c.id)} onClear={() => target.setCourseId(null)} />
        <TextField icon="location" placeholder="School (optional), e.g. UNILAG" value={target.school} onChangeText={target.setSchool} maxLength={60} accessibilityLabel="School" />
        {diploma ? (
          <>
            <AppText variant="small">Class it asks for</AppText>
            <ChipWrap>
              {DIPLOMA_BANDS[route].bands.map((b) => (
                <Chip key={b.label} label={b.label} selected={targetRank === b.rank} accent={ACCENT} onPress={() => setTargetRank(targetRank === b.rank ? null : b.rank)} />
              ))}
            </ChipWrap>
          </>
        ) : (
          <>
            <AppText variant="small">Points it asks for</AppText>
            <TextField icon="flag" placeholder="e.g. 10" value={targetPoints} onChangeText={setTargetPoints} keyboardType="number-pad" maxLength={2} accessibilityLabel="Points the course asks for" />
          </>
        )}
      </Card>

      <Reveal>
        <Card variant="hero" accent={ACCENT} style={styles.card}>
          <AppText variant="eyebrow" color={color.textMuted}>
            Your result
          </AppText>
          {!entered ? (
            <AppText variant="small" color={color.textMuted}>
              {diploma ? 'Type your CGPA or pick your class.' : 'Pick a grade for each subject.'}
            </AppText>
          ) : diploma ? (
            <AppText variant="display">
              {result.className ?? 'Below a pass'}
              {cgpaValue !== null ? <AppText variant="small"> · CGPA {fmt(cgpaValue)}</AppText> : null}
            </AppText>
          ) : (
            <AppText variant="display">
              {result.score} <AppText variant="small">of {result.max} points</AppText>
            </AppText>
          )}
          {entered ? (
            <View style={styles.checks}>
              <Check
                ok={result.generalMinimum}
                text={
                  diploma
                    ? result.generalMinimum
                      ? `Meets JAMB's general Direct Entry minimum (${minimumClass} or better)`
                      : `JAMB's general minimum is ${minimumClass} or better`
                    : result.generalMinimum
                      ? `${result.passes} passes: meets JAMB's general minimum of two`
                      : `${result.passes ?? 0} pass${result.passes === 1 ? '' : 'es'}: JAMB asks for at least two`
                }
              />
              {olevel !== null ? <Check ok={olevel} text={olevel ? "Five O'Level credits" : "Five O'Level credits, including English and Mathematics, are needed too"} /> : null}
              {result.targetMet !== null ? (
                <Check
                  ok={result.targetMet}
                  text={
                    diploma
                      ? result.targetMet
                        ? `Reaches the class ${course.trim() || 'the course'} asks for${result.margin !== null ? ` (${fmt(result.margin)} CGPA to spare)` : ''}`
                        : `Below the class ${course.trim() || 'the course'} asks for${result.margin !== null ? ` (${fmt(Math.abs(result.margin))} CGPA short)` : ''}`
                      : result.margin !== null && result.margin >= 0
                        ? result.generalMinimum
                          ? `${fmt(result.margin)} point${result.margin === 1 ? '' : 's'} to spare for ${course.trim() || 'the course'}`
                          : `Enough points for ${course.trim() || 'the course'}, but two passes are needed first`
                        : `${fmt(Math.abs(result.margin ?? 0))} point${Math.abs(result.margin ?? 0) === 1 ? '' : 's'} short of ${course.trim() || 'the course'}`
                  }
                />
              ) : null}
            </View>
          ) : null}
          <Button label="Save this comparison" icon="plus" variant="secondary" loading={saving} disabled={!entered || saving} onPress={() => void save()} />
        </Card>
      </Reveal>
    </>
  );
}

function Check({ ok, text }: { ok: boolean; text: string }) {
  const { color } = useTokens();
  const styles = useStyles();
  return (
    <View style={styles.check}>
      <Icon name={ok ? 'checkCircle' : 'info'} size={16} color={ok ? color.success : color.danger} />
      <AppText variant="small" style={styles.flex}>
        {text}
      </AppText>
    </View>
  );
}

// ---------- UTME + Post-UTME ----------

function Aggregate({ onSave }: { onSave: (entry: Omit<Comparison, 'id' | 'savedAt'>) => Promise<void> }) {
  const { color } = useTokens();
  const styles = useStyles();
  const [utme, setUtme] = useState('');
  const [post, setPost] = useState('');
  const [postMax, setPostMax] = useState('100');
  const [olevel, setOlevel] = useState<(OlevelGrade | undefined)[]>([undefined, undefined, undefined, undefined, undefined]);
  const [scale, setScale] = useState<OlevelScale>('four');
  const [preset, setPreset] = useState(WEIGHT_PRESETS[0].id);
  const [weights, setWeights] = useState<Weights>(WEIGHT_PRESETS[0].weights);
  const goal = useCourseTarget();
  const course = goal.label;
  const usual = olevelSubjects(goal.subjects);
  const [cutoff, setCutoff] = useState('');
  const [saving, setSaving] = useState(false);

  const utmeScore = num(utme);
  const input = {
    utme: Number.isFinite(utmeScore) ? utmeScore : 0,
    post: Number.isFinite(num(post)) ? num(post) : 0,
    postMax: num(postMax) > 0 ? num(postMax) : 100,
    olevel,
    scale,
    weights,
  };
  const score = aggregateScore(input);
  const weightSum = weights.utme + weights.post + weights.olevel;
  const target = num(cutoff);
  const hasCutoff = cutoff.trim() !== '' && Number.isFinite(target) && target > 0;
  const above = hasCutoff ? Math.round((score.total - target) * 100) / 100 : null;
  const postNeed = hasCutoff ? postUtmeNeeded(input, target) : null;
  const entered = utme.trim() !== '';

  const setWeight = (part: keyof Weights, text: string) => {
    const n = num(text);
    setPreset('custom');
    setWeights({ ...weights, [part]: Math.max(0, Math.min(100, Math.round(Number.isFinite(n) ? n : 0))) });
  };

  const save = async () => {
    setSaving(true);
    try {
      await onSave({
        kind: 'utme',
        label: course.trim() || 'UTME + Post-UTME',
        summary: `Aggregate ${fmt(score.total)} of 100 · UTME ${fmt(input.utme)}${weights.post > 0 && post.trim() ? ` · Post-UTME ${fmt(input.post)}/${fmt(input.postMax)}` : ''}`,
        score: score.total,
        max: 100,
        target: hasCutoff ? target : null,
        met: above === null ? null : above >= 0,
        margin: above,
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Card style={styles.card}>
        <AppText variant="smallStrong">Your school&apos;s formula</AppText>
        <ChipWrap>
          {WEIGHT_PRESETS.map((p) => (
            <Chip
              key={p.id}
              label={p.label}
              selected={preset === p.id}
              accent={ACCENT}
              onPress={() => {
                setPreset(p.id);
                setWeights(p.weights);
              }}
            />
          ))}
          <Chip label="Custom" icon="edit" selected={preset === 'custom'} accent={ACCENT} onPress={() => setPreset('custom')} />
        </ChipWrap>
        {preset === 'custom' ? (
          <View style={styles.inline}>
            <WeightField label="UTME %" value={weights.utme} onChange={(t) => setWeight('utme', t)} />
            <WeightField label="Post-UTME %" value={weights.post} onChange={(t) => setWeight('post', t)} />
            <WeightField label="O'Level %" value={weights.olevel} onChange={(t) => setWeight('olevel', t)} />
          </View>
        ) : null}
        {weightSum !== 100 ? (
          <AppText variant="small" color={color.danger}>
            The parts add up to {weightSum}, not 100.
          </AppText>
        ) : null}
      </Card>

      <Card style={styles.card}>
        <AppText variant="smallStrong">UTME score (out of 400)</AppText>
        <TextField icon="results" placeholder="e.g. 268" value={utme} onChangeText={setUtme} keyboardType="number-pad" maxLength={3} accessibilityLabel="UTME score" />
        {Number.isFinite(utmeScore) && utmeScore > 400 ? (
          <AppText variant="small" color={color.danger}>
            UTME scores are out of 400.
          </AppText>
        ) : null}
        {weights.post > 0 ? (
          <>
            <AppText variant="smallStrong">Post-UTME score (leave empty to see what you need)</AppText>
            <View style={styles.inline}>
              <TextField placeholder="e.g. 62" value={post} onChangeText={setPost} keyboardType="decimal-pad" maxLength={6} style={styles.flex} accessibilityLabel="Post-UTME score" />
              <AppText variant="small">out of</AppText>
              <TextField value={postMax} onChangeText={setPostMax} keyboardType="number-pad" maxLength={4} style={styles.narrow} accessibilityLabel="Post-UTME total marks" />
            </View>
          </>
        ) : null}
      </Card>

      {weights.olevel > 0 ? (
        <Card style={styles.card}>
          <AppText variant="smallStrong">O&apos;Level grades (five subjects for the course)</AppText>
          <Segmented options={(Object.keys(OLEVEL_SCALES) as OlevelScale[]).map((key) => ({ value: key, label: OLEVEL_SCALES[key].label }))} value={scale} onChange={setScale} />
          {goal.course && usual.length > 2 ? (
            <AppText variant="caption" color={color.textMuted}>
              Labelled with the subjects {goal.course.name} usually needs. Use the five your school counts.
            </AppText>
          ) : null}
          {OLEVEL_ROWS.map((label, row) => (
            <View key={row} style={styles.gradeRow}>
              <AppText variant="small">{usual[row] ? subjectLabel(usual[row], 'ssce') : label}</AppText>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
                {OLEVEL_GRADES.map((grade) => (
                  <Chip
                    key={grade}
                    label={grade}
                    selected={olevel[row] === grade}
                    accent={ACCENT}
                    onPress={() => setOlevel(olevel.map((g, i) => (i === row ? (g === grade ? undefined : grade) : g)))}
                  />
                ))}
              </ScrollView>
            </View>
          ))}
        </Card>
      ) : null}

      <Card style={styles.card}>
        <AppText variant="smallStrong">The course you want (optional)</AppText>
        <CoursePickRow inline courseId={goal.courseId} onPick={(c) => goal.setCourseId(c.id)} onClear={() => goal.setCourseId(null)} />
        <TextField icon="location" placeholder="School (optional), e.g. UNILAG" value={goal.school} onChangeText={goal.setSchool} maxLength={60} accessibilityLabel="School" />
        <AppText variant="small">Its cut-off mark (out of 100)</AppText>
        <TextField icon="flag" placeholder="e.g. 70" value={cutoff} onChangeText={setCutoff} keyboardType="decimal-pad" maxLength={5} accessibilityLabel="Cut-off mark" />
      </Card>

      <Reveal>
        <Card variant="hero" accent={ACCENT} style={styles.card}>
          <AppText variant="eyebrow" color={color.textMuted}>
            Your aggregate
          </AppText>
          <AppText variant="display">
            {fmt(score.total)} <AppText variant="small">of 100</AppText>
          </AppText>
          <AppText variant="small">
            UTME {fmt(score.utme)}
            {weights.post > 0 ? ` + Post-UTME ${fmt(score.post)}` : ''}
            {weights.olevel > 0 ? ` + O'Level ${fmt(score.olevel)}` : ''}
          </AppText>
          {above !== null ? (
            <View style={styles.checks}>
              <Check ok={above >= 0} text={above >= 0 ? `${fmt(above)} above the cut-off${course.trim() ? ` for ${course.trim()}` : ''}` : `${fmt(Math.abs(above))} below the cut-off${course.trim() ? ` for ${course.trim()}` : ''}`} />
              {weights.post > 0 && entered ? (
                <Check
                  ok={postNeed !== null}
                  text={
                    postNeed === null
                      ? 'Even full marks in the Post-UTME would not reach it with this UTME score.'
                      : postNeed === 0
                        ? 'Your UTME (and O’Level) already reach it before the Post-UTME.'
                        : `You need at least ${fmt(postNeed)} of ${fmt(input.postMax)} in the Post-UTME.`
                  }
                />
              ) : null}
            </View>
          ) : null}
          <Button label="Save this comparison" icon="plus" variant="secondary" loading={saving} disabled={!entered || saving} onPress={() => void save()} />
        </Card>
      </Reveal>
    </>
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

// ---------- saved comparisons ----------

function Comparisons({ list, onRemove }: { list: Comparison[]; onRemove: (item: Comparison) => void }) {
  const { color } = useTokens();
  const styles = useStyles();
  if (!list.length) {
    return (
      <StatusBanner tone="info" icon="layers" label="Save a few courses to compare them" detail="Each result you save appears here, the best chance first." />
    );
  }
  const ranked = rankComparisons(list);
  const best = ranked.find((c) => c.met === true);
  return (
    <>
      <SectionHeader title={`Saved comparisons · ${list.length}`} />
      <AppText variant="caption" color={color.textMuted}>
        Best chance first. Saved on this phone.
      </AppText>
      {ranked.map((item) => (
        <ListRow
          key={item.id}
          icon={item.kind === 'de' ? 'layers' : 'calculator'}
          accent={ACCENT}
          title={item.label}
          subtitle={`${item.summary}${item.target !== null ? ` · ${verdict(item)}` : ''}`}
          right={
            <View style={styles.rowRight}>
              {item === best ? <StatusPill label="Best chance" tone="success" /> : item.met === false ? <StatusPill label="Short" tone="warning" /> : null}
              <IconButton icon="trash" label={`Remove ${item.label}`} size={34} onPress={() => onRemove(item)} />
            </View>
          }
        />
      ))}
    </>
  );
}

function verdict(item: Comparison) {
  if (item.met === null) return 'no target';
  if (item.margin === null) return item.met ? 'meets it' : 'below it';
  const unit = item.kind === 'utme' ? '' : item.max <= 5 ? ' CGPA' : ' pts';
  return item.margin >= 0 ? `${fmt(item.margin)}${unit} to spare` : `${fmt(Math.abs(item.margin))}${unit} short`;
}

const useStyles = createStyles(() => ({
  flex: { flex: 1 },
  card: { gap: space.md },
  sample: { gap: space.sm, alignItems: 'flex-start' },
  gradeRow: { gap: space.sm },
  rowHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  chips: { gap: space.sm },
  self: { alignSelf: 'flex-start' },
  inline: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  narrow: { width: 84 },
  checks: { gap: space.sm },
  check: { flexDirection: 'row', gap: space.sm, alignItems: 'flex-start' },
  note: { flexDirection: 'row', gap: space.sm, alignItems: 'flex-start' },
  rowRight: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
}));
