/**
 * Photos and videos sent in chats, drawn from the private chat-media bucket (see
 * src/services/share/chat-media.ts): the thumbnail inside a share card, and the full view in the
 * ShareRouter. A photo shows in the chat unless Data saver is on; a video never loads in the chat,
 * only when someone taps to play it.
 */
import { Image } from 'expo-image';
import { useVideoPlayer, VideoView } from 'expo-video';
import { useEffect } from 'react';
import { View } from 'react-native';

import { Icon } from '@/components/icon';
import { AppText } from '@/components/text';
import { useChatMediaUrl } from '@/services/share/chat-media';
import { formatBytes, formatDuration } from '@/services/share/model';
import { createStyles, useTokens } from '@/theme';
import { alpha, radius, space, tint } from '@/theme/tokens';
import { Button } from '@/ui/button';
import { Shimmer } from '@/ui/skeleton';

/** A photo's or video's shape for a card: from its size when known, kept between tall and wide. */
export function mediaRatio(width?: number, height?: number, fallback = 4 / 3): number {
  if (!width || !height) return fallback;
  return Math.min(1.91, Math.max(0.75, width / height));
}

/**
 * The photo in a card. `load` false (Data saver) shows a "Tap to load" holder: the card's own tap
 * loads it in place. Offline, a photo already seen on this phone still shows from its cache.
 */
export function PhotoThumb({
  path,
  ratio,
  load,
  localUri,
  maxHeight,
}: {
  path?: string;
  ratio: number;
  /** Ask for it now (false while Data saver waits for a tap). */
  load: boolean;
  /** The photo on this phone (the share sheet's preview before it's sent). */
  localUri?: string;
  maxHeight: number;
}) {
  const { color } = useTokens();
  const styles = useStyles();
  const link = useChatMediaUrl(localUri ? undefined : path, load);
  const frame = [styles.frame, { aspectRatio: ratio, maxHeight }];

  if (localUri) {
    return <Image source={{ uri: localUri }} style={frame} contentFit="cover" accessibilityIgnoresInvertColors />;
  }
  if (!load) {
    return (
      <View style={[frame, styles.holder]}>
        <Icon name="dataSaver" size={20} color={color.textMuted} />
        <AppText variant="small" color={color.textMuted} style={styles.center}>
          Data saver is on. Tap to load the photo.
        </AppText>
      </View>
    );
  }
  if (link.status === 'ready' || (link.status === 'failed' && link.offline && path)) {
    // Offline: the cached copy, found by the file's name (the link itself changes every hour).
    const uri = link.status === 'ready' ? link.url : `https://offline.invalid/${path}`;
    return <Image source={{ uri, cacheKey: path }} recyclingKey={path} style={frame} contentFit="cover" transition={180} accessibilityIgnoresInvertColors />;
  }
  if (link.status === 'failed') {
    return (
      <View style={[frame, styles.holder]}>
        <Icon name="image" size={20} color={color.textMuted} />
        <AppText variant="small" color={color.textMuted} style={styles.center}>
          {link.problem}
        </AppText>
      </View>
    );
  }
  return (
    <View style={[frame, styles.loading]} accessibilityLabel="Loading the photo" accessible>
      <Shimmer />
    </View>
  );
}

/** The video in a card: a tile with its length and size. Nothing loads until it's played. */
export function VideoTile({ ratio, seconds, bytes, maxHeight }: { ratio: number; seconds?: number; bytes?: number; maxHeight: number }) {
  const { accents, color } = useTokens();
  const styles = useStyles();
  const coral = accents.coral;
  const facts = [formatDuration(seconds), formatBytes(bytes)].filter(Boolean).join(' · ');
  return (
    <View style={[styles.frame, styles.video, { aspectRatio: ratio, maxHeight, backgroundColor: tint('coral', 0.16) }]}>
      <View style={[styles.play, { backgroundColor: coral.solid }]}>
        <Icon name="play" size={26} color={color.white} />
      </View>
      {facts ? (
        <View style={[styles.facts, { backgroundColor: alpha(color.black, 0.55) }]}>
          <AppText variant="caption" color={color.white} tabular>
            {facts}
          </AppText>
        </View>
      ) : null}
    </View>
  );
}

/** The whole photo, as big as the screen allows, in the ShareRouter. */
export function ChatPhoto({ path, ratio }: { path: string; ratio: number }) {
  const styles = useStyles();
  const link = useChatMediaUrl(path, true);
  if (link.status === 'ready' || (link.status === 'failed' && link.offline)) {
    const uri = link.status === 'ready' ? link.url : `https://offline.invalid/${path}`;
    return (
      <Image
        source={{ uri, cacheKey: path }}
        recyclingKey={path}
        style={[styles.big, { aspectRatio: ratio }]}
        contentFit="contain"
        transition={180}
        accessibilityLabel="The photo"
        accessibilityIgnoresInvertColors
      />
    );
  }
  if (link.status === 'failed') return <Problem text={link.problem} onRetry={link.retry} />;
  return (
    <View style={[styles.big, styles.loading, { aspectRatio: ratio }]} accessibilityLabel="Loading the photo" accessible>
      <Shimmer />
    </View>
  );
}

/** The video player in the ShareRouter. It asks for the video when it opens. */
export function ChatVideo({ path, ratio, autoPlay }: { path: string; ratio: number; autoPlay: boolean }) {
  const styles = useStyles();
  const link = useChatMediaUrl(path, true);
  if (link.status === 'ready') return <Player url={link.url} ratio={ratio} autoPlay={autoPlay} />;
  if (link.status === 'failed') return <Problem text={link.problem} onRetry={link.retry} />;
  return (
    <View style={[styles.big, styles.loading, { aspectRatio: ratio }]} accessibilityLabel="Loading the video" accessible>
      <Shimmer />
    </View>
  );
}

/** Made only once there's a link, so the player never starts without one. */
function Player({ url, ratio, autoPlay }: { url: string; ratio: number; autoPlay: boolean }) {
  const styles = useStyles();
  const player = useVideoPlayer(url, (p) => {
    p.loop = false;
  });
  useEffect(() => {
    if (autoPlay) player.play();
  }, [autoPlay, player]);
  return <VideoView player={player} nativeControls contentFit="contain" fullscreenOptions={{ enable: true }} style={[styles.big, styles.player, { aspectRatio: ratio }]} />;
}

function Problem({ text, onRetry }: { text: string; onRetry: () => void }) {
  const { color } = useTokens();
  const styles = useStyles();
  return (
    <View style={styles.problem} accessibilityLiveRegion="polite">
      <Icon name="info" size={20} color={color.textMuted} />
      <AppText variant="small" color={color.textMuted} style={styles.center}>
        {text}
      </AppText>
      <Button label="Try again" icon="retry" variant="secondary" compact onPress={onRetry} />
    </View>
  );
}

const useStyles = createStyles((_c, _scheme, { color }) => ({
  frame: { width: '100%', backgroundColor: color.cardHigh, overflow: 'hidden' },
  holder: { alignItems: 'center', justifyContent: 'center', gap: space.xs, padding: space.md },
  loading: { alignItems: 'center', justifyContent: 'center' },
  center: { textAlign: 'center' },
  video: { alignItems: 'center', justifyContent: 'center' },
  play: { width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center', paddingLeft: 3 },
  facts: { position: 'absolute', right: space.sm, bottom: space.sm, borderRadius: radius.pill, paddingHorizontal: space.sm, paddingVertical: 2 },
  big: { width: '100%', maxHeight: 520, borderRadius: radius.card, backgroundColor: color.cardHigh, overflow: 'hidden' },
  player: { backgroundColor: color.black },
  problem: { alignItems: 'center', gap: space.sm, padding: space.lg, borderRadius: radius.card, backgroundColor: color.cardHigh },
}));
