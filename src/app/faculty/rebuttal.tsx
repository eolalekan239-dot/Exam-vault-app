import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { Reveal } from '@/components/motion';
import { Screen, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { SectionHeader, TextField } from '@/components/ui';
import { AiOutput } from '@/components/workspace/ai-output';
import { useAiWriter } from '@/hooks/use-ai-writer';
import { clip, wordCount } from '@/services/documentDraft';
import { createStyles, useTokens } from '@/theme';
import { moduleAccent, space } from '@/theme/tokens';
import { Button } from '@/ui/button';
import { Card } from '@/ui/card';
import { Chip, ChipWrap } from '@/ui/chip';

const ACCENT = moduleAccent.faculty;

const DECISIONS = [
  { value: 'minor', label: 'Minor revision' },
  { value: 'major', label: 'Major revision' },
  { value: 'resubmit', label: 'Reject and resubmit' },
] as const;

type Decision = (typeof DECISIONS)[number]['value'];

const SYSTEM = [
  'You help an academic answer peer reviewers in a response-to-reviewers letter.',
  'Open with a short, courteous note to the editor. Then take every reviewer comment in order: number it (Reviewer 1, Comment 1), quote or summarise it in one line, give a polite, specific response, and say what was changed and where.',
  "Use only the changes and views the author gives. Where the author hasn't said what changed, write [describe the change, page and line] so they fill it in; never claim a change that wasn't made.",
  'Where the author disagrees, rebut respectfully with reasons and write [reference] where evidence should go. Never invent references or results. British English.',
].join(' ');

/**
 * Peer-Review Rebuttal Assistant: paste the reviewers' comments (and what was changed), and the AI
 * drafts a point-by-point response letter that only claims real changes. The galley proof check
 * lives in the journal checker.
 */
export default function RebuttalScreen() {
  const { color } = useTokens();
  const styles = useStyles();
  const writer = useAiWriter();
  const [title, setTitle] = useState('');
  const [journal, setJournal] = useState('');
  const [decision, setDecision] = useState<Decision>('minor');
  const [comments, setComments] = useState('');
  const [changes, setChanges] = useState('');

  const write = () =>
    void writer.write({
      system: SYSTEM,
      prompt: `Draft the response-to-reviewers letter for a ${DECISIONS.find((d) => d.value === decision)?.label.toLowerCase()} decision${
        journal.trim() ? ` from ${journal.trim()}` : ''
      }${title.trim() ? ` on the manuscript "${title.trim()}"` : ''}.`,
      material: [
        `<reviewer_comments>\n${clip(comments.trim(), 20_000)}\n</reviewer_comments>`,
        changes.trim() ? `<author_changes_and_views>\n${clip(changes.trim(), 12_000)}\n</author_changes_and_views>` : '',
      ]
        .filter(Boolean)
        .join('\n\n'),
      maxOutputTokens: 6_000,
    });

  return (
    <Screen header={<StackHeader title="Reviewer response" subtitle="Rebuttal letters and galley proofs" />}>
      <Reveal>
        <Card variant="hero" accent={ACCENT} style={styles.card}>
          <TextField placeholder="Manuscript title (optional)" value={title} onChangeText={setTitle} multiline accessibilityLabel="Manuscript title" />
          <TextField placeholder="Journal (optional)" value={journal} onChangeText={setJournal} accessibilityLabel="Journal" />
          <ChipWrap>
            {DECISIONS.map((d) => (
              <Chip key={d.value} label={d.label} accent={ACCENT} selected={decision === d.value} onPress={() => setDecision(d.value)} />
            ))}
          </ChipWrap>
        </Card>
      </Reveal>

      <Reveal index={1}>
        <SectionHeader title="The reviewers' comments" />
      </Reveal>
      <Card style={styles.card}>
        <TextField
          placeholder="Paste every reviewer's comments, as the editor sent them"
          value={comments}
          onChangeText={setComments}
          multiline
          inputStyle={styles.input}
          accessibilityLabel="Reviewer comments"
        />
        <TextField
          placeholder="What you changed, and where you disagree and why (optional, but the letter is only as good as this)"
          value={changes}
          onChangeText={setChanges}
          multiline
          inputStyle={styles.input}
          accessibilityLabel="Your changes and views"
        />
        <Button label="Draft the response letter" icon="sparkles" disabled={wordCount(comments) < 10 || writer.phase === 'running'} onPress={write} />
        <AiOutput writer={writer} accent={ACCENT} title={`Response to reviewers${title.trim() ? `: ${title.trim()}` : ''}`} onRetry={write} />
      </Card>

      <Reveal index={2}>
        <Card style={styles.card}>
          <AppText variant="bodyStrong">When the galley proof comes</AppText>
          <AppText variant="small" color={color.textMuted}>
            Check the proof line by line against the accepted version, answer every author query, and correct only errors.
          </AppText>
          <View style={styles.actions}>
            <Button label="Galley proof checker" icon="checklist" variant="secondary" compact onPress={() => router.push({ pathname: '/pg/journal', params: { stage: 'galley' } })} />
          </View>
        </Card>
      </Reveal>
    </Screen>
  );
}

const useStyles = createStyles(() => ({
  card: { gap: space.md },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  input: { minHeight: 150, textAlignVertical: 'top' },
}));
