import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { CopyButton } from '@/components/copy-button';
import { Icon } from '@/components/icon';
import { Reveal } from '@/components/motion';
import { Screen, StackHeader } from '@/components/screen';
import { Segmented } from '@/components/segmented';
import { AppText } from '@/components/text';
import { Card, Chip, GhostButton, TextField } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useNow } from '@/hooks/use-now';
import { useSaveNote } from '@/hooks/use-save-note';
import { createStyles, useColors } from '@/theme';
import { ymd } from '@/utils/calendar';
import { CITATION_STYLES, formatReference, inTextCitation, plainText, type CitationInput, type CitationStyle, type SourceKind } from '@/utils/citation';
import { moduleAccent, space } from '@/theme/tokens';

const KINDS: { value: SourceKind; label: string }[] = [
  { value: 'journal', label: 'Journal article' },
  { value: 'book', label: 'Book' },
  { value: 'web', label: 'Web page' },
];

type FieldKey = Exclude<keyof CitationInput, 'kind'>;
type FieldSpec = { key: FieldKey; label: string; placeholder: string; numeric?: boolean };

const FIELDS: Record<SourceKind, FieldSpec[]> = {
  journal: [
    { key: 'authors', label: 'Authors', placeholder: 'Adebayo, T. O.; Okafor, C.' },
    { key: 'year', label: 'Year', placeholder: '2021', numeric: true },
    { key: 'title', label: 'Article title', placeholder: 'Social media use and academic performance' },
    { key: 'container', label: 'Journal', placeholder: 'Journal of Educational Research' },
    { key: 'volume', label: 'Volume', placeholder: '12', numeric: true },
    { key: 'issue', label: 'Issue', placeholder: '3' },
    { key: 'pages', label: 'Pages', placeholder: '45-67' },
    { key: 'doi', label: 'DOI (or leave blank)', placeholder: '10.1234/jer.2021.0123' },
    { key: 'url', label: 'Link, if there is no DOI', placeholder: 'https://…' },
  ],
  book: [
    { key: 'authors', label: 'Authors or editors', placeholder: 'Nwana, O. C.' },
    { key: 'year', label: 'Year', placeholder: '2008', numeric: true },
    { key: 'title', label: 'Book title', placeholder: 'Introduction to educational research' },
    { key: 'edition', label: 'Edition (leave blank for the first)', placeholder: '2' },
    { key: 'place', label: 'Place of publication (Harvard and IEEE)', placeholder: 'Ibadan, Nigeria' },
    { key: 'publisher', label: 'Publisher', placeholder: 'Heinemann Educational Books' },
    { key: 'url', label: 'Link, for an e-book (optional)', placeholder: 'https://…' },
  ],
  web: [
    { key: 'authors', label: 'Author or organisation', placeholder: 'National Bureau of Statistics' },
    { key: 'year', label: 'Year (blank if none)', placeholder: '2024', numeric: true },
    { key: 'title', label: 'Page title', placeholder: 'Labour force statistics' },
    { key: 'container', label: 'Website name', placeholder: 'NBS' },
    { key: 'url', label: 'Link', placeholder: 'https://…' },
    { key: 'accessed', label: 'Date you read it (YYYY-MM-DD)', placeholder: '2026-12-07' },
  ],
};

/** References and in-text citations in APA 7, Harvard and IEEE. */
export default function CiteScreen() {
  const styles = useStyles();
  const colors = useColors();
  const notes = useSaveNote();
  const today = ymd(useNow());
  const [style, setStyle] = useState<CitationStyle>('apa');
  const [kind, setKind] = useState<SourceKind>('journal');
  const [values, setValues] = useState<Partial<Record<FieldKey, string>>>({});
  // The reference last added to the student's reference list (a note), and that note.
  const [added, setAdded] = useState<{ text: string; noteId: string } | null>(null);

  const input: CitationInput = { kind, authors: '', year: '', title: '', ...values, accessed: values.accessed || (kind === 'web' ? today : undefined) };
  const ready = !!(values.title?.trim() && (values.authors?.trim() || values.container?.trim()));
  const reference = formatReference(style, input);
  const inText = inTextCitation(style, input);
  const plain = plainText(reference);

  return (
    <Screen header={<StackHeader title="Citation helper" subtitle="APA 7 · Harvard · IEEE" />}>
      <Reveal>
        <Card style={styles.card}>
          <Segmented options={CITATION_STYLES} value={style} onChange={setStyle} />
          <View style={styles.wrap}>
            {KINDS.map((k) => (
              <Chip accent={moduleAccent.directory} key={k.value} label={k.label} selected={kind === k.value} onPress={() => setKind(k.value)} />
            ))}
          </View>
          {FIELDS[kind].map((field) => (
            <View key={field.key} style={styles.field}>
              <AppText variant="small">{field.label}</AppText>
              <TextField
                placeholder={field.placeholder}
                value={values[field.key] ?? ''}
                onChangeText={(text) => setValues((v) => ({ ...v, [field.key]: text }))}
                keyboardType={field.numeric ? 'number-pad' : field.key === 'url' ? 'url' : 'default'}
                autoCapitalize={field.key === 'url' || field.key === 'doi' ? 'none' : 'sentences'}
                autoCorrect={field.key !== 'url' && field.key !== 'doi'}
                accessibilityLabel={field.label}
              />
            </View>
          ))}
          <AppText variant="small" color={colors.textMuted}>
            Separate authors with a semicolon (Adebayo, T. O.; Okafor, C.) or write their names in full (Tolu Adebayo and Chidi Okafor).
          </AppText>
        </Card>
      </Reveal>

      <Card gradient accent={moduleAccent.directory} style={styles.card}>
        <AppText variant="caption">Reference list entry</AppText>
        {ready ? (
          <AppText variant="body" selectable>
            {reference.map((part, i) => (
              <AppText key={i} variant="body" style={part.italic ? styles.italic : undefined}>
                {part.text}
              </AppText>
            ))}
          </AppText>
        ) : (
          <AppText variant="small">Fill in the title and the author (or the journal or website) to see it.</AppText>
        )}
        <AppText variant="caption">In the text</AppText>
        <AppText variant="bodyStrong" selectable>
          {ready ? inText : style === 'ieee' ? '[1]' : '(Author, Year)'}
        </AppText>
        {style === 'ieee' ? (
          <AppText variant="small" color={colors.textMuted}>
            IEEE numbers sources in the order you first cite them. Put the same number before this entry in your reference list: [1], [2] and so on.
          </AppText>
        ) : null}
        {ready ? (
          <View style={styles.wrap}>
            <CopyButton text={plain} label="Copy reference" />
            <CopyButton text={inText} label="Copy in-text" />
            <Chip
              accent={moduleAccent.directory}
              label={added?.text === plain ? 'In your reference list' : 'Add to my reference list'}
              icon={added?.text === plain ? 'check' : 'plus'}
              selected={added?.text === plain}
              onPress={() => {
                if (added?.text !== plain) setAdded({ text: plain, noteId: notes.append('References', plain) });
              }}
            />
          </View>
        ) : null}
      </Card>

      {added ? (
        <GhostButton label="Open my reference list" icon="note" onPress={() => router.push({ pathname: '/notes/[id]', params: { id: added.noteId } })} />
      ) : null}
      <GhostButton label="Start a new reference" icon="refresh" onPress={() => setValues({})} />

      <View style={styles.note}>
        <Icon name="info" size={14} color={colors.textMuted} />
        <AppText variant="small" color={colors.textMuted} style={styles.flex}>
          Italics show in the app; when you paste, set the italic parts again (the journal name, and for APA the volume, or the book title). Check
          the reference against your department&apos;s style guide.
        </AppText>
      </View>
    </Screen>
  );
}

const useStyles = createStyles(() => ({
  flex: { flex: 1 },
  card: { gap: Spacing.md },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  field: { gap: space.xs },
  italic: { fontStyle: 'italic' },
  note: { flexDirection: 'row', gap: space.sm, alignItems: 'flex-start' },
}));
