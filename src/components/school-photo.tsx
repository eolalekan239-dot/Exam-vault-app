import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { useState, type ComponentProps } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';

import { Icon, type IconName } from '@/components/icon';
import { AppText } from '@/components/text';
import type { Institution } from '@/data/institutions';
import { usePlacesPhoto, type LivePlacesPhoto } from '@/services/placesPhoto';
import { photoImageSource, SOURCE_LABEL, useSchoolPhoto, type SchoolPhoto } from '@/services/schoolPhotos';
import { createStyles, useMotion, useTokens } from '@/theme';
import { timing } from '@/theme/motion';
import { moduleAccent, ON_PHOTO, ON_PHOTO_TEXT, PHOTO_PILL_SHADOW, radius, space } from '@/theme/tokens';
import { BottomSheet } from '@/ui/bottom-sheet';
import { Button } from '@/ui/button';
import { PressableScale } from '@/ui/pressable-scale';
import { openPortal } from '@/utils/portal';

/** The photo shape on Home and School Hub: 16:10, like a landscape print. */
export const PHOTO_ASPECT = 16 / 10;
/**
 * The narrowest photo a card shows. A smaller one would be stretched across the card and look
 * soft, so the card shows the school's badge instead.
 */
export const MIN_PHOTO_WIDTH = 1200;

const FIRST_FADE = 300;
const CHANGE_FADE = 400;

/**
 * A school photo filling its frame, bright and untouched: no wash, gradient or blur on it. Its
 * blurhash shows at once, the photo fades in over it (300 ms) and, when the school changes, the
 * new photo cross-fades over the old one (400 ms). Nothing moves after that.
 */
export function SchoolPhotoImage({ photo, onFail }: { photo: SchoolPhoto; onFail?: (url: string) => void }) {
  const reduced = useMotion() === 'reduced';
  const [shown, setShown] = useState<string | null>(null);
  const fade = reduced ? timing.reduced : shown ? CHANGE_FADE : FIRST_FADE;

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      <Image
        source={photoImageSource(photo)}
        placeholder={photo.blurhash ? { blurhash: photo.blurhash } : undefined}
        placeholderContentFit="cover"
        contentFit="cover"
        transition={{ duration: fade, effect: 'cross-dissolve' }}
        // A Google Maps photo may not be stored, so it's kept in memory only.
        cachePolicy={photo.live ? 'memory' : 'disk'}
        onLoad={() => setShown(photo.url)}
        onError={() => onFail?.(photo.url)}
        style={StyleSheet.absoluteFill}
        accessible={false}
      />
    </View>
  );
}

/** Whether a photo is wide enough to fill a card without being stretched. */
export function sharpEnough(photo: SchoolPhoto) {
  return (photo.width ?? 0) >= MIN_PHOTO_WIDTH;
}

/**
 * The photo a school card shows: `photo` is null with no approved photo, one under 1200 px wide,
 * Data saver on, or once it failed to load (offline and not saved yet), and the card shows the
 * badge instead. `stored` is the approved photo either way.
 */
export function useCardPhoto(school: Institution | null | undefined) {
  const { photo, show, dataSaver } = useSchoolPhoto(school?.id);
  const [failed, setFailed] = useState<string | null>(null);
  const usable = show && photo && sharpEnough(photo) && failed !== photo.url ? photo : null;
  // Only while the school has no approved photo at all, and never with Data saver on.
  const live = usePlacesPhoto(school, !photo && !dataSaver);
  const fromGoogle = live && school && failed !== live.uri ? livePhoto(school.id, live) : null;
  return { photo: usable ?? fromGoogle, stored: photo, dataSaver, onFail: setFailed };
}

function livePhoto(schoolId: string, live: LivePlacesPhoto): SchoolPhoto {
  return {
    schoolId,
    url: live.uri,
    width: live.width,
    height: live.height,
    author: live.authors.map((a) => a.name).join(', ') || 'A Google Maps user',
    licence: 'Shown from Google Maps',
    source: 'google',
    sourceLink: live.googleMapsUri ?? undefined,
    live: { authors: live.authors, googleMapsUri: live.googleMapsUri, flagContentUri: live.flagContentUri },
  };
}

/**
 * The light shade behind the words on a school photo: 35% black at the card's edge, fading to
 * clear a third of the way in. `side` is the edge the words sit on; the other two thirds of the
 * photo stay untouched.
 */
export function PhotoShade({ side }: { side: 'bottom' | 'left' }) {
  const styles = useStyles();
  const bottom = side === 'bottom';
  return (
    <LinearGradient
      colors={ON_PHOTO.shade}
      locations={ON_PHOTO.shadeAt}
      start={bottom ? { x: 0.5, y: 0 } : { x: 1, y: 0.5 }}
      end={bottom ? { x: 0.5, y: 1 } : { x: 0, y: 0.5 }}
      style={bottom ? styles.shadeBottom : styles.shadeLeft}
      pointerEvents="none"
    />
  );
}

/**
 * White words on a school photo, with a soft shadow so they read on a bright sky as well as on a
 * dark building. Takes the same props as `AppText`. Small lines are a step heavier (500), which
 * keeps thin 12 pt letters clear on a busy picture.
 */
export function PhotoText({ style, variant, ...rest }: ComponentProps<typeof AppText>) {
  const small = variant === 'small' || variant === 'caption';
  return <AppText {...rest} variant={variant} color={ON_PHOTO.text} style={[ON_PHOTO_TEXT, small ? MEDIUM : null, style]} />;
}

const MEDIUM = { fontWeight: '500' } as const;

/**
 * A white line icon on a school photo, with a soft dark copy 1 pt under it standing in for a text
 * shadow, so it reads on a bright sky too.
 */
export function PhotoIcon({ name, size }: { name: IconName; size: number }) {
  const styles = useStyles();
  return (
    <View style={{ width: size, height: size }}>
      <View style={styles.iconShadow}>
        <Icon name={name} size={size} color={ON_PHOTO.shadow} />
      </View>
      <Icon name={name} size={size} color={ON_PHOTO.text} />
    </View>
  );
}

/**
 * A small solid white pill on a photo: "ADUN · University", "Change", or the (i) for the photo's
 * credit. White with navy words in both schemes, with a soft shadow, so it reads on any picture
 * without darkening it. With `onPress` it is a button.
 */
export function PhotoPill({
  label,
  icon,
  trailingIcon,
  onPress,
  accessibilityLabel,
  style,
}: {
  label?: string;
  icon?: IconName;
  trailingIcon?: IconName;
  onPress?: () => void;
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const styles = useStyles();
  const body = (
    <>
      {icon ? <Icon name={icon} size={label ? 12 : 14} color={ON_PHOTO.ink} /> : null}
      {label ? (
        <AppText variant="smallStrong" color={ON_PHOTO.ink} maxFontSizeMultiplier={1.3} style={styles.shrink}>
          {label}
        </AppText>
      ) : null}
      {trailingIcon ? <Icon name={trailingIcon} size={12} color={ON_PHOTO.ink} /> : null}
    </>
  );
  const look = [styles.pill, !label ? styles.pillRound : null, style];
  if (!onPress) {
    return (
      <View style={look} pointerEvents="none">
        {body}
      </View>
    );
  }
  return (
    <PressableScale scaleTo={0.95} hitSlop={8} onPress={onPress} accessibilityLabel={accessibilityLabel ?? label} style={look}>
      {body}
    </PressableScale>
  );
}

/** The letters on a school's badge: its short name, or the first letters of its name. */
export function schoolInitials(school: Institution) {
  const short = school.acronym?.trim();
  if (short && short.length <= 6) return short.toUpperCase();
  const words = school.name.split(/\s+/).filter((w) => w && !/^(of|the|and|for|in|at|&)$/i.test(w));
  return words
    .slice(0, 4)
    .map((w) => w[0])
    .join('')
    .toUpperCase();
}

/**
 * What a school shows when it has no approved photo, or Data saver is on: its letters under a line
 * drawing of a gate, on a small tile. Never an empty box.
 */
export function SchoolBadge({
  school,
  size = 72,
  onPress,
  style,
}: {
  school: Institution;
  size?: number;
  /** Makes the badge a button, like "Suggest a photo of your campus". */
  onPress?: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  const { accents, color } = useTokens();
  const styles = useStyles();
  const line = accents[moduleAccent.directory].fg;
  const body = (
    <>
      <GateDrawing width={size * 0.62} color={line} />
      <AppText variant="label" color={color.text} maxFontSizeMultiplier={1.2} style={styles.initials}>
        {schoolInitials(school)}
      </AppText>
    </>
  );
  const look = [styles.badge, { width: size, height: size, borderRadius: size * 0.28 }, style];
  if (!onPress) {
    return (
      <View style={look} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        {body}
      </View>
    );
  }
  return (
    <PressableScale scaleTo={0.95} onPress={onPress} accessibilityLabel={`No photo of ${school.acronym || school.name} yet. Suggest a photo of your campus`} style={look}>
      {body}
    </PressableScale>
  );
}

/** A campus gate in single lines: two capped pillars, an arch, bars and the ground. */
export function GateDrawing({ width, color }: { width: number; color: string }) {
  const height = width * (44 / 64);
  const bars = [22, 27, 32, 37, 42];
  // The arch is a curve from (17, 20) over (32, 4) to (47, 20); each bar starts just under it.
  const archY = (x: number) => {
    const t = (x - 17) / 30;
    return 20 - 32 * t * (1 - t);
  };
  return (
    <Svg width={width} height={height} viewBox="0 0 64 44">
      <Path d="M4 42.5 H60" stroke={color} strokeWidth={1.6} strokeLinecap="round" />
      <Rect x={8.5} y={12} width={8.5} height={30} rx={1.5} stroke={color} strokeWidth={1.6} fill="none" />
      <Rect x={6.5} y={8} width={12.5} height={4} rx={1} stroke={color} strokeWidth={1.6} fill="none" />
      <Rect x={47} y={12} width={8.5} height={30} rx={1.5} stroke={color} strokeWidth={1.6} fill="none" />
      <Rect x={45} y={8} width={12.5} height={4} rx={1} stroke={color} strokeWidth={1.6} fill="none" />
      <Path d="M17 20 Q32 4 47 20" stroke={color} strokeWidth={1.6} fill="none" strokeLinecap="round" />
      <Path d="M17 30 H47" stroke={color} strokeWidth={1.2} strokeOpacity={0.7} />
      {bars.map((x) => (
        <Path key={x} d={`M${x} ${archY(x) + 2.5} V42`} stroke={color} strokeWidth={1.2} strokeOpacity={0.7} strokeLinecap="round" />
      ))}
    </Svg>
  );
}

/**
 * The small (i) in a photo card's corner. It opens who took the photo, its licence and where it
 * comes from, with "Suggest a photo of your campus".
 */
export function PhotoCreditButton({ photo, school, style }: { photo: SchoolPhoto; school: Institution; style?: StyleProp<ViewStyle> }) {
  const styles = useStyles();
  const [open, setOpen] = useState(false);
  return (
    <>
      <PressableScale
        scaleTo={0.9}
        hitSlop={10}
        onPress={() => setOpen(true)}
        accessibilityLabel={photo.live ? `Photo by ${photo.author} on Google Maps. About this photo` : `About this photo of ${school.acronym || school.name}`}
        style={[style, photo.live ? styles.liveCredit : null]}>
        {/* Google asks for "Google Maps" and the photographer's name wherever its photo shows. */}
        {photo.live ? <PhotoPill label={`Google Maps · ${photo.author}`} /> : <PhotoPill icon="info" />}
      </PressableScale>
      <PhotoCreditSheet visible={open} onClose={() => setOpen(false)} photo={photo} school={school} />
    </>
  );
}

function capitalise(text: string) {
  return text ? text[0].toUpperCase() + text.slice(1) : text;
}

function PhotoCreditSheet({ visible, onClose, photo, school }: { visible: boolean; onClose: () => void; photo: SchoolPhoto; school: Institution }) {
  const { color } = useTokens();
  const styles = useStyles();
  const open = (url: string | undefined, title: string) => {
    if (!url) return;
    onClose();
    openPortal(url, title);
  };
  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title="About this photo"
      subtitle={school.name}
      footer={
        <Button
          label="Suggest a photo of your campus"
          icon="camera"
          variant="secondary"
          onPress={() => {
            onClose();
            router.push({ pathname: '/school-photo/suggest', params: { school: school.id } });
          }}
        />
      }>
      {photo.live ? <LiveCredits live={photo.live} school={school} open={open} /> : (
        <>
          <View style={styles.rows}>
            {photo.subject || photo.title ? <CreditRow label="Shows" value={capitalise(photo.subject || photo.title || '')} /> : null}
            {photo.author ? <CreditRow label="Photo" value={photo.author} /> : null}
            {photo.licence ? <CreditRow label="Licence" value={photo.licence} onPress={photo.licenceUrl ? () => open(photo.licenceUrl, photo.licence) : undefined} /> : null}
            <CreditRow label="From" value={SOURCE_LABEL[photo.source]} onPress={photo.sourceLink ? () => open(photo.sourceLink, 'Photo source') : undefined} />
            {photo.permission ? <CreditRow label="Permission" value={`Used with permission from ${photo.permission.grantedBy}, ${photo.permission.date}`} /> : null}
          </View>
          <AppText variant="small" color={color.textMuted}>
            {photo.source === 'team'
              ? 'The School Vault team chose this photo. If it is wrong, suggest a better one.'
              : 'School Vault only shows photos that are free to use, or that the school has allowed. If this photo is wrong, suggest a better one.'}
          </AppText>
        </>
      )}
    </BottomSheet>
  );
}

/** A live Google Maps photo's credits: the photographer, the photo on Google Maps, and Google's report page. */
function LiveCredits({ live, school, open }: { live: NonNullable<SchoolPhoto['live']>; school: Institution; open: (url: string | undefined, title: string) => void }) {
  const { color } = useTokens();
  const styles = useStyles();
  return (
    <>
      <View style={styles.rows}>
        {live.authors.map((a) => (
          <CreditRow key={a.name} label="Photo" value={a.name} onPress={a.uri ? () => open(a.uri ?? undefined, a.name) : undefined} />
        ))}
        <CreditRow label="From" value="Google Maps" onPress={live.googleMapsUri ? () => open(live.googleMapsUri ?? undefined, 'Google Maps') : undefined} />
        {live.flagContentUri ? <CreditRow label="Wrong photo?" value="Report it to Google" onPress={() => open(live.flagContentUri ?? undefined, 'Report a photo')} /> : null}
      </View>
      <AppText variant="small" color={color.textMuted}>
        {school.acronym || school.name} has no approved photo in School Vault yet, so this one shows live from Google Maps. It isn&apos;t saved on your phone.
      </AppText>
    </>
  );
}

function CreditRow({ label, value, onPress }: { label: string; value: string; onPress?: () => void }) {
  const { color } = useTokens();
  const styles = useStyles();
  const body = (
    <>
      <AppText variant="small" color={color.textMuted} style={styles.rowLabel}>
        {label}
      </AppText>
      <AppText variant="body" color={onPress ? color.accent : color.text} style={styles.flex}>
        {value}
      </AppText>
      {onPress ? <Icon name="openExternal" size={14} color={color.accent} /> : null}
    </>
  );
  if (!onPress) return <View style={styles.row}>{body}</View>;
  return (
    <PressableScale scaleTo={0.98} onPress={onPress} accessibilityLabel={`${label}: ${value}. Open`} style={styles.row}>
      {body}
    </PressableScale>
  );
}

const useStyles = createStyles((_c, _scheme, { color }) => ({
  flex: { flex: 1 },
  badge: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.xxs,
    padding: space.sm,
    backgroundColor: color.cardHigh,
  },
  // Up to six letters ("UNILAG"), at their own size: they may use the badge's whole width.
  initials: { letterSpacing: 0.8, fontWeight: '700', textAlign: 'center', marginHorizontal: -space.sm },
  shrink: { flexShrink: 1 },
  iconShadow: { position: 'absolute', top: 1, left: 0, opacity: 0.4 },
  liveCredit: { maxWidth: '72%' },
  shadeBottom: { position: 'absolute', left: 0, right: 0, bottom: 0, height: '33.3%' },
  shadeLeft: { position: 'absolute', left: 0, top: 0, bottom: 0, width: '33.3%' },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: space.xxs + 1,
    maxWidth: '100%',
    minHeight: 26,
    paddingHorizontal: space.sm + space.xxs,
    borderRadius: radius.pill,
    backgroundColor: ON_PHOTO.pill,
    ...PHOTO_PILL_SHADOW,
  },
  pillRound: { width: 28, height: 28, paddingHorizontal: 0, justifyContent: 'center' },
  rows: { gap: space.xs },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 44 },
  rowLabel: { width: 84 },
}));
