/**
 * Photos and videos sent in chats (rooms and private chats), never the feed.
 *
 * - Photos come from the gallery or the camera and are shrunk on the phone to at most 1600 px as
 *   JPEG (the same as feed photos), so they're small: 5 MB at most once shrunk.
 * - Videos come from the gallery or are recorded with the camera (asked for a minute at most;
 *   on Android the camera app decides). Expo Go can't shrink a video, so a video over 20 MB is
 *   refused with a plain reason: trim it in the gallery, or record a shorter one.
 * - Files go to the sender's folder of the private "chat-media" bucket, named after the share
 *   ("<sender id>/<share id>.jpg"). Nobody gets a lasting link: a phone asks Storage for a link
 *   that works for an hour when it shows the photo or plays the video, and Storage gives one only
 *   to the sender and the people the share was sent to (the database checks rooms, private chats,
 *   blocks and hidden messages every time; see 20261229130000_chat_media.sql).
 * - Photos load in the chat unless Data saver is on; videos load only when someone taps play.
 */
import { File } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import { useEffect, useState } from 'react';
import { Platform } from 'react-native';

import { NOT_READY_MESSAGE, requireSupabase, SocialError, toSocialError } from '@/services/social/client';
import { pickImage, saveImageToPhone, type PickOutcome, type SaveOutcome } from '@/services/social/media';
import {
  formatBytes,
  MEDIA_TITLE,
  PHOTO_MAX_BYTES,
  PHOTO_MIMES,
  VIDEO_MAX_BYTES,
  VIDEO_MIMES,
  type PhotoMime,
  type ShareDraftOf,
  type ShareType,
  type VideoMime,
} from '@/services/share/model';

export const CHAT_MEDIA_BUCKET = 'chat-media';
/** How long a recorded video is asked to run at most (the camera app may not keep to it on Android). */
export const RECORD_SECONDS = 60;
/** How long a link to a chat photo or video works. A new one is asked for after that. */
const LINK_SECONDS = 3600;

/** A photo or video on the phone, ready to send. */
export type LocalMedia =
  | { kind: 'photo'; uri: string; bytes: number; mime: PhotoMime; width: number; height: number; webBlob?: Blob }
  | { kind: 'video'; uri: string; bytes: number; mime: VideoMime; seconds?: number; width?: number; height?: number; webBlob?: Blob };

export type MediaSource = 'photos' | 'camera' | 'video' | 'record';

const VIDEO_EXT: Record<string, VideoMime> = { mp4: 'video/mp4', mov: 'video/quicktime', m4v: 'video/x-m4v', '3gp': 'video/3gpp', webm: 'video/webm' };

/** The video's type, from what the picker says or its file name; null when it isn't one we take. */
export function videoMime(mimeType: string | null | undefined, name: string | null | undefined): VideoMime | null {
  const given = (mimeType ?? '').toLowerCase();
  if (given in VIDEO_MIMES) return given as VideoMime;
  const ext = /\.([a-z0-9]{2,4})(?:$|[?#])/i.exec(name ?? '')?.[1]?.toLowerCase();
  return ext ? (VIDEO_EXT[ext] ?? null) : null;
}

function sizeOf(uri: string): number {
  try {
    return new File(uri).size;
  } catch {
    return 0;
  }
}

/**
 * Picks a photo (shrunk) or a video for a chat. On the web it must run straight from a tap.
 * Too big, the wrong kind or refused permission each come back as a plain `problem`.
 */
export async function pickChatMedia(from: MediaSource): Promise<PickOutcome<LocalMedia>> {
  if (from === 'photos' || from === 'camera') {
    const picked = await pickImage(from, 'feed');
    if (!picked.ok) return picked;
    const image = picked.value;
    const bytes = image.webBlob?.size ?? (Platform.OS !== 'web' ? sizeOf(image.uri) : 0);
    if (!bytes) return { ok: false, problem: "That photo couldn't be read. Try another one." };
    if (bytes > PHOTO_MAX_BYTES) return { ok: false, problem: `That photo is ${formatBytes(bytes)} even after shrinking. Photos can be at most 5 MB.` };
    return { ok: true, value: { kind: 'photo', uri: image.uri, bytes, mime: 'image/jpeg', width: image.width, height: image.height, ...(image.webBlob ? { webBlob: image.webBlob } : null) } };
  }

  let result: ImagePicker.ImagePickerResult;
  try {
    if (from === 'record') {
      if (Platform.OS !== 'web') {
        const permission = await ImagePicker.requestCameraPermissionsAsync();
        if (!permission.granted) {
          return permission.canAskAgain
            ? { ok: false, problem: 'Allow SchoolVault to use the camera to record a video.' }
            : { ok: false, problem: "SchoolVault isn't allowed to use the camera. Allow it in your phone's settings.", settings: true };
        }
      }
      result = await ImagePicker.launchCameraAsync({
        mediaTypes: ['videos'],
        videoMaxDuration: RECORD_SECONDS,
        // iOS only: Android's camera app picks its own quality.
        videoQuality: ImagePicker.UIImagePickerControllerQualityType.Medium,
      });
    } else {
      result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['videos'] });
    }
  } catch {
    return { ok: false, problem: from === 'record' ? "The camera couldn't open. Try again." : "Your gallery couldn't open. Try again." };
  }
  const asset = result.canceled ? undefined : result.assets?.[0];
  if (!asset) return { ok: false, cancelled: true };
  const mime = videoMime(asset.mimeType, asset.fileName ?? asset.uri);
  if (!mime) return { ok: false, problem: "That kind of video can't be sent. Try an MP4 video." };
  const bytes = asset.fileSize || asset.file?.size || (Platform.OS !== 'web' ? sizeOf(asset.uri) : 0);
  if (!bytes) return { ok: false, problem: "That video couldn't be read. Try another one." };
  if (bytes > VIDEO_MAX_BYTES) {
    return { ok: false, problem: `That video is ${formatBytes(bytes)}. Videos can be at most 20 MB: trim it in your gallery, or record a shorter one.` };
  }
  return {
    ok: true,
    value: {
      kind: 'video',
      uri: asset.uri,
      bytes,
      mime,
      ...(asset.duration ? { seconds: Math.round(asset.duration / 1000) } : null),
      ...(asset.width ? { width: asset.width } : null),
      ...(asset.height ? { height: asset.height } : null),
      ...(asset.file ? { webBlob: asset.file } : null),
    },
  };
}

/** Where the file goes: "<sender id>/<share id>.<ext>", as the database expects. */
export function chatMediaPath(userId: string, shareId: string, media: Pick<LocalMedia, 'kind' | 'mime'>): string {
  const ext = media.kind === 'photo' ? PHOTO_MIMES[media.mime as PhotoMime] : VIDEO_MIMES[media.mime as VideoMime];
  return `${userId}/${shareId}.${ext}`;
}

/** The share for a photo or video. `path` is filled in once it's uploaded. */
export function mediaDraft(media: LocalMedia, path = ''): ShareDraftOf<'photo'> | ShareDraftOf<'video'> {
  if (media.kind === 'photo') {
    return { type: 'photo', title: MEDIA_TITLE.photo, summary: '', payload: { path, bytes: media.bytes, mime: media.mime, width: media.width, height: media.height } };
  }
  return {
    type: 'video',
    title: MEDIA_TITLE.video,
    summary: '',
    payload: {
      path,
      bytes: media.bytes,
      mime: media.mime,
      ...(media.seconds ? { seconds: media.seconds } : null),
      ...(media.width ? { width: media.width } : null),
      ...(media.height ? { height: media.height } : null),
    },
  };
}

/**
 * Uploads a photo or video to the sender's folder and returns its path. Sending the same share
 * again (a retry after a lost reply) finds the file already there and carries on.
 */
export async function uploadChatMedia(userId: string, shareId: string, media: LocalMedia): Promise<string> {
  const noun = media.kind;
  const limit = media.kind === 'photo' ? PHOTO_MAX_BYTES : VIDEO_MAX_BYTES;
  if (media.bytes > limit) throw new SocialError('too_big', media.kind === 'photo' ? 'Photos can be at most 5 MB.' : 'Videos can be at most 20 MB.');
  const sb = requireSupabase();
  const path = chatMediaPath(userId, shareId, media);
  const body: Blob | ArrayBuffer = media.webBlob ?? (await new File(media.uri).arrayBuffer());
  const { error } = await sb.storage.from(CHAT_MEDIA_BUCKET).upload(path, body, { contentType: media.mime, upsert: false, cacheControl: '3600' });
  if (error) {
    const message = String(error.message ?? '');
    if (/already exists|duplicate/i.test(message)) return path;
    if (/bucket not found/i.test(message)) throw new SocialError('not_ready', NOT_READY_MESSAGE);
    if (/payload too large|maximum allowed size|exceeded/i.test(message)) {
      throw new SocialError('too_big', media.kind === 'photo' ? 'Photos can be at most 5 MB.' : 'Videos can be at most 20 MB.');
    }
    if (/mime type|not supported/i.test(message)) {
      throw new SocialError('upload', media.kind === 'photo' ? "That kind of photo can't be sent. Try a JPEG or PNG." : "That kind of video can't be sent. Try an MP4 video.");
    }
    if (/network|fetch|timed? ?out/i.test(message)) throw new SocialError('offline', `The ${noun} couldn't be uploaded. Check your connection and try again.`);
    throw new SocialError('upload', `The ${noun} couldn't be uploaded. Try again.`);
  }
  return path;
}

/**
 * Whether the server takes photos, videos and link cards in chats yet: they come with a database
 * update (20261229130000_chat_media.sql), and until it has run, sending one fails. 'ready' is kept
 * until the app closes; 'missing' is asked again each time, so the update counts without a restart.
 */
export type ChatMediaServer = 'ready' | 'missing';
let chatMediaServer: ChatMediaServer | null = null;

/** What the Share sheet's Chats section, and a share left waiting, say until the update has run. */
export const CHAT_MEDIA_PENDING: Partial<Record<ShareType, string>> = {
  photo: 'Photos can’t be sent to chats yet: the School Vault server is waiting for an update. Text chats and everything else work as usual.',
  video: 'Videos can’t be sent to chats yet: the School Vault server is waiting for an update. Text chats and everything else work as usual.',
  link: 'Link cards can’t be sent to chats or the feed yet: the School Vault server is waiting for an update. You can paste the link into a chat message instead.',
};

/** What the server was last found to have; null before it has been asked. */
export function knownChatMediaServer(): ChatMediaServer | null {
  return chatMediaServer;
}

/** A photo, video or link card was refused because the update hasn't run. */
export function markChatMediaMissing() {
  chatMediaServer = 'missing';
}

/**
 * Asks the server. can_open_chat_media comes with the update and says no to an empty file name at
 * once, reading nothing. null when it can't tell (offline, signed out, any other error).
 */
export async function checkChatMediaServer(): Promise<ChatMediaServer | null> {
  if (chatMediaServer === 'ready') return 'ready';
  let error: unknown;
  try {
    error = (await requireSupabase().rpc('can_open_chat_media', { object_name: '' })).error;
  } catch (thrown) {
    error = thrown;
  }
  if (!error) chatMediaServer = 'ready';
  else if (toSocialError(error).kind === 'not_ready') chatMediaServer = 'missing';
  else return null;
  return chatMediaServer;
}

/** Links already made on this phone, by file: reused until five minutes before they stop working. */
const links = new Map<string, { url: string; until: number }>();

function knownLink(path: string): string | null {
  const known = links.get(path);
  return known && known.until - Date.now() > 5 * 60_000 ? known.url : null;
}

/**
 * A link to a chat photo or video that works for an hour, for the sender and the people it was
 * sent to. Throws a SocialError: 'not_allowed' when it was deleted, hidden, or not sent to them.
 */
export async function chatMediaUrl(path: string): Promise<string> {
  const known = knownLink(path);
  if (known) return known;
  const { data, error } = await requireSupabase()
    .storage.from(CHAT_MEDIA_BUCKET)
    .createSignedUrl(path, LINK_SECONDS)
    .catch((thrown: unknown) => {
      throw toSocialError(thrown, "It couldn't be loaded. Check your connection and try again.");
    });
  if (error || !data?.signedUrl) {
    const message = String(error?.message ?? '');
    if (/bucket not found/i.test(message)) throw new SocialError('not_ready', NOT_READY_MESSAGE);
    if (/network|fetch|timed? ?out/i.test(message)) throw new SocialError('offline', "It couldn't be loaded. Check your connection and try again.");
    if (/not found|unauthori[sz]ed|denied|row-level|forbidden/i.test(message)) {
      throw new SocialError('not_allowed', "This can't be opened: it was deleted, or it wasn't sent to you.");
    }
    throw new SocialError('unknown', "It couldn't be loaded. Try again.");
  }
  links.set(path, { url: data.signedUrl, until: Date.now() + LINK_SECONDS * 1000 });
  return data.signedUrl;
}

export type MediaLink = { status: 'idle' } | { status: 'loading' } | { status: 'ready'; url: string } | { status: 'failed'; problem: string; offline: boolean };

/** The link to show a chat photo or play a video, asked for while `enabled`; `retry` asks again. */
export function useChatMediaUrl(path: string | undefined, enabled: boolean): MediaLink & { retry: () => void } {
  const [answer, setAnswer] = useState<{ path: string; attempt: number; url?: string; problem?: string; offline?: boolean } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const want = !!path && enabled;
  useEffect(() => {
    if (!want || !path || knownLink(path)) return;
    let alive = true;
    chatMediaUrl(path).then(
      (url) => {
        if (alive) setAnswer({ path, attempt, url });
      },
      (error) => {
        if (!alive) return;
        const problem = toSocialError(error, "It couldn't be loaded. Try again.");
        setAnswer({ path, attempt, problem: problem.message, offline: problem.kind === 'offline' });
      },
    );
    return () => {
      alive = false;
    };
  }, [want, path, attempt]);
  const retry = () => {
    setAnswer(null);
    setAttempt((n) => n + 1);
  };
  if (!want || !path) return { status: 'idle', retry };
  const known = knownLink(path);
  if (known) return { status: 'ready', url: known, retry };
  if (answer?.path === path && answer.attempt === attempt) {
    if (answer.url) return { status: 'ready', url: answer.url, retry };
    if (answer.problem) return { status: 'failed', problem: answer.problem, offline: !!answer.offline, retry };
  }
  return { status: 'loading', retry };
}

/** Saves a chat photo or video into the phone's gallery. */
export async function saveChatMedia(path: string, kind: 'photo' | 'video'): Promise<SaveOutcome> {
  let url: string;
  try {
    url = await chatMediaUrl(path);
  } catch (error) {
    return { ok: false, problem: toSocialError(error).message };
  }
  return saveImageToPhone(url, kind);
}

/** Removes the sender's own file (once the share is deleted). Left behind if it fails. */
export async function removeChatMedia(path: string): Promise<void> {
  links.delete(path);
  try {
    await requireSupabase().storage.from(CHAT_MEDIA_BUCKET).remove([path]);
  } catch {
    // Nobody else can open it once the share is deleted; deleting the account removes it.
  }
}
