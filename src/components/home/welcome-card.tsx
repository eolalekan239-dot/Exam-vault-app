import { router } from 'expo-router';
import { View } from 'react-native';

import { Icon } from '@/components/icon';
import { PhotoCreditButton, PhotoPill, PhotoShade, PhotoText, SchoolBadge, SchoolPhotoImage, useCardPhoto } from '@/components/school-photo';
import { AppText } from '@/components/text';
import type { Institution } from '@/data/institutions';
import type { SchoolPhoto } from '@/services/schoolPhotos';
import { createStyles, useTokens } from '@/theme';
import { radius, space, TOKENS } from '@/theme/tokens';
import { PressableScale } from '@/ui/pressable-scale';
import { haptic } from '@/utils/haptics';
import { greeting } from '@/utils/time';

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
  const { photo, stored, onFail } = useCardPhoto(school);

  if (photo && school) {
    return <PhotoWelcome title={title} subtitle={subtitle} hasSchool={hasSchool} school={school} photo={photo} onFail={onFail} />;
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

/**
 * The welcome on the school's photo. The photo stays bright and true to colour: the only shade is
 * a light one down the left third, behind the words, which are white with a soft shadow.
 */
function PhotoWelcome({
  title,
  subtitle,
  hasSchool,
  school,
  photo,
  onFail,
}: Omit<Props, 'school'> & { school: Institution; photo: SchoolPhoto; onFail: (url: string) => void }) {
  const styles = useStyles();
  return (
    <View style={styles.card}>
      <SchoolPhotoImage photo={photo} onFail={onFail} />
      <PhotoShade side="left" />
      <View style={styles.text}>
        <PhotoText variant="eyebrow">{greeting()}</PhotoText>
        <PhotoText variant="display" numberOfLines={2}>
          {title}
        </PhotoText>
        <SchoolLine subtitle={subtitle} pill={hasSchool} onPhoto />
      </View>
      {/* A Google Maps credit is wider, so it sits top right, clear of the school pill. */}
      <PhotoCreditButton photo={photo} school={school} style={photo.live ? styles.creditTop : styles.credit} />
    </View>
  );
}

/**
 * "ADUN · University": a small pill that opens School Hub (solid white with navy words on a
 * photo). Without a school, the plain line.
 */
function SchoolLine({ subtitle, pill, onPhoto }: { subtitle: string; pill: boolean; onPhoto?: boolean }) {
  const { color } = useTokens();
  const styles = useStyles();
  const open = () => {
    haptic.tap();
    router.navigate('/school-hub');
  };
  if (!pill) {
    return onPhoto ? (
      <PhotoText variant="small">{subtitle}</PhotoText>
    ) : (
      <AppText variant="small" color={color.textMuted}>
        {subtitle}
      </AppText>
    );
  }
  if (onPhoto) {
    return <PhotoPill label={subtitle} trailingIcon="chevronRight" onPress={open} accessibilityLabel={`${subtitle}. Open School Hub`} />;
  }
  return (
    <PressableScale scaleTo={0.96} hitSlop={6} onPress={open} accessibilityLabel={`${subtitle}. Open School Hub`} style={styles.pill}>
      <AppText variant="small" color={color.textMuted} numberOfLines={1} style={styles.shrink}>
        {subtitle}
      </AppText>
      <Icon name="chevronRight" size={12} color={color.textMuted} />
    </PressableScale>
  );
}

const useStyles = createStyles((_c, _scheme, { color }) => ({
  flex: { flex: 1, gap: space.xs },
  shrink: { flexShrink: 1 },
  plain: { flexDirection: 'row', alignItems: 'center', gap: space.md, marginTop: space.sm },
  // A dark tile shows for a moment before the photo's blurhash, so the white words always read.
  card: {
    minHeight: 160,
    borderRadius: radius.card,
    overflow: 'hidden',
    justifyContent: 'flex-end',
    padding: space.lg,
    marginTop: space.sm,
    backgroundColor: TOKENS.dark.color.card,
  },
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
    backgroundColor: color.fill,
  },
  credit: { position: 'absolute', right: space.md, bottom: space.md },
  creditTop: { position: 'absolute', right: space.md, top: space.md },
}));
