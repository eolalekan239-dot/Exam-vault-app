import { useState } from 'react';
import { Share, View } from 'react-native';

import { ChatText } from '@/components/ai';
import { CopyButton } from '@/components/copy-button';
import { Reveal } from '@/components/motion';
import { Screen, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { SectionHeader, TextField } from '@/components/ui';
import { AiOutput } from '@/components/workspace/ai-output';
import { OUTLINE_PARTS } from '@/data/workspaceTemplates';
import { useAiWriter } from '@/hooks/use-ai-writer';
import { useSaveNote } from '@/hooks/use-save-note';
import { clip, wordCount } from '@/services/documentDraft';
import { savedStore, useSaved } from '@/services/workspaceStore';
import { createStyles, useTokens } from '@/theme';
import { moduleAccent, space } from '@/theme/tokens';
import { Button } from '@/ui/button';
import { Card } from '@/ui/card';
import { Checklist } from '@/ui/checklist';
import { Chip, ChipBar, ChipWrap } from '@/ui/chip';
import { openPortal } from '@/utils/portal';

const ACCENT = moduleAccent.faculty;

const LEVELS = ['100', '200', '300', '400', '500', 'PG'] as const;
const WEEKS = Array.from({ length: 14 }, (_, i) => `${i + 1}`);

type Outline = {
  code: string;
  title: string;
  units: string;
  level: (typeof LEVELS)[number];
  semester: 'first' | 'second';
  status: 'core' | 'elective';
  programme: string;
  description: string;
  outline: string;
  notes: Record<string, string>;
};

const START: Outline = { code: '', title: '', units: '3', level: '100', semester: 'first', status: 'core', programme: '', description: '', outline: '', notes: {} };

const text = (value: unknown) => (typeof value === 'string' ? value : '');

const store = savedStore<Outline>('course-outline', START, (raw) => {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Partial<Outline>;
  const notes: Record<string, string> = {};
  if (value.notes && typeof value.notes === 'object') for (const [week, body] of Object.entries(value.notes)) if (typeof body === 'string') notes[week] = body;
  return {
    code: text(value.code),
    title: text(value.title),
    units: text(value.units) || START.units,
    level: LEVELS.includes(value.level as Outline['level']) ? (value.level as Outline['level']) : START.level,
    semester: value.semester === 'second' ? 'second' : 'first',
    status: value.status === 'elective' ? 'elective' : 'core',
    programme: text(value.programme),
    description: text(value.description),
    outline: text(value.outline),
    notes,
  };
});

const OUTLINE_SYSTEM = [
  'You are a Nigerian university curriculum specialist who knows the NUC Core Curriculum and Minimum Academic Standards (CCMAS).',
  'Write course outlines that follow the CCMAS course description given; if none is given, follow the usual content of such a course and say it must be checked against the CCMAS.',
  'Write plain text with short headings and lists (no tables).',
  'For reading, name only standard textbooks you are sure exist, marked [check edition]; never invent books, authors or links.',
].join(' ');

const NOTES_SYSTEM = [
  'You write clear lecture notes for Nigerian university lecturers to teach from, at the level stated.',
  'Follow the course outline given. Explain each subtopic plainly, with worked examples where the subject uses them and Nigerian examples where they help.',
  'Never invent statistics, quotations or references. Plain text with short headings and lists.',
].join(' ');

/**
 * NUC CCMAS Course Outline & Lecture Note Generator: the course's details and its CCMAS
 * description go in; a 14-week outline with learning outcomes and assessment comes out, then
 * lecture notes week by week. All saved on the phone to copy, share or keep as notes.
 */
export default function OutlineScreen() {
  const { color } = useTokens();
  const styles = useStyles();
  const notes = useSaveNote();
  const [course, setCourse] = useSaved(store);
  const outlineWriter = useAiWriter();
  const notesWriter = useAiWriter();
  const [week, setWeek] = useState('1');

  const name = [course.code.trim().toUpperCase(), course.title.trim()].filter(Boolean).join(': ') || 'the course';
  const details = [
    `Course: ${name}`,
    `Units: ${course.units || '3'}`,
    `Level: ${course.level === 'PG' ? 'Postgraduate' : `${course.level} level`}`,
    `Semester: ${course.semester === 'first' ? 'First (harmattan)' : 'Second (rain)'}`,
    `Status: ${course.status}`,
    course.programme.trim() ? `Programme: ${course.programme.trim()}` : '',
  ]
    .filter(Boolean)
    .join('\n');
  const canWrite = !!(course.code.trim() || course.title.trim());

  const writeOutline = () =>
    void outlineWriter.write({
      system: OUTLINE_SYSTEM,
      prompt: `Write the course outline: ${OUTLINE_PARTS.join('; ')}. Give 5 to 8 measurable learning outcomes, and for each of the 14 weeks write "Week N:", the topic, the class activities and the reading.`,
      material: `<course>\n${details}\n</course>${course.description.trim() ? `\n\n<ccmas_description>\n${clip(course.description.trim(), 6_000)}\n</ccmas_description>` : ''}`,
      maxOutputTokens: 6_000,
    });

  const writeNotes = () =>
    void notesWriter.write({
      system: NOTES_SYSTEM,
      prompt: `Write the lecture notes for Week ${week}: the week's learning outcomes, the content under clear headings, examples, a short summary and five review questions.`,
      material: `<course>\n${details}\n</course>\n\n<outline>\n${clip(course.outline, 12_000)}\n</outline>`,
      maxOutputTokens: 8_000,
    });

  const kept = course.notes[week];

  return (
    <Screen header={<StackHeader title="Course outline" subtitle="14 weeks · NUC CCMAS · lecture notes" />}>
      <Reveal>
        <Card variant="hero" accent={ACCENT} style={styles.card}>
          <View style={styles.row}>
            <TextField
              placeholder="Code, like CSC 201"
              value={course.code}
              onChangeText={(code) => setCourse((c) => ({ ...c, code }))}
              autoCapitalize="characters"
              style={styles.code}
              accessibilityLabel="Course code"
            />
            <TextField
              placeholder="Units"
              value={course.units}
              onChangeText={(units) => setCourse((c) => ({ ...c, units: units.replace(/[^0-9]/g, '').slice(0, 2) }))}
              keyboardType="number-pad"
              style={styles.units}
              accessibilityLabel="Units"
            />
          </View>
          <TextField placeholder="Course title" value={course.title} onChangeText={(title) => setCourse((c) => ({ ...c, title }))} accessibilityLabel="Course title" />
          <TextField
            placeholder="Programme, like B.Sc. Computer Science"
            value={course.programme}
            onChangeText={(programme) => setCourse((c) => ({ ...c, programme }))}
            accessibilityLabel="Programme"
          />
          <ChipWrap>
            {LEVELS.map((level) => (
              <Chip key={level} label={level === 'PG' ? 'PG' : `${level}L`} accent={ACCENT} selected={course.level === level} onPress={() => setCourse((c) => ({ ...c, level }))} />
            ))}
          </ChipWrap>
          <ChipWrap>
            <Chip label="First semester" accent={ACCENT} selected={course.semester === 'first'} onPress={() => setCourse((c) => ({ ...c, semester: 'first' }))} />
            <Chip label="Second semester" accent={ACCENT} selected={course.semester === 'second'} onPress={() => setCourse((c) => ({ ...c, semester: 'second' }))} />
            <Chip label="Core" accent={ACCENT} selected={course.status === 'core'} onPress={() => setCourse((c) => ({ ...c, status: 'core' }))} />
            <Chip label="Elective" accent={ACCENT} selected={course.status === 'elective'} onPress={() => setCourse((c) => ({ ...c, status: 'elective' }))} />
          </ChipWrap>
          <TextField
            placeholder="Paste the course description from the CCMAS for your programme (recommended)"
            value={course.description}
            onChangeText={(description) => setCourse((c) => ({ ...c, description }))}
            multiline
            inputStyle={styles.input}
            accessibilityLabel="CCMAS course description"
          />
          <View style={styles.actions}>
            <Button label={course.outline ? 'Write it again' : 'Write the outline'} icon="sparkles" disabled={!canWrite || outlineWriter.phase === 'running'} onPress={writeOutline} />
            <Button label="NUC website" icon="globe" variant="ghost" compact onPress={() => openPortal('https://www.nuc.edu.ng/', 'NUC')} />
          </View>
        </Card>
      </Reveal>

      <AiOutput
        writer={outlineWriter}
        accent={ACCENT}
        title={`Course outline: ${name}`}
        use={{
          label: 'Keep this outline',
          onPress: (outline) => {
            setCourse((c) => ({ ...c, outline, notes: {} }));
            outlineWriter.reset();
          },
        }}
        onRetry={writeOutline}
      />

      {course.outline ? (
        <>
          <Reveal>
            <SectionHeader title="Your outline" />
          </Reveal>
          <Card style={styles.card}>
            <ChatText text={course.outline} />
            <View style={styles.actions}>
              <CopyButton text={course.outline} label="Copy" />
              <Button label="Save as note" icon="note" variant="secondary" compact onPress={() => notes.save(`Course outline: ${name}`, course.outline)} />
              <Button label="Share" icon="share" variant="ghost" compact onPress={() => Share.share({ message: course.outline }).catch(() => {})} />
            </View>
          </Card>

          <Reveal>
            <SectionHeader title="Lecture notes" />
          </Reveal>
          <ChipBar
            items={WEEKS.map((w) => ({ value: w, label: `Week ${w}${course.notes[w] ? ' ✓' : ''}` }))}
            value={week}
            onChange={(w) => {
              setWeek(w);
              notesWriter.reset();
            }}
            accent={ACCENT}
            inset={0}
            accessibilityLabel="Week"
          />
          <Button
            label={kept ? `Write Week ${week} again` : `Write notes for Week ${week}`}
            icon="sparkles"
            variant={kept ? 'secondary' : 'primary'}
            disabled={notesWriter.phase === 'running'}
            onPress={writeNotes}
          />
          <AiOutput
            writer={notesWriter}
            accent={ACCENT}
            title={`${name}: Week ${week} lecture notes`}
            use={{
              label: 'Keep these notes',
              onPress: (body) => {
                setCourse((c) => ({ ...c, notes: { ...c.notes, [week]: body } }));
                notesWriter.reset();
              },
            }}
            onRetry={writeNotes}
          />
          {kept && notesWriter.phase === 'idle' ? (
            <Card style={styles.card}>
              <AppText variant="caption" color={color.textMuted} tabular>
                Week {week} · {wordCount(kept).toLocaleString()} words
              </AppText>
              <ChatText text={kept} />
              <View style={styles.actions}>
                <CopyButton text={kept} label="Copy" />
                <Button label="Save as note" icon="note" variant="secondary" compact onPress={() => notes.save(`${name}: Week ${week}`, kept)} />
                <Button label="Share" icon="share" variant="ghost" compact onPress={() => Share.share({ message: kept }).catch(() => {})} />
              </View>
            </Card>
          ) : null}
        </>
      ) : (
        <Card style={styles.card}>
          <AppText variant="bodyStrong">What the outline covers</AppText>
          <Checklist items={OUTLINE_PARTS.map((label) => ({ id: label, label }))} />
          <AppText variant="small" color={color.textMuted}>
            Check the outline against your department&apos;s approved CCMAS document before you hand it to students.
          </AppText>
        </Card>
      )}
    </Screen>
  );
}

const useStyles = createStyles(() => ({
  card: { gap: space.md },
  row: { flexDirection: 'row', gap: space.sm },
  code: { flex: 1 },
  units: { width: 92 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, alignItems: 'center' },
  input: { minHeight: 120, textAlignVertical: 'top' },
}));
