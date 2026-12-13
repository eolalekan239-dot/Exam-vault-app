import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { Reveal } from '@/components/motion';
import { Screen, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { ListRow, SectionHeader, TextField } from '@/components/ui';
import { AiOutput } from '@/components/workspace/ai-output';
import { GALLEY_CHECKS, JOURNAL_CHECKS } from '@/data/workspaceTemplates';
import { useAiWriter } from '@/hooks/use-ai-writer';
import { clip, wordCount } from '@/services/documentDraft';
import { savedStore, useSaved } from '@/services/workspaceStore';
import { createStyles, useTokens } from '@/theme';
import { alpha, moduleAccent, radius, space } from '@/theme/tokens';
import { Button } from '@/ui/button';
import { Card } from '@/ui/card';
import { Checklist } from '@/ui/checklist';
import { SegmentedPills } from '@/ui/segmented-pills';
import { openPortal } from '@/utils/portal';

const ACCENT = moduleAccent.postgraduate;

type Stage = 'submit' | 'galley';

type Ticks = Record<Stage, string[]>;

const ids = (value: unknown) => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []);

const store = savedStore<Ticks>('journal-checks', { submit: [], galley: [] }, (raw) => {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Partial<Ticks>;
  return { submit: ids(value.submit), galley: ids(value.galley) };
});

/** Where to check that a journal is real and indexed before sending it a paper. */
const JOURNAL_LISTS = [
  { label: 'Directory of Open Access Journals (DOAJ)', detail: 'Open access journals that meet its standards', url: 'https://doaj.org/' },
  { label: 'Scopus sources', detail: 'Search a journal by title or ISSN', url: 'https://www.scopus.com/sources' },
  { label: 'Web of Science Master Journal List', detail: 'Journals indexed in Web of Science', url: 'https://mjl.clarivate.com/' },
  { label: 'African Journals Online (AJOL)', detail: 'Peer-reviewed African journals', url: 'https://www.ajol.info/' },
  { label: 'Think. Check. Submit.', detail: 'A checklist for spotting predatory journals', url: 'https://thinkchecksubmit.org/' },
];

const CHECK_SYSTEM = [
  'You are an experienced journal editor helping an author before submission.',
  "Compare the manuscript with the journal's author guidelines and list every place it does not follow them: length, structure and headings, abstract and keywords, referencing style, tables and figures, required statements, and file or format rules that the text shows.",
  'Group the points under "Must fix", "Check" and "Looks right", one short line each, and quote the guideline you rely on.',
  "Only use what the guidelines and the manuscript say. Don't rewrite the paper and don't invent rules.",
].join(' ');

const GALLEY_SYSTEM = [
  'You are a careful proofreader checking a galley (page) proof against the accepted manuscript.',
  'List every real difference: changed, added or missing words, numbers, units, symbols, names, affiliations, citations, references, and table or figure contents.',
  'For each, say where it is (the section or paragraph), what the accepted text says and what the proof says.',
  'Ignore line breaks, spacing, hyphens at line ends and typesetting style. If there are no differences, say so plainly.',
  "Don't suggest new content: at proof stage only errors are corrected.",
].join(' ');

/**
 * The Journal Submission & Galley Proof Checker: a saved checklist for each stage, an AI check
 * of the manuscript against the journal's author guidelines, an AI comparison of the proof with
 * the accepted version, and where to confirm a journal is genuine.
 */
export default function JournalScreen() {
  const { accents, color } = useTokens();
  const styles = useStyles();
  const params = useLocalSearchParams<{ stage?: string }>();
  const [stage, setStage] = useState<Stage>(params.stage === 'galley' ? 'galley' : 'submit');
  const [ticks, setTicks] = useSaved(store);
  const writer = useAiWriter();
  const [first, setFirst] = useState('');
  const [second, setSecond] = useState('');

  const items = stage === 'submit' ? JOURNAL_CHECKS : GALLEY_CHECKS;
  const done = ticks[stage];
  const count = items.filter((i) => done.includes(i.id)).length;
  const hue = accents[ACCENT];
  const ready = wordCount(first) >= 20 && wordCount(second) >= 20;

  const toggle = (id: string, on: boolean) =>
    setTicks((t) => ({ ...t, [stage]: on ? [...t[stage].filter((x) => x !== id), id] : t[stage].filter((x) => x !== id) }));

  const switchStage = (next: Stage) => {
    setStage(next);
    setFirst('');
    setSecond('');
    writer.reset();
  };

  const check = () =>
    void writer.write(
      stage === 'submit'
        ? {
            system: CHECK_SYSTEM,
            prompt: 'Check this manuscript against the journal’s author guidelines.',
            material: `<guidelines>\n${clip(first, 12_000)}\n</guidelines>\n\n<manuscript>\n${clip(second, 24_000)}\n</manuscript>`,
            maxOutputTokens: 3_000,
          }
        : {
            system: GALLEY_SYSTEM,
            prompt: 'Compare the galley proof with the accepted manuscript and list the differences.',
            material: `<accepted>\n${clip(first, 18_000)}\n</accepted>\n\n<proof>\n${clip(second, 18_000)}\n</proof>`,
            maxOutputTokens: 3_000,
          },
    );

  return (
    <Screen header={<StackHeader title="Journal checker" subtitle="Before you submit · galley proof" />}>
      <SegmentedPills
        options={[
          { value: 'submit', label: 'Before you submit', icon: 'send', accent: ACCENT },
          { value: 'galley', label: 'Galley proof', icon: 'doc', accent: ACCENT },
        ]}
        value={stage}
        onChange={switchStage}
        stretch
        accessibilityLabel="Stage"
      />

      <Reveal>
        <Card style={styles.card}>
          <View style={styles.row}>
            <AppText variant="bodyStrong" style={styles.flex}>
              {stage === 'submit' ? 'Submission checklist' : 'Proof checklist'}
            </AppText>
            <AppText variant="small" color={color.textMuted} tabular>
              {count} of {items.length}
            </AppText>
          </View>
          <View style={styles.track} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <View style={[styles.fill, { width: `${Math.round((count / items.length) * 100)}%`, backgroundColor: hue.fg }]} />
          </View>
          <Checklist items={items.map((item) => ({ ...item, done: done.includes(item.id) }))} onToggle={toggle} />
          {count ? <Button label="Clear the ticks" icon="refresh" variant="ghost" compact onPress={() => setTicks((t) => ({ ...t, [stage]: [] }))} /> : null}
        </Card>
      </Reveal>

      <Reveal index={1}>
        <SectionHeader title={stage === 'submit' ? 'Check against the guidelines' : 'Compare the proof'} />
      </Reveal>
      <Card style={styles.card}>
        <AppText variant="small" color={color.textMuted}>
          {stage === 'submit'
            ? "Paste the journal's author guidelines, then your paper (or its title, abstract and headings). The AI lists what doesn't follow them."
            : 'Paste the accepted version, then the same part of the proof. The AI lists every difference, so nothing slips through typesetting.'}
        </AppText>
        <TextField
          placeholder={stage === 'submit' ? "The journal's author guidelines" : 'Your accepted manuscript'}
          value={first}
          onChangeText={setFirst}
          multiline
          inputStyle={styles.input}
          accessibilityLabel={stage === 'submit' ? 'Author guidelines' : 'Accepted manuscript'}
        />
        <TextField
          placeholder={stage === 'submit' ? 'Your paper' : 'The galley proof'}
          value={second}
          onChangeText={setSecond}
          multiline
          inputStyle={styles.input}
          accessibilityLabel={stage === 'submit' ? 'Your paper' : 'Galley proof'}
        />
        <Button
          label={stage === 'submit' ? 'Check with AI' : 'Compare with AI'}
          icon="sparkles"
          disabled={!ready || writer.phase === 'running'}
          onPress={check}
        />
        <AiOutput writer={writer} accent={ACCENT} title={stage === 'submit' ? 'Guideline check' : 'Proof differences'} running="Checking" onRetry={check} />
      </Card>

      <Reveal index={2}>
        <SectionHeader title="Is the journal genuine?" />
      </Reveal>
      {JOURNAL_LISTS.map((link) => (
        <ListRow key={link.url} icon="shieldCheck" accent={moduleAccent.directory} title={link.label} subtitle={link.detail} onPress={() => openPortal(link.url, link.label)} />
      ))}
      <AppText variant="small" color={color.textMuted}>
        Be wary of a journal that promises publication within days, hides its fees, or emails you to ask for papers.
      </AppText>
    </Screen>
  );
}

const useStyles = createStyles((_c, _scheme, { color }) => ({
  flex: { flex: 1 },
  card: { gap: space.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  track: { height: 6, borderRadius: radius.pill, backgroundColor: alpha(color.text, 0.08), overflow: 'hidden' },
  fill: { height: 6, borderRadius: radius.pill },
  input: { minHeight: 140, textAlignVertical: 'top' },
}));
