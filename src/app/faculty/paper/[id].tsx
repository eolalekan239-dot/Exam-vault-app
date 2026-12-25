import { File, Paths } from 'expo-file-system';
import { router, useLocalSearchParams } from 'expo-router';
import * as Sharing from 'expo-sharing';
import { useState } from 'react';
import { Platform, View } from 'react-native';

import { CopyButton } from '@/components/copy-button';
import { Reveal } from '@/components/motion';
import { Screen, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { EmptyState, SectionHeader, TextField } from '@/components/ui';
import { AiOutput } from '@/components/workspace/ai-output';
import { getInstitution } from '@/data/institutions';
import { useAiWriter } from '@/hooks/use-ai-writer';
import {
  bankCourseCode,
  bankDrafts,
  LETTERS,
  newQuestion,
  PAPER_SCHEMA,
  PAPER_SYSTEM,
  paperHtml,
  paperName,
  papersStore,
  paperText,
  parsePaperQuestions,
  questionReady,
  schemeText,
  totalMarks,
  type ExamPaper,
  type PaperQuestion,
} from '@/services/examPapers';
import { errorDetail, printOnPhone, printPdfFile, PRINT_SCREEN_NOTE, writePdf, type PdfPage } from '@/services/pdf';
import { publishToBank } from '@/services/questionBankRemote';
import { SocialError } from '@/services/social/client';
import { useSaved } from '@/services/workspaceStore';
import { useStore } from '@/store/app-store';
import { useSocial } from '@/store/social-store';
import { createStyles, useTokens } from '@/theme';
import { moduleAccent, radius, space } from '@/theme/tokens';
import { StatusPill } from '@/ui/badges';
import { Button, IconButton } from '@/ui/button';
import { Card } from '@/ui/card';
import { Chip, ChipWrap } from '@/ui/chip';
import { PressableScale } from '@/ui/pressable-scale';
import { SkeletonList } from '@/ui/skeleton';
import { StatusBanner } from '@/ui/status-banner';
import { confirmAction } from '@/utils/confirm';
import { haptic } from '@/utils/haptics';

const ACCENT = moduleAccent.faculty;
const LEVELS = ['100', '200', '300', '400', '500', 'PG'];
const COUNTS = { mcq: [5, 10, 20], theory: [2, 3, 5] } as const;
const MARKS_EACH = { mcq: 1, theory: 15 } as const;

/** `detail` is a second, smaller line: the phone's own reason when something didn't work. */
type Note = { tone: 'success' | 'danger' | 'info'; text: string; detail?: string } | null;

/** Papers are A4, as they always were. */
const PAPER_PAGE: PdfPage = { width: 595, height: 842 };

const fileName = (text: string) => text.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'Exam paper';

/** One question: its text, options with the right one marked (multiple choice), marks, topic and marking scheme. */
function QuestionEditor({ q, label, onChange, onRemove }: { q: PaperQuestion; label: string; onChange: (patch: Partial<PaperQuestion>) => void; onRemove: () => void }) {
  const { color } = useTokens();
  const styles = useStyles();
  return (
    <Card style={styles.card}>
      <View style={styles.row}>
        <StatusPill label={label} accent={ACCENT} dot={false} />
        {!questionReady(q) ? <StatusPill label="Not finished" tone="warning" /> : null}
        <View style={styles.flex} />
        <IconButton icon="trash" label={`Remove question ${label}`} variant="ghost" onPress={onRemove} />
      </View>
      <TextField placeholder="The question" value={q.text} onChangeText={(text) => onChange({ text })} multiline inputStyle={styles.input} accessibilityLabel={`Question ${label}`} />
      {q.kind === 'mcq'
        ? q.options.map((option, i) => {
            const right = q.answer === i;
            return (
              <View key={i} style={styles.row}>
                <PressableScale
                  onPress={() => {
                    haptic.select();
                    onChange({ answer: i });
                  }}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: right }}
                  accessibilityLabel={`Option ${LETTERS[i]} is the right answer`}
                  style={[styles.letter, right && styles.letterRight]}>
                  <AppText variant="label" color={right ? color.bg : color.text}>
                    {LETTERS[i]}
                  </AppText>
                </PressableScale>
                <TextField
                  placeholder={`Option ${LETTERS[i]}`}
                  value={option}
                  onChangeText={(text) => onChange({ options: q.options.map((o, j) => (j === i ? text : o)) })}
                  style={styles.flex}
                  accessibilityLabel={`Option ${LETTERS[i]}`}
                />
              </View>
            );
          })
        : null}
      {q.kind === 'mcq' ? (
        <AppText variant="caption" color={color.textMuted}>
          Tap a letter to mark the right answer.
        </AppText>
      ) : null}
      <View style={styles.row}>
        <TextField
          placeholder="Marks"
          value={q.marks ? `${q.marks}` : ''}
          onChangeText={(text) => onChange({ marks: Math.min(100, Number.parseInt(text.replace(/[^0-9]/g, ''), 10) || 0) })}
          keyboardType="number-pad"
          style={styles.marks}
          accessibilityLabel="Marks"
        />
        <TextField placeholder="Topic (optional)" value={q.topic} onChangeText={(topic) => onChange({ topic })} style={styles.flex} accessibilityLabel="Topic" />
      </View>
      <TextField
        placeholder={q.kind === 'mcq' ? 'Why the answer is right (optional)' : 'Marking scheme: the points a full answer makes, with the marks for each'}
        value={q.scheme}
        onChangeText={(scheme) => onChange({ scheme })}
        multiline
        inputStyle={styles.input}
        accessibilityLabel={q.kind === 'mcq' ? 'Explanation' : 'Marking scheme'}
      />
    </Card>
  );
}

/**
 * One exam paper: its heading, Section A (objective) and Section B (theory) questions with answers
 * and marking schemes, AI-drafted questions to check and keep, PDF export of the question paper
 * and the marking scheme, and sending finished questions to the undergraduate question bank.
 */
export default function PaperScreen() {
  const { color } = useTokens();
  const styles = useStyles();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data } = useStore();
  const social = useSocial();
  const [papers, setPapers, loaded] = useSaved(papersStore);
  const writer = useAiWriter();
  const [kind, setKind] = useState<PaperQuestion['kind']>('mcq');
  const [count, setCount] = useState<number>(COUNTS.mcq[1]);
  const [topic, setTopic] = useState('');
  const [note, setNote] = useState<Note>(null);
  const [exporting, setExporting] = useState<'paper' | 'scheme' | null>(null);
  const [sending, setSending] = useState(false);
  const paper = papers.find((p) => p.id === id);
  const school = getInstitution(data.profile.schoolId)?.name;

  if (!loaded) {
    return (
      <Screen header={<StackHeader title="Exam paper" />}>
        <SkeletonList count={3} variant="card" />
      </Screen>
    );
  }
  if (!paper) {
    return (
      <Screen header={<StackHeader title="Exam paper" />}>
        <EmptyState icon="paper" title="This paper isn't on this phone" body="It may have been deleted." action="All papers" onAction={() => router.replace('/faculty/papers')} />
      </Screen>
    );
  }

  const update = (patch: Partial<ExamPaper>) => setPapers((list) => list.map((p) => (p.id === paper.id ? { ...p, ...patch, updatedAt: Date.now() } : p)));
  const updateQuestion = (qid: string, patch: Partial<PaperQuestion>) =>
    setPapers((list) => list.map((p) => (p.id === paper.id ? { ...p, questions: p.questions.map((q) => (q.id === qid ? { ...q, ...patch } : q)), updatedAt: Date.now() } : p)));
  const removeQuestion = (qid: string) => update({ questions: paper.questions.filter((q) => q.id !== qid) });
  const add = (k: PaperQuestion['kind']) => update({ questions: [...paper.questions, newQuestion(k)] });

  const mcq = paper.questions.filter((q) => q.kind === 'mcq');
  const theory = paper.questions.filter((q) => q.kind === 'theory');
  const unsent = bankDrafts(paper, data.profile.schoolId || undefined);
  const named = !!(paper.code.trim() || paper.title.trim());

  const generate = async () => {
    setNote(null);
    const each = MARKS_EACH[kind];
    const prompt = `Write ${count} ${kind === 'mcq' ? 'multiple-choice' : 'theory'} questions for ${paperName(paper)}${paper.level ? ` (${paper.level === 'PG' ? 'postgraduate' : `${paper.level} level`})` : ''}${
      topic.trim() ? `, on: ${topic.trim()}` : ', across the main topics of the course'
    }. Each question carries ${each} mark${each === 1 ? '' : 's'}.`;
    const raw = await writer.write({ system: PAPER_SYSTEM, prompt, json: PAPER_SCHEMA as unknown as Record<string, unknown>, maxOutputTokens: 8_192 });
    if (!raw) return;
    const questions = parsePaperQuestions(raw, kind, each);
    writer.reset();
    if (!questions.length) {
      setNote({ tone: 'danger', text: "The AI's answer couldn't be read. Try again." });
      return;
    }
    setPapers((list) => list.map((p) => (p.id === paper.id ? { ...p, questions: [...p.questions, ...questions], updatedAt: Date.now() } : p)));
    setNote({ tone: 'success', text: `Added ${questions.length} questions. Check each one, and its answer, before you use it.` });
    haptic.success();
  };

  /**
   * Makes the PDF straight into the app's own cache folder and opens the share sheet. If the PDF
   * can't be made, the phone's own print screen opens instead (Save as PDF on Android), and the
   * phone's reason shows under the message.
   */
  const exportPdf = async (which: 'paper' | 'scheme') => {
    setExporting(which);
    setNote(null);
    const html = paperHtml(paper, which, school);
    const name = `${fileName(paperName(paper))} ${which === 'paper' ? 'question paper' : 'marking scheme'}.pdf`;
    try {
      let target: File;
      try {
        target = new File(Paths.cache, name);
        await writePdf(html, target, PAPER_PAGE);
      } catch (e) {
        const first = errorDetail(e);
        console.warn(`[SchoolVault] The exam paper PDF failed: ${first}`);
        try {
          const outcome = await printOnPhone(html, PAPER_PAGE);
          if (outcome === 'opened') setNote({ tone: 'info', text: PRINT_SCREEN_NOTE, detail: `Reason: ${first}` });
        } catch (e2) {
          const second = errorDetail(e2);
          console.warn(`[SchoolVault] The print screen didn't open: ${second}`);
          setNote({
            tone: 'danger',
            text: "The PDF couldn't be made. Try again, or copy the text instead.",
            detail: `Reason: ${second === first ? first : `${first} · ${second}`}`,
          });
        }
        return;
      }
      if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(target.uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf', dialogTitle: name });
      else await printPdfFile(target.uri);
    } catch (e) {
      setNote({ tone: 'danger', text: "The PDF was made, but the share screen didn't open. Try again.", detail: `Reason: ${errorDetail(e)}` });
    } finally {
      setExporting(null);
    }
  };

  /** The phone's print screen. Closing it without printing isn't a problem; anything else says why. */
  const print = async (which: 'paper' | 'scheme') => {
    setNote(null);
    try {
      await printOnPhone(paperHtml(paper, which, school));
    } catch (e) {
      setNote({ tone: 'danger', text: "The print screen didn't open. Try PDF instead, or copy the text.", detail: `Reason: ${errorDetail(e)}` });
    }
  };

  const send = async () => {
    if (!unsent.drafts.length) return;
    const ok = await confirmAction(
      'Send to the question bank?',
      `${unsent.drafts.length} question${unsent.drafts.length === 1 ? '' : 's'} will go to SchoolVault's team. Students see them only after they're approved.`,
      'Send',
      false,
    );
    if (!ok) return;
    setSending(true);
    setNote(null);
    try {
      const n = await publishToBank(unsent.drafts);
      setPapers((list) => list.map((p) => (p.id === paper.id ? { ...p, sent: [...p.sent, ...unsent.ids], updatedAt: Date.now() } : p)));
      setNote({ tone: 'success', text: `Sent ${n} question${n === 1 ? '' : 's'} for review.` });
      haptic.success();
    } catch (error) {
      setNote({ tone: 'danger', text: error instanceof SocialError ? error.message : "The questions couldn't be sent. Try again." });
    } finally {
      setSending(false);
    }
  };

  const remove = async () => {
    if (!(await confirmAction('Delete this paper?', `${paperName(paper)} and its questions are removed from this phone.`))) return;
    setPapers((list) => list.filter((p) => p.id !== paper.id));
    router.back();
  };

  return (
    <Screen header={<StackHeader title={paperName(paper)} subtitle={`${paper.questions.length} questions · ${totalMarks(paper)} marks`} />}>
      <Reveal>
        <Card variant="hero" accent={ACCENT} style={styles.card}>
          <View style={styles.row}>
            <TextField
              placeholder="Code, like CSC 201"
              value={paper.code}
              onChangeText={(code) => update({ code })}
              autoCapitalize="characters"
              style={styles.flex}
              accessibilityLabel="Course code"
            />
            <TextField
              placeholder="Minutes"
              value={paper.minutes ? `${paper.minutes}` : ''}
              onChangeText={(text) => update({ minutes: Math.min(600, Number.parseInt(text.replace(/[^0-9]/g, ''), 10) || 0) })}
              keyboardType="number-pad"
              style={styles.marks}
              accessibilityLabel="Time allowed in minutes"
            />
          </View>
          <TextField placeholder="Course title" value={paper.title} onChangeText={(title) => update({ title })} accessibilityLabel="Course title" />
          <TextField
            placeholder="Session, like 2025/2026 First Semester"
            value={paper.session}
            onChangeText={(session) => update({ session })}
            accessibilityLabel="Session and semester"
          />
          <ChipWrap>
            {LEVELS.map((level) => (
              <Chip
                key={level}
                label={level === 'PG' ? 'PG' : `${level}L`}
                accent={ACCENT}
                selected={paper.level === level}
                onPress={() => update({ level: paper.level === level ? '' : level })}
              />
            ))}
          </ChipWrap>
          <TextField placeholder="Instructions" value={paper.instructions} onChangeText={(instructions) => update({ instructions })} multiline accessibilityLabel="Instructions" />
        </Card>
      </Reveal>

      {note ? <StatusBanner tone={note.tone} label={note.text} detail={note.detail} /> : null}

      <Reveal index={1}>
        <SectionHeader title={`Section A: objective (${mcq.length})`} />
      </Reveal>
      {mcq.map((q, i) => (
        <QuestionEditor key={q.id} q={q} label={`A${i + 1}`} onChange={(patch) => updateQuestion(q.id, patch)} onRemove={() => removeQuestion(q.id)} />
      ))}
      <Button label="Add a multiple-choice question" icon="plus" variant="secondary" onPress={() => add('mcq')} />

      <Reveal index={2}>
        <SectionHeader title={`Section B: theory (${theory.length})`} />
      </Reveal>
      {theory.map((q, i) => (
        <QuestionEditor key={q.id} q={q} label={`B${i + 1}`} onChange={(patch) => updateQuestion(q.id, patch)} onRemove={() => removeQuestion(q.id)} />
      ))}
      <Button label="Add a theory question" icon="plus" variant="secondary" onPress={() => add('theory')} />

      <Reveal index={3}>
        <SectionHeader title="Draft questions with AI" />
      </Reveal>
      <Card style={styles.card}>
        <ChipWrap>
          <Chip
            label="Multiple choice"
            accent={ACCENT}
            selected={kind === 'mcq'}
            onPress={() => {
              setKind('mcq');
              setCount(COUNTS.mcq[1]);
            }}
          />
          <Chip
            label="Theory"
            accent={ACCENT}
            selected={kind === 'theory'}
            onPress={() => {
              setKind('theory');
              setCount(COUNTS.theory[1]);
            }}
          />
          {COUNTS[kind].map((n) => (
            <Chip key={n} label={`${n}`} accent={ACCENT} selected={count === n} onPress={() => setCount(n)} />
          ))}
        </ChipWrap>
        <TextField placeholder="Topic, like Sorting algorithms (or leave blank)" value={topic} onChangeText={setTopic} accessibilityLabel="Topic" />
        <Button label="Write the questions" icon="sparkles" disabled={!named || writer.phase === 'running'} onPress={() => void generate()} />
        {!named ? (
          <AppText variant="caption" color={color.textMuted}>
            Add the course code or title first, so the questions fit the course.
          </AppText>
        ) : null}
        {writer.phase === 'running' || writer.phase === 'failed' ? <AiOutput writer={writer} accent={ACCENT} title="Questions" running="Writing questions" onRetry={() => void generate()} /> : null}
      </Card>

      <Reveal index={4}>
        <SectionHeader title="Export" />
      </Reveal>
      <Card style={styles.card}>
        {(['paper', 'scheme'] as const).map((which) => (
          <View key={which} style={styles.export}>
            <AppText variant="bodyStrong">{which === 'paper' ? 'Question paper' : 'Marking scheme'}</AppText>
            <View style={styles.actions}>
              {Platform.OS !== 'web' ? (
                <>
                  <Button
                    label="PDF"
                    icon="download"
                    compact
                    loading={exporting === which}
                    disabled={!paper.questions.length || exporting !== null}
                    onPress={() => void exportPdf(which)}
                  />
                  <Button label="Print" icon="paper" variant="secondary" compact disabled={!paper.questions.length} onPress={() => void print(which)} />
                </>
              ) : null}
              <CopyButton text={() => (which === 'paper' ? paperText(paper, school) : schemeText(paper))} label="Copy text" />
            </View>
          </View>
        ))}
      </Card>

      <Reveal index={5}>
        <SectionHeader title="Undergraduate question bank" />
      </Reveal>
      <Card style={styles.card}>
        <AppText variant="small" color={color.textMuted}>
          Send finished questions to SchoolVault&apos;s bank for undergraduates. The team checks each one before students see it. {paper.sent.length} sent from
          this paper so far.
        </AppText>
        {!bankCourseCode(paper.code) ? (
          <AppText variant="caption" color={color.warning}>
            Add a course code like CSC 201 to send questions.
          </AppText>
        ) : null}
        {social.configured && !social.userId ? (
          <StatusBanner tone="info" icon="login" label="Sign in to your School Vault account first" detail="Open sign-in" onPress={() => router.push('/social/account')} />
        ) : null}
        <Button
          label={unsent.drafts.length ? `Send ${unsent.drafts.length} question${unsent.drafts.length === 1 ? '' : 's'} to the bank` : 'Nothing new to send'}
          icon="upload"
          variant="secondary"
          loading={sending}
          disabled={!unsent.drafts.length || !bankCourseCode(paper.code) || !social.configured || !social.userId || sending}
          onPress={() => void send()}
        />
      </Card>

      <Button label="Delete this paper" icon="trash" variant="ghost" onPress={() => void remove()} />
    </Screen>
  );
}

const useStyles = createStyles((_c, _scheme, { color }) => ({
  flex: { flex: 1 },
  card: { gap: space.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, alignItems: 'center' },
  export: { gap: space.sm },
  input: { minHeight: 80, textAlignVertical: 'top' },
  marks: { width: 96 },
  letter: {
    width: 36,
    height: 36,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.fill,
  },
  letterRight: { backgroundColor: color.success, borderColor: color.success },
}));
