import { useMemo, useState } from 'react';
import { View } from 'react-native';

import { openAssistant } from '@/components/ai';
import { GuideRow, StillNeedHelp } from '@/components/help';
import { Icon } from '@/components/icon';
import { Reveal } from '@/components/motion';
import { Screen, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { EmptyState, IconButton, SectionHeader, TextField } from '@/components/ui';
import { HELP_CATEGORIES, HELP_ROLES, type HelpCategory, type HelpRole } from '@/data/helpCenterRegistry';
import { useIsAppAdmin } from '@/hooks/use-app-admin';
import { createStyles, useTokens } from '@/theme';
import { moduleAccent, space } from '@/theme/tokens';
import { ChipBar, type ChipBarItem } from '@/ui/chip';
import { PressableScale } from '@/ui/pressable-scale';
import { searchHelp } from '@/utils/helpSearch';
import { openPortal } from '@/utils/portal';
import { SHOW_PARTNER_WEBSITE, Website } from '@/utils/website';

const ACCENT = moduleAccent.help;

const ROLE_ITEMS: ChipBarItem<HelpRole | 'all'>[] = [{ value: 'all', label: 'All' }, ...HELP_ROLES];
const categoryItems = (admin: boolean): ChipBarItem<HelpCategory | 'all'>[] => [
  { value: 'all', label: 'Every topic' },
  ...HELP_CATEGORIES.filter((c) => admin || c.value !== 'admin').map((c) => ({ value: c.value, label: c.label })),
];

/**
 * The School Vault Help Center: a guide for every feature, found by search or by who it's for and
 * its topic. The guides come from data/helpCenterRegistry.ts, which SchoolVault AI reads too.
 */
export default function HelpCenterScreen() {
  const { color } = useTokens();
  const styles = useStyles();
  const [query, setQuery] = useState('');
  const [role, setRole] = useState<HelpRole | 'all'>('all');
  const [category, setCategory] = useState<HelpCategory | 'all'>('all');
  // The admin guides, and their topic, show only to a signed-in admin account.
  const admin = useIsAppAdmin();

  const searching = query.trim().length > 0;
  const hits = useMemo(() => searchHelp(query, { role, category, admin }), [query, role, category, admin]);
  // With no search, the guides by topic in the registry's order; a search lists the best first.
  const groups = useMemo(
    () => (searching ? [] : HELP_CATEGORIES.map((c) => ({ ...c, articles: hits.filter((h) => h.article.category === c.value).map((h) => h.article) })).filter((g) => g.articles.length)),
    [hits, searching],
  );

  return (
    <Screen header={<StackHeader title="Help Center" subtitle="School Vault guides" />}>
      <Reveal>
        <TextField
          icon="search"
          value={query}
          onChangeText={setQuery}
          placeholder="Search features, how-tos, access codes, roles..."
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
          accessibilityLabel="Search the Help Center"
          right={query ? <IconButton icon="close" label="Clear the search" onPress={() => setQuery('')} size={32} /> : undefined}
        />
      </Reveal>
      <Reveal index={1} style={styles.filters}>
        <ChipBar items={ROLE_ITEMS} value={role} onChange={setRole} accent={ACCENT} inset={0} accessibilityLabel="Who the guide is for" />
        <ChipBar items={categoryItems(admin)} value={category} onChange={setCategory} accent={ACCENT} inset={0} accessibilityLabel="Topic" />
      </Reveal>

      {searching ? (
        <View style={styles.group}>
          <AppText variant="caption" color={color.textMuted}>
            {hits.length ? `${hits.length} ${hits.length === 1 ? 'guide' : 'guides'} for "${query.trim()}"` : ''}
          </AppText>
          {hits.map((h, i) => (
            <Reveal key={h.article.id} index={Math.min(i, 8)}>
              <GuideRow article={h.article} showRole />
            </Reveal>
          ))}
        </View>
      ) : (
        groups.map((g, gi) => (
          <Reveal key={g.value} index={2 + Math.min(gi, 6)} style={styles.group}>
            <SectionHeader title={g.label} />
            <AppText variant="caption" color={color.textMuted}>
              {g.blurb}
            </AppText>
            {g.articles.map((article) => (
              <GuideRow key={article.id} article={article} showRole={role === 'all'} />
            ))}
          </Reveal>
        ))
      )}

      {!hits.length ? (
        <EmptyState
          icon="search"
          title="No guide matches that yet"
          body={
            role !== 'all' || category !== 'all'
              ? 'Try other words, or show every audience and topic.'
              : 'Try other words, or ask SchoolVault AI: it can find the answer and open the screen for you.'
          }
          action="Ask SchoolVault AI"
          onAction={() => openAssistant({ screen: 'Help Center', ...(query.trim() ? { prompt: query.trim() } : null) })}
        />
      ) : null}

      <StillNeedHelp question={searching && !hits.length ? query : undefined} />

      {/* The ExamVault website is a separate partner site: its help is kept apart and small, and store builds leave it out. */}
      {SHOW_PARTNER_WEBSITE ? (
        <PressableScale
          scaleTo={0.98}
          onPress={() => openPortal(Website.help, 'ExamVault website help')}
          accessibilityLabel="External Partner Help: the ExamVault website. Opens the website."
          style={styles.partner}>
          <Icon name="openExternal" size={14} color={color.textMuted} />
          <View style={styles.flex}>
            <AppText variant="label" color={color.textMuted}>
              External Partner Help (ExamVault Website)
            </AppText>
            <AppText variant="caption" color={color.textFaint}>
              Only for the ExamVault website&apos;s own papers, plans and website codes.
            </AppText>
          </View>
        </PressableScale>
      ) : null}
    </Screen>
  );
}

const useStyles = createStyles(() => ({
  flex: { flex: 1 },
  filters: { gap: space.sm },
  group: { gap: space.sm },
  partner: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: space.sm },
}));
