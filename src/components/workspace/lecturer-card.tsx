import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { Icon } from '@/components/icon';
import { Reveal } from '@/components/motion';
import { AppText } from '@/components/text';
import { toSocialError } from '@/services/social/client';
import { loadLecturerCard, type LecturerCard } from '@/services/lecturerCards';
import { createStyles, useTokens } from '@/theme';
import { moduleAccent, space } from '@/theme/tokens';
import { StatusPill } from '@/ui/badges';
import { Button } from '@/ui/button';
import { Card } from '@/ui/card';
import { MetaRow } from '@/ui/meta-row';
import { SkeletonCard } from '@/ui/skeleton';
import { openPortal } from '@/utils/portal';

const ACCENT = moduleAccent.faculty;

/** True when the card says nothing worth showing yet. */
export function cardIsEmpty(card: Partial<LecturerCard> | null | undefined): boolean {
  if (!card) return true;
  return ![card.title, card.department, card.office, card.office_hours, card.research_interests, card.scholar_url, card.orcid, card.website_url].some(
    (value) => typeof value === 'string' && value.trim(),
  );
}

/**
 * A lecturer's card as students see it: rank and department, office and office hours, research
 * interests, and links to Google Scholar, ORCID and a personal page. Links open in the in-app
 * browser.
 */
export function LecturerCardView({ card, footer }: { card: Partial<LecturerCard>; footer?: string }) {
  const { accents, color } = useTokens();
  const styles = useStyles();
  const fg = accents[ACCENT].fg;
  const role = [card.title, card.department].filter((v) => v && v.trim()).join(' · ');
  const interests = card.research_interests?.trim();
  const opens = <Icon name="openExternal" size={16} color={color.textFaint} />;
  return (
    <Card variant="hero" accent={ACCENT} style={styles.card}>
      <View style={styles.head}>
        <StatusPill label="Lecturer card" accent={ACCENT} icon="verified" />
        {footer ? (
          <AppText variant="caption" color={color.textMuted} numberOfLines={1} style={styles.footer}>
            {footer}
          </AppText>
        ) : null}
      </View>
      {role ? <AppText variant="bodyStrong">{role}</AppText> : null}
      <View>
        {card.office?.trim() ? <MetaRow icon="building" title={card.office.trim()} subtitle="Office" /> : null}
        {card.office_hours?.trim() ? <MetaRow icon="clock" title={card.office_hours.trim()} subtitle="Office hours" /> : null}
      </View>
      {interests ? (
        <View style={styles.interests}>
          <AppText variant="label" color={fg}>
            Research interests
          </AppText>
          <AppText variant="body">{interests}</AppText>
        </View>
      ) : null}
      {card.scholar_url || card.orcid || card.website_url ? (
        <View>
          {card.scholar_url ? (
            <MetaRow
              icon="search"
              iconColor={fg}
              title="Google Scholar"
              subtitle="Publications and citations"
              trailing={opens}
              onPress={() => openPortal(card.scholar_url as string, 'Google Scholar')}
            />
          ) : null}
          {card.orcid ? (
            <MetaRow
              icon="verified"
              iconColor={fg}
              title="ORCID"
              subtitle={card.orcid}
              trailing={opens}
              onPress={() => openPortal(`https://orcid.org/${card.orcid}`, 'ORCID')}
            />
          ) : null}
          {card.website_url ? (
            <MetaRow
              icon="globe"
              iconColor={fg}
              title="Website"
              subtitle={card.website_url.replace(/^https?:\/\//i, '').replace(/\/$/, '')}
              trailing={opens}
              onPress={() => openPortal(card.website_url as string, 'Website')}
            />
          ) : null}
        </View>
      ) : null}
    </Card>
  );
}

/**
 * The card on a lecturer's campus profile. Loads it from the server (or the copy saved on the
 * phone when offline). Shows nothing to others when there's no card; offers to make one on your
 * own profile.
 */
export function LecturerCardSection({ userId, mine, index = 4 }: { userId: string; mine: boolean; index?: number }) {
  const { color } = useTokens();
  const styles = useStyles();
  const [state, setState] = useState<{ status: 'loading' } | { status: 'ready'; card: LecturerCard | null; offline: boolean } | { status: 'failed'; message: string }>({
    status: 'loading',
  });
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let live = true;
    loadLecturerCard(userId)
      .then((result) => {
        if (live) setState({ status: 'ready', ...result });
      })
      .catch((e: unknown) => {
        if (live) setState({ status: 'failed', message: toSocialError(e).message });
      });
    return () => {
      live = false;
    };
  }, [userId, reload]);

  if (state.status === 'loading') {
    return (
      <View style={styles.section} accessibilityLabel="Loading the lecturer card" accessible>
        <SkeletonCard lines={3} />
      </View>
    );
  }
  if (state.status === 'failed') {
    // Others just don't see a card; the owner gets the reason and a retry.
    if (!mine) return null;
    return (
      <Reveal index={index} style={styles.section}>
        <AppText variant="headline">Lecturer card</AppText>
        <AppText variant="small" color={color.textMuted}>
          {state.message}
        </AppText>
        <Button label="Try again" icon="refresh" variant="ghost" compact onPress={() => setReload((n) => n + 1)} />
      </Reveal>
    );
  }
  const { card, offline } = state;
  if (cardIsEmpty(card)) {
    if (!mine) return null;
    return (
      <Reveal index={index} style={styles.section}>
        <AppText variant="headline">Lecturer card</AppText>
        <AppText variant="small" color={color.textMuted}>
          Show students your office, office hours, research interests, Google Scholar and ORCID here.
        </AppText>
        <View style={styles.actions}>
          <Button label="Make my lecturer card" icon="edit" compact onPress={() => router.push('/faculty/card')} />
        </View>
      </Reveal>
    );
  }
  const updated = card?.updated_at ? new Date(card.updated_at) : null;
  const footer = offline
    ? 'Saved copy · offline'
    : updated && !Number.isNaN(updated.getTime())
      ? `Updated ${updated.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}`
      : undefined;
  return (
    <Reveal index={index} style={styles.section}>
      <AppText variant="headline">Lecturer card</AppText>
      <LecturerCardView card={card as LecturerCard} footer={footer} />
      {mine ? (
        <View style={styles.actions}>
          <Button label="Edit my card" icon="edit" variant="secondary" compact onPress={() => router.push('/faculty/card')} />
        </View>
      ) : null}
    </Reveal>
  );
}

const useStyles = createStyles(() => ({
  section: { gap: space.sm },
  card: { gap: space.md },
  head: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  footer: { flex: 1, textAlign: 'right' },
  interests: { gap: space.xs },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
}));
