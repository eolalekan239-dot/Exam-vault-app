import { router } from 'expo-router';
import { View } from 'react-native';

import { Reveal } from '@/components/motion';
import { Screen, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { TextField } from '@/components/ui';
import { DocumentBuilder } from '@/components/workspace/document-builder';
import { PG_WRITER_SYSTEM } from '@/data/workspaceTemplates';
import { wordCount } from '@/services/documentDraft';
import { CONCEPT_DEGREES, CONCEPT_KINDS, conceptSections, conceptStore, pagesOf, STYLE_NAME } from '@/services/researchDrafts';
import { useSaved } from '@/services/workspaceStore';
import { createStyles, useTokens } from '@/theme';
import { moduleAccent, space } from '@/theme/tokens';
import { StatusPill } from '@/ui/badges';
import { Button } from '@/ui/button';
import { Card } from '@/ui/card';
import { Chip, ChipWrap } from '@/ui/chip';
import { SegmentedPills } from '@/ui/segmented-pills';
import { CITATION_STYLES } from '@/utils/citation';

const ACCENT = moduleAccent.postgraduate;

/** A concept note is about five single-spaced pages. */
const CONCEPT_PAGES = 5;

/**
 * The Ph.D./M.Phil. concept note (about five pages) and the full research proposal, written
 * section by section with an AI supervisor, in the chosen referencing style. The page count
 * keeps the concept note near the five pages most PG schools ask for.
 */
export default function ConceptNoteScreen() {
  const { color } = useTokens();
  const styles = useStyles();
  const [concept, setConcept] = useSaved(conceptStore);
  const sections = conceptSections(concept.kind);
  const degree = CONCEPT_DEGREES.find((d) => d.value === concept.degree)?.label ?? 'Ph.D.';
  const kind = concept.kind === 'concept' ? 'concept note' : 'research proposal';
  const words = sections.reduce((sum, s) => sum + wordCount(concept.values[s.id]), 0);
  const pages = pagesOf(words);
  const long = concept.kind === 'concept' && pages > CONCEPT_PAGES + 0.5;
  const about = [`Document: ${degree} ${kind}`, concept.field.trim() ? `Field: ${concept.field.trim()}` : '', `Referencing style: ${STYLE_NAME[concept.style]}`]
    .filter(Boolean)
    .join('\n');

  return (
    <Screen header={<StackHeader title="Concept note and proposal" subtitle="Ph.D. · M.Phil. · Master’s" />}>
      <SegmentedPills
        options={CONCEPT_KINDS.map((k) => ({ ...k, accent: ACCENT }))}
        value={concept.kind}
        onChange={(value) => setConcept((c) => ({ ...c, kind: value }))}
        stretch
        accessibilityLabel="What you are writing"
      />

      <DocumentBuilder
        key={concept.kind}
        sections={sections}
        draft={concept}
        onChange={(patch) => setConcept((c) => ({ ...c, ...patch }))}
        accent={ACCENT}
        docLabel={`${degree} ${kind}`}
        aiSystem={PG_WRITER_SYSTEM}
        aiContext={about}
        header={
          <View style={styles.header}>
            <View style={styles.row}>
              <ChipWrap style={styles.flex}>
                {CONCEPT_DEGREES.map((d) => (
                  <Chip key={d.value} label={d.label} accent={ACCENT} selected={concept.degree === d.value} onPress={() => setConcept((c) => ({ ...c, degree: d.value }))} />
                ))}
              </ChipWrap>
              <StatusPill
                label={concept.kind === 'concept' ? `${pages} of ${CONCEPT_PAGES} pages` : `${pages} pages`}
                tone={long ? 'warning' : 'neutral'}
                accent={long ? undefined : ACCENT}
              />
            </View>
            <TextField
              placeholder="Your field or department, like Microbiology"
              value={concept.field}
              onChangeText={(field) => setConcept((c) => ({ ...c, field }))}
              accessibilityLabel="Field or department"
            />
            <AppText variant="caption" color={color.textMuted}>
              Referencing style
            </AppText>
            <SegmentedPills
              options={CITATION_STYLES.map((s) => ({ ...s, accent: ACCENT }))}
              value={concept.style}
              onChange={(style) => setConcept((c) => ({ ...c, style }))}
              stretch
              accessibilityLabel="Referencing style"
            />
            {long ? (
              <AppText variant="small" color={color.warning}>
                Longer than five pages. Most PG schools want the concept note short: trim the background and literature first.
              </AppText>
            ) : null}
          </View>
        }
      />

      <Reveal>
        <Card style={styles.card}>
          <AppText variant="bodyStrong">Before you submit it</AppText>
          <AppText variant="small" color={color.textMuted}>
            Pages are counted at about 475 words each (single-spaced, 12 point). Your PG school&apos;s or department&apos;s template sets the real headings and length,
            and your supervisor should read it first.
          </AppText>
          <View style={styles.actions}>
            <Button label="Format a reference" icon="quote" variant="ghost" compact onPress={() => router.push('/pg/cite')} />
            <Button label="Check your topic" icon="lightbulb" variant="ghost" compact onPress={() => router.push('/pg/topics')} />
            <Button label="Practise the defence" icon="target" variant="ghost" compact onPress={() => router.push('/pg/defense')} />
          </View>
        </Card>
      </Reveal>
    </Screen>
  );
}

const useStyles = createStyles(() => ({
  flex: { flex: 1 },
  header: { gap: space.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  card: { gap: space.md },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, alignItems: 'center' },
}));
