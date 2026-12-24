import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useState } from 'react';
import { Linking, ScrollView, View } from 'react-native';

import { EdgeLightning } from '@/components/edge-lightning';
import { Icon } from '@/components/icon';
import { ProgressBar, Reveal } from '@/components/motion';
import { PressableScale } from '@/components/pressable-scale';
import { Screen, StackHeader } from '@/components/screen';
import { ErrorNote, LinkCard, LinkRuleNote, OfflineNote, SocialGate } from '@/components/social';
import { withStudyMode } from '@/components/study-mode';
import { AppText } from '@/components/text';
import { Chip, GhostButton, IconBadge, PrimaryButton, SectionHeader, TextField } from '@/components/ui';
import { Radius, Spacing } from '@/constants/theme';
import { toSocialError } from '@/services/social/client';
import { pickImage, pickSmallFile, uploadToCloudinary, uploadToStorage, type PickedFile, type PreparedImage } from '@/services/social/media';
import { createPost } from '@/services/social/posts';
import { TOPICS, type Topic } from '@/services/social/types';
import { contentLinkRule, extractTags, formatBytes, normalizeLink, normalizeTag, textLinkRule } from '@/services/social/validate';
import { useSocial } from '@/store/social-store';
import { createStyles, useColors, useTokens } from '@/theme';
import { haptic } from '@/utils/haptics';
import { alpha, moduleAccent, space } from '@/theme/tokens';

/** Share a post with your school or every school: text, tags, a link, one photo and one small file. */
function ComposeScreen() {
  return (
    <Screen header={<StackHeader title="New post" backIcon="close" ai={false} />}>
      <SocialGate>
        <Composer />
      </SocialGate>
    </Screen>
  );
}

type Stage = { step: 'idle' } | { step: 'photo'; progress: number } | { step: 'file' } | { step: 'post' };

type Draft = { body: string; topic: Topic; tags: string[]; link: string | null; linkTitle: string; photo: PreparedImage | null; file: PickedFile | null };

/** Uploads the photo (Cloudinary) and file (Supabase Storage), then shares the post, reporting each step. */
async function publish(userId: string, draft: Draft, onStage: (stage: Stage) => void) {
  let image: { url: string; width: number; height: number } | undefined;
  if (draft.photo) {
    onStage({ step: 'photo', progress: 0 });
    image = await uploadToCloudinary(draft.photo, (progress) => onStage({ step: 'photo', progress }));
  }
  let stored: { url: string; name: string; size: number; mime: string } | undefined;
  if (draft.file) {
    const { uri, name, size, mime, webFile } = draft.file;
    onStage({ step: 'file' });
    stored = await uploadToStorage(userId, { uri, name, size, mime, webBlob: webFile });
  }
  onStage({ step: 'post' });
  await createPost({ body: draft.body, topic: draft.topic, tags: draft.tags, link: draft.link ?? undefined, linkTitle: draft.linkTitle, image, file: stored });
}

function Composer() {
  const { color } = useTokens();
  const styles = useStyles();
  const colors = useColors();
  const social = useSocial();
  const [topic, setTopic] = useState<Topic>('general');
  const [body, setBody] = useState('');
  const [tagText, setTagText] = useState('');
  const [link, setLink] = useState('');
  const [linkTitle, setLinkTitle] = useState('');
  const [photo, setPhoto] = useState<PreparedImage | null>(null);
  const [file, setFile] = useState<PickedFile | null>(null);
  const [stage, setStage] = useState<Stage>({ step: 'idle' });
  // `withoutPhoto`: Cloudinary refused the photo, so the post can go without it.
  const [error, setError] = useState<{ text: string; settings?: boolean; withoutPhoto?: boolean } | null>(null);

  const typedLink = link.trim();
  const linkUrl = typedLink ? normalizeLink(typedLink) : null;
  const extraTags = tagText
    .split(/[\s,]+/)
    .map(normalizeTag)
    .filter(Boolean);
  const tags = extractTags(body, extraTags);
  const busy = stage.step !== 'idle';
  // Payment, checkout and shortened links, in the text or the link box: said as they're typed.
  const bodyRule = textLinkRule(body);
  const linkRule = linkUrl ? contentLinkRule(linkUrl, linkTitle) : null;
  const canPost = social.online && !busy && body.trim().length > 0 && body.length <= 2000 && (!typedLink || !!linkUrl) && !bodyRule && !linkRule;
  const school = social.profile?.school_name;

  const addPhoto = async (from: 'photos' | 'camera') => {
    setError(null);
    const picked = await pickImage(from, 'feed');
    if (picked.ok) setPhoto(picked.value);
    else if (!('cancelled' in picked && picked.cancelled)) setError({ text: picked.problem, settings: picked.settings });
  };

  const addFile = async () => {
    setError(null);
    const picked = await pickSmallFile();
    if (picked.ok) setFile(picked.value);
    else if (!('cancelled' in picked && picked.cancelled)) setError({ text: picked.problem });
  };

  const post = (withoutPhoto = false) => {
    if (!social.userId || !canPost) return;
    setError(null);
    if (withoutPhoto) setPhoto(null);
    publish(social.userId, { body, topic, tags: extraTags, link: linkUrl, linkTitle, photo: withoutPhoto ? null : photo, file }, setStage)
      .then(() => {
        haptic.success();
        // Back to the campus feed, where the new post now is. Opened from a link, the screen
        // underneath is Home (the tabs sit under every screen), so go on to the feed from there.
        if (router.canGoBack()) router.back();
        router.navigate({ pathname: '/feed', params: { tab: 'campus' } });
      })
      .catch((e: unknown) => {
        haptic.error();
        const problem = toSocialError(e);
        setError({ text: problem.message, withoutPhoto: problem.kind === 'photos_off' && !withoutPhoto });
        setStage({ step: 'idle' });
      });
  };

  const stageText =
    stage.step === 'photo'
      ? `Uploading photo · ${Math.round(stage.progress * 100)}%`
      : stage.step === 'file'
        ? 'Uploading file…'
        : stage.step === 'post'
          ? 'Sharing your post…'
          : '';

  return (
    <>
      {!social.online ? <OfflineNote text="You're offline. Your post can be shared once you're back online." /> : null}
      <Reveal>
        <AppText variant="small">
          Posting as @{social.profile?.username}
          {school ? ` · shows under ${school} and All schools` : ' · shows under All schools'}
        </AppText>
      </Reveal>

      <Reveal index={1} style={styles.group}>
        <SectionHeader title="Topic" />
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
          {TOPICS.map((t) => (
            <Chip accent={moduleAccent.feed} key={t.value} label={t.label} selected={topic === t.value} onPress={() => setTopic(t.value)} />
          ))}
        </ScrollView>
      </Reveal>

      <Reveal index={2} style={styles.group}>
        <TextField
          value={body}
          onChangeText={setBody}
          placeholder="Ask a question, share a tip, announce an event… Use #tags so others can find it."
          multiline
          maxLength={2000}
          inputStyle={styles.body}
          autoFocus
        />
        <View style={styles.row}>
          <AppText variant="small" style={styles.flex}>
            {tags.length ? tags.map((t) => `#${t}`).join('  ') : 'No tags yet'}
          </AppText>
          <AppText variant="small" color={body.length > 1900 ? colors.danger : colors.textMuted}>
            {body.length}/2000
          </AppText>
        </View>
        <LinkRuleNote rule={bodyRule} place="posts" />
        <TextField icon="filter" value={tagText} onChangeText={setTagText} placeholder="More tags (e.g. jamb, mth101)" autoCapitalize="none" autoCorrect={false} />
      </Reveal>

      <Reveal index={3} style={styles.group}>
        <SectionHeader title="Link" />
        <TextField
          icon="link"
          value={link}
          onChangeText={setLink}
          placeholder="Paste a link: YouTube, Drive, a website…"
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
        />
        {typedLink && !linkUrl ? <AppText variant="small" color={colors.danger}>That isn&apos;t a web link. Links start with http:// or https://.</AppText> : null}
        {linkUrl ? (
          <>
            <LinkRuleNote rule={linkRule} place="posts" />
            <TextField value={linkTitle} onChangeText={setLinkTitle} placeholder="Link title (optional)" maxLength={200} />
            {linkRule ? null : <LinkCard url={linkUrl} title={linkTitle || null} />}
          </>
        ) : (
          <AppText variant="small">Videos and big resources are shared as links, so they never use up anyone&apos;s data until opened.</AppText>
        )}
      </Reveal>

      <Reveal index={4} style={styles.group}>
        <SectionHeader title="Photo and file" />
        {photo ? (
          <View>
            <Image source={{ uri: photo.uri }} style={[styles.preview, { aspectRatio: Math.max(0.75, Math.min(1.9, photo.width / photo.height || 1.33)) }]} contentFit="cover" />
            <PressableScale onPress={() => setPhoto(null)} disabled={busy} accessibilityLabel="Remove photo" style={styles.remove}>
              <Icon name="close" size={16} color={color.white} />
            </PressableScale>
            <AppText variant="small" style={styles.previewNote}>
              {photo.width}×{photo.height} · shrunk on your phone before uploading
            </AppText>
          </View>
        ) : (
          <View style={styles.row}>
            <GhostButton label="Photo" icon="photos" onPress={() => addPhoto('photos')} style={styles.flex} />
            <GhostButton label="Camera" icon="camera" onPress={() => addPhoto('camera')} style={styles.flex} />
          </View>
        )}
        {file ? (
          <View style={styles.fileRow}>
            <IconBadge name="paper" size={36} tone="muted" />
            <View style={styles.flex}>
              <AppText variant="smallStrong" numberOfLines={1}>
                {file.name}
              </AppText>
              <AppText variant="small">{formatBytes(file.size)}</AppText>
            </View>
            <PressableScale onPress={() => setFile(null)} disabled={busy} accessibilityLabel="Remove file" hitSlop={8}>
              <Icon name="close" size={18} color={colors.textMuted} />
            </PressableScale>
          </View>
        ) : (
          <GhostButton label="Attach a file (10 MB max)" icon="attachment" onPress={addFile} />
        )}
        <AppText variant="small">PDFs, documents, slides and images up to 10 MB. Video files can&apos;t be uploaded: share a link instead.</AppText>
      </Reveal>

      <Reveal index={5} style={styles.group}>
        {error ? (
          <PressableScale onPress={error.settings ? () => Linking.openSettings().catch(() => {}) : undefined} disabled={!error.settings} accessibilityLabel={error.text}>
            <ErrorNote message={error.settings ? `${error.text} Tap to open settings.` : error.text} />
          </PressableScale>
        ) : null}
        {error?.withoutPhoto && !busy ? <GhostButton label="Post without the photo" icon="send" onPress={() => post(true)} /> : null}
        {busy ? (
          <EdgeLightning intensity={0.75} contentStyle={styles.progressCard}>
            <AppText variant="bodyStrong">{stageText}</AppText>
            <ProgressBar value={stage.step === 'photo' ? stage.progress : stage.step === 'post' ? 1 : 0.5} />
          </EdgeLightning>
        ) : null}
        <PrimaryButton label="Post" icon="send" loading={busy} disabled={!canPost} onPress={() => post()} />
      </Reveal>
    </>
  );
}

const useStyles = createStyles((c, scheme, { color }) => ({
  flex: { flex: 1 },
  group: { gap: Spacing.sm },
  chipRow: { gap: Spacing.sm, paddingRight: Spacing.lg },
  body: { minHeight: 130, textAlignVertical: 'top' },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  preview: { width: '100%', borderRadius: Radius.md, backgroundColor: c.surfaceRaised },
  previewNote: { marginTop: space.sm },
  remove: {
    position: 'absolute',
    top: Spacing.sm,
    right: Spacing.sm,
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    // A dark disc for the white ×, over any photo.
    backgroundColor: scheme === 'dark' ? alpha(color.bg, 0.7) : alpha(color.black, 0.55),
  },
  fileRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    padding: Spacing.md,
    borderRadius: Radius.md,
    backgroundColor: c.surfaceRaised,
  },
  progressCard: { gap: Spacing.sm, padding: Spacing.lg },
}));

export default withStudyMode(ComposeScreen, 'compose');
