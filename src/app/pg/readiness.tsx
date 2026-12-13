import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { Reveal } from '@/components/motion';
import { Screen, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { SectionHeader, TextField } from '@/components/ui';
import { AiOutput } from '@/components/workspace/ai-output';
import { getInstitution } from '@/data/institutions';
import { PG_READINESS } from '@/data/workspaceTemplates';
import { useActiveSchool } from '@/hooks/use-active-school';
import { useAiWriter } from '@/hooks/use-ai-writer';
import { useQuestionBank } from '@/hooks/use-question-bank';
import { savedStore, useSaved } from '@/services/workspaceStore';
import { useStore } from '@/store/app-store';
import { createStyles, useTokens } from '@/theme';
import { alpha, moduleAccent, radius, space } from '@/theme/tokens';
import { Button } from '@/ui/button';
import { Card } from '@/ui/card';
import { Checklist } from '@/ui/checklist';
import { SegmentedPills } from '@/ui/segmented-pills';
import { openSchoolAction } from '@/utils/portalResolver';

const ACCENT = moduleAccent.postgraduate;

const store = savedStore<string[]>('pg-readiness', [], (raw) => (Array.isArray(raw) ? raw.filter((v): v is string => typeof v === 'string') : null));

const ALL = PG_READINESS.flatMap((group) => group.items);

type Letter = 'referee' | 'supervisor';

const LETTER_SYSTEM = [
  'You write short, formal emails for Nigerian postgraduate applicants, following Nigerian academic courtesy:',
  'address the lecturer by title and surname (Dear Dr. Okafor, Dear Prof. Bello), be polite and brief (under 200 words), and end with the sender’s full name and phone number placeholder.',
  'Start with a "Subject:" line. Use only the details given; where one is missing, write a placeholder in square brackets like [programme] for the sender to fill in.',
].join(' ');

/**
 * PG admission readiness: documents (NYSC, transcript, O'Level), referees and a supervisor, and
 * the application itself, ticked off and saved; emails to referees and possible supervisors
 * written with AI; entrance test practice; and the school's PG portal.
 */
export default function ReadinessScreen() {
  const { accents, color } = useTokens();
  const styles = useStyles();
  const { data } = useStore();
  const active = useActiveSchool();
  const school = getInstitution(data.profile.schoolId) ?? active;
  const { counts } = useQuestionBank();
  const [done, setDone] = useSaved(store);
  const writer = useAiWriter();
  const [letter, setLetter] = useState<Letter>('referee');
  const [who, setWho] = useState('');
  const [programme, setProgramme] = useState('');
  const [link, setLink] = useState('');
  const [sender, setSender] = useState('');

  const count = ALL.filter((i) => done.includes(i.id)).length;
  const hue = accents[ACCENT];
  const toggle = (id: string, on: boolean) => setDone((d) => (on ? [...d.filter((x) => x !== id), id] : d.filter((x) => x !== id)));
  const practise = (subject: string) => router.push({ pathname: '/cbt/exam', params: { mode: 'practice', subjects: subject, count: '40', timed: '1' } });

  const write = () => {
    const details = [
      `To: ${who.trim() || '[lecturer’s title and name]'}`,
      `Programme applied for: ${programme.trim() || '[programme and university]'}`,
      letter === 'referee' ? `How the lecturer knows the sender: ${link.trim() || '[course taught or project supervised, and the year]'}` : '',
      letter === 'supervisor' ? `The sender’s research interest: ${link.trim() || '[research area]'}` : '',
      `Sender: ${sender.trim() || data.profile.name?.trim() || '[your full name]'}`,
    ]
      .filter(Boolean)
      .join('\n');
    const ask =
      letter === 'referee'
        ? 'Write an email asking this lecturer to be a referee for a postgraduate application: remind them how they know the sender, say how the referee form will reach them and by when ([deadline] if not given), and offer to send a CV and transcript.'
        : 'Write an email to a possible supervisor: introduce the sender briefly, state the research interest and why it fits the lecturer’s work, ask whether they are taking new M.Phil./Ph.D. students, offer a one-page concept note, and ask for a short meeting.';
    void writer.write({ system: LETTER_SYSTEM, prompt: `${ask}\n\n${details}`, maxOutputTokens: 1_200 });
  };

  return (
    <Screen header={<StackHeader title="PG readiness" subtitle="Documents · referees · supervisor · test" />}>
      <Reveal>
        <Card variant="hero" accent={ACCENT} style={styles.card}>
          <AppText variant="title">
            {count} of {ALL.length} ready
          </AppText>
          <View style={styles.track} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <View style={[styles.fill, { width: `${Math.round((count / ALL.length) * 100)}%`, backgroundColor: hue.fg }]} />
          </View>
          <AppText variant="small" color={color.textMuted}>
            Start the transcript and referees first: they depend on other people and take the longest.
          </AppText>
          <View style={styles.actions}>
            {school ? (
              <Button label={`${school.acronym || 'PG'} school portal`} icon="thesis" compact onPress={() => openSchoolAction(school, 'postgrad')} />
            ) : (
              <Button label="Pick your school" icon="school" compact onPress={() => router.navigate('/school-hub')} />
            )}
            <Button label="Scholarships" icon="trophy" variant="secondary" compact onPress={() => router.push('/pg/funding')} />
          </View>
        </Card>
      </Reveal>

      {PG_READINESS.map((group, i) => (
        <Reveal key={group.title} index={i + 1}>
          <SectionHeader title={group.title} />
          <Card style={styles.card}>
            <Checklist items={group.items.map((item) => ({ ...item, done: done.includes(item.id) }))} onToggle={toggle} />
          </Card>
        </Reveal>
      ))}

      <Reveal index={4}>
        <SectionHeader title="Emails to write" />
      </Reveal>
      <Card style={styles.card}>
        <SegmentedPills
          options={[
            { value: 'referee', label: 'To a referee', accent: ACCENT },
            { value: 'supervisor', label: 'To a supervisor', accent: ACCENT },
          ]}
          value={letter}
          onChange={(value) => {
            setLetter(value);
            setLink('');
            writer.reset();
          }}
          stretch
          accessibilityLabel="Email"
        />
        <TextField placeholder="Their title and name, like Dr. A. Okafor" value={who} onChangeText={setWho} accessibilityLabel="Lecturer's name" />
        <TextField
          placeholder={school ? `The programme, like M.Sc. Economics, ${school.acronym || school.name}` : 'The programme and university'}
          value={programme}
          onChangeText={setProgramme}
          accessibilityLabel="Programme"
        />
        <TextField
          placeholder={letter === 'referee' ? 'How they know you, like “taught me ECO 401 in 2022”' : 'Your research interest'}
          value={link}
          onChangeText={setLink}
          multiline
          accessibilityLabel={letter === 'referee' ? 'How they know you' : 'Research interest'}
        />
        <TextField placeholder="Your full name" value={sender} onChangeText={setSender} autoComplete="name" accessibilityLabel="Your name" />
        <Button label="Write the email" icon="mail" disabled={writer.phase === 'running' || !who.trim()} onPress={write} />
        <AiOutput writer={writer} accent={ACCENT} title={letter === 'referee' ? 'Referee request' : 'Email to a possible supervisor'} onRetry={write} />
      </Card>

      <Reveal index={5}>
        <SectionHeader title="Entrance test practice" />
      </Reveal>
      <Card style={styles.card}>
        <AppText variant="small" color={color.textMuted}>
          PG entrance tests usually cover English, quantitative reasoning, general knowledge and your first-degree subject. Each school sets its own, and some
          interview instead.
        </AppText>
        <View style={styles.actions}>
          {counts.english ? <Button label={`English · ${counts.english} questions`} icon="paper" variant="secondary" compact onPress={() => practise('english')} /> : null}
          {counts.mathematics ? (
            <Button label={`Quantitative · ${counts.mathematics}`} icon="calculator" variant="secondary" compact onPress={() => practise('mathematics')} />
          ) : null}
          <Button label="More practice packs" icon="layers" variant="ghost" compact onPress={() => router.push('/cbt/packs')} />
        </View>
      </Card>
    </Screen>
  );
}

const useStyles = createStyles((_c, _scheme, { color }) => ({
  card: { gap: space.md },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  track: { height: 6, borderRadius: radius.pill, backgroundColor: alpha(color.text, 0.08), overflow: 'hidden' },
  fill: { height: 6, borderRadius: radius.pill },
}));
