import AsyncStorage from '@react-native-async-storage/async-storage';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import Svg, { Path, Rect } from 'react-native-svg';

import { Icon } from '@/components/icon';
import { AppText } from '@/components/text';
import type { Institution } from '@/data/institutions';
import { photoSource, SOURCE_LABEL, useSchoolPhoto, type SchoolPhoto } from '@/services/schoolPhotos';
import { createStyles, useMotion, useTokens } from '@/theme';
import { timing } from '@/theme/motion';
import { alpha, moduleAccent, radius, space, TOKENS } from '@/theme/tokens';
import { BottomSheet } from '@/ui/bottom-sheet';
import { Button } from '@/ui/button';
import { PressableScale } from '@/ui/pressable-scale';
import { ymd } from '@/utils/calendar';
import { openPortal } from '@/utils/portal';

/** The navy every photo overlay is made of, in light and dark mode alike, so white text reads. */
export const PHOTO_NAVY = TOKENS.dark.color.surface;

const FIRST_FADE = 300;
const CHANGE_FADE = 400;
const ZOOM_KEY = 'schoolvault:home-photo-zoom:v1';

/**
 * A school photo filling its card: its blurhash shows at once, the photo fades in over it (300 ms)
 * and, when the school changes, the new photo cross-fades over the old one (400 ms). With `zoom`
 * it drifts from 1 to 1.04 once, over 8 s, after it shows. Nothing loops.
 */
export function SchoolPhotoImage({ photo, zoom = false, onFail }: { photo: SchoolPhoto; zoom?: boolean; onFail?: (url: string) => void }) {
  const reduced = useMotion() === 'reduced';
  const [shown, setShown] = useState<string | null>(null);
  const scale = useSharedValue(1);
  const zoomed = useRef(false);
  const loaded = shown !== null;

  useEffect(() => {
    if (!zoom || !loaded || zoomed.current) return;
    zoomed.current = true;
    scale.set(withTiming(1.04, { duration: 8000, easing: Easing.out(Easing.quad) }));
    return () => cancelAnimation(scale);
  }, [zoom, loaded, scale]);

  const drift = useAnimatedStyle(() => ({ transform: [{ scale: scale.get() }] }));
  const fade = reduced ? timing.reduced : shown ? CHANGE_FADE : FIRST_FADE;

  return (
    <Animated.View style={[StyleSheet.absoluteFill, drift]} pointerEvents="none" importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      <Image
        source={photoSource(photo.url)}
        placeholder={photo.blurhash ? { blurhash: photo.blurhash } : undefined}
        placeholderContentFit="cover"
        contentFit="cover"
        transition={{ duration: fade, effect: 'cross-dissolve' }}
        cachePolicy="disk"
        onLoad={() => setShown(photo.url)}
        onError={() => onFail?.(photo.url)}
        style={StyleSheet.absoluteFill}
        accessible={false}
      />
    </Animated.View>
  );
}

/**
 * The photo a school card shows: `photo` is null with no approved photo, with Data saver on, or
 * once it failed to load (offline and not saved yet), and the card shows the badge instead.
 * `stored` is the approved photo either way.
 */
export function useCardPhoto(schoolId: string | null | undefined) {
  const { photo, show, dataSaver } = useSchoolPhoto(schoolId);
  const [failed, setFailed] = useState<string | null>(null);
  return { photo: show && photo && failed !== photo.url ? photo : null, stored: photo, dataSaver, onFail: setFailed };
}

/**
 * Whether Home's photo should take its slow zoom: the first time Home opens each day, on full
 * motion only.
 */
export function useDailyPhotoZoom() {
  const level = useMotion();
  const [zoom, setZoom] = useState(false);
  useEffect(() => {
    if (level !== 'full') return;
    let alive = true;
    const today = ymd(new Date());
    AsyncStorage.getItem(ZOOM_KEY)
      .then((day) => {
        if (!alive || day === today) return;
        setZoom(true);
        return AsyncStorage.setItem(ZOOM_KEY, today);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [level]);
  return zoom;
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
      <AppText variant="label" color={color.text} numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.2} style={styles.initials}>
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
function GateDrawing({ width, color }: { width: number; color: string }) {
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
      <PressableScale scaleTo={0.9} hitSlop={10} onPress={() => setOpen(true)} accessibilityLabel={`About this photo of ${school.acronym || school.name}`} style={[styles.credit, style]}>
        <Icon name="info" size={14} color={TOKENS.dark.color.text} />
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
      <View style={styles.rows}>
        {photo.subject || photo.title ? <CreditRow label="Shows" value={capitalise(photo.subject || photo.title || '')} /> : null}
        <CreditRow label="Photo" value={photo.author} />
        <CreditRow label="Licence" value={photo.licence} onPress={photo.licenceUrl ? () => open(photo.licenceUrl, photo.licence) : undefined} />
        <CreditRow label="From" value={SOURCE_LABEL[photo.source]} onPress={photo.sourceLink ? () => open(photo.sourceLink, 'Photo source') : undefined} />
        {photo.permission ? <CreditRow label="Permission" value={`Used with permission from ${photo.permission.grantedBy}, ${photo.permission.date}`} /> : null}
      </View>
      <AppText variant="small" color={color.textMuted}>
        School Vault only shows photos that are free to use, or that the school has allowed. If this photo is wrong, suggest a better one.
      </AppText>
    </BottomSheet>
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
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: color.borderStrong,
  },
  initials: { letterSpacing: 0.8, fontWeight: '700' },
  credit: {
    width: 26,
    height: 26,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: alpha(PHOTO_NAVY, 0.7),
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: alpha(TOKENS.dark.color.text, 0.3),
  },
  rows: { gap: space.xs },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, minHeight: 44 },
  rowLabel: { width: 84 },
}));
