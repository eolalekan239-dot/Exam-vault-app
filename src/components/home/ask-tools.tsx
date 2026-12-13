import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';

import { Icon, type IconName } from '@/components/icon';
import { createStyles, useMotion, useTokens } from '@/theme';
import { springs, timing } from '@/theme/motion';
import { moduleAccent, radius, space } from '@/theme/tokens';
import { PressableScale } from '@/ui/pressable-scale';
import { haptic } from '@/utils/haptics';

const TOOL = 32;
const SEND = 36;
// Small to look at, still 44 points to hit.
const TOOL_SLOP = (44 - TOOL) / 2;
const SEND_SLOP = (44 - SEND) / 2;

export type AskToolHandlers = {
  /** Open the full SchoolVault AI chat. */
  onSparkle: () => void;
  onMic: () => void;
  onAttach: () => void;
  onSend: () => void;
};

/**
 * The bottom row of the AI box, as in Thumbtack's "How can we help?": three small round tools on
 * the left (the full chat, the microphone, attach) and the send arrow on the right, which springs
 * in once there is something to send.
 */
export function AskTools({ onSparkle, onMic, onAttach, onSend, ready }: AskToolHandlers & { ready: boolean }) {
  const { accents, color } = useTokens();
  const styles = useStyles();
  return (
    <View style={styles.row} pointerEvents="box-none">
      <ToolButton icon="sparkles" color={accents[moduleAccent.ai].fg} label="Open SchoolVault AI" onPress={onSparkle} />
      <ToolButton icon="mic" color={color.textMuted} label="Ask by voice" onPress={onMic} />
      <ToolButton icon="attachment" color={color.textMuted} label="Attach a photo, file or link" onPress={onAttach} />
      <View style={styles.flex} pointerEvents="none" />
      <SendButton ready={ready} onPress={onSend} />
    </View>
  );
}

function ToolButton({ icon, color, label, onPress }: { icon: IconName; color: string; label: string; onPress: () => void }) {
  const styles = useStyles();
  return (
    <PressableScale
      scaleTo={0.92}
      hitSlop={TOOL_SLOP}
      onPress={() => {
        haptic.tap();
        onPress();
      }}
      accessibilityLabel={label}
      style={styles.tool}>
      <Icon name={icon} size={16} color={color} />
    </PressableScale>
  );
}

/**
 * A faint arrow while the box is empty; the blue send button scales in over it as soon as there is
 * text, and back out when the text goes. Reduced motion fades it instead.
 */
function SendButton({ ready, onPress }: { ready: boolean; onPress: () => void }) {
  const { color } = useTokens();
  const styles = useStyles();
  const reduced = useMotion() === 'reduced';
  const shown = useSharedValue(ready ? 1 : 0);

  useEffect(() => {
    const to = ready ? 1 : 0;
    shown.set(reduced ? withTiming(to, { duration: timing.reduced }) : withSpring(to, springs.press));
  }, [ready, reduced, shown]);

  const pop = useAnimatedStyle(() => {
    const value = shown.get();
    const opacity = Math.max(0, Math.min(1, value));
    return reduced ? { opacity } : { opacity, transform: [{ scale: 0.4 + 0.6 * value }] };
  });

  return (
    <View style={styles.sendSlot}>
      {/* Taps on the faint arrow fall through to the box under it. */}
      <View style={styles.sendIdle} pointerEvents="none">
        <Icon name="arrowUp" size={18} color={color.textFaint} />
      </View>
      <Animated.View style={[StyleSheet.absoluteFill, pop]} pointerEvents={ready ? 'auto' : 'none'}>
        <PressableScale
          scaleTo={0.92}
          hitSlop={SEND_SLOP}
          disabled={!ready}
          onPress={() => {
            haptic.success();
            onPress();
          }}
          accessibilityLabel="Send to SchoolVault AI"
          accessibilityElementsHidden={!ready}
          importantForAccessibility={ready ? 'auto' : 'no-hide-descendants'}
          style={styles.send}>
          <Icon name="arrowUp" size={18} color={color.white} />
        </PressableScale>
      </Animated.View>
    </View>
  );
}

const useStyles = createStyles((_c, _scheme, { color }) => ({
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.xs + space.xxs },
  tool: {
    width: TOOL,
    height: TOOL,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: color.border,
    backgroundColor: color.card,
  },
  sendSlot: { width: SEND, height: SEND },
  sendIdle: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.cardHigh,
  },
  send: {
    width: SEND,
    height: SEND,
    borderRadius: radius.pill,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.primary,
  },
}));
