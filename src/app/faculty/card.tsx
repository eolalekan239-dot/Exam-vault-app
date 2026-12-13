import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { Reveal } from '@/components/motion';
import { Screen, StackHeader } from '@/components/screen';
import { ErrorNote, OfflineNote, SocialGate } from '@/components/social';
import { AppText } from '@/components/text';
import { SectionHeader, TextField } from '@/components/ui';
import { cardIsEmpty, LecturerCardView } from '@/components/workspace/lecturer-card';
import { cleanOrcid, cleanScholar, loadLecturerCard, removeLecturerCard, saveLecturerCard, type LecturerCard } from '@/services/lecturerCards';
import { LECTURER_RANKS } from '@/services/roles';
import { toSocialError } from '@/services/social/client';
import { useStore } from '@/store/app-store';
import { useSocial } from '@/store/social-store';
import { createStyles, useTokens } from '@/theme';
import { moduleAccent, space } from '@/theme/tokens';
import { Button } from '@/ui/button';
import { Card } from '@/ui/card';
import { Chip, ChipWrap } from '@/ui/chip';
import { SkeletonCard } from '@/ui/skeleton';
import { StatusBanner } from '@/ui/status-banner';
import { confirmAction } from '@/utils/confirm';
import { haptic } from '@/utils/haptics';
import { parseLink } from '@/utils/portal';

const ACCENT = moduleAccent.faculty;

/** The server's limits, so a save is never refused for length. */
const MAX = { title: 60, department: 120, office: 160, hours: 300, interests: 600 } as const;

type Form = {
  title: string;
  department: string;
  office: string;
  hours: string;
  interests: string;
  scholar: string;
  orcid: string;
  website: string;
};

const EMPTY: Form = { title: '', department: '', office: '', hours: '', interests: '', scholar: '', orcid: '', website: '' };

const SCHOOL_ID = /^[a-z0-9][a-z0-9-]{1,120}$/;

function formOf(card: LecturerCard): Form {
  return {
    title: card.title ?? '',
    department: card.department ?? '',
    office: card.office ?? '',
    hours: card.office_hours ?? '',
    interests: card.research_interests ?? '',
    scholar: card.scholar_url ?? '',
    orcid: card.orcid ?? '',
    website: card.website_url ?? '',
  };
}

const orNull = (text: string) => text.trim() || null;

/**
 * The lecturer's campus-visible card: rank, department, office, office hours, research interests,
 * Google Scholar, ORCID and a personal page. Students see it on the lecturer's campus profile.
 */
export default function LecturerCardScreen() {
  return (
    <Screen header={<StackHeader title="Lecturer card" subtitle="What students see on your profile" />}>
      <SocialGate intro="Sign in to put a lecturer card on your campus profile, with your office hours, research interests, Google Scholar and ORCID.">
        <CardEditor />
      </SocialGate>
    </Screen>
  );
}

function CardEditor() {
  const { color } = useTokens();
  const styles = useStyles();
  const social = useSocial();
  const { data } = useStore();
  const userId = social.userId as string;
  const role = social.profile?.role;
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [offline, setOffline] = useState(false);
  const [hasCard, setHasCard] = useState(false);
  const [form, setForm] = useState<Form>(EMPTY);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let live = true;
    loadLecturerCard(userId)
      .then(({ card, offline: away }) => {
        if (!live) return;
        setOffline(away);
        setHasCard(Boolean(card));
        if (card) setForm(formOf(card));
        else {
          // A new card starts from what the app already knows.
          const rank = data.profile.workspace === 'lecturer' && LECTURER_RANKS.includes(data.profile.level ?? '') ? (data.profile.level as string) : '';
          setForm({ ...EMPTY, title: rank, department: social.profile?.department ?? data.profile.department ?? '' });
        }
        setStatus('ready');
      })
      .catch((e: unknown) => {
        if (!live) return;
        setError(toSocialError(e).message);
        setStatus('failed');
      });
    return () => {
      live = false;
    };
    // Loads once per account (and on Try again); later profile changes don't overwrite the form.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, reload]);

  const set = (key: keyof Form) => (value: string) => {
    setSaved(false);
    setForm((f) => ({ ...f, [key]: value }));
  };

  if (status === 'loading') {
    return (
      <View style={styles.loading} accessibilityLabel="Loading your card" accessible>
        <SkeletonCard lines={4} />
        <SkeletonCard lines={3} />
      </View>
    );
  }
  if (status === 'failed') {
    return <ErrorNote message={error ?? "Your card couldn't be loaded."} onRetry={() => setReload((n) => n + 1)} />;
  }

  const scholar = form.scholar.trim() ? cleanScholar(form.scholar) : null;
  const orcid = form.orcid.trim() ? cleanOrcid(form.orcid) : null;
  const website = parseLink(form.website);
  const problems = {
    scholar: Boolean(form.scholar.trim()) && !scholar,
    orcid: Boolean(form.orcid.trim()) && !orcid,
    website: website === null,
  };
  const draft: Omit<LecturerCard, 'updated_at'> = {
    user_id: userId,
    school_id: [social.profile?.school_id, data.profile.schoolId].find((id): id is string => Boolean(id && SCHOOL_ID.test(id))) ?? null,
    title: orNull(form.title),
    department: orNull(form.department),
    office: orNull(form.office),
    office_hours: orNull(form.hours),
    research_interests: orNull(form.interests),
    scholar_url: scholar,
    orcid,
    website_url: website ?? null,
  };
  const empty = cardIsEmpty(draft);
  const blocked = problems.scholar || problems.orcid || problems.website || empty || offline;

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const card = await saveLecturerCard(draft);
      setForm(formOf(card));
      setHasCard(true);
      setSaved(true);
      haptic.success();
    } catch (e) {
      setError(toSocialError(e).message);
      haptic.error();
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    const yes = await confirmAction('Remove your lecturer card?', 'Students will no longer see it on your campus profile.', 'Remove');
    if (!yes) return;
    setSaving(true);
    setError(null);
    try {
      await removeLecturerCard(userId);
      setHasCard(false);
      setSaved(false);
      setForm(EMPTY);
    } catch (e) {
      setError(toSocialError(e).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      {offline ? <OfflineNote text="You're offline. This is the copy saved on your phone; changes save when you're back online." /> : null}
      {role !== 'lecturer' ? (
        <StatusBanner
          tone="warning"
          icon="info"
          label="Your campus profile says Student"
          detail="Students see this card once your profile says Lecturer. Tap to change it in Edit profile."
          onPress={() => router.push('/social/profile-edit')}
        />
      ) : null}

      <Reveal>
        <Card variant="hero" accent={ACCENT} style={styles.card}>
          <AppText variant="bodyStrong">Rank or title</AppText>
          <ChipWrap>
            {LECTURER_RANKS.map((rank) => (
              <Chip key={rank} label={rank} accent={ACCENT} selected={form.title === rank} onPress={() => set('title')(form.title === rank ? '' : rank)} />
            ))}
          </ChipWrap>
          <TextField
            placeholder="Or type your title, e.g. Chief Lecturer"
            value={form.title}
            onChangeText={set('title')}
            maxLength={MAX.title}
            accessibilityLabel="Rank or title"
          />
          <TextField
            icon="building"
            placeholder="Department, e.g. Computer Science"
            value={form.department}
            onChangeText={set('department')}
            maxLength={MAX.department}
            accessibilityLabel="Department"
          />
        </Card>
      </Reveal>

      <Reveal index={1}>
        <SectionHeader title="Where and when to find you" />
      </Reveal>
      <Card style={styles.card}>
        <TextField
          icon="pin"
          placeholder="Office, e.g. Room 214, Faculty of Science building"
          value={form.office}
          onChangeText={set('office')}
          maxLength={MAX.office}
          multiline
          accessibilityLabel="Office"
        />
        <TextField
          icon="clock"
          placeholder="Office hours, e.g. Tuesdays and Thursdays, 10 am to 12 noon"
          value={form.hours}
          onChangeText={set('hours')}
          maxLength={MAX.hours}
          multiline
          accessibilityLabel="Office hours"
        />
      </Card>

      <Reveal index={2}>
        <SectionHeader title="Research" />
      </Reveal>
      <Card style={styles.card}>
        <TextField
          placeholder="Research interests, e.g. soil microbiology, food security, climate adaptation"
          value={form.interests}
          onChangeText={set('interests')}
          maxLength={MAX.interests}
          multiline
          inputStyle={styles.input}
          accessibilityLabel="Research interests"
        />
        <AppText variant="caption" color={color.textMuted} style={styles.count}>
          {form.interests.length} / {MAX.interests}
        </AppText>
        <TextField
          icon="search"
          placeholder="Google Scholar profile link"
          value={form.scholar}
          onChangeText={set('scholar')}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          accessibilityLabel="Google Scholar profile link"
        />
        {problems.scholar ? <Problem text="Paste the address of your Google Scholar profile page (scholar.google.com/citations?user=…)." /> : null}
        <TextField
          icon="verified"
          placeholder="ORCID iD, e.g. 0000-0002-1825-0097"
          value={form.orcid}
          onChangeText={set('orcid')}
          autoCapitalize="characters"
          autoCorrect={false}
          accessibilityLabel="ORCID iD"
        />
        {problems.orcid ? <Problem text="An ORCID iD is four groups of four digits, like 0000-0002-1825-0097. The last one can be X." /> : null}
        <TextField
          icon="globe"
          placeholder="Your web page (optional)"
          value={form.website}
          onChangeText={set('website')}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          accessibilityLabel="Your web page"
        />
        {problems.website ? <Problem text="That doesn't look like a web address." /> : null}
      </Card>

      {!empty ? (
        <>
          <Reveal index={3}>
            <SectionHeader title="How students see it" />
          </Reveal>
          <LecturerCardView card={draft} />
        </>
      ) : null}

      {error ? <ErrorNote message={error} /> : null}
      {saved ? (
        <StatusBanner tone="success" icon="checkCircle" label="Saved" detail="Students see it on your campus profile." />
      ) : null}

      <View style={styles.actions}>
        <Button label={hasCard ? 'Save changes' : 'Save my card'} icon="check" loading={saving} disabled={blocked || saving} onPress={save} />
        <Button
          label="View my profile"
          icon="person"
          variant="secondary"
          onPress={() => router.push({ pathname: '/user/[id]', params: { id: userId } })}
        />
      </View>
      {hasCard ? <Button label="Remove my card" icon="trash" variant="ghost" disabled={saving || offline} onPress={remove} /> : null}
    </>
  );
}

function Problem({ text }: { text: string }) {
  const { color } = useTokens();
  return (
    <AppText variant="caption" color={color.danger} accessibilityRole="alert">
      {text}
    </AppText>
  );
}

const useStyles = createStyles(() => ({
  loading: { gap: space.lg },
  card: { gap: space.md },
  input: { minHeight: 110, textAlignVertical: 'top' },
  count: { alignSelf: 'flex-end', marginTop: -space.sm },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
}));
