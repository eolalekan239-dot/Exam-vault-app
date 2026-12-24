/**
 * The portal browser's other sheets: Reading mode (the page's text, to read, copy or save to a
 * notebook) and Tabs (up to five, switch, close, open a new or private one).
 */
import * as Clipboard from 'expo-clipboard';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';

import { Icon } from '@/components/icon';
import { SaveToNotebook } from '@/components/portal-browser/save-to-notebook';
import { AppText } from '@/components/text';
import type { Institution } from '@/data/institutions';
import type { ReaderState } from '@/hooks/use-portal-browser';
import { readLink } from '@/services/notebook/link';
import { createStyles, useTokens } from '@/theme';
import { radius, space, type as t } from '@/theme/tokens';
import { BottomSheet } from '@/ui/bottom-sheet';
import { Button, IconButton } from '@/ui/button';
import { IconTile } from '@/ui/icon-tile';
import { PressableScale } from '@/ui/pressable-scale';
import { Skeleton } from '@/ui/skeleton';
import { haptic } from '@/utils/haptics';
import { hostOf } from '@/utils/portal';
import type { ReaderBlock } from '@/utils/portalBridge';
import { looksPublic } from '@/utils/publicPage';

/* ------------------------------------------------------------------ reading mode */

const plainText = (blocks: ReaderBlock[]) => blocks.map((b) => (b.k === 'li' ? `• ${b.x}` : b.x)).join('\n\n');

/** Text from the reader service, split into paragraphs like a page's own. */
function blocksOf(text: string): ReaderBlock[] {
  return text
    .split(/\n{2,}/)
    .map((x) => x.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .slice(0, 4000)
    .map((x) => (/^#{1,6}\s/.test(x) ? { k: 'h', x: x.replace(/^#{1,6}\s+/, '') } : /^[-*•]\s/.test(x) ? { k: 'li', x: x.replace(/^[-*•]\s+/, '') } : { k: 'p', x }));
}

export function ReaderSheet({ reader, school, onClose, toast }: { reader: ReaderState | null; school: Institution | null; onClose: () => void; toast: (message: string) => void }) {
  const { color } = useTokens();
  const styles = useStyles();
  const [saving, setSaving] = useState(false);
  // The reader service's text for a page with none of its own, while this sheet is open.
  const [fetched, setFetched] = useState<{ url: string; title: string; blocks: ReaderBlock[] } | null>(null);
  const [fetching, setFetching] = useState(false);
  const [problem, setProblem] = useState('');
  const [openFor, setOpenFor] = useState<ReaderState | null>(reader);
  if (reader !== openFor) {
    setOpenFor(reader);
    if (!reader || reader.status === 'loading') {
      setSaving(false);
      setFetched(null);
      setProblem('');
    }
  }

  const url = reader?.url ?? '';
  const content =
    reader?.status === 'ready' ? { title: reader.title, blocks: reader.blocks } : fetched && fetched.url === url ? { title: fetched.title, blocks: fetched.blocks } : null;
  const title = content?.title || (reader && reader.status !== 'loading' ? reader.title : '') || hostOf(url);
  const canUseService = reader?.status === 'empty' && !fetched && looksPublic(url, school);

  const readWithService = async () => {
    setFetching(true);
    setProblem('');
    const result = await readLink(url, { allowReader: true });
    setFetching(false);
    if (result.ok && result.kind === 'page' && result.text.trim()) {
      setFetched({ url, title: result.title || title, blocks: blocksOf(result.text) });
    } else setProblem(result.ok ? "There's no text to read on this page." : result.problem);
  };

  const copy = () => {
    if (!content) return;
    Clipboard.setStringAsync(`${content.title}\n\n${plainText(content.blocks)}\n\n${url}`)
      .then(() => {
        haptic.success();
        toast('Text copied.');
      })
      .catch(() => {});
  };

  return (
    <BottomSheet
      visible={!!reader}
      onClose={onClose}
      title={saving ? 'Save to Notebook' : title}
      subtitle={saving ? undefined : `Reading mode · ${hostOf(url)}`}
      snapPoints={[0.92]}
      headerRight={
        saving ? (
          <PressableScale onPress={() => setSaving(false)} accessibilityRole="button" accessibilityLabel="Back" style={styles.back}>
            <Icon name="back" size={18} color={color.textMuted} />
          </PressableScale>
        ) : null
      }
      footer={
        content && !saving ? (
          <View style={styles.footer}>
            <Button label="Copy text" icon="copy" variant="secondary" compact onPress={copy} />
            <Button label="Save to Notebook" icon="notebook" compact onPress={() => setSaving(true)} />
          </View>
        ) : undefined
      }>
      {saving && content ? (
        <SaveToNotebook
          item={{ kind: 'text', title: content.title || title, text: plainText(content.blocks), url }}
          onDone={(note) => {
            onClose();
            toast(note);
          }}
        />
      ) : reader?.status === 'loading' ? (
        <View style={styles.loading}>
          <Skeleton height={20} width="70%" />
          <Skeleton />
          <Skeleton />
          <Skeleton width="85%" />
          <Skeleton />
          <Skeleton width="60%" />
        </View>
      ) : content ? (
        <ScrollView contentContainerStyle={styles.page}>
          {content.blocks.map((block, i) => (
            <Block key={i} block={block} />
          ))}
          {fetched ? (
            <AppText variant="caption" color={color.textMuted}>
              Text from the reader service (r.jina.ai), which read this public page.
            </AppText>
          ) : null}
        </ScrollView>
      ) : (
        <View style={styles.empty}>
          <AppText variant="small" color={color.textMuted}>
            {'There\'s no text to read here. The page may be a form, a picture or a PDF shown by the phone. To keep a PDF, tap the download arrow in ⋮.'}
          </AppText>
          {canUseService ? (
            <>
              <AppText variant="caption" color={color.textMuted}>
                This page looks public. The free reader service (r.jina.ai) can try to read it: it gets the page&apos;s address, never your sign-in.
              </AppText>
              <Button label="Try the reader service" icon="reader" variant="secondary" loading={fetching} onPress={() => void readWithService()} />
            </>
          ) : null}
          {problem ? (
            <AppText variant="small" color={color.danger}>
              {problem}
            </AppText>
          ) : null}
        </View>
      )}
    </BottomSheet>
  );
}

function Block({ block }: { block: ReaderBlock }) {
  const { color } = useTokens();
  const styles = useStyles();
  if (block.k === 'h') {
    return (
      <AppText variant="headline" selectable style={styles.heading}>
        {block.x}
      </AppText>
    );
  }
  if (block.k === 'li') {
    return (
      <View style={styles.item}>
        <AppText variant="body" style={styles.reading}>
          •
        </AppText>
        <AppText variant="body" selectable style={[styles.reading, styles.flex]}>
          {block.x}
        </AppText>
      </View>
    );
  }
  return (
    <AppText variant="body" selectable color={block.k === 'q' ? color.textMuted : undefined} style={[styles.reading, block.k === 'q' && styles.quote]}>
      {block.x}
    </AppText>
  );
}

/* ------------------------------------------------------------------ tabs */

export type BrowserTab = { id: string; url: string; title: string; private: boolean };

export function TabsSheet({
  visible,
  tabs,
  currentId,
  max,
  onClose,
  onPick,
  onCloseTab,
  onNewTab,
  onNewPrivateTab,
}: {
  visible: boolean;
  tabs: BrowserTab[];
  currentId: string;
  max: number;
  onClose: () => void;
  onPick: (id: string) => void;
  onCloseTab: (id: string) => void;
  onNewTab: () => void;
  onNewPrivateTab: () => void;
}) {
  const { color } = useTokens();
  const styles = useStyles();
  const full = tabs.length >= max;
  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={`Tabs (${tabs.length})`}
      subtitle={full ? `${max} tabs is the most. Close one to open another.` : `Up to ${max} tabs`}
      footer={
        <View style={styles.footer}>
          <Button label="New tab" icon="newTab" variant="secondary" compact disabled={full} onPress={onNewTab} />
          <Button label="New private tab" icon="incognito" variant="secondary" compact disabled={full} onPress={onNewPrivateTab} />
        </View>
      }>
      <ScrollView contentContainerStyle={styles.tabs}>
        {tabs.map((tab) => {
          const current = tab.id === currentId;
          return (
            <View key={tab.id} style={[styles.tab, current && styles.current]}>
              <PressableScale
                onPress={() => onPick(tab.id)}
                highlight
                accessibilityRole="button"
                accessibilityLabel={`${tab.private ? 'Private tab: ' : ''}${tab.title || hostOf(tab.url)}${current ? ', open now' : ''}`}
                accessibilityState={{ selected: current }}
                style={styles.tabMain}>
                <IconTile icon={tab.private ? 'incognito' : 'globe'} accent={tab.private ? 'violet' : 'blue'} size={36} />
                <View style={styles.flex}>
                  <AppText variant="bodyStrong" numberOfLines={2}>
                    {tab.title || hostOf(tab.url)}
                  </AppText>
                  <AppText variant="caption" color={color.textMuted} numberOfLines={1}>
                    {tab.private ? `Private · ${hostOf(tab.url)}` : hostOf(tab.url)}
                  </AppText>
                </View>
                {current ? <Icon name="check" size={18} color={color.accent} /> : null}
              </PressableScale>
              {tabs.length > 1 ? <IconButton icon="close" label={`Close the tab ${tab.title || hostOf(tab.url)}`} size={36} variant="ghost" onPress={() => onCloseTab(tab.id)} /> : null}
            </View>
          );
        })}
      </ScrollView>
    </BottomSheet>
  );
}

const useStyles = createStyles((_c, _scheme, { color }) => ({
  flex: { flex: 1, minWidth: 0 },
  back: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center', borderRadius: radius.pill, backgroundColor: color.card },
  footer: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: space.sm },
  loading: { gap: space.md, paddingVertical: space.md },
  page: { gap: space.md, paddingBottom: space.xxl },
  heading: { paddingTop: space.sm },
  reading: { fontSize: t.reading.fontSize, lineHeight: t.reading.lineHeight },
  item: { flexDirection: 'row', gap: space.sm, paddingLeft: space.xs },
  quote: { paddingLeft: space.md },
  empty: { gap: space.md, paddingVertical: space.md },
  tabs: { gap: space.xs, paddingBottom: space.md },
  tab: { flexDirection: 'row', alignItems: 'center', gap: space.xs, borderRadius: radius.card, paddingRight: space.xs },
  current: { backgroundColor: color.card },
  tabMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.sm, borderRadius: radius.card },
}));
