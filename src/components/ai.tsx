import { router, usePathname } from 'expo-router';
import { Text, View, type StyleProp, type ViewStyle } from 'react-native';

import { AppText, type TextVariant } from '@/components/text';
import { GhostButton, IconButton } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { screenLabel } from '@/services/ai/context';
import { setLaunch } from '@/services/ai/launch';
import type { AiFocus } from '@/services/ai/types';
import { createStyles, useColors } from '@/theme';
import { bodyBlocks } from '@/utils/storefront';

/** Opens SchoolVault AI about a screen, and what's on it; with `prompt`, asks that at once. */
export function openAssistant(options: { screen: string; focus?: AiFocus; prompt?: string }) {
  setLaunch(options);
  router.push('/ai');
}

/** The sparkle button in every header: SchoolVault AI, knowing which screen it was opened from. */
export function AskAiButton({ focus, size = 38 }: { focus?: AiFocus; size?: number }) {
  const colors = useColors();
  const pathname = usePathname();
  return (
    <IconButton
      icon="sparkles"
      label="Ask SchoolVault AI"
      color={colors.accent}
      size={size}
      onPress={() => openAssistant({ screen: screenLabel(pathname), focus })}
    />
  );
}

/** A button under a question, story or page that opens SchoolVault AI about it, and with `prompt` asks that straight away. */
export function AskAiInline({ label, prompt, focus, style }: { label: string; prompt?: string; focus?: AiFocus; style?: StyleProp<ViewStyle> }) {
  const pathname = usePathname();
  return <GhostButton label={label} icon="sparkles" onPress={() => openAssistant({ screen: screenLabel(pathname), focus, prompt })} style={style} />;
}

/** Text with **bold** words. */
function Inline({ text, variant, color }: { text: string; variant?: TextVariant; color?: string }) {
  const styles = useStyles();
  const parts = text.split(/(\*\*[^*\n]+\*\*)/g).filter(Boolean);
  return (
    <AppText variant={variant} color={color} selectable style={styles.flex}>
      {parts.map((part, i) =>
        part.length > 4 && part.startsWith('**') && part.endsWith('**') ? (
          <Text key={i} style={styles.bold}>
            {part.slice(2, -2)}
          </Text>
        ) : (
          part
        ),
      )}
    </AppText>
  );
}

type Block = ReturnType<typeof bodyBlocks>[number];

/** One block of laid-out text: a heading, a point, a numbered step or a paragraph. */
export function TextBlock({ block, first }: { block: Block; first?: boolean }) {
  const styles = useStyles();
  const colors = useColors();
  if (block.type === 'h1' || block.type === 'h2') {
    return (
      <View style={first ? null : styles.heading}>
        <Inline text={block.text} variant={block.type === 'h1' ? 'heading' : 'bodyStrong'} />
      </View>
    );
  }
  if (block.type === 'p') {
    return (
      <View style={styles.row}>
        <Inline text={block.text} />
      </View>
    );
  }
  return (
    <View style={styles.point}>
      <AppText variant="bodyStrong" color={colors.accent} style={styles.marker}>
        {block.type === 'bullet' ? '•' : `${block.n}.`}
      </AppText>
      <Inline text={block.text} />
    </View>
  );
}

/** An answer from SchoolVault AI, laid out: headings, points, steps and paragraphs that keep their line breaks. */
export function ChatText({ text }: { text: string }) {
  const styles = useStyles();
  return (
    <View style={styles.body}>
      {bodyBlocks(text, '\n').map((block, i) => (
        <TextBlock key={i} block={block} first={i === 0} />
      ))}
    </View>
  );
}

const useStyles = createStyles(() => ({
  flex: { flex: 1 },
  bold: { fontWeight: 700 },
  body: { gap: Spacing.sm },
  row: { flexDirection: 'row' },
  heading: { marginTop: Spacing.xs },
  point: { flexDirection: 'row', gap: Spacing.sm },
  marker: { minWidth: 16 },
}));
