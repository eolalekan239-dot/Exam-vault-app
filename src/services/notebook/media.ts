/**
 * Photos and videos from the gallery or the camera, for the Study Notebook and SchoolVault AI's
 * attachments: snapshots of the board, pictures of notes and slides, and lecture clips.
 * https://docs.expo.dev/versions/v58.0.0/sdk/imagepicker/
 */
import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';

import type { MediaPick } from '@/services/notebook/add';

/** photos and video: from the gallery. camera: a photo now. record: a video now. */
export type MediaFrom = 'photos' | 'camera' | 'video' | 'record';

export type MediaResult =
  | { ok: true; picks: MediaPick[] }
  | { ok: false; cancelled: true }
  /** `settings`: the permission was refused for good, so only the phone's settings can allow it. */
  | { ok: false; cancelled?: false; problem: string; settings?: boolean };

/** Compressed a little: board text stays sharp, and AI reads smaller files faster. */
const PHOTO_QUALITY = 0.8;
const MAX_PHOTOS = 10;
/** A recorded clip stops by itself at 15 minutes. */
export const MAX_RECORDING_SECONDS = 15 * 60;

const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/heic': 'heic',
  'image/heif': 'heif',
  'image/webp': 'webp',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/3gpp': '3gp',
  'video/webm': 'webm',
};

/** A picked asset's file name: its own, the one in its path, or one made from its type. */
function nameOf(asset: ImagePicker.ImagePickerAsset, kind: MediaPick['kind']) {
  if (asset.fileName) return asset.fileName;
  const fromPath = /^[^?#]*\/([^/?#]+\.[a-z0-9]{2,5})(?:[?#].*)?$/i.exec(asset.uri)?.[1];
  if (fromPath && !asset.uri.startsWith('data:')) return decodeURIComponent(fromPath);
  const ext = EXTENSIONS[asset.mimeType ?? ''] ?? (kind === 'video' ? 'mp4' : 'jpg');
  return `${kind}-${Date.now()}.${ext}`;
}

function toPicks(result: ImagePicker.ImagePickerResult, camera: boolean): MediaResult {
  if (result.canceled || !result.assets?.length) return { ok: false, cancelled: true };
  const picks = result.assets.map((asset): MediaPick => {
    const kind = asset.type === 'video' || asset.mimeType?.startsWith('video/') ? 'video' : 'photo';
    return {
      kind,
      name: nameOf(asset, kind),
      uri: asset.uri,
      ...(asset.mimeType ? { mimeType: asset.mimeType } : null),
      ...(asset.fileSize ? { size: asset.fileSize } : asset.file ? { size: asset.file.size } : null),
      ...(asset.duration ? { seconds: asset.duration / 1000 } : null),
      ...(camera ? { camera: true } : null),
      ...(asset.file ? { webFile: asset.file } : null),
    };
  });
  return { ok: true, picks };
}

function refused(what: 'camera' | 'photos', canAskAgain: boolean): MediaResult {
  const thing = what === 'camera' ? 'the camera' : 'your photos';
  return canAskAgain
    ? { ok: false, problem: `Allow ${thing} to add ${what === 'camera' ? 'pictures and videos you take' : 'your videos'}.` }
    : { ok: false, problem: `SchoolVault isn't allowed to use ${thing}. Allow it in your phone's settings.`, settings: true };
}

/**
 * Opens the gallery or the camera. Several photos can be picked at once; one video at a time.
 * On the web it must run straight from a tap: browsers only open pickers then.
 */
export async function pickMedia(from: MediaFrom): Promise<MediaResult> {
  try {
    if (from === 'camera' || from === 'record') {
      if (Platform.OS !== 'web') {
        const permission = await ImagePicker.requestCameraPermissionsAsync();
        if (!permission.granted) return refused('camera', permission.canAskAgain);
      }
      const result = await ImagePicker.launchCameraAsync(
        from === 'camera'
          ? { mediaTypes: ['images'], quality: PHOTO_QUALITY }
          : { mediaTypes: ['videos'], videoMaxDuration: MAX_RECORDING_SECONDS, videoQuality: ImagePicker.UIImagePickerControllerQualityType.Medium },
      );
      return toPicks(result, true);
    }
    if (from === 'video' && Platform.OS === 'ios') {
      // iOS asks for the photo library as a video is handed over: ask first, not after they pick.
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) return refused('photos', permission.canAskAgain);
    }
    const result = await ImagePicker.launchImageLibraryAsync(
      from === 'photos'
        ? { mediaTypes: ['images'], allowsMultipleSelection: true, selectionLimit: MAX_PHOTOS, orderedSelection: true, quality: PHOTO_QUALITY }
        : { mediaTypes: ['videos'] },
    );
    return toPicks(result, false);
  } catch {
    return {
      ok: false,
      problem: from === 'camera' || from === 'record' ? "The camera couldn't open. Close other apps using it and try again." : "Your gallery couldn't open. Try again.",
    };
  }
}
