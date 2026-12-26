/**
 * Shares on the server: saving one (safe to repeat, so a retry never doubles it), opening one
 * through open_share() (which checks who it was sent to), deleting one, and delivering it to a
 * room, a friend or the feed as a message or post that carries its snapshot.
 *
 * The server side is supabase/migrations/20261211120000_sharing.sql, with photos, videos and
 * link cards added in 20261229130000_chat_media.sql (their files: src/services/share/chat-media.ts).
 */
import { randomUUID } from 'expo-crypto';
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import { Platform } from 'react-native';

import { readCache, writeCache } from '@/services/social/cache';
import { NOT_READY_MESSAGE, refuseLink, requireSupabase, run, SocialError, toSocialError } from '@/services/social/client';
import { removeChatMedia } from '@/services/share/chat-media';
import { safeFileName, sizeProblem } from '@/services/social/media';
import type { Topic } from '@/services/social/types';
import { textLinkRule } from '@/services/social/validate';
import { autoBody, peekOf, previewOf, readShare, type Share, type ShareType } from '@/services/share/model';

/** The private bucket shared PDFs go to (see the migration). */
const PDF_BUCKET = 'share-files';
/** How long a shared PDF's link works: a week. */
export const PDF_LINK_DAYS = 7;

function row(share: Share) {
  return {
    id: share.id,
    v: share.v,
    type: share.type,
    title: share.title,
    summary: share.summary,
    payload: share.payload,
    visibility: share.visibility,
    expires_at: share.expires_at,
  };
}

/** Saves a share. Saving the same share again does nothing, so the outbox can retry freely. */
export async function saveShare(share: Share): Promise<void> {
  const sb = requireSupabase();
  await run(sb.from('shares').upsert(row(share), { onConflict: 'id', ignoreDuplicates: true }), "The share couldn't be saved. Try again.");
}

export type OpenResult =
  | { status: 'ok'; share: Share; offline?: boolean }
  | { status: 'deleted' | 'expired'; type?: ShareType; title?: string }
  | { status: 'forbidden' | 'missing' | 'signed_out' | 'unsupported' | 'not_ready' }
  | { status: 'offline' };

/**
 * Opens a share for the signed-in student: the server's copy when online (kept on the phone),
 * the kept copy when offline.
 */
export async function openShare(id: string): Promise<OpenResult> {
  let data: unknown;
  try {
    const sb = requireSupabase();
    data = await run<unknown>(sb.rpc('open_share', { target: id }));
  } catch (error) {
    const kind = toSocialError(error).kind;
    if (kind === 'not_ready') return { status: 'not_ready' };
    if (kind === 'signed_out') return { status: 'signed_out' };
    const cached = await readCache<unknown>(`share.${id}`);
    const share = cached ? readShare(cached.value) : null;
    if (share && share !== 'unsupported') return { status: 'ok', share, offline: true };
    if (kind === 'offline' || kind === 'unknown') return { status: 'offline' };
    throw error;
  }
  const result = (data ?? {}) as { status?: string; share?: unknown; type?: string; title?: string };
  switch (result.status) {
    case 'ok': {
      const share = readShare(result.share);
      if (share === 'unsupported') return { status: 'unsupported' };
      if (!share) return { status: 'missing' };
      await writeCache(`share.${id}`, result.share);
      return { status: 'ok', share };
    }
    case 'deleted':
    case 'expired':
      return { status: result.status, type: result.type as ShareType | undefined, title: result.title };
    case 'forbidden':
    case 'missing':
    case 'signed_out':
      return { status: result.status };
    default:
      return { status: 'missing' };
  }
}

/** The copy of a share kept on the phone from the last time it opened, if any. */
export async function cachedShare(id: string): Promise<Share | null> {
  const cached = await readCache<unknown>(`share.${id}`);
  const share = cached ? readShare(cached.value) : null;
  return share && share !== 'unsupported' ? share : null;
}

/**
 * Deletes one of the student's own shares: whoever opens it afterwards sees that it was deleted.
 * A photo's or video's file goes too, once nobody can open it any more.
 */
export async function deleteShare(share: Share): Promise<void> {
  const sb = requireSupabase();
  await run(sb.rpc('delete_share', { target: share.id }), "The share couldn't be deleted. Try again.");
  await writeCache(`share.${share.id}`, null);
  if (share.type === 'photo' || share.type === 'video') await removeChatMedia(share.payload.path);
}

/** Where a share goes: a room, a friend's private chat, or the feed. */
export type ShareTarget = { kind: 'room'; id: string; name: string } | { kind: 'friend'; id: string; name: string } | { kind: 'feed'; topic: Topic };

export function targetKey(target: ShareTarget) {
  return target.kind === 'feed' ? 'feed' : `${target.kind}:${target.id}`;
}

/**
 * Delivers a saved share. `messageId` is made once per delivery and kept by the outbox, so a
 * retry after a lost reply finds the message already there instead of sending it twice.
 */
export async function deliverShare(share: Share, target: ShareTarget, caption: string, messageId: string): Promise<void> {
  const sb = requireSupabase();
  const body = (caption.trim() || autoBody(previewOf(share))).slice(0, target.kind === 'room' ? 1000 : 2000);
  refuseLink(textLinkRule(body), target.kind === 'friend' ? 'chat' : 'posts');
  const snapshot = { peek: peekOf(share) };
  const ignore = { onConflict: 'id', ignoreDuplicates: true } as const;
  if (target.kind === 'room') {
    await run(sb.from('chat_messages').upsert({ id: messageId, room_id: target.id, body, share_id: share.id, share_preview: snapshot }, ignore), "The share couldn't be sent to the room.");
  } else if (target.kind === 'friend') {
    await run(sb.from('direct_messages').upsert({ id: messageId, recipient_id: target.id, body, share_id: share.id, share_preview: snapshot }, ignore), "The share couldn't be sent.");
  } else {
    await run(sb.from('posts').upsert({ id: messageId, topic: target.topic, body, share_id: share.id, share_preview: snapshot }, ignore), "The share couldn't be posted.");
  }
}

export function newMessageId() {
  return randomUUID();
}

/** A PDF on the phone (or, on the web, the file itself). */
export type LocalPdf = { uri: string; name: string; bytes?: number; webBlob?: Blob };

/** Picks a PDF from the phone's files (at most 10 MB). `cancelled` when the student backed out. */
export async function pickPdf(): Promise<{ ok: true; pdf: LocalPdf; title: string } | { ok: false; cancelled?: boolean; problem?: string }> {
  let result: DocumentPicker.DocumentPickerResult;
  try {
    result = await DocumentPicker.getDocumentAsync({ type: 'application/pdf', multiple: false, copyToCacheDirectory: true });
  } catch {
    return { ok: false, problem: "Your files couldn't open. Try again." };
  }
  const asset = result.canceled ? undefined : result.assets?.[0];
  if (!asset) return { ok: false, cancelled: true };
  const isPdf = (asset.mimeType ?? '').includes('pdf') || /\.pdf$/i.test(asset.name);
  if (!isPdf) return { ok: false, problem: 'Pick a PDF file.' };
  const bytes = asset.size ?? asset.file?.size ?? (Platform.OS !== 'web' ? new File(asset.uri).size : 0);
  const problem = sizeProblem(bytes);
  if (problem) return { ok: false, problem: problem.replace('Files can', 'PDFs can') };
  const title = asset.name.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').trim() || 'Shared PDF';
  return { ok: true, pdf: { uri: asset.uri, name: asset.name, bytes, ...(asset.file ? { webBlob: asset.file } : null) }, title };
}

/**
 * Uploads a PDF to the student's folder in the private share-files bucket and returns a link
 * that works for PDF_LINK_DAYS days. Throws a SocialError with a plain message.
 */
export async function uploadSharedPdf(userId: string, shareId: string, pdf: LocalPdf): Promise<{ url: string; bytes: number; expiresAt: string }> {
  const bytes = pdf.bytes ?? pdf.webBlob?.size ?? (Platform.OS !== 'web' ? new File(pdf.uri).size : 0);
  const problem = sizeProblem(bytes);
  if (problem) throw new SocialError('too_big', problem);
  const sb = requireSupabase();
  const path = `${userId}/${shareId}-${safeFileName(pdf.name.toLowerCase().endsWith('.pdf') ? pdf.name : `${pdf.name}.pdf`)}`;
  const body: Blob | ArrayBuffer = pdf.webBlob ?? (await new File(pdf.uri).arrayBuffer());
  const uploaded = await sb.storage.from(PDF_BUCKET).upload(path, body, { contentType: 'application/pdf', upsert: true, cacheControl: '3600' });
  if (uploaded.error) {
    const message = String(uploaded.error.message ?? '');
    if (/bucket not found/i.test(message)) throw new SocialError('not_ready', NOT_READY_MESSAGE);
    if (/payload too large|maximum allowed size|exceeded/i.test(message)) throw new SocialError('too_big', 'PDFs can be at most 10 MB.');
    if (/network|fetch/i.test(message)) throw new SocialError('offline', "The PDF couldn't be uploaded. Check your connection and try again.");
    throw new SocialError('upload', "The PDF couldn't be uploaded. Try again.");
  }
  const seconds = PDF_LINK_DAYS * 24 * 3600;
  const signed = await sb.storage.from(PDF_BUCKET).createSignedUrl(path, seconds);
  if (signed.error || !signed.data?.signedUrl) throw new SocialError('upload', "The PDF's link couldn't be made. Try again.");
  // Expire the share a little before the link, so a card never opens a dead link.
  const expiresAt = new Date(Date.now() + (seconds - 600) * 1000).toISOString();
  return { url: signed.data.signedUrl, bytes, expiresAt };
}
