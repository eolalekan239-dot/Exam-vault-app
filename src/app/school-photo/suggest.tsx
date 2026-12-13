import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';

import { Icon } from '@/components/icon';
import { Screen, StackHeader } from '@/components/screen';
import { SocialGate } from '@/components/social';
import { AppText } from '@/components/text';
import { getInstitution } from '@/data/institutions';
import { useActiveSchool } from '@/hooks/use-active-school';
import { suggestSchoolPhoto } from '@/services/schoolPhotoReview';
import { toSocialError } from '@/services/social/client';
import { pickImage, type PreparedImage } from '@/services/social/media';
import { useSocial } from '@/store/social-store';
import { createStyles, useTokens } from '@/theme';
import { moduleAccent, radius, space } from '@/theme/tokens';
import { Button } from '@/ui/button';
import { Card } from '@/ui/card';
import { PressableScale } from '@/ui/pressable-scale';
import { StatusBanner } from '@/ui/status-banner';
import { haptic } from '@/utils/haptics';

/** "Suggest a photo of your campus": a student's own photo, sent for review. */
export default function SuggestPhotoScreen() {
  return (
    <Screen header={<StackHeader title="Suggest a photo" backIcon="close" ai={false} />}>
      <SocialGate intro="Sign in to suggest a photo of your campus. It shows in School Vault, with your name, once an admin approves it.">
        <Suggest />
      </SocialGate>
    </Screen>
  );
}

const GOOD = ['The main gate or entrance arch', 'The senate or main building', 'The library or a clock tower'];
const AVOID = ['Landscape, sharp and in daylight', 'No people in focus', 'No watermarks or text on it'];

function Suggest() {
  const { accents, color } = useTokens();
  const styles = useStyles();
  const social = useSocial();
  const active = useActiveSchool();
  const params = useLocalSearchParams<{ school?: string }>();
  const school = (params.school ? getInstitution(params.school) : null) ?? active;

  const [photo, setPhoto] = useState<PreparedImage | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<{ text: string; settings?: boolean } | null>(null);

  const author = social.profile?.display_name || (social.profile?.username ? `@${social.profile.username}` : '');
  const portrait = !!photo && photo.height > photo.width;

  const pick = async (from: 'photos' | 'camera') => {
    setError(null);
    const picked = await pickImage(from, 'feed');
    if (picked.ok) setPhoto(picked.value);
    else if (!('cancelled' in picked && picked.cancelled)) setError({ text: picked.problem, settings: picked.settings });
  };

  const send = async () => {
    if (!school || !photo || !social.userId || !agreed || sending) return;
    setSending(true);
    setError(null);
    try {
      await suggestSchoolPhoto(social.userId, school.id, photo, author || 'School Vault student');
      haptic.success();
      setSent(true);
    } catch (e) {
      setError({ text: toSocialError(e, "The photo couldn't be sent. Try again.").message });
    } finally {
      setSending(false);
    }
  };

  if (!school) {
    return (
      <Card style={styles.card}>
        <AppText variant="headline">Pick your school first</AppText>
        <AppText variant="small" color={color.textMuted}>
          Choose your school in School Hub, then come back to suggest a photo of its campus.
        </AppText>
        <Button label="Open School Hub" icon="school" onPress={() => router.navigate('/school-hub')} />
      </Card>
    );
  }

  if (sent) {
    return (
      <Card style={styles.card}>
        <Icon name="checkCircle" size={32} color={color.success} />
        <AppText variant="headline">Thanks! Your photo is in</AppText>
        <AppText variant="small" color={color.textMuted}>
          An admin will check it. Once approved, it shows behind {school.acronym || school.name} on Home and in School Hub, credited to {author || 'you'}.
        </AppText>
        <Button label="Done" onPress={() => router.back()} />
      </Card>
    );
  }

  return (
    <View style={styles.page}>
      <View style={styles.intro}>
        <AppText variant="caption" color={accents[moduleAccent.directory].fg}>
          {school.acronym || 'Your campus'}
        </AppText>
        <AppText variant="headline">A photo of {school.name}</AppText>
        <AppText variant="small" color={color.textMuted}>
          Your photo could become the picture of your school for every student who picks it.
        </AppText>
      </View>

      <Card style={styles.card}>
        <AppText variant="label">What works best</AppText>
        {[...GOOD, ...AVOID].map((line) => (
          <View key={line} style={styles.tip}>
            <Icon name="check" size={14} color={accents[moduleAccent.directory].fg} />
            <AppText variant="small" color={color.textMuted} style={styles.flex}>
              {line}
            </AppText>
          </View>
        ))}
      </Card>

      {photo ? (
        <View style={styles.previewWrap}>
          <Image source={{ uri: photo.uri }} contentFit="cover" style={[styles.preview, { aspectRatio: Math.max(0.75, Math.min(2, photo.width / photo.height)) }]} accessibilityLabel="Your photo" />
          <View style={styles.row}>
            <Button label="Choose another" icon="photos" variant="ghost" onPress={() => void pick('photos')} />
          </View>
          {portrait ? <StatusBanner tone="info" label="Landscape photos fit the card best" detail="Turn your phone sideways for the gate or building if you can." /> : null}
        </View>
      ) : (
        <View style={styles.pickRow}>
          <Button label="Take a photo" icon="camera" onPress={() => void pick('camera')} style={styles.flex} />
          <Button label="From gallery" icon="photos" variant="secondary" onPress={() => void pick('photos')} style={styles.flex} />
        </View>
      )}

      <PressableScale
        onPress={() => {
          haptic.select();
          setAgreed((v) => !v);
        }}
        accessibilityRole="checkbox"
        accessibilityState={{ checked: agreed }}
        accessibilityLabel="I took this photo myself, and School Vault may show it with my name under the CC BY 4.0 licence."
        style={styles.agree}>
        <Icon name={agreed ? 'boxChecked' : 'box'} size={22} color={agreed ? accents[moduleAccent.directory].fg : color.textMuted} />
        <AppText variant="small" color={color.text} style={styles.flex}>
          I took this photo myself, and School Vault may show it with my name{author ? ` (${author})` : ''} under the CC BY 4.0 licence.
        </AppText>
      </PressableScale>

      {error ? (
        <StatusBanner
          tone="danger"
          label={error.text}
          onPress={error.settings ? () => void Linking.openSettings() : undefined}
          detail={error.settings ? 'Open settings' : undefined}
        />
      ) : null}

      <Button label={sending ? 'Sending…' : 'Send for review'} icon="send" loading={sending} disabled={!photo || !agreed || sending} onPress={() => void send()} />
    </View>
  );
}

const useStyles = createStyles((_c, _scheme, { color }) => ({
  flex: { flex: 1 },
  page: { gap: space.lg },
  intro: { gap: space.xs },
  card: { gap: space.sm },
  tip: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  pickRow: { flexDirection: 'row', gap: space.sm },
  previewWrap: { gap: space.sm },
  preview: {
    width: '100%',
    borderRadius: radius.card,
    backgroundColor: color.cardHigh,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: color.border,
  },
  row: { flexDirection: 'row', justifyContent: 'flex-end' },
  agree: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md, paddingVertical: space.xs },
}));
