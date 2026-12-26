import { router } from 'expo-router';
import { View } from 'react-native';

import { CopyButton } from '@/components/copy-button';
import { Reveal } from '@/components/motion';
import { Screen, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { TextField } from '@/components/ui';
import { DocumentBuilder } from '@/components/workspace/document-builder';
import { THESIS_CHAPTERS } from '@/data/thesis';
import { PG_WRITER_SYSTEM } from '@/data/workspaceTemplates';
import { useSaveNote } from '@/hooks/use-save-note';
import {
  otherChapters,
  STYLE_NAME,
  THESIS_DEGREES,
  THESIS_PARTS,
  thesisSections,
  thesisStore,
  thesisText,
  thesisWords,
} from '@/services/researchDrafts';
import { useSaved } from '@/services/workspaceStore';
import { createStyles, useTokens } from '@/theme';
import { moduleAccent, space } from '@/theme/tokens';
import { Button } from '@/ui/button';
import { Card } from '@/ui/card';
import { Chip, ChipBar, ChipWrap } from '@/ui/chip';
import { SegmentedPills } from '@/ui/segmented-pills';
import { CITATION_STYLES } from '@/utils/citation';
import { shareOrCopy } from '@/utils/share-or-copy';

const ACCENT = moduleAccent.postgraduate;

const chipLabel = (index: number, title: string) => (index < THESIS_CHAPTERS.length ? `${index + 1} · ${title.replace(/^Chapter \w+:\s*/, '')}` : title);

/**
 * Thesis & Dissertation Studio: Chapters One to Five and the abstract, written heading by heading
 * with an AI supervisor that drafts or improves a section in the chosen referencing style. The
 * whole thesis is saved on the phone and can be copied or shared in one piece.
 */
export default function ThesisStudioScreen() {
  const { color } = useTokens();
  const styles = useStyles();
  const notes = useSaveNote();
  const [thesis, setThesis] = useSaved(thesisStore);
  const part = THESIS_PARTS.find((p) => p.id === thesis.part) ?? THESIS_PARTS[0];
  const degree = THESIS_DEGREES.find((d) => d.value === thesis.degree)?.label ?? 'thesis';
  const totalWords = thesisWords(thesis);
  const others = otherChapters(thesis, part);
  const about = [
    `Document: ${degree}`,
    thesis.field.trim() ? `Field: ${thesis.field.trim()}` : '',
    `Referencing style: ${STYLE_NAME[thesis.style]}`,
    `Now writing: ${part.title}`,
    others ? `The rest of the study so far:\n${others}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  return (
    <Screen header={<StackHeader title="Thesis studio" subtitle="Chapters One to Five · APA, Harvard, IEEE" />}>
      <ChipBar
        items={THESIS_PARTS.map((p, i) => ({ value: p.id, label: chipLabel(i, p.title) }))}
        value={part.id}
        onChange={(id) => setThesis((t) => ({ ...t, part: id }))}
        accent={ACCENT}
        inset={0}
        accessibilityLabel="Chapter"
      />
      <AppText variant="small" color={color.textMuted}>
        {part.summary}
      </AppText>

      <DocumentBuilder
        key={part.id}
        sections={thesisSections(part)}
        draft={thesis}
        onChange={(patch) => setThesis((t) => ({ ...t, ...patch }))}
        accent={ACCENT}
        docLabel={`${degree} (${part.title})`}
        aiSystem={PG_WRITER_SYSTEM}
        aiContext={about}
        titleLabel="Title of the study"
        titlePlaceholder="The full title of your study"
        header={
          <View style={styles.header}>
            <ChipWrap>
              {THESIS_DEGREES.map((d) => (
                <Chip key={d.value} label={d.label} accent={ACCENT} selected={thesis.degree === d.value} onPress={() => setThesis((t) => ({ ...t, degree: d.value }))} />
              ))}
            </ChipWrap>
            <TextField
              placeholder="Your field or department, like Accounting"
              value={thesis.field}
              onChangeText={(field) => setThesis((t) => ({ ...t, field }))}
              accessibilityLabel="Field or department"
            />
            <AppText variant="caption" color={color.textMuted}>
              Referencing style
            </AppText>
            <SegmentedPills
              options={CITATION_STYLES.map((s) => ({ ...s, accent: ACCENT }))}
              value={thesis.style}
              onChange={(style) => setThesis((t) => ({ ...t, style }))}
              stretch
              accessibilityLabel="Referencing style"
            />
          </View>
        }
      />

      <Reveal>
        <Card style={styles.card}>
          <AppText variant="bodyStrong">The whole study</AppText>
          <AppText variant="small" color={color.textMuted} tabular>
            {totalWords.toLocaleString()} words across the chapters. Your department&apos;s handbook sets the headings, length and format, and it wins over this
            template.
          </AppText>
          <View style={styles.actions}>
            <CopyButton text={() => thesisText(thesis)} label="Copy everything" />
            <Button
              label="Save as note"
              icon="note"
              variant="secondary"
              compact
              disabled={!totalWords}
              onPress={() => notes.save(thesis.title || degree, thesisText(thesis))}
            />
            <Button
              label="Share"
              icon="share"
              variant="ghost"
              compact
              disabled={!totalWords}
              onPress={() => void shareOrCopy(thesisText(thesis))}
            />
          </View>
          <View style={styles.actions}>
            <Button label="Format a reference" icon="quote" variant="ghost" compact onPress={() => router.push('/pg/cite')} />
            <Button label="Practise your defence" icon="target" variant="ghost" compact onPress={() => router.push('/pg/defense')} />
          </View>
        </Card>
      </Reveal>
    </Screen>
  );
}

const useStyles = createStyles(() => ({
  header: { gap: space.md },
  card: { gap: space.md },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, alignItems: 'center' },
}));
