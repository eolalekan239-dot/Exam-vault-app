import { router } from 'expo-router';
import { View } from 'react-native';

import { Reveal } from '@/components/motion';
import { AppText } from '@/components/text';
import { ListRow, SectionHeader } from '@/components/ui';
import { HubHero, HubScreen, ShortcutRows } from '@/components/workspace/hub';
import { getInstitution } from '@/data/institutions';
import { useActiveSchool } from '@/hooks/use-active-school';
import { useQuestionBank } from '@/hooks/use-question-bank';
import { useStore } from '@/store/app-store';
import { createStyles, useTokens } from '@/theme';
import { moduleAccent, space } from '@/theme/tokens';
import { Button } from '@/ui/button';
import { Card } from '@/ui/card';
import { Checklist } from '@/ui/checklist';
import { openSchoolAction } from '@/utils/portalResolver';

const ACCENT = moduleAccent.postgraduate;

const TEST_PARTS = [
  'English: comprehension, grammar and summary writing',
  'Quantitative and logical reasoning',
  'General knowledge and current affairs',
  'Questions from your first-degree discipline',
];

/**
 * The Postgraduate workspace's hub (ProfReady research suite): thesis studio, concept notes,
 * journal and galley checks, defence practice, admission readiness, entrance test practice and
 * funding, with the school's PG portal.
 */
export function ResearchHub({ tab }: { tab?: boolean }) {
  const { color } = useTokens();
  const styles = useStyles();
  const { data } = useStore();
  const active = useActiveSchool();
  const school = getInstitution(data.profile.schoolId) ?? active;
  const { counts } = useQuestionBank();

  const practise = (subject: string) =>
    router.push({ pathname: '/cbt/exam', params: { mode: 'practice', subjects: subject, count: '40', timed: '1' } });

  return (
    <HubScreen workspace="postgraduate" tab={tab} subtitle="Thesis · proposal · defence · funding">
      <HubHero workspace="postgraduate" title="Research Hub">
        <View style={styles.actions}>
          {school ? (
            <Button label={`${school.acronym || 'PG'} school portal`} icon="thesis" compact onPress={() => openSchoolAction(school, 'postgrad')} />
          ) : (
            <Button label="Pick your school" icon="school" compact onPress={() => router.navigate('/school-hub')} />
          )}
          <Button label="Scholarships" icon="trophy" variant="secondary" compact onPress={() => router.push('/pg/funding')} />
        </View>
      </HubHero>

      <ShortcutRows workspace="postgraduate" school={school} title="Your research suite" skip={['PG school portal']} />

      <Reveal index={4}>
        <SectionHeader title="Writing and publishing" />
      </Reveal>
      <ListRow icon="checklist" accent={ACCENT} title="Journal submission and galley proof checker" subtitle="Before you submit, and when the proof comes back" onPress={() => router.push('/pg/journal')} />
      <ListRow icon="quote" accent={ACCENT} title="Citation helper" subtitle="APA 7, Harvard and IEEE references and in-text citations" onPress={() => router.push('/pg/cite')} />
      <ListRow icon="doc" accent={ACCENT} title="Thesis and proposal templates" subtitle="Chapters One to Five, with what to write under each heading" onPress={() => router.push('/pg/templates')} />
      <ListRow icon="lightbulb" accent={ACCENT} title="Research topic helper" subtitle="Turn your variables into a clear topic, and check one you have" onPress={() => router.push('/pg/topics')} />

      <Reveal index={5}>
        <SectionHeader title="Admission readiness" />
      </Reveal>
      <ListRow
        icon="checkCircle"
        accent={ACCENT}
        title="Readiness checklist"
        subtitle="NYSC, transcript, referees, supervisor and your proposal"
        onPress={() => router.push('/pg/readiness')}
      />
      <Card style={styles.card}>
        <AppText variant="bodyStrong">What PG entrance tests usually cover</AppText>
        <Checklist items={TEST_PARTS.map((label) => ({ id: label, label }))} />
        <AppText variant="small" color={color.textMuted}>
          Each PG school sets its own test, and some interview instead. The admission brief on its website says which.
        </AppText>
        <View style={styles.actions}>
          {counts.english ? <Button label={`English · ${counts.english} questions`} icon="paper" variant="secondary" compact onPress={() => practise('english')} /> : null}
          {counts.mathematics ? (
            <Button label={`Quantitative · ${counts.mathematics}`} icon="calculator" variant="secondary" compact onPress={() => practise('mathematics')} />
          ) : null}
        </View>
      </Card>

      <Reveal index={6}>
        <SectionHeader title="Study" />
      </Reveal>
      <ListRow icon="notebook" accent={moduleAccent.notebook} title="Study Notebook" subtitle="Read papers, PDFs and links with AI, and ask about them" onPress={() => router.push('/notebook')} />
      <ListRow icon="note" accent="sky" title="Notes" subtitle="Outlines, reading notes and reference lists" onPress={() => router.push('/notes')} />
      <ListRow icon="timer" accent={moduleAccent.study} title="Reading marathon" subtitle="Long focus rounds with breaks and alarms" onPress={() => router.push('/reading')} />
    </HubScreen>
  );
}

const useStyles = createStyles(() => ({
  card: { gap: space.md },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
}));
