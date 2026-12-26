import { Image } from 'expo-image';
import { useMemo, useState, type ReactNode } from 'react';
import { TextInput, View, type StyleProp, type ViewStyle } from 'react-native';

import { Icon } from '@/components/icon';
import { AppText } from '@/components/text';
import { createStyles, useScheme, useTokens } from '@/theme';
import { alpha, type as t, noFocusRing, radius, size, softShadow, space } from '@/theme/tokens';
import { PressableScale } from '@/ui/pressable-scale';
import { haptic } from '@/utils/haptics';

/** A centred time between groups of messages ("9:16 AM", "Yesterday"). */
export function ChatTimestamp({ label }: { label: string }) {
  const { color } = useTokens();
  const styles = useStyles();
  return (
    <AppText variant="caption" color={color.textFaint} tabular style={styles.stamp}>
      {label}
    </AppText>
  );
}

/**
 * One message. Theirs sit left on a dark card with a small avatar; yours sit right in blue
 * with white text. The corner nearest the sender is tighter, so a run of bubbles reads as one
 * voice. `image` shows a photo above the text.
 */
export function ChatBubble({
  text,
  mine,
  avatar,
  image,
  time,
  pending,
  failed,
  onLongPress,
  onPressImage,
  children,
  footer,
  accessibilityLabel,
}: {
  text?: string;
  mine?: boolean;
  /** Theirs only: the sender's face, shown beside the bubble. */
  avatar?: ReactNode;
  image?: { uri: string; width?: number; height?: number } | null;
  time?: string;
  pending?: boolean;
  failed?: boolean;
  onLongPress?: () => void;
  onPressImage?: () => void;
  /** Extra content inside the bubble (a voice note). */
  children?: ReactNode;
  /** Content under the bubble, outside its long-press area, so it can be a button itself (a link card). */
  footer?: ReactNode;
  accessibilityLabel?: string;
}) {
  const { color } = useTokens();
  const styles = useStyles();
  const ratio = image?.width && image?.height ? image.width / image.height : 1;
  return (
    <View style={[styles.line, mine ? styles.lineMine : null]}>
      {!mine ? <View style={styles.avatarSlot}>{avatar}</View> : null}
      <View style={[styles.stack, mine ? styles.stackMine : null]}>
        {image ? (
          <PressableScale onPress={onPressImage} disabled={!onPressImage} accessibilityLabel="Photo" style={styles.imageWrap}>
            <Image source={{ uri: image.uri }} style={[styles.image, { aspectRatio: Math.max(0.6, Math.min(1.6, ratio)) }]} contentFit="cover" transition={150} />
          </PressableScale>
        ) : null}
        {(text || children) && onLongPress ? (
          <PressableScale
            scaleTo={0.98}
            delayLongPress={350}
            onLongPress={onLongPress}
            accessibilityLabel={accessibilityLabel ?? text}
            accessibilityHint="Long press for options"
            style={[styles.bubble, mine ? styles.mine : styles.theirs, pending && styles.pending]}>
            {text ? (
              <AppText variant="body" color={mine ? color.white : color.text}>
                {text}
              </AppText>
            ) : null}
            {children}
          </PressableScale>
        ) : text || children ? (
          // Without a long press the bubble is a plain view, so a voice note's play button inside it isn't a button in a button.
          <View style={[styles.bubble, mine ? styles.mine : styles.theirs, pending && styles.pending]}>
            {text ? (
              <AppText variant="body" color={mine ? color.white : color.text} selectable accessibilityLabel={accessibilityLabel}>
                {text}
              </AppText>
            ) : null}
            {children}
          </View>
        ) : null}
        {footer}
        {time || pending || failed ? (
          <AppText variant="caption" color={failed ? color.danger : color.textFaint} tabular style={mine ? styles.metaMine : styles.meta}>
            {failed ? 'Not sent' : pending ? 'Sending…' : time}
          </AppText>
        ) : null}
      </View>
    </View>
  );
}

/** Bar heights for a voice note's waveform: steady for the same note, varied between notes. */
function waveform(seed: number, bars: number) {
  const heights: number[] = [];
  let x = Math.floor(seed * 9973) % 2147483647 || 1;
  for (let i = 0; i < bars; i++) {
    x = (x * 16807) % 2147483647;
    const wave = Math.sin((i / bars) * Math.PI);
    heights.push(0.25 + 0.75 * ((x % 1000) / 1000) * (0.45 + 0.55 * wave));
  }
  return heights;
}

export function voiceDuration(seconds: number) {
  const s = Math.max(0, Math.round(seconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/**
 * A voice note: play/pause, a waveform that fills as it plays, and the length in even-width
 * digits. Pass `progress` (0–1) while playing.
 */
export function VoiceNoteBubble({
  seconds,
  playing,
  progress = 0,
  onToggle,
  mine,
  seed,
  style,
}: {
  seconds: number;
  playing: boolean;
  progress?: number;
  onToggle: () => void;
  mine?: boolean;
  /** Anything stable per note (its length works) so the waveform doesn't change between renders. */
  seed?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const { color } = useTokens();
  const styles = useStyles();
  const bars = useMemo(() => waveform(seed ?? seconds + 1, 28), [seed, seconds]);
  const fg = mine ? color.white : color.text;
  const dim = mine ? alpha(color.white, 0.45) : alpha(color.text, 0.35);
  const played = Math.round(progress * bars.length);
  return (
    <View style={[styles.voice, style]}>
      <PressableScale
        scaleTo={0.9}
        onPress={() => {
          haptic.tap();
          onToggle();
        }}
        hitSlop={8}
        accessibilityLabel={playing ? 'Pause voice note' : `Play voice note, ${voiceDuration(seconds)}`}
        style={[styles.voicePlay, { backgroundColor: mine ? alpha(color.white, 0.2) : color.cardHigh }]}>
        <Icon name={playing ? 'pause' : 'play'} size={16} color={fg} />
      </PressableScale>
      <View style={styles.wave} aria-hidden>
        {bars.map((h, i) => (
          <View key={i} style={[styles.waveBar, { height: 4 + h * 22, backgroundColor: i < played ? fg : dim }]} />
        ))}
      </View>
      <AppText variant="caption" color={fg} tabular>
        {voiceDuration(playing ? seconds * (1 - progress) : seconds)}
      </AppText>
    </View>
  );
}

/**
 * The message composer: an optional round mic button, a pill field with photo and camera
 * buttons inside it, and a blue send button that appears once there's text.
 */
export function Composer({
  value,
  onChangeText,
  onSend,
  onMic,
  onGallery,
  onCamera,
  onLink,
  linkActive,
  onAttach,
  attachLabel = 'Send a photo, video, link, place, timetable or PDF',
  placeholder = 'Message',
  sending,
  disabled,
  sendDisabled,
  attachDisabled = disabled,
  maxLength = 1000,
  onFocus,
  style,
}: {
  value: string;
  onChangeText: (text: string) => void;
  onSend: () => void;
  onMic?: () => void;
  onGallery?: () => void;
  onCamera?: () => void;
  /** Shows a link button in the field; `linkActive` lights it while a link is being added. */
  onLink?: () => void;
  linkActive?: boolean;
  /** Shows a "+" button before the field, for sharing things from the app into the chat. */
  onAttach?: () => void;
  attachLabel?: string;
  placeholder?: string;
  sending?: boolean;
  disabled?: boolean;
  /** Keeps the field editable but the send button off, e.g. while a link in it can't be sent. */
  sendDisabled?: boolean;
  /** The "+" button's own switch; it follows `disabled` unless set (shares can queue offline). */
  attachDisabled?: boolean;
  maxLength?: number;
  /** When the field is tapped, before the keyboard opens. */
  onFocus?: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  const scheme = useScheme();
  const { color } = useTokens();
  const styles = useStyles();
  const [focused, setFocused] = useState(false);
  const ready = value.trim().length > 0 && !sending && !disabled && !sendDisabled;
  return (
    <View style={[styles.composer, style]}>
      {onMic ? (
        <PressableScale scaleTo={0.92} onPress={onMic} disabled={disabled} accessibilityLabel="Record a voice note" style={styles.round}>
          <Icon name="mic" size={20} color={color.white} />
        </PressableScale>
      ) : null}
      {onAttach ? (
        <PressableScale
          scaleTo={0.92}
          onPress={onAttach}
          disabled={attachDisabled}
          accessibilityLabel={attachLabel}
          style={[styles.round, styles.attach, attachDisabled && styles.disabled]}>
          <Icon name="plus" size={22} color={color.text} />
        </PressableScale>
      ) : null}
      <View style={[styles.field, focused && styles.fieldFocused, disabled && styles.disabled]}>
        <TextInput
          value={value}
          onChangeText={onChangeText}
          placeholder={placeholder}
          placeholderTextColor={color.textFaint}
          selectionColor={color.accent}
          cursorColor={color.accent}
          keyboardAppearance={scheme}
          multiline
          maxLength={maxLength}
          editable={!disabled}
          accessibilityLabel={placeholder}
          onFocus={() => {
            setFocused(true);
            onFocus?.();
          }}
          onBlur={() => setFocused(false)}
          style={styles.input}
        />
        {onLink ? (
          <PressableScale
            scaleTo={0.9}
            hitSlop={8}
            onPress={onLink}
            disabled={disabled}
            accessibilityLabel={linkActive ? 'Remove the link' : 'Add a link'}
            accessibilityState={{ selected: !!linkActive }}
            style={styles.inline}>
            <Icon name="link" size={20} color={linkActive ? color.accent : color.textMuted} />
          </PressableScale>
        ) : null}
        {onGallery ? (
          <PressableScale scaleTo={0.9} hitSlop={8} onPress={onGallery} disabled={disabled} accessibilityLabel="Add a photo" style={styles.inline}>
            <Icon name="image" size={20} color={color.textMuted} />
          </PressableScale>
        ) : null}
        {onCamera ? (
          <PressableScale scaleTo={0.9} hitSlop={8} onPress={onCamera} disabled={disabled} accessibilityLabel="Take a photo" style={styles.inline}>
            <Icon name="camera" size={20} color={color.textMuted} />
          </PressableScale>
        ) : null}
      </View>
      {value.trim() ? (
        <PressableScale
          scaleTo={0.92}
          onPress={() => {
            if (!ready) return;
            haptic.tap();
            onSend();
          }}
          disabled={!ready}
          accessibilityLabel="Send"
          accessibilityState={{ disabled: !ready, busy: !!sending }}
          style={[styles.round, !ready && styles.disabled]}>
          <Icon name="arrowUp" size={20} color={color.white} />
        </PressableScale>
      ) : null}
    </View>
  );
}

/** One line of text, centred in a touch-sized composer. */
const INPUT_PAD = (size.touch - t.body.lineHeight) / 2;

const useStyles = createStyles((_c, scheme, { color }) => ({
  stamp: { textAlign: 'center', marginVertical: space.sm },
  line: { flexDirection: 'row', alignItems: 'flex-end', gap: space.sm, marginVertical: space.xxs },
  lineMine: { justifyContent: 'flex-end' },
  avatarSlot: { width: 28 },
  stack: { maxWidth: '78%', gap: space.xs, alignItems: 'flex-start' },
  stackMine: { alignItems: 'flex-end' },
  bubble: { paddingHorizontal: space.md, paddingVertical: space.sm, borderRadius: radius.card, gap: space.sm },
  theirs: { backgroundColor: color.card, borderBottomLeftRadius: 6, ...softShadow(scheme) },
  mine: { backgroundColor: color.primary, borderBottomRightRadius: 6 },
  pending: { opacity: 0.7 },
  meta: { marginLeft: space.sm },
  metaMine: { marginRight: space.sm },
  imageWrap: { borderRadius: 18, overflow: 'hidden' },
  image: { width: 220, maxWidth: '100%', backgroundColor: color.cardHigh },
  voice: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minWidth: 200 },
  voicePlay: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  wave: { flex: 1, height: 28, flexDirection: 'row', alignItems: 'center', gap: space.xxs },
  waveBar: { flex: 1, borderRadius: 2 },
  composer: { flexDirection: 'row', alignItems: 'flex-end', gap: space.sm },
  round: {
    width: size.touch,
    height: size.touch,
    borderRadius: size.touch / 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.primary,
  },
  attach: { backgroundColor: color.fill},
  field: {
    flex: 1,
    minHeight: size.touch,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    paddingLeft: space.lg,
    paddingRight: space.sm,
    borderRadius: 22,
    backgroundColor: color.card,
    ...softShadow(scheme),
  },
  fieldFocused: { borderColor: color.accent },
  input: { flex: 1, ...t.body, color: color.text, paddingTop: INPUT_PAD, paddingBottom: INPUT_PAD, maxHeight: 120, ...noFocusRing },
  inline: { width: 34, height: 34, alignItems: 'center', justifyContent: 'center' },
  disabled: { opacity: 0.45 },
}));
