/**
 * The share model: one versioned envelope for everything a student can share (a campus place,
 * their live location, a timetable, a task list or study plan, a PDF, a photo or video sent in a
 * chat, a link card), the small snapshot that messages and posts keep so a card shows offline,
 * and the plain text that goes to other apps.
 *
 * Shares come from other phones, so everything read here is checked and trimmed before use:
 * a malformed share is dropped, never trusted.
 */
import { randomUUID } from 'expo-crypto';
import * as Linking from 'expo-linking';

import type { CalendarKind, CampusCategory, ClassKind } from '@/store/types';
import { KIND_LABEL, shortDate } from '@/utils/calendar';
import { formatDistance, isValidPoint } from '@/utils/geo';
import { DAYS, formatTime } from '@/utils/time';

/** The envelope version this app writes. It reads this one and every older one. */
export const SHARE_VERSION = 1;

export const SHARE_TYPES = ['location', 'live_location', 'schedule', 'task_list', 'pdf', 'photo', 'video', 'link'] as const;
export type ShareType = (typeof SHARE_TYPES)[number];

/** Who can open a share: the chats it was sent to, everyone who sees the post, or anyone with the link. */
export type ShareVisibility = 'chat' | 'feed' | 'link';

export type LocationPayload = {
  name: string;
  lat: number;
  lon: number;
  category?: CampusCategory;
  note?: string;
  schoolId?: string;
  schoolName?: string;
};

/** Live location: where to read the moving point, and until when (phase 7 fills this in). */
export type LiveLocationPayload = {
  /** ISO time the sharing stops. */
  until: string;
  /** The private chat or room it was shared in. */
  chat: { kind: 'friend' | 'room'; id: string };
};

/** One block of a shared schedule: a weekly class (`day`) or a dated item (`date`). */
export type ScheduleBlock = {
  id: string;
  title: string;
  code?: string;
  kind: ClassKind | CalendarKind;
  /** 0 = Monday … 5 = Saturday, for weekly classes (as in the timetable). */
  day?: number;
  /** YYYY-MM-DD, for dated items. */
  date?: string;
  start?: string;
  end?: string;
  venue?: string;
  lecturer?: string;
  note?: string;
};

export type SchedulePayload = { from: 'timetable' | 'calendar'; blocks: ScheduleBlock[] };

export type TaskItem = { id: string; title: string; kind: CalendarKind; date?: string; time?: string; note?: string; done?: boolean };

export type TaskListPayload = { label: 'tasks' | 'study_plan'; items: TaskItem[] };

export type PdfPayload = {
  /** A signed link that stops working when the share expires (or a public https link). */
  url: string;
  name: string;
  bytes?: number;
  pages?: number;
};

/** Photo and video files sent in chats: kept in the private chat-media bucket (see the migration). */
export const PHOTO_MAX_BYTES = 5 * 1024 * 1024;
export const VIDEO_MAX_BYTES = 20 * 1024 * 1024;
export const PHOTO_MIMES = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' } as const;
export const VIDEO_MIMES = { 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/x-m4v': 'm4v', 'video/3gpp': '3gp', 'video/webm': 'webm' } as const;
export type PhotoMime = keyof typeof PHOTO_MIMES;
export type VideoMime = keyof typeof VIDEO_MIMES;

/**
 * A photo sent in a chat: its file in the sender's folder of the private bucket, named after the
 * share ("<sender id>/<share id>.jpg"). Phones ask Storage for a short-lived link to show it, and
 * Storage gives one only to people the share was sent to.
 */
export type PhotoPayload = { path: string; bytes: number; mime: PhotoMime; width?: number; height?: number };

/** A video sent in a chat, kept like a photo. It loads only when someone taps to play it. */
export type VideoPayload = { path: string; bytes: number; mime: VideoMime; seconds?: number; width?: number; height?: number };

/** A link card: a web page with its title, for chats and the feed. */
export type LinkPayload = { url: string; host: string };

export type PayloadOf = {
  location: LocationPayload;
  live_location: LiveLocationPayload;
  schedule: SchedulePayload;
  task_list: TaskListPayload;
  pdf: PdfPayload;
  photo: PhotoPayload;
  video: VideoPayload;
  link: LinkPayload;
};

/** What a student is about to share, before it has an id or an owner. */
export type ShareDraftOf<T extends ShareType> = {
  type: T;
  title: string;
  summary: string;
  payload: PayloadOf[T];
  /** ISO time the share stops opening, if it should. */
  expires_at?: string | null;
};
export type ShareDraft = { [T in ShareType]: ShareDraftOf<T> }[ShareType];

export type ShareOf<T extends ShareType> = ShareDraftOf<T> & {
  v: number;
  id: string;
  owner_id: string;
  visibility: ShareVisibility;
  created_at: string;
  expires_at: string | null;
};
export type Share = { [T in ShareType]: ShareOf<T> }[ShareType];

/**
 * The snapshot a message or post keeps: enough to draw the card offline. The server copies the
 * title, type and summary from the share itself; `peek` holds a few display details.
 */
export type SharePeek = {
  /** location: the point and kind of place. */
  lat?: number;
  lon?: number;
  category?: CampusCategory;
  school?: string;
  /** schedule: weekly classes from the timetable, or dated items from the calendar. */
  from?: SchedulePayload['from'];
  /** schedule and task_list: how many, over how many days, how many done. */
  count?: number;
  days?: number;
  done?: number;
  range?: string;
  blocks?: { title: string; kind: string; when: string }[];
  /** task_list: tasks or a study plan. */
  label?: TaskListPayload['label'];
  /** pdf (and the size of a photo or video) */
  name?: string;
  bytes?: number;
  pages?: number;
  /** live_location */
  until?: string;
  /** photo and video: the file (the server copies it from the share), its shape and length. */
  path?: string;
  width?: number;
  height?: number;
  seconds?: number;
  /** link: the address (copied from the share by the server) and its site. */
  url?: string;
  host?: string;
};

export type SharePreview = {
  v: number;
  id: string;
  type: ShareType;
  title: string;
  summary: string;
  expires_at: string | null;
  peek: SharePeek;
};

export function newShareId(): string {
  return randomUUID();
}

/* ------------------------------------------------------------------------- reading */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isShareId(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value);
}

function isType(value: unknown): value is ShareType {
  return typeof value === 'string' && (SHARE_TYPES as readonly string[]).includes(value);
}

/** Text from another phone: a string, trimmed and cut to a sane length. */
function text(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.replace(/\s+/g, ' ').trim();
  return trimmed ? trimmed.slice(0, max) : undefined;
}

function num(value: unknown, min: number, max: number): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max ? value : undefined;
}

const YMD = /^\d{4}-\d{2}-\d{2}$/;
const HM = /^([01]\d|2[0-3]):[0-5]\d$/;
const CAMPUS_KINDS: CampusCategory[] = [
  'faculty',
  'department',
  'lecture_theatre',
  'exam',
  'library',
  'hostel',
  'admin',
  'gate',
  'medical',
  'bank_atm',
  'food',
  'security',
  'parking',
  'other',
];
const BLOCK_KINDS = ['lecture', 'lab', 'tutorial', 'study', 'exam', 'test', 'assignment', 'class', 'reading', 'event', 'other'] as const;
const TASK_KINDS: CalendarKind[] = ['exam', 'test', 'assignment', 'class', 'reading', 'event', 'other'];
const MAX_ITEMS = 120;

function readLocation(raw: Record<string, unknown>): LocationPayload | null {
  const point = { lat: num(raw.lat, -90, 90), lon: num(raw.lon, -180, 180) };
  const name = text(raw.name, 120);
  if (!name || !isValidPoint(point)) return null;
  const category = CAMPUS_KINDS.find((k) => k === raw.category);
  return {
    name,
    lat: point.lat,
    lon: point.lon,
    category,
    note: text(raw.note, 300),
    schoolId: typeof raw.schoolId === 'string' && /^[a-z0-9][a-z0-9-]{1,99}$/.test(raw.schoolId) ? raw.schoolId : undefined,
    schoolName: text(raw.schoolName, 160),
  };
}

function readLive(raw: Record<string, unknown>): LiveLocationPayload | null {
  const until = typeof raw.until === 'string' && !Number.isNaN(Date.parse(raw.until)) ? raw.until : null;
  const chat = raw.chat as Record<string, unknown> | undefined;
  const kind = chat?.kind === 'friend' || chat?.kind === 'room' ? chat.kind : null;
  const id = typeof chat?.id === 'string' && chat.id.length <= 130 ? chat.id : null;
  return until && kind && id ? { until, chat: { kind, id } } : null;
}

function readBlock(raw: unknown, index: number): ScheduleBlock | null {
  if (!raw || typeof raw !== 'object') return null;
  const b = raw as Record<string, unknown>;
  const title = text(b.title, 140) ?? text(b.code, 20);
  const kind = BLOCK_KINDS.find((k) => k === b.kind) ?? 'other';
  const day = typeof b.day === 'number' && Number.isInteger(b.day) && b.day >= 0 && b.day <= 5 ? b.day : undefined;
  const date = typeof b.date === 'string' && YMD.test(b.date) ? b.date : undefined;
  if (!title || (day === undefined && !date)) return null;
  return {
    id: text(b.id, 60) ?? `block-${index}`,
    title,
    code: text(b.code, 20),
    kind,
    day,
    date,
    start: typeof b.start === 'string' && HM.test(b.start) ? b.start : undefined,
    end: typeof b.end === 'string' && HM.test(b.end) ? b.end : undefined,
    venue: text(b.venue, 120),
    lecturer: text(b.lecturer, 120),
    note: text(b.note, 300),
  };
}

function readTask(raw: unknown, index: number): TaskItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const t = raw as Record<string, unknown>;
  const title = text(t.title, 140);
  if (!title) return null;
  return {
    id: text(t.id, 60) ?? `task-${index}`,
    title,
    kind: TASK_KINDS.find((k) => k === t.kind) ?? 'other',
    date: typeof t.date === 'string' && YMD.test(t.date) ? t.date : undefined,
    time: typeof t.time === 'string' && HM.test(t.time) ? t.time : undefined,
    note: text(t.note, 300),
    done: t.done === true ? true : undefined,
  };
}

/** "<sender id>/<share id>.<ext>" for a photo or video, or null. */
const MEDIA_PATH = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|jpeg|png|webp|mp4|mov|m4v|3gp|webm)$/;

export function mediaPath(value: unknown, kind: 'photo' | 'video'): string | undefined {
  if (typeof value !== 'string') return undefined;
  const match = MEDIA_PATH.exec(value);
  if (!match) return undefined;
  const photo = ['jpg', 'jpeg', 'png', 'webp'].includes(match[1]!);
  return photo === (kind === 'photo') ? value : undefined;
}

/** A web address that a link card can carry: http(s), no spaces, at most 2000 characters. */
export function webUrl(value: unknown): string | undefined {
  return typeof value === 'string' && /^https?:\/\/[^\s]+$/i.test(value) && value.length <= 2000 ? value : undefined;
}

/** "ug.fulokoja.edu.ng" from a link (without "www."). */
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '').slice(0, 200) || url.slice(0, 60);
  } catch {
    return url.replace(/^https?:\/\//i, '').split(/[/?#]/)[0]?.slice(0, 200) ?? '';
  }
}

function readPhoto(raw: Record<string, unknown>): PhotoPayload | null {
  const path = mediaPath(raw.path, 'photo');
  const bytes = num(raw.bytes, 1, PHOTO_MAX_BYTES);
  if (!path || !bytes) return null;
  const mime = (Object.keys(PHOTO_MIMES) as PhotoMime[]).find((m) => m === raw.mime) ?? 'image/jpeg';
  return { path, bytes, mime, width: num(raw.width, 1, 20_000), height: num(raw.height, 1, 20_000) };
}

function readVideo(raw: Record<string, unknown>): VideoPayload | null {
  const path = mediaPath(raw.path, 'video');
  const bytes = num(raw.bytes, 1, VIDEO_MAX_BYTES);
  if (!path || !bytes) return null;
  const mime = (Object.keys(VIDEO_MIMES) as VideoMime[]).find((m) => m === raw.mime) ?? 'video/mp4';
  return { path, bytes, mime, seconds: num(raw.seconds, 0, 24 * 3600), width: num(raw.width, 1, 20_000), height: num(raw.height, 1, 20_000) };
}

function readLink(raw: Record<string, unknown>): LinkPayload | null {
  const url = webUrl(raw.url);
  if (!url) return null;
  return { url, host: text(raw.host, 200) ?? hostOf(url) };
}

function readPdf(raw: Record<string, unknown>): PdfPayload | null {
  const url = typeof raw.url === 'string' && /^https:\/\/[^\s]+$/.test(raw.url) && raw.url.length <= 2000 ? raw.url : null;
  const name = text(raw.name, 200);
  if (!url || !name) return null;
  return { url, name, bytes: num(raw.bytes, 1, 50 * 1024 * 1024), pages: num(raw.pages, 1, 5000) };
}

/** A payload from another phone, checked for its type; null when it isn't usable. */
export function readPayload<T extends ShareType>(type: T, raw: unknown): PayloadOf[T] | null;
export function readPayload(type: ShareType, raw: unknown): PayloadOf[ShareType] | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Record<string, unknown>;
  switch (type) {
    case 'location':
      return readLocation(p);
    case 'live_location':
      return readLive(p);
    case 'schedule': {
      const blocks = (Array.isArray(p.blocks) ? p.blocks.slice(0, MAX_ITEMS) : []).map(readBlock).filter((b): b is ScheduleBlock => !!b);
      return blocks.length ? { from: p.from === 'calendar' ? 'calendar' : 'timetable', blocks } : null;
    }
    case 'task_list': {
      const items = (Array.isArray(p.items) ? p.items.slice(0, MAX_ITEMS) : []).map(readTask).filter((t): t is TaskItem => !!t);
      return items.length ? { label: p.label === 'study_plan' ? 'study_plan' : 'tasks', items } : null;
    }
    case 'pdf':
      return readPdf(p);
    case 'photo':
      return readPhoto(p);
    case 'video':
      return readVideo(p);
    case 'link':
      return readLink(p);
  }
}

/** A share row from the server (or the phone's cache). 'unsupported' when a newer app wrote it. */
export function readShare(raw: unknown): Share | 'unsupported' | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (!isShareId(r.id) || !isType(r.type)) return null;
  const v = typeof r.v === 'number' ? r.v : 1;
  if (v > SHARE_VERSION) return 'unsupported';
  const payload = readPayload(r.type, r.payload);
  const title = text(r.title, 140);
  if (!payload || !title) return null;
  return {
    v,
    id: r.id,
    type: r.type,
    title,
    summary: text(r.summary, 300) ?? '',
    payload,
    owner_id: typeof r.owner_id === 'string' ? r.owner_id : '',
    visibility: r.visibility === 'chat' || r.visibility === 'feed' ? r.visibility : 'link',
    created_at: typeof r.created_at === 'string' ? r.created_at : new Date(0).toISOString(),
    expires_at: typeof r.expires_at === 'string' ? r.expires_at : null,
  } as Share;
}

/** A message's or post's snapshot; null when there is none or it isn't usable. */
export function readPreview(raw: unknown): SharePreview | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (!isShareId(r.id) || !isType(r.type)) return null;
  const peek = (r.peek && typeof r.peek === 'object' ? r.peek : {}) as Record<string, unknown>;
  const blocks = Array.isArray(peek.blocks)
    ? peek.blocks
        .slice(0, 3)
        .map((b) => {
          const block = (b ?? {}) as Record<string, unknown>;
          const title = text(block.title, 80);
          return title ? { title, kind: text(block.kind, 20) ?? 'other', when: text(block.when, 40) ?? '' } : null;
        })
        .filter((b): b is { title: string; kind: string; when: string } => !!b)
    : undefined;
  return {
    v: typeof r.v === 'number' ? r.v : 1,
    id: r.id,
    type: r.type,
    title: text(r.title, 140) ?? 'Shared item',
    summary: text(r.summary, 300) ?? '',
    expires_at: typeof r.expires_at === 'string' ? r.expires_at : null,
    peek: {
      lat: num(peek.lat, -90, 90),
      lon: num(peek.lon, -180, 180),
      category: CAMPUS_KINDS.find((k) => k === peek.category),
      school: text(peek.school, 160),
      from: peek.from === 'calendar' ? 'calendar' : peek.from === 'timetable' ? 'timetable' : undefined,
      count: num(peek.count, 0, 10_000),
      days: num(peek.days, 0, 10_000),
      done: num(peek.done, 0, 10_000),
      range: text(peek.range, 60),
      blocks,
      label: peek.label === 'study_plan' ? 'study_plan' : peek.label === 'tasks' ? 'tasks' : undefined,
      name: text(peek.name, 200),
      bytes: num(peek.bytes, 1, 50 * 1024 * 1024),
      pages: num(peek.pages, 1, 5000),
      until: typeof peek.until === 'string' && !Number.isNaN(Date.parse(peek.until)) ? peek.until : undefined,
      path: r.type === 'photo' || r.type === 'video' ? mediaPath(peek.path, r.type) : undefined,
      width: num(peek.width, 1, 20_000),
      height: num(peek.height, 1, 20_000),
      seconds: num(peek.seconds, 0, 24 * 3600),
      url: r.type === 'link' ? webUrl(peek.url) : undefined,
      host: text(peek.host, 200),
    },
  };
}

/** The card a message or post carries, from its share columns; null when it has none. */
export function shareOfRow(row: { share_id?: string | null; share_preview?: unknown }): SharePreview | null {
  if (!row.share_id || !row.share_preview || typeof row.share_preview !== 'object') return null;
  return readPreview({ ...row.share_preview, id: row.share_id });
}

/* ------------------------------------------------------------------------- writing */

/** The envelope for a draft, ready to save. */
export function toShare(draft: ShareDraft, id: string, ownerId: string, visibility: ShareVisibility): Share {
  return { ...draft, v: SHARE_VERSION, id, owner_id: ownerId, visibility, created_at: new Date().toISOString(), expires_at: draft.expires_at ?? null } as Share;
}

/** "Mon 8:00 AM" for a weekly class, "13 Dec · 9:00 AM" for a dated item. */
export function blockWhen(block: Pick<ScheduleBlock, 'day' | 'date' | 'start'>): string {
  const day = block.day !== undefined ? DAYS[block.day] ?? '' : block.date ? shortDate(block.date) : '';
  return block.start ? `${day} · ${formatTime(block.start)}`.replace(/^ · /, '') : day;
}

/** "Mon–Fri", "13–20 Dec" or "13 Dec": the span a schedule or task list covers. */
export function rangeOf(items: { day?: number; date?: string }[]): string {
  const days = [...new Set(items.map((i) => i.day).filter((d): d is number => d !== undefined))].sort((a, b) => a - b);
  const dates = [...new Set(items.map((i) => i.date).filter((d): d is string => !!d))].sort();
  const parts: string[] = [];
  if (days.length) parts.push(days.length === 1 ? DAYS[days[0]!]! : `${DAYS[days[0]!]}–${DAYS[days[days.length - 1]!]}`);
  if (dates.length) parts.push(dates.length === 1 ? shortDate(dates[0]!) : `${shortDate(dates[0]!)} – ${shortDate(dates[dates.length - 1]!)}`);
  return parts.join(' · ');
}

function distinctDays(items: { day?: number; date?: string }[]) {
  return new Set(items.map((i) => (i.date ? i.date : i.day !== undefined ? `d${i.day}` : null)).filter(Boolean)).size;
}

/** The display details a message or post keeps with the share. */
export function peekOf(share: ShareDraft): SharePeek {
  switch (share.type) {
    case 'location':
      return { lat: share.payload.lat, lon: share.payload.lon, category: share.payload.category, school: share.payload.schoolName };
    case 'live_location':
      return { until: share.payload.until };
    case 'schedule': {
      const blocks = share.payload.blocks;
      return {
        from: share.payload.from,
        count: blocks.length,
        days: distinctDays(blocks),
        range: rangeOf(blocks),
        blocks: blocks.slice(0, 3).map((b) => ({ title: b.code ? `${b.code} ${b.title === b.code ? '' : b.title}`.trim().slice(0, 80) : b.title.slice(0, 80), kind: b.kind, when: blockWhen(b) })),
      };
    }
    case 'task_list': {
      const items = share.payload.items;
      return { count: items.length, done: items.filter((t) => t.done).length, days: distinctDays(items), range: rangeOf(items), label: share.payload.label };
    }
    case 'pdf':
      return { name: share.payload.name, bytes: share.payload.bytes, pages: share.payload.pages };
    case 'photo':
      return { path: share.payload.path, bytes: share.payload.bytes, width: share.payload.width, height: share.payload.height };
    case 'video':
      return { path: share.payload.path, bytes: share.payload.bytes, seconds: share.payload.seconds, width: share.payload.width, height: share.payload.height };
    case 'link':
      return { url: share.payload.url, host: share.payload.host };
  }
}

export function previewOf(share: Share): SharePreview {
  return { v: share.v, id: share.id, type: share.type, title: share.title, summary: share.summary, expires_at: share.expires_at, peek: peekOf(share) };
}

/** A draft's card before it is saved (the share sheet's own preview). */
export function draftPreview(draft: ShareDraft): SharePreview {
  return { v: SHARE_VERSION, id: '00000000-0000-4000-8000-000000000000', type: draft.type, title: draft.title, summary: draft.summary, expires_at: draft.expires_at ?? null, peek: peekOf(draft) };
}

const TYPE_NOUN: Record<ShareType, string> = {
  location: 'a place',
  live_location: 'their live location',
  schedule: 'a timetable',
  task_list: 'a task list',
  pdf: 'a PDF',
  photo: 'a photo',
  video: 'a video',
  link: 'a link',
};

/** The title a photo or video gets when the student doesn't give one. */
export const MEDIA_TITLE = { photo: 'Photo', video: 'Video' } as const;

/** The message text a share travels with when there is no caption (and what old app versions show). */
export function autoBody(preview: Pick<SharePreview, 'type' | 'title' | 'peek'>): string {
  if (preview.type === 'live_location') return 'Sharing live location';
  if ((preview.type === 'photo' || preview.type === 'video') && preview.title === MEDIA_TITLE[preview.type]) return `Shared ${TYPE_NOUN[preview.type]}`;
  const noun = preview.type === 'task_list' && preview.peek.label === 'study_plan' ? 'a study plan' : TYPE_NOUN[preview.type];
  return `Shared ${noun}: ${preview.title}`.slice(0, 1000);
}

/** The link into the app for a share: `exp://…/--/s/<id>` in Expo Go, `examvault://s/<id>` in the app. */
export function shareLink(id: string): string {
  // TODO(dev build): add an https://…/s/<id> universal/app link once the app has its own web
  // domain and a build with associated domains; Expo Go can only open its own links.
  return Linking.createURL(`/s/${id}`);
}

/** "0:42" or "1:05:09" for a video's length. */
export function formatDuration(seconds?: number): string | undefined {
  if (seconds === undefined || !Number.isFinite(seconds)) return undefined;
  const total = Math.max(0, Math.round(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = String(total % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${s}` : `${m}:${s}`;
}

export function formatBytes(bytes?: number): string | undefined {
  if (!bytes) return undefined;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** The card's one meta line. `meters` is how far a shared place is from the student, when known. */
export function metaLine(preview: SharePreview, meters?: number | null): string {
  const p = preview.peek;
  switch (preview.type) {
    case 'location':
      return [meters != null ? `${formatDistance(meters)} away` : null, p.school ?? (p.category ? 'Campus place' : 'Place')].filter(Boolean).join(' · ');
    case 'live_location':
      return p.until ? `Live · until ${new Date(p.until).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : 'Live location';
    case 'schedule': {
      // A preview without a count (an older or trimmed one) leaves the count out rather than say 0.
      const n = p.count;
      return [p.range, n !== undefined ? `${n} ${n === 1 ? 'item' : 'items'}` : null].filter(Boolean).join(' · ');
    }
    case 'task_list': {
      const n = p.count;
      const noun = p.label === 'study_plan' ? (n === 1 ? 'step' : 'steps') : n === 1 ? 'task' : 'tasks';
      const days = p.days ?? 0;
      return [n !== undefined ? `${n} ${noun}` : null, days ? `${days} ${days === 1 ? 'day' : 'days'}` : null].filter(Boolean).join(' · ');
    }
    case 'pdf':
      return [p.pages ? `${p.pages} ${p.pages === 1 ? 'page' : 'pages'}` : null, formatBytes(p.bytes), p.pages || p.bytes ? null : 'PDF'].filter(Boolean).join(' · ');
    case 'photo':
      return formatBytes(p.bytes) ?? 'Photo';
    case 'video':
      return [formatDuration(p.seconds), formatBytes(p.bytes)].filter(Boolean).join(' · ') || 'Video';
    case 'link':
      return p.host ?? (p.url ? hostOf(p.url) : 'Link');
  }
}

/** Plain text for other apps (WhatsApp, Telegram, SMS): readable without SchoolVault, plus the link into it. */
export function shareText(share: ShareDraft, link?: string): string {
  const lines: string[] = [];
  switch (share.type) {
    case 'location': {
      const p = share.payload;
      lines.push(p.name);
      if (p.schoolName) lines.push(p.schoolName);
      if (p.note) lines.push(p.note);
      lines.push(`Map: https://www.google.com/maps/search/?api=1&query=${p.lat.toFixed(6)},${p.lon.toFixed(6)}`);
      break;
    }
    case 'live_location':
      lines.push(share.title);
      break;
    case 'schedule':
      lines.push(share.title);
      for (const b of share.payload.blocks.slice(0, 20)) {
        const time = b.start ? `${formatTime(b.start)}${b.end ? `–${formatTime(b.end)}` : ''}` : '';
        const when = b.day !== undefined ? DAYS[b.day] : b.date ? shortDate(b.date) : '';
        lines.push(`• ${[when, time].filter(Boolean).join(' ')} ${b.code ? `${b.code} ` : ''}${b.code && b.title === b.code ? '' : b.title}${b.venue ? ` (${b.venue})` : ''}`.replace(/\s+/g, ' ').trim());
      }
      if (share.payload.blocks.length > 20) lines.push(`…and ${share.payload.blocks.length - 20} more`);
      break;
    case 'task_list':
      lines.push(share.title);
      for (const t of share.payload.items.slice(0, 25)) {
        const when = t.date ? ` (${shortDate(t.date)}${t.time ? ` ${formatTime(t.time)}` : ''})` : '';
        lines.push(`${t.done ? '[x]' : '[ ]'} ${t.title}${when}`);
      }
      if (share.payload.items.length > 25) lines.push(`…and ${share.payload.items.length - 25} more`);
      break;
    case 'pdf':
      lines.push(share.payload.name);
      lines.push(share.payload.url);
      break;
    case 'photo':
    case 'video':
      // The file stays in the chat it was sent to: other apps get the file itself, never a link.
      lines.push(share.title);
      break;
    case 'link':
      if (share.title !== share.payload.url) lines.push(share.title);
      if (share.summary) lines.push(share.summary);
      lines.push(share.payload.url);
      break;
  }
  if (link) lines.push('', `Open in SchoolVault: ${link}`);
  return lines.join('\n');
}

/** A label for a calendar kind or class kind, for share cards and previews. */
export function kindLabel(kind: string): string {
  if (kind in KIND_LABEL) return KIND_LABEL[kind as CalendarKind];
  return kind.charAt(0).toUpperCase() + kind.slice(1);
}
