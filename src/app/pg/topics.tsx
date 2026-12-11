import { useState } from 'react';
import { View } from 'react-native';

import { CopyButton } from '@/components/copy-button';
import { Icon } from '@/components/icon';
import { Reveal } from '@/components/motion';
import { Screen, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { Card, Chip, SectionHeader, TextField } from '@/components/ui';
import { Radius, Spacing } from '@/constants/theme';
import { useSaveNote } from '@/hooks/use-save-note';
import { proposalText } from '@/data/thesis';
import { createStyles, useColors } from '@/theme';
import { checkTopic, suggestTopics } from '@/utils/topics';
import { accents, moduleAccent, space } from '@/theme/tokens';

/** The school directory, links and ProfReady research are indigo. */
const DIRECTORY = accents[moduleAccent.directory];

const TIPS = [
  'Specific: it names the variables, the people or place, and (for secondary data) the period.',
  'Researchable: you can get the data in the time and with the money you have.',
  'Relevant: it matters to your course, your field and, ideally, Nigeria today.',
  'Original enough: search Google Scholar and your department’s past projects for it first.',
  'Your supervisor’s area: a topic close to their work gets better guidance.',
];

/** Research topic ideas from the student's variables, and checks on a topic they have. */
export default function TopicsScreen() {
  const styles = useStyles();
  const colors = useColors();
  const notes = useSaveNote();
  const [cause, setCause] = useState('');
  const [outcome, setOutcome] = useState('');
  const [context, setContext] = useState('');
  const [period, setPeriod] = useState('');
  const [mine, setMine] = useState('');
  const ideas = suggestTopics({ cause, outcome, context, period });
  const checks = checkTopic(mine);

  return (
    <Screen header={<StackHeader title="Topic helper" subtitle="Clear, researchable topics" />}>
      <Reveal>
        <Card style={styles.card}>
          <AppText variant="bodyStrong">Build a topic from your variables</AppText>
          <Field label="What will you study the effect of?" placeholder="e.g. social media use" value={cause} onChange={setCause} />
          <Field label="On what?" placeholder="e.g. academic performance" value={outcome} onChange={setOutcome} />
          <Field label="Where, or among whom?" placeholder="e.g. undergraduates in Lagos State" value={context} onChange={setContext} />
          <Field label="Period, for secondary data (optional)" placeholder="e.g. 2010–2024" value={period} onChange={setPeriod} />
        </Card>
      </Reveal>

      {ideas.length ? (
        <>
          <SectionHeader title="Topic ideas" />
          {ideas.map((topic, i) => (
            <Reveal key={topic} index={Math.min(i, 5)}>
              <View style={styles.idea}>
                <AppText variant="bodyStrong">{topic}</AppText>
                <View style={styles.row}>
                  <Chip accent={moduleAccent.directory} label="Check it" icon="checklist" onPress={() => setMine(topic)} />
                  <Chip accent={moduleAccent.directory} label="Start a proposal" icon="note" onPress={() => notes.save(topic, proposalText(topic))} />
                  <CopyButton text={topic} />
                </View>
              </View>
            </Reveal>
          ))}
        </>
      ) : (
        <AppText variant="small">Fill in at least one of the first two boxes to see topic ideas.</AppText>
      )}

      <SectionHeader title="Check a topic you have" />
      <Card style={styles.card}>
        <TextField
          placeholder="Paste or type your topic"
          value={mine}
          onChangeText={setMine}
          multiline
          inputStyle={styles.multi}
          accessibilityLabel="Your topic"
        />
        {checks.map((check) => (
          <View key={check.text} style={styles.check}>
            <Icon name={check.ok ? 'checkCircle' : 'info'} size={16} color={check.ok ? colors.success : DIRECTORY.fg} />
            <AppText variant="small" style={styles.flex}>
              {check.text}
            </AppText>
          </View>
        ))}
      </Card>

      <Card style={styles.card}>
        <AppText variant="bodyStrong">A good topic is</AppText>
        {TIPS.map((tip) => (
          <View key={tip} style={styles.check}>
            <Icon name="lightbulb" size={14} color={DIRECTORY.fg} />
            <AppText variant="small" style={styles.flex}>
              {tip}
            </AppText>
          </View>
        ))}
      </Card>
    </Screen>
  );
}

function Field({ label, placeholder, value, onChange }: { label: string; placeholder: string; value: string; onChange: (text: string) => void }) {
  const styles = useStyles();
  return (
    <View style={styles.field}>
      <AppText variant="small">{label}</AppText>
      <TextField placeholder={placeholder} value={value} onChangeText={onChange} maxLength={90} accessibilityLabel={label} />
    </View>
  );
}

const useStyles = createStyles((c) => ({
  flex: { flex: 1 },
  card: { gap: Spacing.md },
  field: { gap: space.xs },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: Spacing.sm },
  idea: { gap: Spacing.sm, padding: Spacing.lg, borderRadius: Radius.lg, backgroundColor: c.surface, borderWidth: 1, borderColor: c.border },
  check: { flexDirection: 'row', gap: Spacing.sm, alignItems: 'flex-start' },
  multi: { minHeight: 64, textAlignVertical: 'top' },
}));
