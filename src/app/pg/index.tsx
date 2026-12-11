import { router } from 'expo-router';
import { View } from 'react-native';

import { Icon } from '@/components/icon';
import { Reveal } from '@/components/motion';
import { Screen, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { Card, GhostButton, ListRow, SectionHeader, Tile } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useActiveSchool } from '@/hooks/use-active-school';
import { useQuestionBank } from '@/hooks/use-question-bank';
import { useSaveNote } from '@/hooks/use-save-note';
import { createStyles, useColors } from '@/theme';
import { accents, moduleAccent } from '@/theme/tokens';

/** The school directory, links and ProfReady research are indigo. */
const DIRECTORY = accents[moduleAccent.directory];

const TEST_PARTS = [
  'English: comprehension, grammar and summary writing',
  'Quantitative and logical reasoning',
  'General knowledge and current affairs',
  'Questions from your first-degree discipline',
];

const DOCUMENTS = [
  'Degree certificate or statement of result',
  'Academic transcript, sent by your old school to the PG school',
  "O'Level results (WAEC, NECO or NABTEB)",
  'NYSC discharge or exemption certificate',
  'Referee reports (often three)',
  'Birth certificate or age declaration, and a passport photograph',
  'Research proposal or statement of purpose (mostly for MPhil and PhD)',
];

/** Postgraduate toolkit: entrance prep, thesis templates, topic and citation helpers. */
export default function PgScreen() {
  const styles = useStyles();
  const colors = useColors();
  const school = useActiveSchool();
  const { counts } = useQuestionBank();
  const notes = useSaveNote();

  const practise = (subject: string) =>
    router.push({ pathname: '/cbt/exam', params: { mode: 'practice', subjects: subject, count: '40', timed: '1' } });

  return (
    <Screen header={<StackHeader title="PG & research" subtitle="Entrance prep · thesis · citations" />}>
      <Reveal>
        <Card gradient accent={moduleAccent.directory} style={styles.card}>
          <AppText variant="caption">Postgraduate toolkit</AppText>
          <AppText variant="title">From admission to defence</AppText>
          <AppText variant="small">
            Prepare for the entrance test, outline your proposal and thesis chapter by chapter, find a sharp topic and format your references. All of it works
            offline.
          </AppText>
        </Card>
      </Reveal>

      <Reveal index={1}>
        <View style={styles.tiles}>
          <Tile accent={moduleAccent.directory} icon="thesis" label="Templates" onPress={() => router.push('/pg/templates')} style={styles.tile} />
          <Tile accent={moduleAccent.directory} icon="lightbulb" label="Topic helper" onPress={() => router.push('/pg/topics')} style={styles.tile} />
          <Tile accent={moduleAccent.directory} icon="quote" label="Citations" onPress={() => router.push('/pg/cite')} style={styles.tile} />
        </View>
      </Reveal>

      <Reveal index={2}>
        <SectionHeader title="Entrance test prep" />
      </Reveal>
      <Card style={styles.card}>
        <AppText variant="bodyStrong">What PG entrance tests usually cover</AppText>
        {TEST_PARTS.map((part) => (
          <Bullet key={part} text={part} />
        ))}
        <AppText variant="small" color={colors.textMuted}>
          Each PG school sets its own test, and some interview instead. The admission brief on its website says which.
        </AppText>
      </Card>
      {counts.english ? (
        <ListRow accent={moduleAccent.directory} icon="paper" title="Practise English and comprehension" subtitle={`${counts.english} questions, timed`} onPress={() => practise('english')} />
      ) : null}
      {counts.mathematics ? (
        <ListRow accent={moduleAccent.directory} icon="calculator" title="Practise quantitative reasoning" subtitle={`${counts.mathematics} mathematics questions, timed`} onPress={() => practise('mathematics')} />
      ) : null}

      <Card style={styles.card}>
        <AppText variant="bodyStrong">Documents most PG schools ask for</AppText>
        {DOCUMENTS.map((doc) => (
          <Bullet key={doc} text={doc} />
        ))}
        <AppText variant="small">
          Most Master&apos;s programmes look for at least a Second Class Lower; with a Third Class or an HND, a Postgraduate Diploma (PGD) is often the way in.
          Check your school&apos;s requirements before you pay for a form.
        </AppText>
        <GhostButton
          label="Save as a checklist note"
          icon="checklist"
          onPress={() => notes.save('PG application checklist', DOCUMENTS.map((d) => `[ ] ${d}`).join('\n'))}
        />
      </Card>

      {school ? (
        <ListRow
          accent={moduleAccent.directory}
          icon="school"
          title={`${school.acronym || school.name} website`}
          subtitle="PG school news, forms and admission briefs"
          onPress={() => router.push({ pathname: '/school/[id]', params: { id: school.id } })}
        />
      ) : (
        <ListRow accent={moduleAccent.directory} icon="school" title="Find your school" subtitle="Open its website for PG forms and briefs" onPress={() => router.navigate('/school-hub')} />
      )}

      <Reveal index={3}>
        <SectionHeader title="Research and writing" />
      </Reveal>
      <ListRow accent={moduleAccent.directory} icon="thesis" title="Thesis and proposal templates" subtitle="Chapters One to Five, with what to write under each heading" onPress={() => router.push('/pg/templates')} />
      <ListRow accent={moduleAccent.directory} icon="lightbulb" title="Research topic helper" subtitle="Turn your variables into a clear topic, and check one you have" onPress={() => router.push('/pg/topics')} />
      <ListRow accent={moduleAccent.directory} icon="quote" title="Citation helper" subtitle="APA 7 and Harvard references and in-text citations" onPress={() => router.push('/pg/cite')} />
      <ListRow accent={moduleAccent.directory} icon="note" title="Notes" subtitle="Your outlines, reading notes and reference lists" onPress={() => router.push('/notes')} />
      <ListRow accent={moduleAccent.directory} icon="timer" title="Reading marathon" subtitle="Long focus rounds with breaks and alarms" onPress={() => router.push('/reading')} />
    </Screen>
  );
}

function Bullet({ text }: { text: string }) {
  const styles = useStyles();
  return (
    <View style={styles.bullet}>
      <Icon name="check" size={14} color={DIRECTORY.fg} />
      <AppText variant="small" style={styles.flex}>
        {text}
      </AppText>
    </View>
  );
}

const useStyles = createStyles(() => ({
  flex: { flex: 1 },
  card: { gap: Spacing.sm },
  tiles: { flexDirection: 'row', gap: Spacing.sm },
  tile: { flex: 1 },
  bullet: { flexDirection: 'row', gap: Spacing.sm, alignItems: 'flex-start' },
}));
