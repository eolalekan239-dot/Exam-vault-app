import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';

import { Screen, StackHeader } from '@/components/screen';
import { SocialGate, whenAgo } from '@/components/social';
import { AppText } from '@/components/text';
import { EmptyState, TextField } from '@/components/ui';
import { getInstitution } from '@/data/institutions';
import { isAppAdmin } from '@/services/schoolPhotoReview';
import { toSocialError } from '@/services/social/client';
import { fetchLinkReviewQueue, reviewLink } from '@/services/social/directory';
import { LINK_CATEGORIES, REPORT_REASONS, type LinkReviewItem, type ReportReason } from '@/services/social/types';
import { linkHost } from '@/services/social/validate';
import { createStyles, useTokens } from '@/theme';
import { radius, space } from '@/theme/tokens';
import { StatusPill, type Tone } from '@/ui/badges';
import { Button } from '@/ui/button';
import { Card } from '@/ui/card';
import { PageSkeleton } from '@/ui/skeleton';
import { StatusBanner } from '@/ui/status-banner';
import { confirmAction } from '@/utils/confirm';
import { openPortal } from '@/utils/portal';

/**
 * Links in the directory that need an admin: ones hidden after 3 reports, ones reported that
 * still show, and any that break the link rules (payment, checkout or shortened links). Keep
 * shows a link again and clears its reports; Remove deletes it. Either way the student who
 * shared it gets a notification, so no link waits hidden with nobody to decide.
 */
export default function ReviewLinksScreen() {
  return (
    <Screen header={<StackHeader title="Review links" ai={false} />}>
      <SocialGate needProfile={false} intro="Sign in with your admin account to review links.">
        <AdminOnly />
      </SocialGate>
    </Screen>
  );
}

function AdminOnly() {
  const [admin, setAdmin] = useState<boolean | null>(null);
  useEffect(() => {
    let alive = true;
    isAppAdmin()
      .then((yes) => alive && setAdmin(yes))
      .catch(() => alive && setAdmin(false));
    return () => {
      alive = false;
    };
  }, []);
  if (admin === null) return <PageSkeleton label="Checking your account…" />;
  if (!admin) {
    return (
      <EmptyState
        icon="lock"
        title="For School Vault admins"
        body="Only admins can review reported links. An admin is added once in the Supabase SQL Editor."
      />
    );
  }
  return <Review />;
}

/** Shown to the admin when the live database doesn't have the link review yet. */
const NEEDS_DEPLOY = 'Link review needs the latest database update. On GitHub, run Actions → Supabase deploy, then come back.';

const errorText = (e: unknown) => {
  const err = toSocialError(e);
  return err.kind === 'not_ready' ? NEEDS_DEPLOY : err.message;
};

/** Why a rule-breaking link can only be removed. */
const RULE_WHY: Record<NonNullable<LinkReviewItem['rule']>, string> = {
  checkout: 'Its address, title or description has a payment or checkout link. These can’t go in Links, so it can only be removed.',
  shortener: 'Its address, title or description has a shortened link that hides where it goes, so it can only be removed.',
  invalid: 'A web address in it can’t be checked, so it can only be removed.',
};

/** Where a link stands, for the pill on its card. */
function stateOf(item: LinkReviewItem): { label: string; tone: Tone } {
  if (item.rule) return { label: 'Breaks the link rules', tone: 'danger' };
  if (item.hidden) return { label: 'Hidden after reports', tone: 'warning' };
  return { label: `Reported ${item.report_count}× · still showing`, tone: 'info' };
}

/** "Spam ×2 · Scam or fraud ×1", most-given reason first. */
function reasonsLine(reasons: LinkReviewItem['reasons']) {
  return (Object.entries(reasons) as [ReportReason, number][])
    .filter(([, n]) => n > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([reason, n]) => `${REPORT_REASONS.find((r) => r.value === reason)?.label ?? reason} ×${n}`)
    .join(' · ');
}

function Review() {
  const { color } = useTokens();
  const styles = useStyles();
  const [items, setItems] = useState<LinkReviewItem[] | null>(null);
  const [query, setQuery] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(() => {
    setError(null);
    fetchLinkReviewQueue()
      .then(setItems)
      .catch((e: unknown) => setError(errorText(e)));
  }, []);
  useEffect(() => {
    const timer = setTimeout(load, 0);
    return () => clearTimeout(timer);
  }, [load]);

  const act = async (item: LinkReviewItem, action: 'keep' | 'remove') => {
    if (action === 'remove') {
      const who = item.shared_by ? `@${item.shared_by.username}` : 'The student who shared it';
      const ok = await confirmAction('Remove this link?', `“${item.title}” is deleted for everyone. ${who} gets a notification.`, 'Remove');
      if (!ok) return;
    }
    setBusy(item.id);
    setError(null);
    setDone(null);
    try {
      await reviewLink(item.id, action);
      setDone(
        action === 'remove'
          ? 'Removed. The student who shared it was told.'
          : item.hidden
            ? 'Kept: it shows again, its reports are cleared, and the student who shared it was told.'
            : 'Kept: its reports are cleared.',
      );
      load();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  };

  if (!items && !error) return <PageSkeleton label="Loading reported links…" />;

  const needle = query.trim().toLowerCase();
  const shown = (items ?? []).filter((item) => {
    if (!needle) return true;
    const school = item.school_id ? getInstitution(item.school_id) : null;
    return [item.title, linkHost(item.url), item.course_code, school?.acronym, school?.name, item.shared_by?.username, item.shared_by?.display_name].some((v) =>
      v?.toLowerCase().includes(needle),
    );
  });

  return (
    <View style={styles.page}>
      <AppText variant="small" color={color.textMuted}>
        Links students reported, and any that break the link rules. A link 3 students report is hidden until you keep it or remove it. The student who shared it gets a
        notification either way.
      </AppText>
      <TextField icon="search" value={query} onChangeText={setQuery} placeholder="Find a link, school or student" accessibilityLabel="Find a link, school or student" />
      {error ? <StatusBanner tone="danger" label={error} onPress={load} detail="Tap to try again" /> : null}
      {done ? <StatusBanner tone="success" label={done} /> : null}
      {items && !shown.length ? (
        <EmptyState
          icon="checkCircle"
          title={needle ? 'No link matches that' : 'Nothing to review'}
          body={needle ? 'Try another word.' : 'No link is hidden or reported right now. Reports and rule-breaking links show up here.'}
        />
      ) : null}
      {shown.map((item) => (
        <LinkCard key={item.id} item={item} busy={busy === item.id} onKeep={() => void act(item, 'keep')} onRemove={() => void act(item, 'remove')} />
      ))}
    </View>
  );
}

function LinkCard({ item, busy, onKeep, onRemove }: { item: LinkReviewItem; busy: boolean; onKeep: () => void; onRemove: () => void }) {
  const { color } = useTokens();
  const styles = useStyles();
  const state = stateOf(item);
  const category = LINK_CATEGORIES.find((c) => c.value === item.category)?.label ?? 'Link';
  const school = item.school_id ? (getInstitution(item.school_id)?.acronym ?? 'One school') : 'All schools';
  const reasons = reasonsLine(item.reasons);
  const by = item.shared_by ? `Shared by @${item.shared_by.username}` : 'Shared by a deleted account';
  return (
    <Card style={styles.card}>
      <View style={styles.pills}>
        <StatusPill label={state.label} tone={state.tone} dot={false} />
        <StatusPill label={category} tone="neutral" dot={false} />
        <StatusPill label={school} tone="neutral" dot={false} />
      </View>
      <AppText variant="bodyStrong" numberOfLines={2}>
        {item.title}
      </AppText>
      <AppText variant="small" color={color.textMuted} numberOfLines={2}>
        {linkHost(item.url)} · {item.url}
      </AppText>
      <AppText variant="caption" color={color.textFaint}>
        {by} · {whenAgo(item.created_at)}
        {item.course_code ? ` · ${item.course_code}` : ''}
      </AppText>
      {item.rule ? (
        <AppText variant="small" color={color.danger}>
          {RULE_WHY[item.rule]}
        </AppText>
      ) : null}
      {reasons || item.notes.length ? (
        <View style={styles.notes}>
          <AppText variant="caption" color={color.textMuted}>
            {reasons ? `Reports: ${reasons}` : 'What students said'}
          </AppText>
          {item.notes.slice(0, 5).map((note, i) => (
            <AppText key={`${i}-${note}`} variant="small">
              “{note}”
            </AppText>
          ))}
        </View>
      ) : null}
      <View style={styles.actions}>
        <Button
          label="Keep it"
          icon="check"
          compact
          tight
          loading={busy}
          disabled={busy || !!item.rule}
          accessibilityHint={item.rule ? 'Not available: this link breaks a link rule.' : undefined}
          onPress={onKeep}
        />
        <Button label="Remove" icon="trash" compact tight variant="ghost" disabled={busy} onPress={onRemove} />
        <Button label="Open link" icon="openExternal" compact tight variant="ghost" onPress={() => openPortal(item.url, item.title)} />
      </View>
    </Card>
  );
}

const useStyles = createStyles((_c, _scheme, { color }) => ({
  page: { gap: space.md },
  card: { gap: space.sm },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  notes: { gap: space.xxs, padding: space.md, borderRadius: radius.input, backgroundColor: color.fill },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
}));
