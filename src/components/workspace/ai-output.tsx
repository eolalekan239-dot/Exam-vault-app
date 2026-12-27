import { router } from 'expo-router';
import { View } from 'react-native';

import { ChatText } from '@/components/ai';
import { CopyButton } from '@/components/copy-button';
import { AppText } from '@/components/text';
import type { AiWriter } from '@/hooks/use-ai-writer';
import { useSaveNote } from '@/hooks/use-save-note';
import { createStyles, useTokens } from '@/theme';
import { space, type AccentName } from '@/theme/tokens';
import { StatusPill } from '@/ui/badges';
import { Button } from '@/ui/button';
import { Card } from '@/ui/card';
import { ThinkingIndicator } from '@/ui/glow-mark';
import { StatusBanner } from '@/ui/status-banner';
import { shareOrCopy } from '@/utils/share-or-copy';

/**
 * What a workspace tool's AI wrote: it streams in, then can be copied, saved as a note, shared or
 * used (put into a section of the draft). While it runs there's a Stop button; when it fails, the
 * reason and the fix (adding a key) show instead.
 */
export function AiOutput({
  writer,
  title,
  accent,
  running = 'Writing',
  use,
  onRetry,
}: {
  writer: AiWriter;
  /** The note's title when saved, and the share's heading. */
  title: string;
  accent?: AccentName;
  running?: string;
  /** Put the answer where it belongs, such as into the section it was written for. */
  use?: { label: string; onPress: (text: string) => void };
  onRetry?: () => void;
}) {
  const { color } = useTokens();
  const styles = useStyles();
  const notes = useSaveNote();

  if (writer.phase === 'idle') return null;

  if (writer.phase === 'failed') {
    const fix = writer.failure?.fix;
    return (
      <StatusBanner
        tone="danger"
        label={writer.failure?.text ?? 'Something went wrong. Try again.'}
        onPress={fix ? () => router.push('/ai-settings') : onRetry}
        detail={fix ? 'Open AI settings' : onRetry ? 'Try again' : undefined}
      />
    );
  }

  const busy = writer.phase === 'running';
  return (
    <Card accent={accent} style={styles.card}>
      <View style={styles.head}>
        {busy ? <ThinkingIndicator label={running} size={36} /> : <StatusPill label={writer.cut ? 'Stopped early' : 'Written by AI'} tone={writer.cut ? 'warning' : 'info'} />}
        {writer.model ? (
          <AppText variant="caption" color={color.textFaint} style={styles.model}>
            {writer.model}
          </AppText>
        ) : null}
      </View>
      {writer.notice ? (
        <AppText variant="caption" color={color.textMuted}>
          {writer.notice}
        </AppText>
      ) : null}
      {writer.text ? <ChatText text={writer.text} /> : null}
      {busy ? (
        <Button label="Stop" icon="stop" variant="secondary" compact onPress={writer.stop} />
      ) : (
        <>
          <AppText variant="caption" color={color.textFaint}>
            AI can be wrong. Check facts, figures and references before you use them.
          </AppText>
          <View style={styles.actions}>
            {use ? <Button label={use.label} icon="check" compact onPress={() => use.onPress(writer.text)} /> : null}
            <CopyButton text={writer.text} />
            <Button label="Save as note" icon="note" variant="secondary" compact onPress={() => notes.save(title, writer.text)} />
            <Button
              label="Share"
              icon="share"
              variant="ghost"
              compact
              onPress={() => void shareOrCopy(`${title}\n\n${writer.text}`)}
            />
          </View>
        </>
      )}
    </Card>
  );
}

const useStyles = createStyles(() => ({
  card: { gap: space.md },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm },
  model: { flexShrink: 1 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
}));
