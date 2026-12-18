import { router, useLocalSearchParams } from 'expo-router';
import { View } from 'react-native';

import { openAssistant } from '@/components/ai';
import { CATEGORY_ICON, GuideRow, ROLE_ACCENT, StillNeedHelp } from '@/components/help';
import { Icon } from '@/components/icon';
import { Reveal } from '@/components/motion';
import { openProfilePanel } from '@/components/profile-panel';
import { Screen, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { EmptyState, IconBadge, SectionHeader } from '@/components/ui';
import { categoryLabel, getHelpArticle, roleLabel, type HelpArticle } from '@/data/helpCenterRegistry';
import { createStyles, useTokens } from '@/theme';
import { alpha, radius, space } from '@/theme/tokens';
import { StatusPill } from '@/ui/badges';
import { Button } from '@/ui/button';
import { Card } from '@/ui/card';

/**
 * One Help Center guide: what it's for, the steps with the button names the student sees, tips,
 * a button to the screen itself and "Ask AI to walk me through this".
 */
export default function HelpArticleScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const article = getHelpArticle(id);
  if (!article) {
    return (
      <Screen header={<StackHeader title="Help Center" />}>
        <EmptyState
          icon="info"
          title="This guide isn't here"
          body="It may have moved in this version of School Vault. Search the Help Center instead."
          action="Open the Help Center"
          onAction={() => router.replace('/help')}
        />
      </Screen>
    );
  }
  return <Guide key={article.id} article={article} />;
}

function Guide({ article }: { article: HelpArticle }) {
  const { accents, color } = useTokens();
  const styles = useStyles();
  const accent = ROLE_ACCENT[article.role];
  const hue = accents[accent];
  const related = (article.related ?? []).flatMap((rid) => getHelpArticle(rid) ?? []);
  const route = article.relatedScreenRoute;
  const open = article.opensProfilePanel ? () => openProfilePanel() : route ? () => router.push(route) : null;

  return (
    <Screen header={<StackHeader title="Help Center" subtitle={categoryLabel(article.category)} ai={{ kind: 'help', id: article.id }} />}>
      <Reveal style={styles.head}>
        <View style={styles.kicker}>
          <IconBadge name={CATEGORY_ICON[article.category]} accent={accent} size={44} />
          <View style={styles.pills}>
            <StatusPill label={roleLabel(article.role)} accent={accent} />
            <StatusPill label={categoryLabel(article.category)} />
          </View>
        </View>
        <AppText variant="title" accessibilityRole="header">
          {article.title}
        </AppText>
        <AppText variant="body" color={color.textMuted}>
          {article.summary}
        </AppText>
      </Reveal>

      <Reveal index={1}>
        <Card>
          <View style={styles.steps}>
            <AppText variant="eyebrow" color={hue.fg}>
              Step by step
            </AppText>
            {article.steps.map((step, i) => (
              <View key={step} style={styles.step} accessible accessibilityLabel={`Step ${i + 1}. ${step}`}>
                <View style={[styles.number, { backgroundColor: alpha(hue.solid, 0.16) }]}>
                  <AppText variant="label" color={hue.fg}>
                    {i + 1}
                  </AppText>
                </View>
                <AppText variant="body" style={styles.flex}>
                  {step}
                </AppText>
              </View>
            ))}
          </View>
        </Card>
      </Reveal>

      {article.notes?.length ? (
        <Reveal index={2} style={[styles.notes, { backgroundColor: alpha(hue.solid, 0.1) }]}>
          <View style={styles.notesHead}>
            <Icon name="lightbulb" size={16} color={hue.fg} />
            <AppText variant="smallStrong">Good to know</AppText>
          </View>
          {article.notes.map((note) => (
            <View key={note} style={styles.note}>
              <View style={[styles.dot, { backgroundColor: hue.fg }]} />
              <AppText variant="small" style={styles.flex}>
                {note}
              </AppText>
            </View>
          ))}
        </Reveal>
      ) : null}

      <Reveal index={3} style={styles.actions}>
        {open ? <Button label={article.relatedScreenLabel ?? 'Open it'} iconRight="arrowRight" onPress={open} /> : null}
        <Button
          label="Ask AI to walk me through this"
          icon="sparkles"
          variant={open ? 'secondary' : 'primary'}
          onPress={() => openAssistant({ screen: 'A Help Center guide', focus: { kind: 'help', id: article.id }, prompt: 'Walk me through this step by step.' })}
        />
      </Reveal>

      {related.length ? (
        <Reveal index={4} style={styles.group}>
          <SectionHeader title="Related guides" />
          {related.map((r) => (
            <GuideRow key={r.id} article={r} />
          ))}
        </Reveal>
      ) : null}

      <StillNeedHelp />
    </Screen>
  );
}

const useStyles = createStyles(() => ({
  flex: { flex: 1 },
  head: { gap: space.sm },
  kicker: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs, flex: 1 },
  steps: { gap: space.md },
  step: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  number: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  notes: { gap: space.sm, padding: space.md, borderRadius: radius.card },
  notesHead: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  note: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  dot: { width: 5, height: 5, borderRadius: 3, marginTop: 7 },
  actions: { gap: space.sm },
  group: { gap: space.sm },
}));
