import { router, useFocusEffect } from 'expo-router';
import { useCallback, useMemo, useState } from 'react';
import { View } from 'react-native';

import { Icon } from '@/components/icon';
import { ProgressBar, Reveal } from '@/components/motion';
import { Screen, StackHeader } from '@/components/screen';
import { SocialGate } from '@/components/social';
import { AppText } from '@/components/text';
import { EmptyState, IconButton, ListRow, SectionHeader } from '@/components/ui';
import { openUnlock } from '@/components/unlock-feature-modal';
import { listMistakes, removeMistake, type Mistake } from '@/services/applicant/bank';
import { EXAM_SHORT, type ApplicantExam } from '@/services/applicant/exams';
import { refreshMistakeCount } from '@/services/applicant/mistake-count';
import { startDrill } from '@/services/applicant/session';
import { useApplicantAccess } from '@/services/applicant/packs';
import { subjectName } from '@/services/questionBank';
import { toSocialError } from '@/services/social/client';
import { useSocial } from '@/store/social-store';
import { createStyles, useTokens } from '@/theme';
import { moduleAccent, radius, space, tint } from '@/theme/tokens';
import { StatusPill } from '@/ui/badges';
import { Button } from '@/ui/button';
import { Card } from '@/ui/card';
import { Chip, ChipBar, ChipWrap } from '@/ui/chip';
import { SkeletonList } from '@/ui/skeleton';
import { StatusBanner } from '@/ui/status-banner';
import { paceMinutes } from '@/utils/cbtSession';
import { confirmAction } from '@/utils/confirm';
import { haptic } from '@/utils/haptics';
import { STORE_BUILD } from '@/utils/storeBuild';

const ACCENT = moduleAccent.admission;
/** Right this many times in a row and a question is mastered (the server decides, in log_applicant_answers). */
const MASTERY = 2;
const PAGE = 20;
const RETAKE_SIZES = [10, 20, 40];

type Status = 'open' | 'mastered' | 'all';
type Mode = 'timed' | 'practice';

const LETTERS = ['A', 'B', 'C', 'D', 'E'];
const day = (ms: number) => new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
const topicOf = (m: Mistake) => m.item.question.topic?.trim() || '';

/** Counts by a key, biggest first. */
function tally<T>(list: T[], key: (item: T) => string) {
  const counts = new Map<string, number>();
  for (const item of list) {
    const k = key(item);
    if (k) counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1]);
}

/** Weakest first: missed most, then the shortest streak, then the most recent. */
function weakestFirst(a: Mistake, b: Mistake) {
  return b.timesMissed - a.timesMissed || a.streak - b.streak || b.lastMissedAt - a.lastMissedAt;
}

function shuffle<T>(list: T[]) {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/**
 * Weak-Topic Mistake Vault: every question the student got wrong in a drill (free drills too), by
 * subject and topic, with timed retakes of the weakest ones. A question is mastered once it is
 * answered right twice in a row. Open with the Complete Applicant Package (or an older Complete
 * Applicant Pass or Mistake Vault pass); without one, the student sees what is waiting and what it covers.
 */
export default function MistakeVaultScreen() {
  return (
    <Screen header={<StackHeader title="Mistake Vault" subtitle="Weak topics · timed retakes" />}>
      <SocialGate needProfile={false} intro="Sign in to keep the questions you miss and retake them.">
        <Vault />
      </SocialGate>
    </Screen>
  );
}

function Vault() {
  const { userId } = useSocial();
  const access = useApplicantAccess();
  const [list, setList] = useState<Mistake[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!userId) return;
    try {
      setList(await listMistakes());
      setProblem(null);
      void refreshMistakeCount();
    } catch (error) {
      const failure = toSocialError(error);
      setProblem(failure.kind === 'not_ready' ? 'The Mistake Vault is still being set up. Questions you miss will be kept once it is ready.' : failure.message);
      setList((current) => current ?? []);
    }
  }, [userId]);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  if (list === null) return <SkeletonList count={4} variant="card" />;
  if (!access.has('mistake_vault')) return <Teaser list={list} problem={problem} onUnlocked={() => void load()} />;
  return <Open list={list} problem={problem} onChange={setList} />;
}

function Teaser({ list, problem, onUnlocked }: { list: Mistake[]; problem: string | null; onUnlocked: () => void }) {
  const { color } = useTokens();
  const styles = useStyles();
  const open = list.filter((m) => !m.mastered);
  const subjects = tally(open, (m) => m.item.question.subject).slice(0, 6);
  const topics = tally(open, (m) => (topicOf(m) ? `${subjectName(m.item.question.subject)} · ${topicOf(m)}` : '')).slice(0, 4);
  return (
    <>
      {problem ? <StatusBanner tone="warning" label={problem} /> : null}
      <Reveal>
        <Card variant="hero" accent={ACCENT} style={styles.card}>
          <AppText variant="eyebrow" color={color.textMuted}>
            Complete Applicant Package
          </AppText>
          <AppText variant="title">
            {open.length ? `${open.length} weak-topic question${open.length === 1 ? '' : 's'} waiting` : 'Turn mistakes into marks'}
          </AppText>
          <AppText variant="small" color={color.textMuted}>
            Every question you miss in a drill is kept here, sorted by subject and topic. Retake the weakest ones against the clock until you get
            each right {MASTERY} times in a row.
          </AppText>
          {subjects.length ? (
            <ChipWrap>
              {subjects.map(([subject, n]) => (
                <StatusPill key={subject} label={`${subjectName(subject)} · ${n}`} tone="warning" />
              ))}
            </ChipWrap>
          ) : null}
          <Button label={STORE_BUILD ? 'About the Mistake Vault' : 'Unlock the Mistake Vault'} icon="lockOpen" onPress={() => openUnlock('mistakes', { onUnlocked })} />
          <AppText variant="caption" color={color.textMuted}>
            Comes with the Complete Applicant Package, with timed CBT, the UTME mock and full solutions. Older Mistake Vault passes still open it.
          </AppText>
        </Card>
      </Reveal>
      {topics.length ? (
        <>
          <SectionHeader title="Your weakest topics" />
          {topics.map(([topic, n]) => (
            <ListRow key={topic} icon="target" accent={ACCENT} title={topic} subtitle={`${n} question${n === 1 ? '' : 's'} missed`} right={<Icon name="lock" size={16} color={color.textMuted} />} onPress={() => openUnlock('mistakes', { onUnlocked })} />
          ))}
        </>
      ) : null}
      {!list.length ? (
        <EmptyState icon="target" title="Nothing missed yet" body="Take today's free drill. Any question you get wrong is kept here for a retake." action="Exam practice" onAction={() => router.push('/admission/practice')} />
      ) : null}
    </>
  );
}

function Open({ list, problem, onChange }: { list: Mistake[]; problem: string | null; onChange: (next: Mistake[]) => void }) {
  const { color } = useTokens();
  const styles = useStyles();
  const [status, setStatus] = useState<Status>('open');
  const [subject, setSubject] = useState('all');
  const [topic, setTopic] = useState('all');
  const [shown, setShown] = useState(PAGE);
  const [size, setSize] = useState(20);
  const [mode, setMode] = useState<Mode>('timed');

  const openCount = list.filter((m) => !m.mastered).length;
  const masteredCount = list.length - openCount;

  const byStatus = useMemo(() => list.filter((m) => (status === 'all' ? true : status === 'open' ? !m.mastered : m.mastered)), [list, status]);
  const subjects = useMemo(() => tally(byStatus, (m) => m.item.question.subject), [byStatus]);
  const inSubject = useMemo(() => (subject === 'all' ? byStatus : byStatus.filter((m) => m.item.question.subject === subject)), [byStatus, subject]);
  const topics = useMemo(() => (subject === 'all' ? [] : tally(inSubject, topicOf)), [inSubject, subject]);
  const filtered = useMemo(() => (topic === 'all' ? inSubject : inSubject.filter((m) => topicOf(m) === topic)), [inSubject, topic]);
  const sorted = useMemo(() => [...filtered].sort(weakestFirst), [filtered]);
  const retakeable = sorted.filter((m) => !m.mastered);
  const retakeCount = Math.min(size, retakeable.length);

  const chooseStatus = (next: Status) => {
    setStatus(next);
    setSubject('all');
    setTopic('all');
    setShown(PAGE);
  };
  const chooseSubject = (next: string) => {
    setSubject(next);
    setTopic('all');
    setShown(PAGE);
  };

  const retake = () => {
    const picked = shuffle(retakeable.slice(0, retakeCount));
    if (!picked.length) return;
    const exams = tally(picked, (m) => m.item.exam);
    const exam = (exams[0]?.[0] ?? 'JAMB') as ApplicantExam;
    const where = topic !== 'all' ? topic : subject !== 'all' ? subjectName(subject) : 'Mixed subjects';
    const timed = mode === 'timed';
    haptic.select();
    const id = startDrill({
      kind: 'retake',
      title: `Retake · ${where}`,
      exam,
      items: picked.map((m) => m.item),
      // Worked solutions show for the papers a pass or package covers (the drill checks each
      // question); the others show the solutions already saved with them.
      solutionsShown: 0,
      timed,
      minutes: timed ? paceMinutes(picked.length) : null,
    });
    router.push({ pathname: '/admission/drill', params: { id } });
  };

  const remove = async (m: Mistake) => {
    if (!(await confirmAction('Remove this question?', 'It leaves your Mistake Vault. If you miss it again in a drill, it comes back.', 'Remove'))) return;
    try {
      await removeMistake(m.id);
      onChange(list.filter((x) => x.id !== m.id));
      void refreshMistakeCount();
    } catch {
      haptic.error();
    }
  };

  if (!list.length) {
    return (
      <>
        {problem ? <StatusBanner tone="warning" label={problem} /> : null}
        <EmptyState
          icon="target"
          title="Your Mistake Vault is empty"
          body="Questions you get wrong in any drill land here automatically, ready for a timed retake."
          action="Start a drill"
          onAction={() => router.push('/admission/practice')}
        />
      </>
    );
  }

  return (
    <>
      {problem ? <StatusBanner tone="warning" label={problem} /> : null}
      <Reveal>
        <Card variant="hero" accent={ACCENT} style={styles.card}>
          <AppText variant="eyebrow" color={color.textMuted}>
            Your Mistake Vault
          </AppText>
          <AppText variant="title">
            {openCount} to master · {masteredCount} mastered
          </AppText>
          <ProgressBar value={list.length ? masteredCount / list.length : 0} color={color.success} />
          <AppText variant="small" color={color.textMuted}>
            Get a question right {MASTERY} times in a row and it is mastered. Miss it again and it comes back.
          </AppText>
        </Card>
      </Reveal>

      <ChipBar
        items={[
          { value: 'open', label: `To master · ${openCount}` },
          { value: 'mastered', label: `Mastered · ${masteredCount}` },
          { value: 'all', label: `All · ${list.length}` },
        ]}
        value={status}
        onChange={chooseStatus}
        accent={ACCENT}
        inset={0}
        accessibilityLabel="Which questions"
      />
      {subjects.length > 1 ? (
        <ChipBar
          items={[{ value: 'all', label: 'All subjects' }, ...subjects.map(([s, n]) => ({ value: s, label: `${subjectName(s)} · ${n}` }))]}
          value={subject}
          onChange={chooseSubject}
          accent={ACCENT}
          inset={0}
          accessibilityLabel="Subject"
        />
      ) : null}
      {topics.length ? (
        <ChipBar
          items={[{ value: 'all', label: 'All topics' }, ...topics.map(([t, n]) => ({ value: t, label: `${t} · ${n}` }))]}
          value={topic}
          onChange={(t) => {
            setTopic(t);
            setShown(PAGE);
          }}
          accent={ACCENT}
          inset={0}
          accessibilityLabel="Topic"
        />
      ) : null}

      {status !== 'mastered' && retakeable.length ? (
        <Card style={styles.card}>
          <AppText variant="smallStrong">Weak-spot retake</AppText>
          <AppText variant="small" color={color.textMuted}>
            The questions you have missed most, {topic !== 'all' ? topic : subject !== 'all' ? subjectName(subject) : 'from every subject'}.
          </AppText>
          <View style={styles.row}>
            {RETAKE_SIZES.filter((n, i) => i === 0 || retakeable.length > RETAKE_SIZES[i - 1]).map((n) => (
              <Chip
                key={n}
                label={retakeable.length < n ? `All ${retakeable.length}` : String(n)}
                selected={Math.min(n, retakeable.length) === retakeCount}
                accent={ACCENT}
                onPress={() => setSize(n)}
              />
            ))}
          </View>
          <ChipBar
            items={[
              { value: 'timed', label: 'Timed · answers at the end' },
              { value: 'practice', label: 'Practice · answers as you go' },
            ]}
            value={mode}
            onChange={setMode}
            accent={ACCENT}
            inset={0}
            accessibilityLabel="Retake mode"
          />
          <Button label={`${mode === 'timed' ? 'Start a timed retake' : 'Start a retake'} · ${retakeCount} question${retakeCount === 1 ? '' : 's'}`} icon={mode === 'timed' ? 'timer' : 'play'} onPress={retake} />
          {mode === 'timed' ? (
            <AppText variant="caption" color={color.textMuted}>
              About {paceMinutes(retakeCount)} minute{paceMinutes(retakeCount) === 1 ? '' : 's'}, at the UTME&apos;s pace.
            </AppText>
          ) : null}
        </Card>
      ) : null}

      <SectionHeader title={`${sorted.length} question${sorted.length === 1 ? '' : 's'}`} />
      {sorted.length ? (
        sorted.slice(0, shown).map((m) => <MistakeCard key={m.id} mistake={m} onRemove={() => void remove(m)} />)
      ) : (
        <AppText variant="small" color={color.textMuted}>
          {status === 'mastered' ? 'Nothing mastered here yet. Retake your weak questions to master them.' : 'Nothing to master here.'}
        </AppText>
      )}
      {sorted.length > shown ? <Button label={`Show ${Math.min(PAGE, sorted.length - shown)} more`} variant="ghost" onPress={() => setShown(shown + PAGE)} /> : null}
    </>
  );
}

function MistakeCard({ mistake, onRemove }: { mistake: Mistake; onRemove: () => void }) {
  const { color } = useTokens();
  const styles = useStyles();
  const access = useApplicantAccess();
  const [open, setOpen] = useState(false);
  const q = mistake.item.question;
  const solutions = access.explains(mistake.item.exam, q.subject, q.year);
  const meta = [subjectName(q.subject), EXAM_SHORT[mistake.item.exam], q.year ? String(q.year) : null, q.topic?.trim() || null].filter(Boolean).join(' · ');
  return (
    <Card style={styles.card}>
      <View style={styles.head}>
        <AppText variant="caption" color={color.textMuted} style={styles.flex}>
          {meta}
        </AppText>
        <IconButton icon="trash" label="Remove from the Mistake Vault" size={32} onPress={onRemove} />
      </View>
      {q.passage ? (
        <AppText variant="caption" color={color.textMuted} numberOfLines={2}>
          {q.passage}
        </AppText>
      ) : null}
      <AppText variant="body" numberOfLines={open ? undefined : 3}>
        {q.q}
      </AppText>
      <View style={styles.row}>
        {mistake.mastered ? (
          <StatusPill label="Mastered" tone="success" icon="checkCircle" />
        ) : (
          <StatusPill label={`Missed ×${mistake.timesMissed}`} tone="warning" icon="target" />
        )}
        {!mistake.mastered ? <StatusPill label={`${Math.min(mistake.streak, MASTERY)} of ${MASTERY} in a row`} tone={mistake.streak > 0 ? 'info' : 'neutral'} /> : null}
        <StatusPill label={`Last missed ${day(mistake.lastMissedAt)}`} tone="neutral" />
      </View>
      {open ? (
        <View style={styles.answer}>
          <AppText variant="smallStrong" color={color.success}>
            Answer: {LETTERS[q.k] ?? '?'}. {q.o[q.k] ?? ''}
          </AppText>
          {q.s?.length ? (
            q.s.map((step, i) => (
              <AppText key={i} variant="small">
                {step}
              </AppText>
            ))
          ) : (
            <AppText variant="caption" color={color.textMuted}>
              {solutions ? 'Retake it to see the worked solution.' : 'Step-by-step solutions come with the Exam & CBT Pack.'}
            </AppText>
          )}
        </View>
      ) : null}
      <Button label={open ? 'Hide the answer' : 'Show the answer'} icon={open ? 'eyeOff' : 'eye'} variant="ghost" compact onPress={() => setOpen(!open)} />
    </Card>
  );
}

const useStyles = createStyles(() => ({
  flex: { flex: 1 },
  card: { gap: space.md },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  head: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  answer: { gap: space.xs, padding: space.md, borderRadius: radius.input, backgroundColor: tint(ACCENT, 0.1) },
}));
