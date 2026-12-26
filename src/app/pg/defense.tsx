import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { ChatText } from '@/components/ai';
import { CopyButton } from '@/components/copy-button';
import { Reveal } from '@/components/motion';
import { Screen, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { SectionHeader, TextField } from '@/components/ui';
import { DEFENSE_STAGES, type DefenseStage } from '@/data/workspaceTemplates';
import { useAiWriter } from '@/hooks/use-ai-writer';
import { useSaveNote } from '@/hooks/use-save-note';
import { clip, wordCount } from '@/services/documentDraft';
import { conceptBrief, conceptStore, thesisBrief, thesisStore } from '@/services/researchDrafts';
import { savedStore, useSaved } from '@/services/workspaceStore';
import { createStyles, useTokens } from '@/theme';
import { moduleAccent, space } from '@/theme/tokens';
import { StatusPill } from '@/ui/badges';
import { Button } from '@/ui/button';
import { Card } from '@/ui/card';
import { ChatBubble } from '@/ui/chat';
import { Chip, ChipWrap } from '@/ui/chip';
import { ThinkingIndicator } from '@/ui/glow-mark';
import { SegmentedPills } from '@/ui/segmented-pills';
import { StatusBanner } from '@/ui/status-banner';
import { shareOrCopy } from '@/utils/share-or-copy';

const ACCENT = moduleAccent.postgraduate;

type Turn = { role: 'examiner' | 'candidate'; text: string };

type Defense = { stage: DefenseStage; tough: boolean; title: string; summary: string; turns: Turn[]; report: string; updatedAt: number };

const START: Defense = { stage: 'proposal', tough: false, title: '', summary: '', turns: [], report: '', updatedAt: 0 };

const store = savedStore<Defense>('defense', START, (raw) => {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Partial<Defense>;
  const turns = Array.isArray(value.turns)
    ? value.turns.filter((t): t is Turn => !!t && (t.role === 'examiner' || t.role === 'candidate') && typeof t.text === 'string')
    : [];
  return {
    stage: DEFENSE_STAGES.some((s) => s.value === value.stage) ? (value.stage as DefenseStage) : START.stage,
    tough: value.tough === true,
    title: typeof value.title === 'string' ? value.title : '',
    summary: typeof value.summary === 'string' ? value.summary : '',
    turns,
    report: typeof value.report === 'string' ? value.report : '',
    updatedAt: typeof value.updatedAt === 'number' ? value.updatedAt : 0,
  };
});

/** What the panel presses on at each stage. */
const FOCUS: Record<DefenseStage, string> = {
  proposal:
    'the problem and its justification, how the objectives match the research questions and hypotheses, the gap in the literature, the theoretical framework, the design, population, sampling and sample size, the instrument and its validity and reliability, the planned analysis, and the expected contribution to knowledge',
  seminar:
    'progress since the proposal, how the data were collected and any problems, the analysis so far, early findings and what they mean, changes to the plan, and what remains to be done',
  final:
    'the contribution to knowledge, the findings and how they answer each objective, how they compare with earlier studies, the strength of the method and analysis, limitations, recommendations, and corrections the candidate would make',
};

const MIN_WORDS = 40;
const STAGE_LABEL = (stage: DefenseStage) => DEFENSE_STAGES.find((s) => s.value === stage)?.label ?? 'defence';

function systemFor(defense: Defense) {
  return [
    `You are the chair of a postgraduate examination panel in a Nigerian university, conducting a ${STAGE_LABEL(defense.stage).toLowerCase()} for the study in <study>.`,
    defense.tough
      ? 'Be a demanding but fair examiner: press on weak points and ask a follow-up when an answer is vague.'
      : 'Be a supportive but rigorous examiner.',
    `Over the session, cover ${FOCUS[defense.stage]}.`,
    'Ask one question at a time, as a real panel does. After each answer, give feedback in at most four short points (what was good, what was missing, how a strong candidate would answer), then put the next question on its own line starting "Question N:".',
    "Use only what <study> and the candidate say; don't invent facts about the study. Plain text, British English.",
  ].join(' ');
}

function materialFor(defense: Defense) {
  const transcript = defense.turns.map((t) => `${t.role === 'examiner' ? 'Examiner' : 'Candidate'}: ${t.text}`).join('\n\n');
  return [
    `<study>\nTitle: ${defense.title.trim() || '[untitled]'}\nStage: ${STAGE_LABEL(defense.stage)}\n\n${clip(defense.summary.trim(), 9_000)}\n</study>`,
    transcript ? `<transcript>\n${transcript.length > 12_000 ? `[…earlier turns left out]\n${transcript.slice(-12_000)}` : transcript}\n</transcript>` : '',
  ]
    .filter(Boolean)
    .join('\n\n');
}

/**
 * Defence practice with an AI examiner: the student picks the stage (proposal, seminar, final
 * viva), gives the study's title and summary (or pulls them from the Thesis Studio or concept
 * note), then answers one question at a time and gets feedback after each. At the end the panel
 * writes a report on strengths, gaps and questions to prepare.
 */
export default function DefenseScreen() {
  const { color } = useTokens();
  const styles = useStyles();
  const notes = useSaveNote();
  const [defense, setDefense] = useSaved(store);
  const [thesis] = useSaved(thesisStore);
  const [concept] = useSaved(conceptStore);
  const writer = useAiWriter();
  const [answer, setAnswer] = useState('');
  const started = defense.turns.length > 0;
  const answers = defense.turns.filter((t) => t.role === 'candidate').length;
  const busy = writer.phase === 'running';
  const thesisText = thesisBrief(thesis);
  const conceptText = conceptBrief(concept);
  const ready = wordCount(defense.summary) >= MIN_WORDS;

  const ask = async (current: Defense) => {
    const n = current.turns.filter((t) => t.role === 'examiner').length + 1;
    const prompt =
      current.turns.length === 0
        ? `Open the ${STAGE_LABEL(current.stage).toLowerCase()}: one short sentence of welcome, then ask Question 1.`
        : `Give feedback on the candidate's last answer, then ask Question ${n}.`;
    const text = await writer.write({ system: systemFor(current), prompt, material: materialFor(current), maxOutputTokens: 1_500 });
    if (!text) return;
    setDefense((d) => ({ ...d, turns: [...current.turns, { role: 'examiner', text }], updatedAt: Date.now() }));
    writer.reset();
  };

  const start = () => {
    const fresh = { ...defense, turns: [], report: '', updatedAt: Date.now() };
    setDefense(fresh);
    void ask(fresh);
  };

  const send = () => {
    const text = answer.trim();
    if (!text || busy) return;
    const next: Defense = { ...defense, turns: [...defense.turns, { role: 'candidate', text }], updatedAt: Date.now() };
    setDefense(next);
    setAnswer('');
    void ask(next);
  };

  const finish = async () => {
    const text = await writer.write({
      system: systemFor(defense),
      prompt:
        "The defence is over. As the panel chair, write the panel's report: the overall impression in two sentences; strengths; weaknesses and gaps, each with how to fix it; each area covered rated Strong, Fair or Weak; and the five questions the candidate should prepare best before the real defence.",
      material: materialFor(defense),
      maxOutputTokens: 3_000,
    });
    if (!text) return;
    setDefense((d) => ({ ...d, report: text, updatedAt: Date.now() }));
    writer.reset();
  };

  const retry = () => {
    if (defense.turns.length && !defense.report && defense.turns[defense.turns.length - 1].role === 'candidate') void ask(defense);
    else if (!defense.turns.length) start();
    else void finish();
  };

  const transcriptText = () =>
    [
      `${STAGE_LABEL(defense.stage)}: ${defense.title}`,
      ...defense.turns.map((t) => `${t.role === 'examiner' ? 'EXAMINER' : 'ME'}: ${t.text}`),
      defense.report ? `PANEL REPORT\n${defense.report}` : '',
    ]
      .filter(Boolean)
      .join('\n\n');

  return (
    <Screen header={<StackHeader title="Defence practice" subtitle="An AI examiner asks, you answer" />}>
      <Reveal>
        <Card variant="hero" accent={ACCENT} style={styles.card}>
          <SegmentedPills
            options={DEFENSE_STAGES.map((s) => ({ value: s.value, label: s.label, accent: ACCENT }))}
            value={defense.stage}
            onChange={(stage) => setDefense((d) => ({ ...d, stage }))}
            stretch
            accessibilityLabel="Stage"
          />
          <ChipWrap>
            <Chip label="Supportive panel" accent={ACCENT} selected={!defense.tough} onPress={() => setDefense((d) => ({ ...d, tough: false }))} />
            <Chip label="Tough panel" accent={ACCENT} selected={defense.tough} onPress={() => setDefense((d) => ({ ...d, tough: true }))} />
          </ChipWrap>
          <TextField
            placeholder="Title of the study"
            value={defense.title}
            onChangeText={(title) => setDefense((d) => ({ ...d, title }))}
            multiline
            accessibilityLabel="Title of the study"
          />
          <TextField
            placeholder="Your abstract, or the problem, objectives, method and (for a final defence) the findings"
            value={defense.summary}
            onChangeText={(summary) => setDefense((d) => ({ ...d, summary }))}
            multiline
            inputStyle={styles.summary}
            accessibilityLabel="Summary of the study"
          />
          {thesisText || conceptText ? (
            <View style={styles.actions}>
              {thesisText ? (
                <Button
                  label="Use my thesis draft"
                  icon="thesis"
                  variant="secondary"
                  compact
                  onPress={() => setDefense((d) => ({ ...d, title: d.title || thesis.title, summary: thesisText }))}
                />
              ) : null}
              {conceptText ? (
                <Button
                  label="Use my concept note"
                  icon="doc"
                  variant="secondary"
                  compact
                  onPress={() => setDefense((d) => ({ ...d, title: d.title || concept.title, summary: conceptText }))}
                />
              ) : null}
            </View>
          ) : null}
          <Button
            label={started ? 'Start again' : 'Start the defence'}
            icon={started ? 'refresh' : 'play'}
            disabled={!ready || busy}
            onPress={start}
          />
          {!ready ? (
            <AppText variant="caption" color={color.textMuted}>
              Give at least {MIN_WORDS} words about the study so the questions fit it.
            </AppText>
          ) : null}
        </Card>
      </Reveal>

      {started ? (
        <Reveal index={1}>
          <SectionHeader title="The panel" />
        </Reveal>
      ) : null}
      <View style={styles.thread}>
        {defense.turns.map((turn, i) =>
          turn.role === 'examiner' ? (
            <ChatBubble key={i} accessibilityLabel={`Examiner: ${turn.text}`}>
              <ChatText text={turn.text} />
            </ChatBubble>
          ) : (
            <ChatBubble key={i} mine text={turn.text} />
          ),
        )}
        {busy ? (
          <ChatBubble>
            {writer.text ? <ChatText text={writer.text} /> : <ThinkingIndicator label={defense.report || answers >= 1 ? 'The panel is thinking' : 'Opening'} size={32} />}
          </ChatBubble>
        ) : null}
      </View>
      {writer.phase === 'failed' ? (
        <StatusBanner
          tone="danger"
          label={writer.failure?.text ?? 'Something went wrong.'}
          detail={writer.failure?.fix ? 'Open AI settings' : 'Try again'}
          onPress={writer.failure?.fix ? () => router.push('/ai-settings') : retry}
        />
      ) : null}

      {started && !defense.report ? (
        <Card style={styles.card}>
          <TextField
            placeholder="Your answer, as you would say it to the panel"
            value={answer}
            onChangeText={setAnswer}
            multiline
            inputStyle={styles.answer}
            accessibilityLabel="Your answer"
          />
          <View style={styles.actions}>
            <Button label="Send answer" icon="send" compact disabled={busy || !answer.trim()} onPress={send} />
            {busy ? <Button label="Stop" icon="stop" variant="ghost" compact onPress={writer.stop} /> : null}
            {answers >= 2 && !busy ? <Button label="End and get the report" icon="flag" variant="secondary" compact onPress={() => void finish()} /> : null}
          </View>
        </Card>
      ) : null}

      {defense.report ? (
        <Reveal>
          <Card accent={ACCENT} style={styles.card}>
            <StatusPill label="The panel's report" accent={ACCENT} icon="checklist" />
            <ChatText text={defense.report} />
            <AppText variant="caption" color={color.textMuted}>
              AI can be wrong. Your supervisor knows what your panel expects.
            </AppText>
            <View style={styles.actions}>
              <CopyButton text={transcriptText} label="Copy all" />
              <Button label="Save as note" icon="note" variant="secondary" compact onPress={() => notes.save(`Defence practice: ${defense.title || 'my study'}`, transcriptText())} />
              <Button label="Share" icon="share" variant="ghost" compact onPress={() => void shareOrCopy(transcriptText())} />
            </View>
          </Card>
        </Reveal>
      ) : null}
    </Screen>
  );
}

const useStyles = createStyles(() => ({
  card: { gap: space.md },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, alignItems: 'center' },
  summary: { minHeight: 140, textAlignVertical: 'top' },
  answer: { minHeight: 110, textAlignVertical: 'top' },
  thread: { gap: space.sm },
}));
