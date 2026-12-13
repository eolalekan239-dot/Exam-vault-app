import { useState } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import { CopyButton } from '@/components/copy-button';
import { Icon } from '@/components/icon';
import { expandLayout, Reveal } from '@/components/motion';
import { PressableScale } from '@/components/pressable-scale';
import { Screen, StackHeader } from '@/components/screen';
import { Segmented } from '@/components/segmented';
import { AppText } from '@/components/text';
import { Card, Chip, PrimaryButton, TextField } from '@/components/ui';
import { Radius, Spacing } from '@/constants/theme';
import { useSaveNote } from '@/hooks/use-save-note';
import {
  BACK_MATTER,
  chapterText,
  FRONT_MATTER,
  PROPOSAL,
  proposalText,
  THESIS_CHAPTERS,
  thesisText,
  type TemplateChapter,
  type TemplateSection,
} from '@/data/thesis';
import { createStyles, useColors, useMotion } from '@/theme';
import { moduleAccent, softShadow, space, tint } from '@/theme/tokens';

type Kind = 'thesis' | 'proposal';

/** Copyable outlines for a thesis, dissertation or project (Chapters One to Five) and a proposal. */
export default function TemplatesScreen() {
  const styles = useStyles();
  const colors = useColors();
  const notes = useSaveNote();
  const [kind, setKind] = useState<Kind>('thesis');
  const [title, setTitle] = useState('');
  const [guides, setGuides] = useState(true);
  const [open, setOpen] = useState<string | null>('ch1');

  const chapters = kind === 'thesis' ? THESIS_CHAPTERS : PROPOSAL;
  const whole = () => (kind === 'thesis' ? thesisText(title, guides) : proposalText(title, guides));
  const textOf = (chapter: TemplateChapter, i: number) =>
    kind === 'thesis' ? chapterText(chapter, i + 1, guides) : `${chapter.title.toUpperCase()}\n\n${chapter.sections.map((s, j) => `${i + 1}.${j + 1} ${s.heading}${guides ? `\n[${s.guide}]` : ''}`).join('\n\n')}`;

  return (
    <Screen header={<StackHeader title="Templates" subtitle="Thesis · project · proposal" />}>
      <Reveal>
        <Card style={styles.card}>
          <Segmented
            options={[
              { value: 'thesis', label: 'Thesis or project' },
              { value: 'proposal', label: 'Proposal' },
            ]}
            value={kind}
            onChange={(k) => {
              setKind(k);
              setOpen(k === 'thesis' ? 'ch1' : 'p1');
            }}
          />
          <TextField icon="thesis" placeholder="Your topic (optional)" value={title} onChangeText={setTitle} accessibilityLabel="Your topic" />
          <View style={styles.row}>
            <Chip accent={moduleAccent.directory} label="Writing guides" icon={guides ? 'check' : undefined} selected={guides} onPress={() => setGuides(!guides)} />
            <AppText variant="small" style={styles.flex}>
              {guides ? 'What to write sits under each heading, in [brackets].' : 'Headings only.'}
            </AppText>
          </View>
          <View style={styles.row}>
            <PrimaryButton
              label="Save as a note"
              icon="note"
              onPress={() => notes.save(title.trim() || (kind === 'thesis' ? 'Thesis outline' : 'Proposal outline'), whole())}
              style={styles.flex}
            />
            <CopyButton text={whole} label="Copy all" />
          </View>
        </Card>
      </Reveal>

      {kind === 'thesis' ? <SectionBlock id="front" title="Preliminary pages" summary="Before Chapter One" sections={FRONT_MATTER} open={open} onToggle={setOpen} guides={guides} /> : null}
      {chapters.map((chapter, i) => (
        <SectionBlock
          key={chapter.id}
          id={chapter.id}
          title={chapter.title}
          summary={chapter.summary}
          sections={chapter.sections}
          number={i + 1}
          open={open}
          onToggle={setOpen}
          guides={guides}
          copyText={() => textOf(chapter, i)}
        />
      ))}
      {kind === 'thesis' ? <SectionBlock id="back" title="References and appendices" summary="After Chapter Five" sections={BACK_MATTER} open={open} onToggle={setOpen} guides={guides} /> : null}

      <View style={styles.note}>
        <Icon name="info" size={14} color={colors.textMuted} />
        <AppText variant="small" color={colors.textMuted} style={styles.flex}>
          Departments differ. Follow your school&apos;s PG or departmental guidelines for headings, numbering, length and citation style.
        </AppText>
      </View>
    </Screen>
  );
}

function SectionBlock({
  id,
  title,
  summary,
  sections,
  number,
  open,
  onToggle,
  guides,
  copyText,
}: {
  id: string;
  title: string;
  summary: string;
  sections: TemplateSection[];
  number?: number;
  open: string | null;
  onToggle: (id: string | null) => void;
  guides: boolean;
  copyText?: () => string;
}) {
  const styles = useStyles();
  const colors = useColors();
  const level = useMotion();
  const expanded = open === id;
  return (
    <Animated.View layout={expandLayout(level)} style={styles.block}>
      <PressableScale highlight onPress={() => onToggle(expanded ? null : id)} accessibilityLabel={`${title}. ${expanded ? 'Collapse' : 'Expand'}`} accessibilityState={{ expanded }} style={styles.blockHead}>
        <View style={styles.flex}>
          <AppText variant="bodyStrong">{title}</AppText>
          <AppText variant="small">{summary}</AppText>
        </View>
        <Icon name={expanded ? 'chevronDown' : 'chevronRight'} size={16} color={colors.textMuted} />
      </PressableScale>
      {expanded ? (
        <View style={styles.sections}>
          {sections.map((s, j) => (
            <View key={s.heading} style={styles.section}>
              <AppText variant="smallStrong">
                {number ? `${number}.${j + 1}  ` : ''}
                {s.heading}
              </AppText>
              {guides ? <AppText variant="small">{s.guide}</AppText> : null}
            </View>
          ))}
          {copyText ? (
            <View style={styles.row}>
              <View style={styles.flex} />
              <CopyButton text={copyText} label="Copy chapter" />
            </View>
          ) : null}
        </View>
      ) : null}
    </Animated.View>
  );
}

const useStyles = createStyles((c, scheme) => ({
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  card: { gap: Spacing.md },
  block: { borderRadius: Radius.lg, backgroundColor: c.surface, overflow: 'hidden', ...softShadow(scheme) },
  blockHead: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md, padding: Spacing.lg },
  sections: { gap: Spacing.md, paddingHorizontal: Spacing.lg, paddingBottom: Spacing.lg },
  section: { gap: space.xxs, paddingLeft: Spacing.sm, borderLeftWidth: 2, borderLeftColor: tint(moduleAccent.directory, 0.5) },
  note: { flexDirection: 'row', gap: space.sm, alignItems: 'flex-start' },
}));
