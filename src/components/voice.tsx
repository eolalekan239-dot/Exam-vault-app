import { setAudioModeAsync, useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { StyleSheet, View } from 'react-native';

import { Icon } from '@/components/icon';
import { ProgressBar } from '@/components/motion';
import { PressableScale } from '@/components/pressable-scale';
import { AppText } from '@/components/text';
import { IconButton } from '@/components/ui';
import { Radius, Spacing } from '@/constants/theme';
import { voiceClock } from '@/utils/time';
import { createStyles, useColors } from '@/theme';
import { space } from '@/theme/tokens';

const BARS = 5;

/**
 * Shown while the microphone records: a red dot, the time so far against the limit, a level
 * meter, and buttons to throw it away or finish.
 */
export function RecordingBar({
  seconds,
  level,
  maxSeconds,
  label = 'Listening…',
  onCancel,
  onDone,
  doneLabel = 'Done',
}: {
  seconds: number;
  level: number;
  maxSeconds: number;
  label?: string;
  onCancel: () => void;
  onDone: () => void;
  doneLabel?: string;
}) {
  const styles = useStyles();
  const colors = useColors();
  const nearLimit = maxSeconds - seconds <= 15;
  return (
    <View style={styles.bar} accessibilityLabel={`Recording, ${voiceClock(seconds)}`}>
      <IconButton icon="close" label="Cancel the recording" onPress={onCancel} size={40} color={colors.textMuted} />
      <View style={styles.middle}>
        <View style={styles.dot} />
        <AppText variant="smallStrong" style={styles.time}>
          {voiceClock(seconds)}
        </AppText>
        <View style={styles.meter}>
          {Array.from({ length: BARS }, (_, i) => (
            <View key={i} style={[styles.meterBar, { height: 4 + Math.round(level * 16 * (1 - Math.abs(i - 2) * 0.22)) }]} />
          ))}
        </View>
        <AppText variant="small" numberOfLines={1} style={styles.flex} color={nearLimit ? colors.danger : colors.textSecondary}>
          {nearLimit ? `Stops at ${voiceClock(maxSeconds)}` : label}
        </AppText>
      </View>
      <PressableScale onPress={onDone} accessibilityRole="button" accessibilityLabel={doneLabel} hitSlop={6} style={styles.done}>
        <Icon name="check" size={18} color={colors.onAccent} />
      </PressableScale>
    </View>
  );
}

/** Plays a voice note: play and pause, how far in, and the length. */
export function VoicePlayer({ uri, seconds }: { uri: string; seconds: number }) {
  const styles = useStyles();
  const colors = useColors();
  const player = useAudioPlayer(uri);
  const status = useAudioPlayerStatus(player);
  const length = status.duration > 0 ? status.duration : seconds;
  const at = Math.min(status.currentTime, length);
  const atEnd = length > 0 && at >= length - 0.25;

  const toggle = async () => {
    if (status.playing) {
      player.pause();
      return;
    }
    // Plays out loud even with the iPhone's silent switch on.
    await setAudioModeAsync({ playsInSilentMode: true }).catch(() => {});
    if (status.didJustFinish || atEnd) await player.seekTo(0);
    player.play();
  };

  return (
    <View style={styles.player}>
      <PressableScale
        onPress={toggle}
        accessibilityRole="button"
        accessibilityLabel={status.playing ? 'Pause the voice note' : 'Play the voice note'}
        hitSlop={6}
        style={styles.play}>
        <Icon name={status.playing ? 'pause' : 'play'} size={18} color={colors.onAccent} />
      </PressableScale>
      <View style={styles.flex}>
        <ProgressBar value={length > 0 ? at / length : 0} height={4} />
        <View style={styles.times}>
          <AppText variant="caption">{voiceClock(at)}</AppText>
          <AppText variant="caption">{voiceClock(length)}</AppText>
        </View>
      </View>
      <Icon name="waveform" size={18} color={colors.accent} />
    </View>
  );
}

const useStyles = createStyles((c) => ({
  flex: { flex: 1 },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    minHeight: 48,
    paddingHorizontal: space.xs,
    borderRadius: Radius.pill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.borderStrong,
    backgroundColor: c.surface,
  },
  middle: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: c.danger },
  time: { minWidth: 38, fontVariant: ['tabular-nums'] },
  meter: { flexDirection: 'row', alignItems: 'center', gap: space.xxs, height: 20 },
  meterBar: { width: 3, borderRadius: 2, backgroundColor: c.accent },
  done: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: c.accent },
  player: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    padding: Spacing.md,
    borderRadius: Radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.borderStrong,
    backgroundColor: c.surfaceRaised,
  },
  play: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: c.accent },
  times: { flexDirection: 'row', justifyContent: 'space-between', marginTop: space.xs },
}));
