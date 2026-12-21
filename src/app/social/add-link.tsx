import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { Reveal } from '@/components/motion';
import { Screen, StackHeader } from '@/components/screen';
import { ErrorNote, LinkCard, LinkRuleNote, OfflineNote, SocialGate } from '@/components/social';
import { AppText } from '@/components/text';
import { Chip, GhostButton, PrimaryButton, SectionHeader, TextField } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { getInstitution } from '@/data/institutions';
import { toSocialError } from '@/services/social/client';
import { addLink } from '@/services/social/directory';
import { LINK_CATEGORIES, type LinkCategory } from '@/services/social/types';
import { isVideoLink, linkRuleOf, normalizeLink, textLinkRule } from '@/services/social/validate';
import { useSocial } from '@/store/social-store';
import { createStyles, useColors } from '@/theme';
import { haptic } from '@/utils/haptics';
import { moduleAccent } from '@/theme/tokens';

/** Adds a checked web link to the directory, for the student's school or for every school. */
export default function AddLinkScreen() {
  return (
    <Screen header={<StackHeader title="Add a link" backIcon="close" ai={false} />}>
      <SocialGate>
        <AddLinkForm />
      </SocialGate>
    </Screen>
  );
}

function AddLinkForm() {
  const styles = useStyles();
  const colors = useColors();
  const social = useSocial();
  const schoolId = social.profile?.school_id ?? null;
  const schoolName = getInstitution(schoolId ?? undefined)?.acronym ?? social.profile?.school_name;
  const [url, setUrl] = useState('');
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<LinkCategory>('notes');
  const [description, setDescription] = useState('');
  const [courseCode, setCourseCode] = useState('');
  const [forSchool, setForSchool] = useState(!!schoolId);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const typed = url.trim();
  const link = typed ? normalizeLink(typed) : null;
  // Payment, checkout and shortened links: said as soon as the address is typed, not on Save.
  const rule = link ? linkRuleOf(link) : null;
  // And web addresses written in the title or description.
  const titleRule = textLinkRule(title);
  const descriptionRule = textLinkRule(description);
  const canSave = social.online && !!link && !rule && !titleRule && !descriptionRule && title.trim().length >= 3 && !saving;

  const save = () => {
    if (!link) return;
    setSaving(true);
    setError(null);
    const target = forSchool ? schoolId : null;
    addLink({ url: link, title, category, description, courseCode, schoolId: target })
      .then(() => {
        haptic.success();
        router.back();
      })
      .catch((e: unknown) => {
        haptic.error();
        setError(toSocialError(e).message);
      })
      .finally(() => setSaving(false));
  };

  return (
    <>
      {!social.online ? <OfflineNote text="You're offline. Links can be added once you're back online." /> : null}
      <Reveal style={styles.group}>
        <TextField
          icon="link"
          value={url}
          onChangeText={(v) => {
            setUrl(v);
            const next = normalizeLink(v.trim());
            if (next && isVideoLink(next) && category === 'notes') setCategory('video');
          }}
          placeholder="https://…"
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          autoFocus
        />
        {typed && !link ? (
          <AppText variant="small" color={colors.danger}>
            That isn&apos;t a web link. Links start with http:// or https://.
          </AppText>
        ) : null}
        <LinkRuleNote rule={rule} place="links" />
        <TextField value={title} onChangeText={setTitle} placeholder="Title (e.g. MTH 101 limits explained)" maxLength={140} />
        <LinkRuleNote rule={titleRule} place="links" />
        {link && !rule ? <LinkCard url={link} title={title || null} accent={moduleAccent.directory} /> : null}
      </Reveal>

      <Reveal index={1} style={styles.group}>
        <SectionHeader title="Category" />
        <View style={styles.chips}>
          {LINK_CATEGORIES.map((c) => (
            <Chip accent={moduleAccent.directory} key={c.value} label={c.label} icon={c.icon} selected={category === c.value} onPress={() => setCategory(c.value)} />
          ))}
        </View>
      </Reveal>

      <Reveal index={2} style={styles.group}>
        <SectionHeader title="Details" />
        <TextField value={courseCode} onChangeText={setCourseCode} placeholder="Course code (optional, e.g. CSC 201)" autoCapitalize="characters" maxLength={20} />
        <TextField value={description} onChangeText={setDescription} placeholder="What's in it? Use #tags to help others find it." multiline maxLength={500} inputStyle={styles.description} />
        <LinkRuleNote rule={descriptionRule} place="links" />
        <View style={styles.chips}>
          <Chip accent={moduleAccent.directory} label={schoolName ? `Only ${schoolName}` : 'My school'} icon="school" selected={forSchool && !!schoolId} onPress={() => schoolId && setForSchool(true)} />
          <Chip accent={moduleAccent.directory} label="All schools" icon="globe" selected={!forSchool || !schoolId} onPress={() => setForSchool(false)} />
        </View>
        {!schoolId ? <AppText variant="small">Add your school to your campus profile to share links with your school only.</AppText> : null}
      </Reveal>

      <Reveal index={3} style={styles.group}>
        {error ? <ErrorNote message={error} /> : null}
        <PrimaryButton label="Add to directory" icon="plus" loading={saving} disabled={!canSave} onPress={save} />
        <GhostButton label="Cancel" onPress={() => router.back()} />
        <AppText variant="small">
          Only web links (http or https) are saved, and no payment, checkout or shortened links, in the address or written in the title or description. Videos stay on YouTube, Drive or wherever they&apos;re hosted, so nobody downloads them until they choose to.
        </AppText>
        <AppText variant="small">
          Your link shows as soon as you add it. If 3 students report it, it&apos;s hidden until an admin checks it, and you get a notification either way.
        </AppText>
      </Reveal>
    </>
  );
}

const useStyles = createStyles(() => ({
  group: { gap: Spacing.sm },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  description: { minHeight: 80, textAlignVertical: 'top' },
}));
