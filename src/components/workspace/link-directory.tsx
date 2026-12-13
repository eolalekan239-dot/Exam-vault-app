import { useState } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import type { IconName } from '@/components/icon';
import { expandLayout, Reveal } from '@/components/motion';
import { AppText } from '@/components/text';
import { EmptyState, IconBadge } from '@/components/ui';
import { useSaveNote } from '@/hooks/use-save-note';
import { createStyles, useMotion, useTokens } from '@/theme';
import { space, type AccentName } from '@/theme/tokens';
import { StatusPill } from '@/ui/badges';
import { Button } from '@/ui/button';
import { Card } from '@/ui/card';
import { ChipBar } from '@/ui/chip';
import { SearchBar } from '@/ui/search-bar';
import { openPortal } from '@/utils/portal';

export type DirectoryEntry = {
  id: string;
  name: string;
  /** Who runs it. */
  by?: string;
  /** The filter it belongs to. */
  kind: string;
  detail: string;
  /** Who can apply, in a few words. */
  who?: string;
  /** When it usually opens, as the funder says it. */
  when?: string;
  url: string;
  icon?: IconName;
};

/**
 * Official links in one place, filtered by kind and searched by name: scholarships, fellowships,
 * research internships, grant portals. Each opens in the in-app browser; "Add to my list" keeps it
 * in a note so the student can track what they mean to apply for.
 */
export function LinkDirectory({
  entries,
  kinds,
  accent,
  listTitle,
  placeholder = 'Search by name or funder',
}: {
  entries: DirectoryEntry[];
  kinds: { value: string; label: string }[];
  accent: AccentName;
  /** The note entries are added to. */
  listTitle: string;
  placeholder?: string;
}) {
  const { color } = useTokens();
  const styles = useStyles();
  const motion = useMotion();
  const notes = useSaveNote();
  const [kind, setKind] = useState('all');
  const [query, setQuery] = useState('');
  const [added, setAdded] = useState<string[]>([]);

  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = entries.filter(
    (e) => (kind === 'all' || e.kind === kind) && words.every((w) => `${e.name} ${e.by ?? ''} ${e.detail} ${e.who ?? ''}`.toLowerCase().includes(w)),
  );
  const items = [{ value: 'all', label: 'All', count: entries.length }, ...kinds.map((k) => ({ ...k, count: entries.filter((e) => e.kind === k.value).length }))];

  return (
    <>
      <SearchBar value={query} onChangeText={setQuery} placeholder={placeholder} />
      <ChipBar items={items} value={kind} onChange={setKind} accent={accent} inset={0} accessibilityLabel="Show" />
      <Animated.View layout={expandLayout(motion)} style={styles.list}>
        {shown.length ? (
          shown.map((entry, i) => (
            <Reveal key={entry.id} index={Math.min(i, 6)}>
              <Card style={styles.card}>
                <View style={styles.head}>
                  <IconBadge name={entry.icon ?? 'link'} accent={accent} />
                  <View style={styles.flex}>
                    <AppText variant="bodyStrong">{entry.name}</AppText>
                    {entry.by ? (
                      <AppText variant="caption" color={color.textMuted}>
                        {entry.by}
                      </AppText>
                    ) : null}
                  </View>
                </View>
                <AppText variant="small">{entry.detail}</AppText>
                <View style={styles.pills}>
                  {entry.who ? <StatusPill label={entry.who} icon="person" accent={accent} /> : null}
                  {entry.when ? <StatusPill label={entry.when} icon="calendar" /> : null}
                </View>
                <View style={styles.actions}>
                  <Button label="Official site" icon="openExternal" compact onPress={() => openPortal(entry.url, entry.name)} />
                  <Button
                    label={added.includes(entry.id) ? 'Added to my list' : 'Add to my list'}
                    icon={added.includes(entry.id) ? 'check' : 'plus'}
                    variant="secondary"
                    compact
                    disabled={added.includes(entry.id)}
                    onPress={() => {
                      notes.append(listTitle, `[ ] ${entry.name}${entry.by ? ` (${entry.by})` : ''}\n${entry.url}`);
                      setAdded((list) => [...list, entry.id]);
                    }}
                  />
                </View>
              </Card>
            </Reveal>
          ))
        ) : (
          <EmptyState icon="search" title="Nothing matches" body="Try another word, or show everything." action="Show everything" onAction={() => {
            setQuery('');
            setKind('all');
          }} />
        )}
      </Animated.View>
      <AppText variant="caption" color={color.textFaint}>
        Deadlines and rules change every year. Always read the call on the official site before you apply, and never pay an agent to apply for a scholarship.
      </AppText>
    </>
  );
}

const useStyles = createStyles(() => ({
  flex: { flex: 1 },
  list: { gap: space.md },
  card: { gap: space.sm },
  head: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: space.xs },
}));
