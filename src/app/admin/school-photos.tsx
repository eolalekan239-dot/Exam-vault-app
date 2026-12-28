import { Image } from 'expo-image';
import { useCallback, useEffect, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { Screen, StackHeader } from '@/components/screen';
import { SocialGate } from '@/components/social';
import { AppText } from '@/components/text';
import { EmptyState, TextField } from '@/components/ui';
import { getInstitution } from '@/data/institutions';
import {
  approveCandidate,
  isAppAdmin,
  LICENCE_GROUP_LABEL,
  licenceGroup,
  listCandidates,
  rejectCandidate,
  type Candidate,
  type LicenceGroup,
} from '@/services/schoolPhotoReview';
import { photoSource, SOURCE_LABEL } from '@/services/schoolPhotos';
import { toSocialError } from '@/services/social/client';
import { createStyles, useTokens } from '@/theme';
import { radius, space } from '@/theme/tokens';
import { StatusPill, type Tone } from '@/ui/badges';
import { BottomSheet } from '@/ui/bottom-sheet';
import { Button } from '@/ui/button';
import { Card } from '@/ui/card';
import { SegmentedPills } from '@/ui/segmented-pills';
import { PageSkeleton } from '@/ui/skeleton';
import { StatusBanner } from '@/ui/status-banner';
import { ymd } from '@/utils/calendar';
import { openPortal } from '@/utils/portal';

/** Review school photos: admins only (see the school photos SQL for how to add one). */
export default function ReviewSchoolPhotosScreen() {
  return (
    <Screen header={<StackHeader title="Review school photos" ai={false} />}>
      <SocialGate needProfile={false} intro="Sign in with your admin account to review school photos.">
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
        body="Only admins can approve school photos. An admin is added once in the Supabase SQL Editor, as the school photos SQL file shows."
      />
    );
  }
  return <Review />;
}

type Filter = 'shortlist' | 'waiting' | 'approved' | 'all';

const WAITING = new Set(['candidate', 'needs_permission', 'pending']);
const APPROVED = new Set(['approved', 'approved_with_permission']);
const GROUP_ORDER: LicenceGroup[] = ['free', 'user', 'permission'];
const GROUP_TONE: Record<LicenceGroup, Tone> = { free: 'success', permission: 'warning', user: 'info' };
/** The photo checks' notes: good ones green, poor ones amber. */
const CHECK_TONE: Record<string, Tone> = { bright: 'success', sharp: 'success', 'too dark': 'warning', 'washed out': 'warning', blurry: 'warning', 'flat, low contrast': 'warning' };
const capitalise = (text: string) => (text ? text[0].toUpperCase() + text.slice(1) : text);

function Review() {
  const { color } = useTokens();
  const styles = useStyles();
  const [items, setItems] = useState<Candidate[] | null>(null);
  const [filter, setFilter] = useState<Filter>('shortlist');
  const [query, setQuery] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [asking, setAsking] = useState<Candidate | null>(null);

  const load = useCallback(() => {
    setError(null);
    listCandidates()
      .then(setItems)
      .catch((e) => setError(toSocialError(e).message));
  }, []);
  useEffect(() => {
    const timer = setTimeout(load, 0);
    return () => clearTimeout(timer);
  }, [load]);

  const act = async (candidate: Candidate, what: () => Promise<void>, message: string) => {
    setBusy(candidate.id);
    setError(null);
    setDone(null);
    try {
      await what();
      setDone(message);
      load();
    } catch (e) {
      setError(toSocialError(e).message);
    } finally {
      setBusy(null);
    }
  };

  if (!items && !error) return <PageSkeleton label="Loading photos to review…" />;

  const needle = query.trim().toLowerCase();
  const shown = (items ?? []).filter((c) => {
    // Each school's top 3 (school_media), plus every student suggestion that waits.
    if (filter === 'shortlist' && !c.rank && !(c.source === 'user' && c.status === 'pending')) return false;
    if (filter === 'waiting' && !WAITING.has(c.status)) return false;
    if (filter === 'approved' && !APPROVED.has(c.status)) return false;
    if (!needle) return true;
    const school = getInstitution(c.school_id);
    return [c.school_id, school?.acronym, school?.name].some((v) => v?.toLowerCase().includes(needle));
  });
  // By school, then Free / User / Needs permission, best first.
  const bySchool = new Map<string, Candidate[]>();
  shown.forEach((c) => bySchool.set(c.school_id, [...(bySchool.get(c.school_id) ?? []), c]));

  return (
    <View style={styles.page}>
      <SegmentedPills
        options={[
          { value: 'shortlist', label: 'Top 3' },
          { value: 'waiting', label: 'To review' },
          { value: 'approved', label: 'Approved' },
          { value: 'all', label: 'All' },
        ]}
        value={filter}
        onChange={setFilter}
        stretch
        accessibilityLabel="Show"
      />
      <TextField icon="search" value={query} onChangeText={setQuery} placeholder="Find a school" accessibilityLabel="Find a school" />
      {error ? <StatusBanner tone="danger" label={error} onPress={load} detail="Tap to try again" /> : null}
      {done ? <StatusBanner tone="success" label={done} /> : null}
      {bySchool.size === 0 ? (
        <EmptyState icon="photos" title="Nothing here" body="Run the photo collector, or wait for students to suggest photos of their campus." />
      ) : null}
      {[...bySchool.entries()].map(([schoolId, list]) => {
        const school = getInstitution(schoolId);
        return (
          <View key={schoolId} style={styles.school}>
            <View>
              <AppText variant="headline">{school?.acronym || schoolId}</AppText>
              <AppText variant="small" color={color.textMuted}>
                {school?.name ?? 'School not in the directory'}
              </AppText>
            </View>
            {GROUP_ORDER.map((group) => {
              const inGroup = list
                .filter((c) => licenceGroup(c.source) === group)
                .sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99) || b.score - a.score);
              if (!inGroup.length) return null;
              return (
                <View key={group} style={styles.group}>
                  <StatusPill label={LICENCE_GROUP_LABEL[group]} tone={GROUP_TONE[group]} />
                  {inGroup.map((c) => (
                    <CandidateCard
                      key={c.id}
                      candidate={c}
                      busy={busy === c.id}
                      onApprove={() =>
                        group === 'permission' ? setAsking(c) : void act(c, () => approveCandidate(c), `Approved for ${school?.acronym || schoolId}.`)
                      }
                      onReject={() => void act(c, () => rejectCandidate(c), 'Turned down.')}
                    />
                  ))}
                </View>
              );
            })}
          </View>
        );
      })}
      <PermissionSheet
        candidate={asking}
        onClose={() => setAsking(null)}
        onApprove={(permission) => {
          const c = asking;
          setAsking(null);
          if (c) void act(c, () => approveCandidate(c, permission), 'Approved with permission.');
        }}
      />
    </View>
  );
}

function CandidateCard({ candidate: c, busy, onApprove, onReject }: { candidate: Candidate; busy: boolean; onApprove: () => void; onReject: () => void }) {
  const { color } = useTokens();
  const styles = useStyles();
  const approved = APPROVED.has(c.status);
  const size = c.width && c.height ? `${c.width}×${c.height}` : null;
  const wide = c.width && c.height ? c.width >= c.height : true;
  return (
    <Card style={styles.card} padded={false}>
      <Image source={photoSource(c.thumb_url || c.url)} contentFit="cover" style={styles.thumb} accessibilityLabel={c.title || c.subject || 'Candidate photo'} />
      <View style={styles.cardBody}>
        <View style={styles.pills}>
          {c.rank ? <StatusPill label={`Top 3 · #${c.rank}`} tone="info" dot={false} /> : null}
          {c.subject ? <StatusPill label={c.subject} tone="neutral" dot={false} /> : null}
          {(c.checks?.notes ?? []).map((note) => (
            <StatusPill key={note} label={capitalise(note)} tone={CHECK_TONE[note] ?? 'neutral'} dot={false} />
          ))}
          {approved ? <StatusPill label={c.status === 'approved_with_permission' ? 'Approved with permission' : 'Approved'} tone="success" icon="check" /> : null}
          {!wide ? <StatusPill label="Portrait" tone="warning" dot={false} /> : null}
          {c.width && c.width < 1200 ? <StatusPill label="Under 1200 px" tone="warning" dot={false} /> : null}
        </View>
        {c.title ? (
          <AppText variant="bodyStrong">
            {c.title}
          </AppText>
        ) : null}
        <AppText variant="small" color={color.textMuted}>
          {[c.author, c.licence, SOURCE_LABEL[c.source], size].filter(Boolean).join(' · ')}
        </AppText>
        {c.permission_granted_by ? (
          <AppText variant="small" color={color.textMuted}>
            Permission: {c.permission_granted_by}, {c.permission_date}
          </AppText>
        ) : null}
        <View style={styles.actions}>
          {!approved ? (
            <Button
              label={licenceGroup(c.source) === 'permission' ? 'Approve with permission' : 'Approve'}
              icon="check"
              compact
              loading={busy}
              disabled={busy}
              onPress={onApprove}
            />
          ) : null}
          <Button label="Reject" icon="close" compact variant="ghost" disabled={busy} onPress={onReject} />
          {c.source_link ? <Button label="Source" icon="openExternal" compact variant="ghost" onPress={() => openPortal(c.source_link!, 'Photo source')} /> : null}
        </View>
      </View>
    </Card>
  );
}

/** A school's own photo needs who gave permission and the date before it can be approved. */
function PermissionSheet({
  candidate,
  onClose,
  onApprove,
}: {
  candidate: Candidate | null;
  onClose: () => void;
  onApprove: (permission: { grantedBy: string; date: string; note?: string }) => void;
}) {
  const { color } = useTokens();
  const styles = useStyles();
  const [grantedBy, setGrantedBy] = useState('');
  const [date, setDate] = useState(ymd(new Date()));
  const [note, setNote] = useState('');
  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(date.trim());
  const ready = grantedBy.trim().length > 1 && validDate;
  return (
    <BottomSheet
      visible={!!candidate}
      onClose={onClose}
      title="Approve with permission"
      subtitle={candidate ? getInstitution(candidate.school_id)?.name : undefined}
      footer={<Button label="Approve" icon="check" disabled={!ready} onPress={() => onApprove({ grantedBy: grantedBy.trim(), date: date.trim(), note: note.trim() || undefined })} />}>
      {/* Scrolls when the keyboard leaves the sheet less room than its fields need. */}
      <ScrollView contentContainerStyle={styles.permission} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <AppText variant="small" color={color.textMuted}>
          Photos from a school&apos;s website are copyrighted. Approve one only once the school has said yes, and note who said it and when.
        </AppText>
        <View style={styles.form}>
          <TextField value={grantedBy} onChangeText={setGrantedBy} placeholder="Who gave permission (name and role)" accessibilityLabel="Who gave permission" />
          <TextField value={date} onChangeText={setDate} placeholder="Date, as 2026-12-14" accessibilityLabel="Date permission was given" autoCapitalize="none" />
          <TextField value={note} onChangeText={setNote} placeholder="Reference, like their email's subject (optional)" accessibilityLabel="Reference" />
        </View>
      </ScrollView>
    </BottomSheet>
  );
}

const useStyles = createStyles((_c, _scheme, { color }) => ({
  page: { gap: space.lg },
  school: { gap: space.md },
  group: { gap: space.sm, alignItems: 'flex-start' },
  card: { alignSelf: 'stretch', overflow: 'hidden' },
  thumb: { width: '100%', aspectRatio: 16 / 9, backgroundColor: color.cardHigh, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: color.border },
  cardBody: { gap: space.xs, padding: space.md },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: space.xs },
  // The sheet's own spacing, kept inside the scrolling part.
  permission: { gap: space.md },
  form: { gap: space.sm, marginTop: space.sm, borderRadius: radius.card },
}));
