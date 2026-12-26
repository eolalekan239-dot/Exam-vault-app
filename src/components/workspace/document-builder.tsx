import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import { CopyButton } from '@/components/copy-button';
import { Icon } from '@/components/icon';
import { expandLayout, Reveal } from '@/components/motion';
import { AppText } from '@/components/text';
import { TextField } from '@/components/ui';
import { AiOutput } from '@/components/workspace/ai-output';
import { useAiWriter } from '@/hooks/use-ai-writer';
import { useSaveNote } from '@/hooks/use-save-note';
import { clip, draftText, wordCount, type BuilderDraft, type BuilderSection } from '@/services/documentDraft';
import { createStyles, useMotion, useTokens } from '@/theme';
import { alpha, radius, space, type AccentName } from '@/theme/tokens';
import { Button } from '@/ui/button';
import { Card } from '@/ui/card';
import { PressableScale } from '@/ui/pressable-scale';
import { haptic } from '@/utils/haptics';
import { shareOrCopy } from '@/utils/share-or-copy';

/** The draft's other sections, for the AI to keep a section consistent with them. */
function otherSections(sections: BuilderSection[], values: Record<string, string>, except: string) {
  const parts = sections.filter((s) => s.id !== except && values[s.id]?.trim()).map((s) => `## ${s.heading}\n${values[s.id].trim()}`);
  return clip(parts.join('\n\n'), 14_000);
}

/** The time of an edit; called from change handlers, never while drawing. */
function changedAt() {
  return Date.now();
}

/**
 * A document written section by section: a concept note, a proposal, a thesis chapter, a grant
 * application. Each section shows what to write and a word target; the AI can draft a section or
 * improve what's there, and its answer only goes in when the student taps "Use this". The whole
 * draft is saved on the phone as it's typed, and can be copied, shared or saved as a note.
 */
export function DocumentBuilder({
  sections,
  draft,
  onChange,
  accent,
  docLabel,
  aiSystem,
  aiContext,
  titleLabel = 'Working title',
  titlePlaceholder = 'A clear, specific title',
  header,
}: {
  sections: BuilderSection[];
  draft: BuilderDraft;
  onChange: (patch: Partial<BuilderDraft>) => void;
  accent: AccentName;
  /** What's being written, in a few words: "Ph.D. concept note", "Chapter Two". */
  docLabel: string;
  /** Who the AI is when it writes here. */
  aiSystem: string;
  /** More the AI should know: the field, the style, the call. */
  aiContext?: string;
  titleLabel?: string;
  titlePlaceholder?: string;
  /** Extra choices shown above the sections, like the referencing style. */
  header?: ReactNode;
}) {
  const { accents, color } = useTokens();
  const styles = useStyles();
  const motion = useMotion();
  const notes = useSaveNote();
  const writer = useAiWriter();
  const [open, setOpen] = useState<string | null>(sections[0]?.id ?? null);
  const [target, setTarget] = useState<string | null>(null);

  const written = sections.filter((s) => wordCount(draft.values[s.id]) > 0).length;
  const words = sections.reduce((sum, s) => sum + wordCount(draft.values[s.id]), 0);
  const goal = sections.reduce((sum, s) => sum + (s.words ?? 0), 0);
  const whole = () => draftText(draft.title || docLabel, sections, draft.values);
  const hue = accents[accent];

  const setValue = (id: string, text: string) => onChange({ values: { ...draft.values, [id]: text }, updatedAt: changedAt() });

  const ask = (section: BuilderSection, mode: 'draft' | 'improve') => {
    setTarget(section.id);
    const current = draft.values[section.id]?.trim() ?? '';
    const length = section.words ? `about ${section.words} words` : 'a suitable length';
    const prompt =
      mode === 'draft'
        ? [
            `Write the "${section.heading}" section of a ${docLabel}${draft.title.trim() ? ` titled "${draft.title.trim()}"` : ''}.`,
            `What it must cover: ${section.guide}`,
            `Length: ${length}.`,
            current ? `The author's notes for this section, to build on:\n${current}` : '',
            'Write only the section text in plain paragraphs, without the heading.',
            'Do not invent citations, statistics, names or results. Where one is needed, write [reference needed] or [figure needed] so the author can fill it in.',
          ]
        : [
            `Improve the "${section.heading}" section of this ${docLabel}. Keep the author's meaning, facts and references; make it clearer, tighter and more academic.`,
            `It should cover: ${section.guide}`,
            `Length: ${length}.`,
            `The section as written:\n${current}`,
            'Return only the improved section text, without the heading or any comment.',
          ];
    const others = otherSections(sections, draft.values, section.id);
    void writer.write({
      system: aiSystem,
      prompt: prompt.filter(Boolean).join('\n\n'),
      material: [aiContext ? `<about>\n${aiContext}\n</about>` : '', others ? `<other_sections>\n${others}\n</other_sections>` : ''].filter(Boolean).join('\n\n') || undefined,
      maxOutputTokens: 4096,
    });
  };

  return (
    <>
      <Reveal>
        <Card accent={accent} variant="hero" style={styles.card}>
          <TextField
            placeholder={titlePlaceholder}
            value={draft.title}
            onChangeText={(title) => onChange({ title, updatedAt: changedAt() })}
            accessibilityLabel={titleLabel}
            multiline
            inputStyle={styles.title}
          />
          <View style={styles.progressRow}>
            <AppText variant="small" color={color.textMuted} tabular>
              {written} of {sections.length} sections · {words.toLocaleString()} {goal ? `of about ${goal.toLocaleString()} ` : ''}words
            </AppText>
          </View>
          <View style={styles.track} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <View style={[styles.fill, { width: `${Math.round((written / Math.max(1, sections.length)) * 100)}%`, backgroundColor: hue.fg }]} />
          </View>
          {header}
        </Card>
      </Reveal>

      <Animated.View layout={expandLayout(motion)} style={styles.list}>
        {sections.map((section, i) => {
          const text = draft.values[section.id] ?? '';
          const count = wordCount(text);
          const expanded = open === section.id;
          const over = section.words ? count > section.words * 1.3 : false;
          return (
            <Reveal key={section.id} index={Math.min(i, 6)}>
              <Card style={styles.section}>
                <PressableScale
                  onPress={() => {
                    haptic.select();
                    setOpen(expanded ? null : section.id);
                  }}
                  accessibilityRole="button"
                  accessibilityState={{ expanded }}
                  accessibilityLabel={`${section.heading}, ${count} words`}
                  style={styles.sectionHead}>
                  <View style={[styles.dot, count ? { backgroundColor: hue.fg } : styles.dotEmpty]} />
                  <View style={styles.flex}>
                    <AppText variant="bodyStrong">{section.heading}</AppText>
                    <AppText variant="caption" color={over ? color.warning : color.textMuted} tabular>
                      {count ? `${count} words` : 'Not started'}
                      {section.words ? ` · aim for about ${section.words}` : ''}
                    </AppText>
                  </View>
                  <Icon name={expanded ? 'chevronUp' : 'chevronDown'} size={18} color={color.textMuted} />
                </PressableScale>
                {expanded ? (
                  <View style={styles.body}>
                    <AppText variant="small" color={color.textMuted}>
                      {section.guide}
                    </AppText>
                    <TextField
                      placeholder="Write here, or let the AI draft it"
                      value={text}
                      onChangeText={(value) => setValue(section.id, value)}
                      multiline
                      inputStyle={styles.input}
                      accessibilityLabel={section.heading}
                    />
                    <View style={styles.actions}>
                      <Button
                        label={count ? 'Improve with AI' : 'Draft with AI'}
                        icon="sparkles"
                        variant="secondary"
                        compact
                        disabled={writer.phase === 'running'}
                        onPress={() => ask(section, count ? 'improve' : 'draft')}
                      />
                      {count ? (
                        <Button label="Draft again" icon="refresh" variant="ghost" compact disabled={writer.phase === 'running'} onPress={() => ask(section, 'draft')} />
                      ) : null}
                    </View>
                    {target === section.id ? (
                      <AiOutput
                        writer={writer}
                        accent={accent}
                        title={`${section.heading}${draft.title ? ` · ${draft.title}` : ''}`}
                        use={{
                          label: 'Use this',
                          onPress: (answer) => {
                            setValue(section.id, answer);
                            writer.reset();
                            setTarget(null);
                            haptic.success();
                          },
                        }}
                        onRetry={() => ask(section, count ? 'improve' : 'draft')}
                      />
                    ) : null}
                  </View>
                ) : null}
              </Card>
            </Reveal>
          );
        })}
      </Animated.View>

      <Card style={styles.card}>
        <AppText variant="bodyStrong">When you&apos;re ready</AppText>
        <AppText variant="small" color={color.textMuted}>
          Your draft is saved on this phone as you type. Copy it into Word or Google Docs to format it, or save it as a note.
        </AppText>
        <View style={styles.actions}>
          <CopyButton text={whole} label="Copy all" />
          <Button label="Save as note" icon="note" variant="secondary" compact disabled={!words} onPress={() => notes.save(draft.title || docLabel, whole())} />
          <Button label="Share" icon="share" variant="ghost" compact disabled={!words} onPress={() => void shareOrCopy(whole())} />
        </View>
      </Card>
    </>
  );
}

const useStyles = createStyles((_c, _scheme, { color }) => ({
  flex: { flex: 1 },
  card: { gap: space.md },
  title: { minHeight: 52, textAlignVertical: 'top' },
  progressRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  track: { height: 6, borderRadius: radius.pill, backgroundColor: alpha(color.text, 0.08), overflow: 'hidden' },
  fill: { height: 6, borderRadius: radius.pill },
  list: { gap: space.md },
  section: { gap: space.md, paddingVertical: space.md },
  sectionHead: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 44 },
  dot: { width: 10, height: 10, borderRadius: radius.pill },
  dotEmpty: { borderWidth: 1.5, borderColor: color.textFaint },
  body: { gap: space.md },
  input: { minHeight: 160, textAlignVertical: 'top' },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, alignItems: 'center' },
}));

