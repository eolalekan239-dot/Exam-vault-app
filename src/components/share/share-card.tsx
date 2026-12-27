/**
 * One card for every share, in chats, the feed and the share sheet: an icon tile in the type's
 * colour, the title, one meta line, one primary action and a ⋯ menu. A place shows its map, a
 * live location a pulsing dot, a timetable up to three colour-coded blocks, a task list its
 * progress, a photo itself (unless Data saver is on), a video a tile with its length (it loads
 * only when played), a link its site. It draws from the snapshot the message or post keeps, so it
 * shows offline; the actions open the ShareRouter, which loads the whole share.
 */
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { Icon } from '@/components/icon';
import { MenuSheet } from '@/components/menu-sheet';
import { mediaRatio, PhotoThumb, VideoTile } from '@/components/share/chat-media';
import { MapThumb } from '@/components/share/map-thumb';
import { AppText } from '@/components/text';
import { useNow } from '@/hooks/use-now';
import { moreActions, primaryAction, SHARE_LOOK, type ShareActionKey } from '@/services/share/actions';
import { ago, clock, stopLive, timeLeft, useLastKnownPosition, useLivePoint, useLiveSession } from '@/services/share/live';
import { kindLabel, metaLine, type SharePreview } from '@/services/share/model';
import { useStore } from '@/store/app-store';
import { createStyles, useMotion, useTokens } from '@/theme';
import { pulse } from '@/theme/motion';
import { categoryAccent, quietSurface, radius, space, tint, type Category } from '@/theme/tokens';
import { IconButton } from '@/ui/button';
import { IconTile } from '@/ui/icon-tile';
import { useOnCard } from '@/ui/on-card';
import { PressableScale } from '@/ui/pressable-scale';
import { KIND_CATEGORY } from '@/utils/calendar';
import { distanceMeters, formatDistance, walkMinutes } from '@/utils/geo';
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
  localUri,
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
  /** A photo still on this phone (the share sheet's preview), shown instead of asking for it. */
  localUri?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const { accents, color, scheme } = useTokens();
  const onCard = useOnCard();
  const styles = useStyles();
  const { data } = useStore();
  const [menu, setMenu] = useState(false);
  // Data saver: a photo waits for a tap, which loads it here; the next tap opens it.
  const [tapped, setTapped] = useState(false);
  const [mediaH, setMediaH] = useState(0);
  const look = SHARE_LOOK[preview.type];
  const hue = accents[look.accent];
  const waiting = sending || !!problem;
  const live = useLiveCard(preview, !!mine, !still && !waiting);
  const ended = live?.state === 'ended';
  const primary = primaryAction(preview, !!mine);
  const more = moreActions(preview, !!mine);
  const act = (key: ShareActionKey) => {
    if (onAction) return onAction(key);
    // Stopping a live location happens right here: nothing to open first.
    if (key === 'stop') {
      haptic.tap();
      stopLive(preview.id).catch(() => {});
      return;
    }
    openShare(preview.id, key);
  };
  const p = preview.peek;
  const isPhoto = preview.type === 'photo';
  const isMedia = isPhoto || preview.type === 'video';
  const loadPhoto = !data.dataSaver || tapped;
  const open =
    onPress ??
    (() => {
      if (isPhoto && !loadPhoto) return setTapped(true);
      // A photo, video or link opens straight into it; the rest open their preview.
      if (isMedia) return act('view');
      if (preview.type === 'link') return act('open');
      openShare(preview.id);
    });
  const meta = live?.meta ?? metaLine(preview, meters);
  const spoken = live?.spoken ?? meta;
  const named = preview.title && preview.title !== look.noun ? `${look.noun}: ${preview.title}` : look.noun;

  const interactive = !still && !waiting;
  // An ended live location has nothing left to do but open (which says it ended).
  const showMore = interactive && !ended && more.length > 0;
  const hasMap = preview.type === 'location' && p.lat !== undefined && p.lon !== undefined;
  // The ⋯ button sits over the card's top row, beside the part that opens it rather than inside it
  // (a button inside a button is invalid on the web and confusing to screen readers).
  const mediaHeight = hasMap ? MAP_HEIGHT : preview.type === 'live_location' ? LIVE_HEIGHT : isMedia ? mediaH + space.sm : 0;

  // The part of the card that opens it.
  const top = (
    <>
      {hasMap ? <MapThumb lat={p.lat!} lon={p.lon!} category={p.category} height={MAP_HEIGHT} /> : null}
      {preview.type === 'live_location' ? <LiveHeader active={!live || live.state === 'live'} /> : null}
      {isMedia ? (
        <View onLayout={(e) => setMediaH(e.nativeEvent.layout.height)}>
          {isPhoto ? (
            <PhotoThumb path={p.path} ratio={mediaRatio(p.width, p.height)} load={loadPhoto} localUri={localUri} maxHeight={still ? 220 : 320} />
          ) : (
            <VideoTile ratio={mediaRatio(p.width, p.height, 16 / 9)} seconds={p.seconds} bytes={p.bytes} maxHeight={still ? 200 : 260} />
          )}
        </View>
      ) : null}
      <View style={styles.head}>
        <IconTile emblem={preview.type === 'location' || preview.type === 'live_location' ? undefined : look.emblem} icon={look.icon} accent={look.accent} size={42} />
        <View style={styles.text}>
          <AppText variant="bodyStrong">
            {preview.title}
          </AppText>
          {meta ? (
            <AppText variant="small" color={live?.state === 'live' ? accents.green.fg : color.textMuted} tabular>
              {meta}
            </AppText>
          ) : null}
          {live?.detail ? (
            <AppText variant="small" color={color.textMuted} tabular>
              {live.detail}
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
                <AppText variant="label" style={styles.flex}>
                  {block.title}
                </AppText>
                <AppText variant="caption" color={color.textMuted} tabular>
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
          <AppText variant="caption" color={problem ? color.danger : color.textMuted} style={styles.flex}>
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
      {interactive && !ended ? (
        <PressableScale
          onPress={() => {
            haptic.tap();
            act(primary.key);
          }}
          accessibilityRole="button"
          accessibilityLabel={`${primary.label}: ${preview.title}`}
          style={[styles.primary, { backgroundColor: tint(look.accent, 0.18) }]}>
          <Icon name={primary.icon} size={16} color={hue.fg} />
          <AppText variant="label" color={hue.fg}>
            {primary.label}
          </AppText>
        </PressableScale>
      ) : null}
    </>
  );

  return (
    <>
      <View style={[styles.card, quietSurface(color, scheme, onCard), waiting && styles.waiting, style]}>
        {interactive ? (
          <PressableScale
            onPress={open}
            onLongPress={onLongPress}
            delayLongPress={350}
            scaleTo={0.985}
            accessibilityLabel={`${named}. ${spoken}`}
            accessibilityHint={`${isPhoto && !loadPhoto ? 'Loads the photo' : 'Opens it'}${onLongPress ? '. Long press for message options' : ''}`}
            style={styles.top}>
            {top}
          </PressableScale>
        ) : (
          <View style={styles.top} accessible accessibilityLabel={`${named}${spoken ? `. ${spoken}` : ''}`}>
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
  const styles = useStyles();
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
  const { color } = useTokens();
  const styles = useStyles();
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

/**
 * What a live location card says, kept up to date: the sender sees the time left; the chat sees
 * whether it's live, paused or over, and how far away it is (from where the phone was last seen,
 * without asking for location). Null for every other share.
 */
function useLiveCard(
  preview: SharePreview,
  mine: boolean,
  enabled: boolean,
): { meta: string; detail?: string; spoken?: string; state: 'live' | 'paused' | 'ended' } | null {
  const isLive = preview.type === 'live_location';
  const until = preview.expires_at ?? preview.peek.until ?? null;
  const session = useLiveSession();
  const ownHere = isLive && mine && session?.shareId === preview.id ? session : null;
  const point = useLivePoint(isLive && enabled && !ownHere ? preview.id : null, until);
  const here = useLastKnownPosition(isLive && enabled && !mine && point.status === 'live');
  const now = useNow(15_000).getTime();
  if (!isLive) return null;
  const untilMs = until ? Date.parse(until) : NaN;
  const untilText = Number.isNaN(untilMs) ? '' : ` · until ${clock(untilMs)}`;
  if (!enabled) return { meta: `Live${untilText}`, state: 'live' };
  if (ownHere) {
    return ownHere.paused
      ? { meta: `Paused · ${timeLeft(ownHere.until, now)}`, state: 'paused' }
      : { meta: `You’re sharing · ${timeLeft(ownHere.until, now)}`, state: 'live' };
  }
  switch (point.status) {
    case 'loading':
      return { meta: `Live${untilText}`, state: 'live' };
    case 'ended':
      return { meta: 'Sharing ended', state: 'ended' };
    case 'offline':
      return { meta: point.point ? `Last seen ${ago(point.point.updatedAt, now)} · you’re offline` : `Live${untilText}`, state: 'paused' };
    case 'live': {
      const at = point.point;
      if (at.paused === 'background') return { meta: mine ? 'Paused while the app is in the background' : 'Paused while their app is in the background', state: 'paused' };
      if (at.paused === 'user') return { meta: `Paused${untilText}`, state: 'paused' };
      if (now - at.updatedAt > 3 * 60_000) return { meta: `Last update ${ago(at.updatedAt, now)}${untilText}`, state: 'paused' };
      if (mine) return { meta: `You’re sharing${untilText}`, state: 'live' };
      const meters = here ? distanceMeters(here, at) : null;
      if (meters === null) return { meta: `Live${untilText}`, state: 'live' };
      // Its own short line, so it isn't cut off in a narrow chat bubble; the route view says "approx.".
      const distance = formatDistance(meters);
      const walk = walkMinutes(meters);
      return {
        meta: `Live${untilText}`,
        detail: `${distance} · ${walk} min walk`,
        spoken: `Live${untilText}. About ${distance} away, about a ${walk} minute walk`,
        state: 'live',
      };
    }
  }
}

/** Live location's header: a green dot with a ring that pulses while live (still when paused, over or motion is reduced). */
function LiveHeader({ active }: { active: boolean }) {
  const { accents, color } = useTokens();
  const styles = useStyles();
  const level = useMotion();
  const ring = useSharedValue(0);
  useEffect(() => {
    if (level === 'reduced' || !active) return;
    ring.value = pulse();
    return () => {
      ring.value = withTiming(0, { duration: 0 });
    };
  }, [level, ring, active]);
  const ringStyle = useAnimatedStyle(() => ({ opacity: 0.55 * (1 - ring.value), transform: [{ scale: 1 + ring.value * 1.6 }] }));
  const green = accents.green;
  const dotColor = active ? green.fg : color.textFaint;
  return (
    <View style={[styles.live, { backgroundColor: active ? tint('green', 0.1) : color.cardHigh }]} aria-hidden>
      <View style={styles.dotWrap}>
        {active ? <Animated.View style={[styles.ring, { backgroundColor: green.fg }, ringStyle]} /> : null}
        <View style={[styles.dot, { backgroundColor: dotColor, borderColor: color.bg }]} />
      </View>
    </View>
  );
}

const useStyles = createStyles((_c, _scheme, { color }) => ({
  card: {
    width: '100%',
    maxWidth: 360,
    borderRadius: radius.card,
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
}));
