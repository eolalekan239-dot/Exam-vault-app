import * as Clipboard from 'expo-clipboard';
import { useState } from 'react';

import { Chip } from '@/components/ui';
import { haptic } from '@/utils/haptics';

/** Copies text and says so for a moment. */
export function CopyButton({ text, label = 'Copy' }: { text: string | (() => string); label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Chip
      label={copied ? 'Copied' : label}
      icon={copied ? 'check' : 'copy'}
      selected={copied}
      onPress={async () => {
        await Clipboard.setStringAsync(typeof text === 'function' ? text() : text).catch(() => {});
        haptic.success();
        setCopied(true);
        setTimeout(() => setCopied(false), 1600);
      }}
    />
  );
}
