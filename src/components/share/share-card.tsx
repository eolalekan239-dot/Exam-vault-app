/**
 * One card for every share, in chats, the feed and the share sheet: an icon tile in the type's
 * colour, the title, one meta line, one primary action and a ⋯ menu. A place shows its map, a
 * live location a pulsing dot, a timetable up to three colour-coded blocks, a task list its
 * progress. It draws from the snapshot the message or post keeps, so it shows offline; the
 * actions open the ShareRouter, which loads the whole share.
 */
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { Icon } from '@/components/icon';
import { MenuSheet } from '@/components/menu-sheet';
import { MapThumb } from '@/components/share/map-thumb';
import { AppText } from '@/components/text';
import { moreActions, primaryAction, SHARE_LOOK, type ShareActionKey } from '@/services/share/actions';
import { kindLabel, metaLine, type SharePreview } from '@/services/share/model';
import { useMotion } from '@/theme';
import { pulse } from '@/theme/motion';
import { accents, alpha, categoryAccent, color, radius, space, tint, type Category } from '@/theme/tokens';
import { IconButton } from '@/ui/button';
import { IconTile } from '@/ui/icon-tile';
import { PressableScale } from '@/ui/pressable-scale';
import { KIND_CATEGORY } from '@/utils/calendar';
import { haptic } from '@/utils/haptics';

/** The colour group of a block's kind: classes are lectures, labs and tutorials too. */
function blockCategory(kind: string): Category {
  if (kind in KIND_CATEGORY) return KIND_CATEGORY[kind as keyof typeof KIND_CATEGORY];
  return kind === 'study' ? 'study' : 'lecture';
}

/** Opens a share in the ShareRouter, running an action once it has loaded. */
export function openShare(id: string, run?: ShareActionKey) {
  router.push({ pathname: '/s/[id]', params: run ? { id, run } : { id } });
}

export function ShareCard({
  preview,
  mine,
  meters,
  sending,
  problem,
  onRetry,
  onRemove,
  onPress,
  onAction,
  onLongPress,
  still,
  style,
}: {
  preview: SharePreview;
  /** The student's own share: its menu can delete it. */
  mine?: boolean;
  /** How far a shared place is from the student, when known. */
  meters?: number | null;
  /** Waiting to be sent (made offline). */
  sending?: boolean;
  /** Sending stopped: why. */
  problem?: string;
  onRetry?: () => void;
  onRemove?: () => void;
  /** Tapping the card; opens the share by default. */
  onPress?: () => void;
  /** Running an action; opens the share with it by default. */
  onAction?: (key: ShareActionKey) => void;
  /** A long press (in a chat: the message's own menu). */
  onLongPress?: () => void;
  /** The share sheet's preview of what's about to be sent: no actions. */
  still?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const [menu, setMenu] = useState(false);
  const look = SHARE_LOOK[preview.type];
  const hue = accents[look.accent];
  const primary = primaryAction(preview);
  const more = moreActions(preview, !!mine);
  const waiting = sending || !!problem;
  const act = (key: ShareActionKey) => (onAction ? onAction(key) : openShare(preview.id, key));
  const open = onPress ?? (() => openShare(preview.id));
  const meta = metaLine(preview, meters);
  const p = preview.peek;

  const interactive = !still && !waiting;
  const showMore = interactive && more.length > 0;
  const hasMap = preview.type === 'location' && p.lat !== undefined && p.lon !== undefined;
  // The ⋯ button sits over the card's top row, beside the part that opens it rather than inside it
  // (a button inside a button is invalid on the web and confusing to screen readers).
  const mediaHeight = hasMap ? MAP_HEIGHT : preview.type === 'live_location' ? LIVE_HEIGHT : 0;

  // The part of the card that opens it.
  const top = (
    <>
      {hasMap ? <MapThumb lat={p.lat!} lon={p.lon!} category={p.category} height={MAP_HEIGHT} /> : null}
      {preview.type === 'live_location' ? <LiveHeader /> : null}
      <View style={styles.head}>
        <IconTile emblem={preview.type === 'location' || preview.type === 'live_location' ? undefined : look.emblem} icon={look.icon} accent={look.accent} size={42} />
        <View style={styles.text}>
          <AppText variant="bodyStrong" numberOfLines={2}>
            {preview.title}
          </AppText>
          {meta ? (
            <AppText variant="small" color={color.textMuted} tabular numberOfLines={1}>
              {meta}
            </AppText>
          ) : null}
        </View>
        {showMore ? <View style={styles.moreRoom} /> : null}
      </View>
      {preview.type === 'schedule' && p.blocks?.length ? (
        <View style={styles.blocks}>
          {p.blocks.map((block, i) => {
            const category = blockCategory(block.kind);
            const blockHue = accents[categoryAccent[category]];
            return (
              <View key={i} style={[styles.block, { backgroundColor: tint(categoryAccent[category], 0.12), borderLeftColor: blockHue.fg }]}>
                <AppText variant="label" numberOfLines={1} style={styles.flex}>
                  {block.title}
                </AppText>
                <AppText variant="caption" color={color.textMuted} tabular numberOfLines={1}>
                  {block.when || kindLabel(block.kind)}
                </AppText>
              </View>
            );
          })}
        </View>
      ) : null}
      {preview.type === 'task_list' && p.count ? <Progress done={p.done ?? 0} total={p.count} fg={hue.fg} /> : null}
      {preview.summary && preview.type !== 'schedule' ? (
        <AppText variant="small" color={color.textMuted} numberOfLines={2} style={styles.summary}>
          {preview.summary}
        </AppText>
      ) : null}
    </>
  );

  // What sits under it: the sending state, or the primary action.
  const foot = (
    <>
      {waiting ? (
        <View style={styles.state}>
          <Icon name={problem ? 'info' : 'clock'} size={14} color={problem ? color.danger : color.textMuted} />
          <AppText variant="caption" color={problem ? color.danger : color.textMuted} style={styles.flex} numberOfLines={3}>
            {problem ?? 'Sending… it goes when you’re back online.'}
          </AppText>
        </View>
      ) : null}
      {problem && (onRetry || onRemove) ? (
        <View style={styles.row}>
          {onRetry ? <SmallAction label="Try again" icon="retry" fg={hue.fg} onPress={onRetry} /> : null}
          {onRemove ? <SmallAction label="Remove" icon="trash" fg={color.danger} onPress={onRemove} /> : null}
        </View>
      ) : null}
      {interactive ? (
        <PressableScale
          onPress={() => {
            haptic.tap();
            act(primary.key);
          }}
          accessibilityRole="button"
          accessibilityLabel={`${primary.label}: ${preview.title}`}
          style={[styles.primary, { backgroundColor: tint(look.accent, 0.16), borderColor: alpha(hue.fg, 0.3) }]}>
          <Icon name={primary.icon} size={16} color={hue.fg} />
          <AppText variant="label" color={hue.fg} numberOfLines={1}>
            {primary.label}
          </AppText>
        </PressableScale>
      ) : null}
    </>
  );

  return (
    <>
      <View style={[styles.card, { borderColor: alpha(hue.fg, 0.22) }, waiting && styles.waiting, style]}>
        {interactive ? (
          <PressableScale
            onPress={open}
            onLongPress={onLongPress}
            delayLongPress={350}
            scaleTo={0.985}
            accessibilityLabel={`${look.noun}: ${preview.title}. ${meta}`}
            accessibilityHint={onLongPress ? 'Opens it. Long press for message options' : 'Opens it'}
            style={styles.top}>
            {top}
          </PressableScale>
        ) : (
          <View style={styles.top} accessible accessibilityLabel={`${look.noun}: ${preview.title}${meta ? `. ${meta}` : ''}`}>
            {top}
          </View>
        )}
        {showMore ? (
          <View style={[styles.more, { top: mediaHeight + space.md + 4 }]}>
            <IconButton icon="more" variant="ghost" size={MORE_SIZE} label={`More for ${preview.title}`} onPress={() => setMenu(true)} />
          </View>
        ) : null}
        {foot}
      </View>
      {menu ? (
        <MenuSheet
          visible
          title={preview.title}
          accent={look.accent}
          onClose={() => setMenu(false)}
          items={more.map((a) => ({ label: a.label, icon: a.icon, tone: a.key === 'delete' ? 'danger' : undefined, onPress: () => act(a.key) }))}
        />
      ) : null}
    </>
  );
}

const MAP_HEIGHT = 104;
const LIVE_HEIGHT = 72;
const MORE_SIZE = 34;

function SmallAction({ label, icon, fg, onPress }: { label: string; icon: 'retry' | 'trash'; fg: string; onPress: () => void }) {
  return (
    <PressableScale onPress={onPress} accessibilityRole="button" accessibilityLabel={label} hitSlop={6} style={styles.small}>
      <Icon name={icon} size={14} color={fg} />
      <AppText variant="label" color={fg}>
        {label}
      </AppText>
    </PressableScale>
  );
}

function Progress({ done, total, fg }: { done: number; total: number; fg: string }) {
  const share = Math.max(0, Math.min(1, total ? done / total : 0));
  return (
    <View style={styles.progressRow} accessibilityLabel={`${done} of ${total} done`} accessible>
      <View style={styles.track}>
        <View style={[styles.fill, { width: `${Math.round(share * 100)}%`, backgroundColor: fg }]} />
      </View>
      <AppText variant="caption" color={color.textMuted} tabular>
        {done}/{total} done
      </AppText>
    </View>
  );
}

/** Live location's header: a green dot with a ring that pulses (still when motion is reduced). */
function LiveHeader() {
  const level = useMotion();
  const ring = useSharedValue(0);
  useEffect(() => {
    if (level === 'reduced') return;
    ring.value = pulse();
    return () => {
      ring.value = withTiming(0, { duration: 0 });
    };
  }, [level, ring]);
  const ringStyle = useAnimatedStyle(() => ({ opacity: 0.55 * (1 - ring.value), transform: [{ scale: 1 + ring.value * 1.6 }] }));
  const green = accents.green;
  return (
    <View style={[styles.live, { backgroundColor: tint('green', 0.1) }]} aria-hidden>
      <View style={styles.dotWrap}>
        <Animated.View style={[styles.ring, { backgroundColor: green.fg }, ringStyle]} />
        <View style={[styles.dot, { backgroundColor: green.fg, borderColor: color.bg }]} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    width: '100%',
    maxWidth: 360,
    borderRadius: radius.card,
    borderWidth: StyleSheet.hairlineWidth,
    backgroundColor: color.card,
    overflow: 'hidden',
    gap: space.sm,
    paddingBottom: space.md,
  },
  waiting: { opacity: 0.82 },
  top: { gap: space.sm },
  more: { position: 'absolute', right: space.sm },
  moreRoom: { width: MORE_SIZE - space.xs },
  head: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.md, paddingTop: space.md },
  text: { flex: 1, minWidth: 0, gap: 2 },
  flex: { flex: 1, minWidth: 0 },
  blocks: { gap: space.xs, paddingHorizontal: space.md },
  block: { flexDirection: 'row', alignItems: 'center', gap: space.sm, borderLeftWidth: 3, borderRadius: radius.sm, paddingVertical: 6, paddingHorizontal: space.sm },
  summary: { paddingHorizontal: space.md },
  state: { flexDirection: 'row', alignItems: 'flex-start', gap: space.xs, paddingHorizontal: space.md },
  row: { flexDirection: 'row', gap: space.lg, paddingHorizontal: space.md },
  small: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 32 },
  primary: {
    marginHorizontal: space.md,
    minHeight: 40,
    borderRadius: radius.button,
    borderWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.xs,
    paddingHorizontal: space.md,
  },
  progressRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.md },
  track: { flex: 1, height: 6, borderRadius: 3, backgroundColor: color.cardHigh, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: 3 },
  live: { height: LIVE_HEIGHT, alignItems: 'center', justifyContent: 'center' },
  dotWrap: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  ring: { position: 'absolute', width: 18, height: 18, borderRadius: 9 },
  dot: { width: 18, height: 18, borderRadius: 9, borderWidth: 3 },
});
