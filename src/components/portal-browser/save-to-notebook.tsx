/**
 * Save to Notebook, from the portal browser: a downloaded file (Downloads → ⋮ → Save to
 * Notebook) or a page's text (Reading mode → Save to Notebook). The student picks one of their
 * notebooks, newest first, or starts a new one named after what they're saving.
 */
import { useState } from 'react';
import { ScrollView, View } from 'react-native';

import { AppText } from '@/components/text';
import { addPastedText, addPickedFile } from '@/services/notebook/add';
import { createNotebook, notebooksByRecent } from '@/services/notebook/notebooks';
import type { SavedFile } from '@/services/portalBrowser';
import { useStore } from '@/store/app-store';
import { createStyles, useTokens } from '@/theme';
import { radius, space } from '@/theme/tokens';
import { IconTile } from '@/ui/icon-tile';
import { PressableScale } from '@/ui/pressable-scale';
import { haptic } from '@/utils/haptics';
import { timeAgo } from '@/utils/time';

export type NotebookItem = { kind: 'file'; file: SavedFile } | { kind: 'text'; title: string; text: string; url: string };

/** The name a new notebook gets: the file's name without its extension, or the page's title. */
function nameOf(item: NotebookItem) {
  const raw = item.kind === 'file' ? item.file.name.replace(/\.[a-z0-9]{1,5}$/i, '') : item.title;
  return raw.trim().slice(0, 60) || 'From the browser';
}

export function SaveToNotebook({ item, onDone }: { item: NotebookItem; onDone: (note: string) => void }) {
  const { color } = useTokens();
  const styles = useStyles();
  const { data, dispatch } = useStore();
  const [saving, setSaving] = useState<string | null>(null);
  const [problem, setProblem] = useState('');
  const notebooks = notebooksByRecent(data.notebook);
  const name = nameOf(item);

  const save = async (notebookId: string, title: string) => {
    setSaving(notebookId);
    setProblem('');
    const now = Date.now();
    const outcome =
      item.kind === 'file'
        ? await addPickedFile(
            { name: item.file.name, uri: item.file.uri, mimeType: item.file.mime, size: item.file.size },
            { notebookId, sources: data.notebook.sources, dispatch, now, title: name },
          )
        : await addPastedText({ title: item.title || name, text: `${item.text}\n\nFrom ${item.url}` }, { notebookId, dispatch, now });
    setSaving(null);
    if (outcome.ok) {
      haptic.success();
      onDone(`Saved to ${title}. Open it in Study Notebook.`);
    } else {
      haptic.error();
      setProblem(outcome.existing ? `It's already in ${title}.` : outcome.problem);
    }
  };

  return (
    <ScrollView contentContainerStyle={styles.list} keyboardShouldPersistTaps="handled">
      <AppText variant="caption" color={color.textMuted} style={styles.lead}>
        {item.kind === 'file'
          ? `Add ${item.file.name} to a notebook, to read it, summarise it or quiz yourself on it with SchoolVault AI.`
          : 'Add the page text to a notebook, to summarise it or quiz yourself on it with SchoolVault AI.'}
      </AppText>
      <Row
        icon="plus"
        title="New notebook"
        detail={`Named ${name}`}
        busy={saving === 'new'}
        disabled={!!saving}
        onPress={() => {
          setSaving('new');
          const made = createNotebook(name, dispatch);
          void save(made.id, made.title);
        }}
      />
      {notebooks.map((notebook) => (
        <Row
          key={notebook.id}
          icon="notebook"
          title={notebook.title}
          detail={`Added to ${timeAgo(notebook.updatedAt)}`}
          busy={saving === notebook.id}
          disabled={!!saving}
          onPress={() => void save(notebook.id, notebook.title)}
        />
      ))}
      {problem ? (
        <AppText variant="small" color={color.danger} style={styles.lead}>
          {problem}
        </AppText>
      ) : null}
    </ScrollView>
  );
}

function Row({
  icon,
  title,
  detail,
  busy,
  disabled,
  onPress,
}: {
  icon: 'plus' | 'notebook';
  title: string;
  detail: string;
  busy: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  const { color } = useTokens();
  const styles = useStyles();
  return (
    <PressableScale
      onPress={onPress}
      disabled={disabled}
      highlight
      accessibilityRole="button"
      accessibilityLabel={`${title}. ${detail}`}
      accessibilityState={{ disabled, busy }}
      style={[styles.row, disabled && !busy && styles.off]}>
      <IconTile icon={icon} accent="teal" size={36} />
      <View style={styles.flex}>
        <AppText variant="bodyStrong">{title}</AppText>
        <AppText variant="caption" color={color.textMuted}>
          {busy ? 'Saving…' : detail}
        </AppText>
      </View>
    </PressableScale>
  );
}

const useStyles = createStyles(() => ({
  flex: { flex: 1, minWidth: 0 },
  list: { gap: space.xxs, paddingBottom: space.xl },
  lead: { paddingHorizontal: space.xs, paddingBottom: space.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.sm, paddingHorizontal: space.xs, borderRadius: radius.button },
  off: { opacity: 0.45 },
}));
