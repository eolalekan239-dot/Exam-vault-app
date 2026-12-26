/**
 * Photos and files for campus social. Nothing here uploads video: videos go in chats only, through
 * src/services/share/chat-media.ts, and the feed takes video links.
 *
 * - Feed photos: picked from the gallery or taken with the camera, shrunk on the phone to at
 *   most 1600 px and saved as JPEG (expo-image-manipulator), then sent to Cloudinary with the
 *   unsigned "exam-vault" preset into the campus_social folder. Only the returned secure_url
 *   (an image address) is stored with the post.
 * - Avatars and small files (10 MB at most) go to the Supabase Storage bucket "campus-files",
 *   in a folder named after the student's user id.
 * - Saving: feed images (and chat photos and videos) download to the phone, then go into its
 *   gallery (expo-media-library); files download, then open the share sheet so the student can
 *   keep them in Files, Drive or another app.
 * https://docs.expo.dev/versions/v58.0.0/sdk/imagemanipulator/
 * https://docs.expo.dev/versions/v58.0.0/sdk/media-library/
 */
import * as DocumentPicker from 'expo-document-picker';
import { Directory, File, Paths } from 'expo-file-system';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import { Asset, requestPermissionsAsync } from 'expo-media-library';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';

import { NOT_READY_MESSAGE, requireSupabase, SocialError } from '@/services/social/client';
import { CLOUDINARY, cloudinaryUploadUrl, MAX_UPLOAD_BYTES, STORAGE_BUCKET } from '@/services/social/config';
import { formatBytes } from '@/services/social/validate';

/** A photo ready to upload: shrunk and saved as JPEG on the phone. */
export type PreparedImage = { uri: string; width: number; height: number; webBlob?: Blob };

export type PickOutcome<T> = { ok: true; value: T } | { ok: false; cancelled: true } | { ok: false; cancelled?: false; problem: string; settings?: boolean };

/** Why a video can't be added here (posts and their files). */
const VIDEO_ON_FEED = "Videos can't be posted here. Send them in a chat (the + in a room or private chat), or post a YouTube or Drive link.";

const FEED_MAX_EDGE = 1600;
const FEED_QUALITY = 0.72;
const AVATAR_EDGE = 512;

function refused(thing: 'camera' | 'photos', canAskAgain: boolean): PickOutcome<never> {
  const name = thing === 'camera' ? 'the camera' : 'your photos';
  return canAskAgain
    ? { ok: false, problem: `Allow SchoolVault to use ${name} to add a picture.` }
    : { ok: false, problem: `SchoolVault isn't allowed to use ${name}. Allow it in your phone's settings.`, settings: true };
}

/**
 * Picks one photo (gallery or camera) and shrinks it on the phone: feed photos to 1600 px,
 * avatars to a 512 px square. On the web it must run straight from a tap.
 */
export async function pickImage(from: 'photos' | 'camera', purpose: 'feed' | 'avatar' = 'feed'): Promise<PickOutcome<PreparedImage>> {
  let result: ImagePicker.ImagePickerResult;
  try {
    const options: ImagePicker.ImagePickerOptions = {
      mediaTypes: ['images'],
      quality: 1,
      ...(purpose === 'avatar' && Platform.OS !== 'web' ? { allowsEditing: true, aspect: [1, 1] as [number, number] } : null),
    };
    if (from === 'camera') {
      if (Platform.OS !== 'web') {
        const permission = await ImagePicker.requestCameraPermissionsAsync();
        if (!permission.granted) return refused('camera', permission.canAskAgain);
      }
      result = await ImagePicker.launchCameraAsync(options);
    } else {
      result = await ImagePicker.launchImageLibraryAsync(options);
    }
  } catch {
    return { ok: false, problem: from === 'camera' ? "The camera couldn't open. Try again." : "Your gallery couldn't open. Try again." };
  }
  const asset = result.canceled ? undefined : result.assets?.[0];
  if (!asset) return { ok: false, cancelled: true };
  if (asset.type === 'video' || asset.mimeType?.startsWith('video/')) {
    return { ok: false, problem: VIDEO_ON_FEED };
  }
  try {
    return { ok: true, value: await shrink(asset.uri, purpose) };
  } catch {
    return { ok: false, problem: "That photo couldn't be prepared. Try another one." };
  }
}

/** Resizes and recompresses a photo as JPEG; the original is never changed. */
export async function shrink(uri: string, purpose: 'feed' | 'avatar'): Promise<PreparedImage> {
  const maxEdge = purpose === 'avatar' ? AVATAR_EDGE : FEED_MAX_EDGE;
  // Decoding big camera photos at a smaller size keeps memory low on budget phones; the
  // decoded size can differ from the original's, so the crop and resize below use it.
  const decoded = await ImageManipulator.manipulate(uri, { maxWidth: maxEdge * 2, maxHeight: maxEdge * 2 }).renderAsync();
  const { width, height } = decoded;
  const context = ImageManipulator.manipulate(decoded);
  if (purpose === 'avatar' && width !== height) {
    // The web picker can't crop: take the middle square.
    const side = Math.min(width, height);
    context.crop({ originX: Math.floor((width - side) / 2), originY: Math.floor((height - side) / 2), width: side, height: side });
    // Name only the side to fit; the other follows. (The web resize reads `null` as zero.)
    if (side > maxEdge) context.resize({ width: maxEdge });
  } else if (Math.max(width, height) > maxEdge) {
    context.resize(width >= height ? { width: maxEdge } : { height: maxEdge });
  }
  const image = await context.renderAsync();
  const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: purpose === 'avatar' ? 0.8 : FEED_QUALITY });
  decoded.release();
  image.release();
  const prepared: PreparedImage = { uri: saved.uri, width: saved.width, height: saved.height };
  if (Platform.OS === 'web') prepared.webBlob = await (await fetch(saved.uri)).blob();
  return prepared;
}

export type CloudinaryImage = { url: string; width: number; height: number; bytes?: number };

export const PHOTOS_OFF_MESSAGE = "Photo posts aren't switched on yet. You can share this post without the photo.";

/**
 * Uploads a prepared photo to Cloudinary (unsigned "exam-vault" preset, campus_social folder).
 * `onProgress` gets 0–1 as it uploads. Rejects anything Cloudinary didn't store as an image.
 */
export function uploadToCloudinary(image: PreparedImage, onProgress?: (fraction: number) => void): Promise<CloudinaryImage> {
  return new Promise((resolve, reject) => {
    const form = new FormData();
    const name = `campus-${Date.now()}.jpg`;
    if (image.webBlob) form.append('file', image.webBlob, name);
    // React Native's FormData sends a local file from this shape.
    else form.append('file', { uri: image.uri, name, type: 'image/jpeg' } as unknown as Blob);
    form.append('upload_preset', CLOUDINARY.preset);
    form.append('folder', CLOUDINARY.folder);

    const xhr = new XMLHttpRequest();
    xhr.open('POST', cloudinaryUploadUrl());
    xhr.timeout = 90_000;
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0) onProgress?.(Math.min(1, e.loaded / e.total));
    };
    xhr.onload = () => {
      let body: { secure_url?: string; resource_type?: string; width?: number; height?: number; bytes?: number; error?: { message?: string } } = {};
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        // Handled below.
      }
      if (xhr.status >= 200 && xhr.status < 300 && body.secure_url) {
        const url = body.secure_url;
        if (body.resource_type !== 'image' || !/^https:\/\/res\.cloudinary\.com\/[A-Za-z0-9_-]+\/image\/upload\//.test(url)) {
          reject(new SocialError('upload', 'Only photos can be uploaded. Share videos as links.'));
          return;
        }
        resolve({ url, width: body.width ?? image.width, height: body.height ?? image.height, bytes: body.bytes });
        return;
      }
      const reason = body.error?.message ?? '';
      // Cloudinary answers "Unknown API key" (401) when it doesn't know the cloud name, and
      // names the preset when it's missing or isn't allowed for unsigned uploads.
      if (xhr.status === 401 || /unknown api key|cloud.?name|upload preset|unsigned/i.test(reason)) {
        reject(new SocialError('photos_off', PHOTOS_OFF_MESSAGE));
        return;
      }
      reject(new SocialError('upload', `The photo couldn't be uploaded${reason ? `: ${reason}` : '.'} Try again.`));
    };
    xhr.onerror = () => reject(new SocialError('offline', "The photo couldn't be uploaded. Check your connection and try again."));
    xhr.ontimeout = () => reject(new SocialError('offline', 'The upload took too long. Try again on a better connection.'));
    xhr.send(form);
  });
}

/** A small file picked for a post: never a video, at most 10 MB. */
export type PickedFile = { uri: string; name: string; size: number; mime: string; webFile?: Blob };

const VIDEO_EXT = /\.(mp4|mov|m4v|avi|mkv|webm|3gp|wmv|flv)$/i;

export async function pickSmallFile(): Promise<PickOutcome<PickedFile>> {
  let result: DocumentPicker.DocumentPickerResult;
  try {
    result = await DocumentPicker.getDocumentAsync({ multiple: false, copyToCacheDirectory: true, type: '*/*' });
  } catch {
    return { ok: false, problem: "Your files couldn't open. Try again." };
  }
  const asset = result.canceled ? undefined : result.assets?.[0];
  if (!asset) return { ok: false, cancelled: true };
  const mime = asset.mimeType || 'application/octet-stream';
  if (mime.startsWith('video/') || VIDEO_EXT.test(asset.name)) {
    return { ok: false, problem: VIDEO_ON_FEED };
  }
  const size = asset.size ?? asset.file?.size ?? (Platform.OS !== 'web' ? new File(asset.uri).size : 0);
  const problem = sizeProblem(size);
  if (problem) return { ok: false, problem };
  return { ok: true, value: { uri: asset.uri, name: asset.name, size, mime, ...(asset.file ? { webFile: asset.file } : null) } };
}

/** Why a file is too big to upload, or null. */
export function sizeProblem(bytes: number) {
  if (bytes > MAX_UPLOAD_BYTES) return `That file is ${formatBytes(bytes)}. Files can be at most 10 MB.`;
  if (bytes <= 0) return "That file is empty or couldn't be read.";
  return null;
}

/** "Lecture 3 (final).pdf" → "Lecture-3-final.pdf", "Ìwé.pdf" → "Iwe.pdf". */
export function safeFileName(name: string) {
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 ? name.slice(dot + 1).replace(/[^a-z0-9]/gi, '').slice(0, 8).toLowerCase() : '';
  const base = (dot > 0 ? name.slice(0, dot) : name)
    .normalize('NFKD')
    // Accents and tone marks come off their letters: "Ìwé" → "Iwe".
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\w-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60);
  return `${base || 'file'}${ext ? `.${ext}` : ''}`;
}

export type StoredFile = { url: string; path: string; name: string; size: number; mime: string };

/**
 * Uploads a small file or avatar to the student's folder in the campus-files bucket, or to a
 * `folder` inside it (a suggested campus photo goes to `campus-photos`).
 */
export async function uploadToStorage(
  userId: string,
  file: { uri: string; name: string; size?: number; mime: string; webBlob?: Blob },
  folder?: string,
): Promise<StoredFile> {
  const size = file.size ?? file.webBlob?.size ?? (Platform.OS !== 'web' ? new File(file.uri).size : 0);
  const problem = sizeProblem(size);
  if (problem) throw new SocialError('too_big', problem);
  const sb = requireSupabase();
  const path = `${userId}/${folder ? `${folder}/` : ''}${Date.now()}-${safeFileName(file.name)}`;
  const body: Blob | ArrayBuffer = file.webBlob ?? (await new File(file.uri).arrayBuffer());
  const { error } = await sb.storage.from(STORAGE_BUCKET).upload(path, body, { contentType: file.mime, upsert: false, cacheControl: '3600' });
  if (error) {
    const message = String(error.message ?? '');
    if (/bucket not found/i.test(message)) throw new SocialError('not_ready', NOT_READY_MESSAGE);
    if (/payload too large|maximum allowed size|exceeded/i.test(message)) throw new SocialError('too_big', 'Files can be at most 10 MB.');
    if (/mime type|not supported/i.test(message)) throw new SocialError('upload', "That kind of file can't be shared here. Try a PDF, document or image.");
    if (/network|fetch/i.test(message)) throw new SocialError('offline', "The file couldn't be uploaded. Check your connection and try again.");
    throw new SocialError('upload', "The file couldn't be uploaded. Try again.");
  }
  const url = sb.storage.from(STORAGE_BUCKET).getPublicUrl(path).data.publicUrl;
  return { url, path, name: file.name, size, mime: file.mime };
}

/** Uploads a new avatar photo. The old one is removed only once the profile is saved (removeOwnFile). */
export async function uploadAvatar(userId: string, image: PreparedImage): Promise<string> {
  const size = image.webBlob?.size ?? (Platform.OS !== 'web' ? new File(image.uri).size : undefined);
  const stored = await uploadToStorage(userId, { uri: image.uri, name: 'avatar.jpg', size, mime: 'image/jpeg', webBlob: image.webBlob });
  return stored.url;
}

/** Deletes one of the student's own files from the bucket (an old avatar); anything else is left alone. */
export async function removeOwnFile(userId: string, url: string | null | undefined): Promise<void> {
  const marker = `/storage/v1/object/public/${STORAGE_BUCKET}/`;
  const path = url?.includes(marker) ? decodeURIComponent(url.split(marker)[1] ?? '') : '';
  if (!path || !path.startsWith(`${userId}/`)) return;
  try {
    await requireSupabase().storage.from(STORAGE_BUCKET).remove([path]);
  } catch {
    // Left behind; deleting the account removes it.
  }
}

export type SaveOutcome = { ok: true; how: 'gallery' | 'shared' | 'browser' } | { ok: false; problem: string; settings?: boolean };

function downloadsFolder() {
  const dir = new Directory(Paths.cache, 'campus-downloads');
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
  return dir;
}

function fileNameFromUrl(url: string, fallback: string) {
  const last = decodeURIComponent(url.split('?')[0]?.split('/').pop() ?? '');
  return safeFileName(last || fallback);
}

/** Saves a feed image, or a chat photo or video, into the phone's gallery (downloaded to the phone first). */
export async function saveImageToPhone(url: string, kind: 'photo' | 'video' = 'photo'): Promise<SaveOutcome> {
  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined') window.open(url, '_blank', 'noopener');
    return { ok: true, how: 'browser' };
  }
  const noun = kind === 'video' ? 'videos' : 'photos';
  try {
    const permission = await requestPermissionsAsync(true, [kind]);
    if (!permission.granted) {
      return permission.canAskAgain
        ? { ok: false, problem: `Allow SchoolVault to add ${noun} to your gallery to save them.` }
        : { ok: false, problem: `SchoolVault isn't allowed to save to your ${noun}. Allow it in your phone's settings.`, settings: true };
    }
    const target = new File(downloadsFolder(), fileNameFromUrl(url, `schoolvault-${Date.now()}.${kind === 'video' ? 'mp4' : 'jpg'}`));
    const file = await File.downloadFileAsync(url, target, { idempotent: true });
    await Asset.create(file.uri);
    if (file.exists) file.delete();
    return { ok: true, how: 'gallery' };
  } catch {
    return { ok: false, problem: `The ${kind === 'video' ? 'video' : 'image'} couldn't be saved. Check your connection and try again.` };
  }
}

/** Downloads a shared file to the phone, then opens the share sheet to keep or open it. */
export async function downloadFile(url: string, name: string, mime?: string | null): Promise<SaveOutcome> {
  if (Platform.OS === 'web') {
    if (typeof document !== 'undefined') {
      const link = document.createElement('a');
      link.href = url;
      link.download = name;
      link.target = '_blank';
      link.rel = 'noopener';
      link.click();
    }
    return { ok: true, how: 'browser' };
  }
  try {
    const target = new File(downloadsFolder(), safeFileName(name));
    const file = await File.downloadFileAsync(url, target, { idempotent: true });
    if (!(await Sharing.isAvailableAsync())) return { ok: false, problem: "Saving files isn't available on this phone." };
    await Sharing.shareAsync(file.uri, { dialogTitle: `Save ${name}`, ...(mime ? { mimeType: mime } : null) });
    return { ok: true, how: 'shared' };
  } catch {
    return { ok: false, problem: "The file couldn't be downloaded. Check your connection and try again." };
  }
}
