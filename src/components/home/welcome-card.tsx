import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { Icon } from '@/components/icon';
import { PHOTO_NAVY, PhotoCreditButton, SchoolBadge, SchoolPhotoImage, useCardPhoto, useDailyPhotoZoom } from '@/components/school-photo';
import { AppText } from '@/components/text';
import type { Institution } from '@/data/institutions';
import type { SchoolPhoto } from '@/services/schoolPhotos';
import { createStyles, SchemeProvider, useTokens } from '@/theme';
import { alpha, radius, space, TOKENS } from '@/theme/tokens';
import { PressableScale } from '@/ui/pressable-scale';
import { haptic } from '@/utils/haptics';
import { greeting } from '@/utils/time';

/** How far the photo's bottom edge fades into the page, so it runs into the AI card below. */
const FADE = 28;

type Props = {
  /** "Welcome, Ada", or "Welcome". */
  title: string;
  /** "ADUN · University", or the workspace's welcome line when there is no school yet. */
  subtitle: string;
  /** The subtitle is a school line: it becomes a pill that opens School Hub. */
  hasSchool: boolean;
  /** The school School Hub shows, so both show the same photo and change together. */
  school: Institution | undefined;
};

/**
 * Home's welcome: the greeting, "Welcome, {name}" and the school line, on the school's photo when
 * it has one, or plain with the school's badge on the right (no photo yet, or Data saver on).
 */
export function WelcomeCard({ title, subtitle, hasSchool, school }: Props) {
  const { color } = useTokens();
  const styles = useStyles();
  const { photo, stored, onFail } = useCardPhoto(school?.id);
  const zoom = useDailyPhotoZoom();

  if (photo && school) {
    return (
      // White text on the photo in light mode too; only the bottom fade takes the page's colour.
      <SchemeProvider scheme="dark">
        <PhotoWelcome title={title} subtitle={subtitle} hasSchool={hasSchool} school={school} photo={photo} zoom={zoom} onFail={onFail} pageBg={color.bg} />
      </SchemeProvider>
    );
  }
  return (
    <View style={styles.plain}>
      <View style={styles.flex}>
        <AppText variant="eyebrow" color={color.accent}>
          {greeting()}
        </AppText>
        <AppText variant="display">{title}</AppText>
        <SchoolLine subtitle={subtitle} pill={hasSchool} />
      </View>
      {school ? (
        <SchoolBadge
          school={school}
          size={64}
          onPress={stored ? undefined : () => router.push({ pathname: '/school-photo/suggest', params: { school: school.id } })}
        />
      ) : null}
    </View>
  );
}

function PhotoWelcome({
  title,
  subtitle,
  hasSchool,
  school,
  photo,
  zoom,
  onFail,
  pageBg,
}: Omit<Props, 'school'> & { school: Institution; photo: SchoolPhoto; zoom: boolean; onFail: (url: string) => void; pageBg: string }) {
  const { color } = useTokens();
  const styles = useStyles();
  return (
    <View style={styles.card}>
      <SchoolPhotoImage photo={photo} zoom={zoom} onFail={onFail} />
      {/* About 92% navy behind the text on the left, down to 40% on the right where the gate shows. */}
      <LinearGradient
        colors={[alpha(PHOTO_NAVY, 0.92), alpha(PHOTO_NAVY, 0.84), alpha(PHOTO_NAVY, 0.4)]}
        locations={[0, 0.45, 1]}
        start={{ x: 0, y: 0.5 }}
        end={{ x: 1, y: 0.5 }}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      />
      <LinearGradient colors={[alpha(pageBg, 0), pageBg]} style={styles.fade} pointerEvents="none" />
      <View style={styles.text}>
        <AppText variant="eyebrow" color={color.accent}>
          {greeting()}
        </AppText>
        <AppText variant="display" numberOfLines={2}>
          {title}
        </AppText>
        <SchoolLine subtitle={subtitle} pill={hasSchool} onPhoto />
      </View>
      <PhotoCreditButton photo={photo} school={school} style={styles.credit} />
    </View>
  );
}

/** "ADUN · University": a small pill that opens School Hub. Without a school, the plain line. */
function SchoolLine({ subtitle, pill, onPhoto }: { subtitle: string; pill: boolean; onPhoto?: boolean }) {
  const { color } = useTokens();
  const styles = useStyles();
  if (!pill) {
    return (
      <AppText variant="small" color={color.textMuted}>
        {subtitle}
      </AppText>
    );
  }
  return (
    <PressableScale
      scaleTo={0.96}
      hitSlop={6}
      onPress={() => {
        haptic.tap();
        router.navigate('/school-hub');
      }}
      accessibilityLabel={`${subtitle}. Open School Hub`}
      style={[styles.pill, onPhoto ? styles.pillOnPhoto : null]}>
      <AppText variant="small" color={onPhoto ? color.text : color.textMuted} numberOfLines={1} style={styles.shrink}>
        {subtitle}
      </AppText>
      <Icon name="chevronRight" size={12} color={onPhoto ? color.text : color.textMuted} />
    </PressableScale>
  );
}

const useStyles = createStyles((_c, _scheme, { color }) => ({
  flex: { flex: 1, gap: space.xs },
  shrink: { flexShrink: 1 },
  plain: { flexDirection: 'row', alignItems: 'center', gap: space.md, marginTop: space.sm },
  card: {
    minHeight: 160,
    borderRadius: radius.card,
    overflow: 'hidden',
    justifyContent: 'flex-end',
    padding: space.lg,
    paddingBottom: space.xl,
    marginTop: space.sm,
    backgroundColor: PHOTO_NAVY,
  },
  fade: { position: 'absolute', left: 0, right: 0, bottom: 0, height: FADE },
  text: { gap: space.xs, paddingRight: space.xxxl },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: space.xxs,
    maxWidth: '100%',
    paddingHorizontal: space.sm + space.xxs,
    paddingVertical: space.xxs + 1,
    borderRadius: radius.pill,
    backgroundColor: color.cardHigh,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: color.borderStrong,
  },
  pillOnPhoto: { backgroundColor: alpha(PHOTO_NAVY, 0.7), borderColor: alpha(TOKENS.dark.color.text, 0.22) },
  credit: { position: 'absolute', right: space.md, bottom: space.lg },
}));
