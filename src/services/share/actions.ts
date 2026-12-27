/**
 * What a share card offers: one primary action and a few more in its ⋯ menu, by type. Every
 * action runs in the ShareRouter (`/s/<id>?run=<key>`), which loads the whole share first.
 */
import type { IconName } from '@/components/icon';
import type { SharePreview, ShareType } from '@/services/share/model';
import type { AccentName } from '@/theme/tokens';
import type { EmblemName } from '@/ui/emblems';

export type ShareActionKey =
  | 'map'
  | 'directions'
  | 'save'
  | 'trace'
  | 'maps'
  | 'timetable'
  | 'calendar'
  | 'device'
  | 'view'
  | 'planner'
  | 'notebook'
  | 'download'
  | 'gallery'
  | 'open'
  | 'copy'
  | 'apps'
  | 'stop'
  | 'delete';

export type ShareAction = { key: ShareActionKey; label: string; icon: IconName };

export const SHARE_ACTION_KEYS: readonly ShareActionKey[] = [
  'map',
  'directions',
  'save',
  'trace',
  'maps',
  'timetable',
  'calendar',
  'device',
  'view',
  'planner',
  'notebook',
  'download',
  'gallery',
  'open',
  'copy',
  'apps',
  'stop',
  'delete',
];

export function isShareAction(value: unknown): value is ShareActionKey {
  return typeof value === 'string' && (SHARE_ACTION_KEYS as readonly string[]).includes(value);
}

/** Each type's colour and picture: places green, timetables blue, task lists violet, PDFs teal, photos pink, videos coral, links sky. */
export const SHARE_LOOK: Record<ShareType, { accent: AccentName; emblem?: EmblemName; icon: IconName; noun: string }> = {
  location: { accent: 'green', emblem: 'pinPath', icon: 'pin', noun: 'Place' },
  live_location: { accent: 'green', emblem: 'pinPath', icon: 'location', noun: 'Live location' },
  schedule: { accent: 'blue', emblem: 'calendar', icon: 'calendar', noun: 'Timetable' },
  task_list: { accent: 'violet', emblem: 'checklist', icon: 'checklist', noun: 'Task list' },
  pdf: { accent: 'teal', emblem: 'document', icon: 'doc', noun: 'PDF' },
  photo: { accent: 'pink', icon: 'image', noun: 'Photo' },
  video: { accent: 'coral', icon: 'video', noun: 'Video' },
  link: { accent: 'sky', icon: 'link', noun: 'Link' },
};

/** A photo or video: its file lives in the chat it was sent to. */
export function isChatMedia(type: ShareType): type is 'photo' | 'video' {
  return type === 'photo' || type === 'video';
}

/** The card's one primary action. The sender's own live location offers to stop it instead. */
export function primaryAction(preview: Pick<SharePreview, 'type' | 'peek'>, mine = false): ShareAction {
  switch (preview.type) {
    case 'location':
      return { key: 'map', label: 'View on map', icon: 'map' };
    case 'live_location':
      return mine ? { key: 'stop', label: 'Stop sharing', icon: 'stop' } : { key: 'trace', label: 'Trace route', icon: 'navigate' };
    case 'schedule':
      return preview.peek.from === 'calendar'
        ? { key: 'calendar', label: 'Add to my calendar', icon: 'calendar' }
        : { key: 'timetable', label: 'Add to my timetable', icon: 'calendar' };
    case 'task_list':
      return { key: 'planner', label: 'Copy to my planner', icon: 'checklist' };
    case 'pdf':
      return { key: 'view', label: 'View', icon: 'eye' };
    case 'photo':
      return { key: 'view', label: 'View photo', icon: 'expand' };
    case 'video':
      return { key: 'view', label: 'Play video', icon: 'play' };
    case 'link':
      return { key: 'open', label: 'Open link', icon: 'globe' };
  }
}

/** The ⋯ menu: the type's other actions, then sending it on, then (the sender's own) deleting it. */
export function moreActions(preview: Pick<SharePreview, 'type' | 'peek'>, mine: boolean): ShareAction[] {
  const list: ShareAction[] = [];
  switch (preview.type) {
    case 'location':
      list.push({ key: 'directions', label: 'Directions', icon: 'directions' }, { key: 'save', label: 'Save place', icon: 'bookmark' });
      break;
    case 'live_location':
      if (mine) list.push({ key: 'trace', label: 'See it on the map', icon: 'map' });
      else list.push({ key: 'maps', label: 'Open in Google or Apple Maps', icon: 'directions' });
      break;
    case 'schedule':
      list.push({ key: 'device', label: 'Add to phone calendar', icon: 'calendar' }, { key: 'view', label: 'View', icon: 'eye' });
      break;
    case 'task_list':
      list.push({ key: 'view', label: 'View', icon: 'eye' });
      break;
    case 'pdf':
      list.push({ key: 'notebook', label: 'Save to Notebook', icon: 'notebook' }, { key: 'download', label: 'Download', icon: 'download' });
      break;
    case 'photo':
    case 'video':
      list.push({ key: 'gallery', label: 'Save to phone', icon: 'download' });
      break;
    case 'link':
      list.push({ key: 'copy', label: 'Copy link', icon: 'copy' }, { key: 'notebook', label: 'Save to Notebook', icon: 'notebook' });
      break;
  }
  // A live location, photo or video stays in the chat it was sent to.
  if (preview.type !== 'live_location' && !isChatMedia(preview.type)) list.push({ key: 'apps', label: 'Send to other apps', icon: 'share' });
  // A live location is stopped rather than deleted: stopping deletes its point.
  if (mine && preview.type !== 'live_location') list.push({ key: 'delete', label: 'Delete share', icon: 'trash' });
  return list;
}
