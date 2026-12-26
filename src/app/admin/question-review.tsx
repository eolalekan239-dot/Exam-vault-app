import { Image } from 'expo-image';
import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';

import { Icon } from '@/components/icon';
import { Screen, StackHeader } from '@/components/screen';
import { Segmented } from '@/components/segmented';
import { SocialGate, whenAgo } from '@/components/social';
import { AppText } from '@/components/text';
import { EmptyState, TextField } from '@/components/ui';
import { getInstitution } from '@/data/institutions';
import { subjectName } from '@/services/questionBank';
import {
  lecturerExamLabel,
  loadLecturerQuestions,
  loadStudentSubmissions,
  optionsOf,
  reviewLecturerQuestion,
  reviewStudentSubmission,
  studentExamLabel,
  type BankQuestionForReview,
  type LecturerQuestion,
  type StudentSubmission,
} from '@/services/questionReview';
import { isAppAdmin } from '@/services/schoolPhotoReview';
import { toSocialError } from '@/services/social/client';
import { fetchAuthors } from '@/services/social/profiles';
import type { AuthorSummary } from '@/services/social/types';
import { createStyles, useTokens } from '@/theme';
import { radius, space } from '@/theme/tokens';
import { StatusPill } from '@/ui/badges';
import { Button } from '@/ui/button';
import { Card } from '@/ui/card';
import { PageSkeleton } from '@/ui/skeleton';
import { StatusBanner } from '@/ui/status-banner';
import { confirmAction } from '@/utils/confirm';

/**
 * Questions waiting for an admin. From students: past questions their apps got from ALOC, and
 * questions and explanations SchoolVault AI wrote, sent in automatically. Approved ones go into
 * the question bank, marked checked, so packages and free drills can use them. From lecturers:
 * questions sent from Exam papers. Approved ones show to students; a rejected one keeps the
 * admin's note, which only its lecturer sees.
 */
export default function ReviewQuestionsScreen() {
  return (
    <Screen header={<StackHeader title="Review questions" ai={false} />}>
      <SocialGate needProfile={false} intro="Sign in with your admin account to review questions.">
        <AdminOnly />
      </SocialGate>
    </Screen>
  );
}

function AdminOnly() {
  const [admin, setAdmin] = useState<boolean | null>(null);
  useEffect(() => {
    let alive = true;
    isAppAdmin()
      .then((yes) => alive && setAdmin(yes))
      .catch(() => alive && setAdmin(false));
    return () => {
      alive = false;
    };
  }, []);
  if (admin === null) return <PageSkeleton label="Checking your account…" />;
  if (!admin) {
    return (
      <EmptyState
        icon="lock"
        title="For School Vault admins"
        body="Only admins can review questions. An admin is added once in the Supabase SQL Editor."
      />
    );
  }
  return <Review />;
}

/** Shown to the admin when the live database doesn't have the review functions yet. */
const NEEDS_DEPLOY = 'Question review needs the latest database update. On GitHub, run Actions → Supabase deploy, then come back.';

const errorText = (e: unknown) => {
  const err = toSocialError(e);
  return err.kind === 'not_ready' ? NEEDS_DEPLOY : err.message;
};

type Tab = 'students' | 'lecturers';

type Lists = {
  students: StudentSubmission[];
  questions: Map<string, BankQuestionForReview>;
  lecturers: LecturerQuestion[];
  people: Map<string, AuthorSummary>;
};

function Review() {
  const { color } = useTokens();
  const styles = useStyles();
  const [tab, setTab] = useState<Tab>('students');
  const [lists, setLists] = useState<Lists | null>(null);
  const [errors, setErrors] = useState<{ students?: string; lecturers?: string }>({});
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    setErrors({});
    void Promise.allSettled([loadStudentSubmissions(), loadLecturerQuestions()]).then(async ([students, lecturers]) => {
      const next: Lists = { students: [], questions: new Map(), lecturers: [], people: new Map() };
      const problems: { students?: string; lecturers?: string } = {};
      if (students.status === 'fulfilled') {
        next.students = students.value.items;
        next.questions = students.value.questions;
      } else problems.students = errorText(students.reason);
      if (lecturers.status === 'fulfilled') next.lecturers = lecturers.value;
      else problems.lecturers = errorText(lecturers.reason);
      const ids = [...next.students.map((s) => s.submitted_by), ...next.lecturers.map((q) => q.author_id)].filter((id): id is string => !!id);
      const people = await fetchAuthors(ids).catch(() => [] as AuthorSummary[]);
      next.people = new Map(people.map((p) => [p.id, p]));
      setLists(next);
      setErrors(problems);
    });
  }, []);
  useEffect(() => {
    const timer = setTimeout(load, 0);
    return () => clearTimeout(timer);
  }, [load]);

  const decide = async (id: string, approve: boolean, note?: string) => {
    if (!approve) {
      const ok = await confirmAction(
        tab === 'students' ? 'Reject this one?' : 'Reject this question?',
        tab === 'students'
          ? 'It stays out of the question bank. This can’t be undone here.'
          : note?.trim()
            ? 'Students won’t see it. The lecturer sees it as Not accepted, with your note.'
            : 'Students won’t see it. The lecturer sees it as Not accepted. You can add a note first.',
        'Reject',
      );
      if (!ok) return;
    }
    setBusy(id);
    setDone(null);
    setErrors({});
    try {
      if (tab === 'students') {
        const result = await reviewStudentSubmission(id, approve);
        setDone(
          result.already
            ? 'Someone already decided on this one, so nothing changed.'
            : !approve
              ? 'Rejected. It stays out of the question bank.'
              : result.inBank
                ? 'Approved. It’s in the question bank, marked checked.'
                : 'Approved, but the bank already had it, so nothing was added.',
        );
      } else {
        const result = await reviewLecturerQuestion(id, approve, note);
        setDone(
          result.already
            ? 'Someone already decided on this one, so nothing changed.'
            : approve
              ? 'Approved. Students see it in practice and past questions.'
              : note?.trim()
                ? 'Rejected. The lecturer sees your note in Exam papers.'
                : 'Rejected. The lecturer sees it as Not accepted in Exam papers.',
        );
      }
    } catch (e) {
      setErrors({ [tab]: errorText(e) });
    } finally {
      setBusy(null);
      load();
    }
  };

  if (!lists) return <PageSkeleton label="Loading questions to review…" />;

  const error = errors[tab];
  const options: { value: Tab; label: string }[] = [
    { value: 'students', label: `From students (${lists.students.length})` },
    { value: 'lecturers', label: `From lecturers (${lists.lecturers.length})` },
  ];

  return (
    <View style={styles.page}>
      <Segmented options={options} value={tab} onChange={setTab} />
      <AppText variant="small" color={color.textMuted}>
        {tab === 'students'
          ? 'Past questions that students’ apps got from ALOC, and questions and explanations SchoolVault AI wrote, sent in automatically. Approve adds one to the question bank, marked checked, so packages and free drills can use it. Reject keeps it out.'
          : 'Questions lecturers sent from Exam papers. Approve shows one to students in practice and past questions. Reject keeps it out, and the lecturer sees your note in Exam papers.'}
      </AppText>
      {error ? <StatusBanner tone="danger" label={error} onPress={load} detail="Tap to try again" /> : null}
      {done ? <StatusBanner tone="success" label={done} /> : null}
      {tab === 'students' ? (
        !lists.students.length && !error ? (
          <EmptyState icon="checkCircle" title="Nothing to review" body="No question or explanation from students is waiting right now." />
        ) : (
          lists.students.map((item) => (
            <StudentCard
              key={item.id}
              item={item}
              question={item.kind === 'explanation' ? lists.questions.get(item.question_hash) : undefined}
              by={item.submitted_by ? lists.people.get(item.submitted_by) : undefined}
              busy={busy === item.id}
              onDecide={(approve) => void decide(item.id, approve)}
            />
          ))
        )
      ) : !lists.lecturers.length && !error ? (
        <EmptyState icon="checkCircle" title="Nothing to review" body="No question from lecturers is waiting right now." />
      ) : (
        lists.lecturers.map((item) => (
          <LecturerCard
            key={item.id}
            item={item}
            by={item.author_id ? lists.people.get(item.author_id) : undefined}
            busy={busy === item.id}
            onDecide={(approve, note) => void decide(item.id, approve, note)}
          />
        ))
      )}
    </View>
  );
}

function sentBy(person: AuthorSummary | undefined, deleted: boolean) {
  if (person) return `Sent by @${person.username}`;
  return deleted ? 'Sent by a deleted account' : 'Sent by a student';
}

function StudentCard({
  item,
  question,
  by,
  busy,
  onDecide,
}: {
  item: StudentSubmission;
  question: BankQuestionForReview | undefined;
  by: AuthorSummary | undefined;
  busy: boolean;
  onDecide: (approve: boolean) => void;
}) {
  const { color } = useTokens();
  const styles = useStyles();
  const explanation = item.kind === 'explanation';
  const where = [studentExamLabel(item.exam_type), subjectName(item.subject), item.year ? String(item.year) : null].filter(Boolean).join(' · ');
  const missing = explanation && !question;
  return (
    <Card style={styles.card}>
      <View style={styles.pills}>
        <StatusPill label={explanation ? 'Explanation' : 'Question'} tone="info" dot={false} />
        <StatusPill label={where} tone="neutral" dot={false} />
        <StatusPill label={item.source === 'ai' ? 'Written by AI' : 'From ALOC'} tone={item.source === 'ai' ? 'warning' : 'neutral'} dot={false} />
      </View>
      {explanation ? (
        question ? (
          <>
            <AppText variant="caption" color={color.textMuted}>
              For this question in the bank
            </AppText>
            <QuestionBody text={question.question_text} passage={question.passage} image={question.image_url} options={optionsOf(question)} answer={question.correct_option} />
          </>
        ) : (
          <AppText variant="small" color={color.danger}>
            The question this explains isn’t in the bank, so the explanation can’t be added. Reject it.
          </AppText>
        )
      ) : (
        <QuestionBody text={item.question_text ?? ''} passage={item.passage} image={item.image_url} options={optionsOf(item)} answer={item.correct_option} />
      )}
      {item.explanation ? (
        <View style={styles.box}>
          <AppText variant="caption" color={color.textMuted}>
            {explanation ? 'Explanation sent in' : 'Its explanation'}
          </AppText>
          <AppText variant="small">{item.explanation}</AppText>
        </View>
      ) : null}
      {explanation && question?.explanation ? (
        <AppText variant="caption" color={color.textMuted}>
          The bank already has an explanation for this question, so approving this one changes nothing.
        </AppText>
      ) : null}
      <AppText variant="caption" color={color.textFaint}>
        {sentBy(by, !item.submitted_by)} · {whenAgo(item.created_at)}
        {item.topic ? ` · ${item.topic}` : ''}
      </AppText>
      <View style={styles.actions}>
        <Button label="Approve" icon="check" compact tight loading={busy} disabled={busy || missing} onPress={() => onDecide(true)} />
        <Button label="Reject" icon="close" compact tight variant="ghost" disabled={busy} onPress={() => onDecide(false)} />
      </View>
    </Card>
  );
}

function LecturerCard({
  item,
  by,
  busy,
  onDecide,
}: {
  item: LecturerQuestion;
  by: AuthorSummary | undefined;
  busy: boolean;
  onDecide: (approve: boolean, note?: string) => void;
}) {
  const { color } = useTokens();
  const styles = useStyles();
  const [note, setNote] = useState('');
  const school = item.school_id ? getInstitution(item.school_id)?.acronym : null;
  const where = [lecturerExamLabel(item.exam_type), subjectName(item.subject), item.exam_year ? String(item.exam_year) : null, item.course_code, school, item.level]
    .filter(Boolean)
    .join(' · ');
  const theory = item.kind === 'theory';
  return (
    <Card style={styles.card}>
      <View style={styles.pills}>
        <StatusPill label={theory ? 'Theory' : 'Objective'} tone="info" dot={false} />
        <StatusPill label={where} tone="neutral" dot={false} />
        {item.marks ? <StatusPill label={`${item.marks} marks`} tone="neutral" dot={false} /> : null}
      </View>
      <QuestionBody text={item.question} passage={item.section} image={item.image} options={theory ? [] : optionsOf(item)} answer={item.answer} />
      {item.solution ? (
        <View style={styles.box}>
          <AppText variant="caption" color={color.textMuted}>
            Solution
          </AppText>
          <AppText variant="small">{item.solution}</AppText>
        </View>
      ) : null}
      {item.marking_scheme ? (
        <View style={styles.box}>
          <AppText variant="caption" color={color.textMuted}>
            Marking scheme
          </AppText>
          <AppText variant="small">{item.marking_scheme}</AppText>
        </View>
      ) : null}
      <AppText variant="caption" color={color.textFaint}>
        {by ? `Sent by @${by.username}` : 'Sent by a deleted account'} · {whenAgo(item.created_at)}
        {item.topic ? ` · ${item.topic}` : ''}
      </AppText>
      <TextField
        icon="edit"
        value={note}
        onChangeText={(text) => setNote(text.slice(0, 500))}
        placeholder="Note for the lecturer if you reject (optional)"
        accessibilityLabel="Note for the lecturer if you reject"
      />
      <View style={styles.actions}>
        <Button label="Approve" icon="check" compact tight loading={busy} disabled={busy} onPress={() => onDecide(true)} />
        <Button label="Reject" icon="close" compact tight variant="ghost" disabled={busy} onPress={() => onDecide(false, note)} />
      </View>
    </Card>
  );
}

/** A question as the student would see it: passage, picture, question, then options with the answer marked. */
function QuestionBody({
  text,
  passage,
  image,
  options,
  answer,
}: {
  text: string;
  passage: string | null;
  image: string | null;
  options: readonly (readonly [string, string])[];
  answer: string | null;
}) {
  const { color } = useTokens();
  const styles = useStyles();
  return (
    <View style={styles.body}>
      {passage ? (
        <View style={styles.box}>
          <AppText variant="caption" color={color.textMuted}>
            Passage
          </AppText>
          <AppText variant="small">{passage}</AppText>
        </View>
      ) : null}
      {image ? <Image source={{ uri: image }} style={styles.image} contentFit="contain" accessibilityLabel="The question’s picture" /> : null}
      <AppText variant="bodyStrong">{text}</AppText>
      {options.map(([letter, option]) => {
        const right = letter === answer;
        return (
          <View key={letter} style={styles.option} accessible accessibilityLabel={`${letter.toUpperCase()}. ${option}${right ? '. The answer' : ''}`}>
            <AppText variant="small" color={right ? color.success : color.textMuted} style={styles.letter}>
              {letter.toUpperCase()}.
            </AppText>
            <AppText variant={right ? 'bodyStrong' : 'small'} color={right ? color.success : undefined} style={styles.flex}>
              {option}
            </AppText>
            {right ? <Icon name="checkCircle" size={18} color={color.success} /> : null}
          </View>
        );
      })}
    </View>
  );
}

const useStyles = createStyles((_c, _scheme, { color }) => ({
  page: { gap: space.md },
  card: { gap: space.sm },
  body: { gap: space.xs },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  box: { gap: space.xxs, padding: space.md, borderRadius: radius.input, backgroundColor: color.fill },
  option: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  letter: { width: 20 },
  flex: { flex: 1 },
  image: { width: '100%', height: 180, borderRadius: radius.input, backgroundColor: color.fill },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
}));
