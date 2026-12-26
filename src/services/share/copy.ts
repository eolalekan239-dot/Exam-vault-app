/**
 * Copying a share into the student's own SchoolVault: a timetable's classes into their
 * timetable, dated items and tasks into their study calendar, a place into their saved places,
 * a PDF into their Study Notebook. Copies get new ids and remember the share and the item they
 * came from, so copying the same share again adds nothing new. Copying your own share adds
 * nothing either: its items keep the ids of the ones you already have.
 *
 * Copies never stay linked to the sender's data: a later change on their side doesn't reach them.
 */
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';

import { addLink } from '@/services/notebook/add';
import { createNotebook, notebooksByRecent } from '@/services/notebook/notebooks';
import type { ScheduleBlock, ShareOf, TaskItem } from '@/services/share/model';
import { makeId, type StoreAction } from '@/store/app-store';
import type { CalendarEvent, CalendarKind, CampusPin, ClassEntry, ClassKind, StudyNotebook } from '@/store/types';
import { distanceMeters } from '@/utils/geo';

type Dispatch = (action: StoreAction) => void;

/** What a copy would add, and how many items were already there. */
export type CopyPlan<T> = { add: T[]; already: number };

const CLASS_KINDS: readonly string[] = ['lecture', 'lab', 'tutorial', 'study'];
const CALENDAR_KINDS: readonly string[] = ['exam', 'test', 'assignment', 'class', 'reading', 'event', 'other'];

type Copied = { id: string; sourceShareId?: string; sourceItemId?: string };

/** The item is already here: copied from this share before, or it is the sender's own. */
function alreadyHas(list: Copied[], shareId: string, itemId: string) {
  return list.some((item) => item.id === itemId || (item.sourceShareId === shareId && item.sourceItemId === itemId));
}

function laterBy(time: string, minutes: number) {
  const [h, m] = time.split(':').map(Number);
  const total = Math.min(23 * 60 + 59, (h ?? 0) * 60 + (m ?? 0) + minutes);
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

/** "CSC 201 Data Structures", or just the title. */
function blockTitle(block: Pick<ScheduleBlock, 'code' | 'title'>) {
  if (!block.code || block.title === block.code) return block.title;
  return block.title.startsWith(block.code) ? block.title : `${block.code} ${block.title}`;
}

/** The weekly classes a shared schedule adds to the timetable. */
export function classesToAdd(share: ShareOf<'schedule'>, timetable: ClassEntry[]): CopyPlan<ClassEntry> {
  const add: ClassEntry[] = [];
  let already = 0;
  for (const block of share.payload.blocks) {
    if (block.day === undefined) continue;
    if (alreadyHas(timetable, share.id, block.id) || alreadyHas(add, share.id, block.id)) {
      already++;
      continue;
    }
    const start = block.start ?? '08:00';
    add.push({
      id: makeId(),
      day: block.day,
      start,
      end: block.end && block.end > start ? block.end : laterBy(start, 60),
      code: block.code ?? '',
      title: block.title,
      venue: block.venue ?? '',
      lecturer: block.lecturer ?? '',
      kind: (CLASS_KINDS.includes(block.kind) ? block.kind : 'lecture') as ClassKind,
      sourceShareId: share.id,
      sourceItemId: block.id,
    });
  }
  return { add, already };
}

function calendarKind(kind: string): CalendarKind {
  if (CALENDAR_KINDS.includes(kind)) return kind as CalendarKind;
  // A lecture, lab, tutorial or study block on a date is a class in the calendar.
  return kind === 'study' ? 'reading' : 'class';
}

/** The dated items of a shared schedule, or a task list's tasks, that the study calendar gets. */
export function eventsToAdd(share: ShareOf<'schedule'> | ShareOf<'task_list'>, calendar: CalendarEvent[], today: string): CopyPlan<CalendarEvent> {
  const add: CalendarEvent[] = [];
  let already = 0;
  const items: (ScheduleBlock | TaskItem)[] = share.type === 'schedule' ? share.payload.blocks.filter((b) => b.date) : share.payload.items;
  for (const item of items) {
    if (alreadyHas(calendar, share.id, item.id) || alreadyHas(add, share.id, item.id)) {
      already++;
      continue;
    }
    const block = share.type === 'schedule' ? (item as ScheduleBlock) : null;
    const task = block ? null : (item as TaskItem);
    const note = block ? [block.venue, block.lecturer, block.note].filter(Boolean).join(' · ') : task?.note;
    add.push({
      id: makeId(),
      title: block ? blockTitle(block) : item.title,
      date: item.date ?? today,
      ...((block?.start ?? task?.time) ? { time: block?.start ?? task?.time } : null),
      kind: calendarKind(item.kind),
      ...(note ? { note } : null),
      sourceShareId: share.id,
      sourceItemId: item.id,
    });
  }
  return { add, already };
}

/** The place a shared location adds to the student's saved places, or null when it's already saved. */
export function pinToAdd(share: ShareOf<'location'>, pins: CampusPin[]): CampusPin | null {
  const p = share.payload;
  const same = pins.some((pin) => pin.sourceShareId === share.id || (pin.name.toLowerCase() === p.name.toLowerCase() && distanceMeters(pin, p) < 25));
  if (same) return null;
  return { id: makeId(), name: p.name, category: p.category ?? 'other', lat: p.lat, lon: p.lon, ...(p.note ? { note: p.note } : null), sourceShareId: share.id };
}

/** Adds what `classesToAdd` or `eventsToAdd` planned. */
export function applyClasses(plan: CopyPlan<ClassEntry>, dispatch: Dispatch) {
  for (const entry of plan.add) dispatch({ type: 'addClass', entry });
}

export function applyEvents(plan: CopyPlan<CalendarEvent>, dispatch: Dispatch) {
  for (const event of plan.add) dispatch({ type: 'saveEvent', event });
}

/** "Added 4 classes", "Added 3 tasks (2 were already there)", "Already in your timetable". */
export function copyMessage(plan: CopyPlan<unknown>, noun: [string, string], where: string) {
  const n = plan.add.length;
  if (!n) return plan.already ? `Already in your ${where}.` : `Nothing to add to your ${where}.`;
  const added = `Added ${n} ${noun[n === 1 ? 0 : 1]} to your ${where}`;
  return plan.already ? `${added} (${plan.already} ${plan.already === 1 ? 'was' : 'were'} already there).` : `${added}.`;
}

/** The notebook shared PDFs go into. */
const SHARED_NOTEBOOK = 'Shared with me';

export type PdfSaveOutcome = { ok: true; already: boolean; sourceId: string; notebookId: string } | { ok: false; problem: string };

/**
 * Saves a shared PDF in the Study Notebook (its "Shared with me" notebook), reading its text so
 * it can be studied offline. Saving it again finds the copy already there.
 */
export async function savePdfToNotebook(share: ShareOf<'pdf'>, book: StudyNotebook, dispatch: Dispatch, now = Date.now()): Promise<PdfSaveOutcome> {
  const existing = book.sources.find((s) => s.sourceShareId === share.id);
  if (existing) return { ok: true, already: true, sourceId: existing.id, notebookId: existing.notebookId };
  const notebookId = notebooksByRecent(book).find((n) => n.title === SHARED_NOTEBOOK)?.id ?? createNotebook(SHARED_NOTEBOOK, dispatch, now).id;
  const outcome = await addLink(share.payload.url, { notebookId, sources: book.sources, dispatch, now });
  if (!outcome.ok) {
    if (outcome.existing) return { ok: true, already: true, sourceId: outcome.existing.id, notebookId: outcome.existing.notebookId };
    return { ok: false, problem: outcome.problem };
  }
  const title = share.payload.name.replace(/\.pdf$/i, '').slice(0, 120) || share.title;
  dispatch({ type: 'saveNotebookSource', source: { ...outcome.source, title, fileName: share.payload.name, sourceShareId: share.id } });
  return { ok: true, already: false, sourceId: outcome.source.id, notebookId };
}

/**
 * Saves a shared link card's page in the Study Notebook ("Shared with me"), reading the page so it
 * can be studied offline. Saving it again finds the copy already there.
 */
export async function saveLinkToNotebook(share: ShareOf<'link'>, book: StudyNotebook, dispatch: Dispatch, now = Date.now()): Promise<PdfSaveOutcome> {
  const existing = book.sources.find((s) => s.sourceShareId === share.id);
  if (existing) return { ok: true, already: true, sourceId: existing.id, notebookId: existing.notebookId };
  const notebookId = notebooksByRecent(book).find((n) => n.title === SHARED_NOTEBOOK)?.id ?? createNotebook(SHARED_NOTEBOOK, dispatch, now).id;
  const outcome = await addLink(share.payload.url, { notebookId, sources: book.sources, dispatch, now });
  if (!outcome.ok) {
    if (outcome.existing) return { ok: true, already: true, sourceId: outcome.existing.id, notebookId: outcome.existing.notebookId };
    return { ok: false, problem: outcome.problem };
  }
  dispatch({ type: 'saveNotebookSource', source: { ...outcome.source, sourceShareId: share.id } });
  return { ok: true, already: false, sourceId: outcome.source.id, notebookId };
}

/* ---------------------------------------------------------------- calendar file (.ics) */

/** Text in an iCalendar value: backslashes, semicolons, commas and new lines escaped. */
function icsText(value: string) {
  return value.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

const utf8Length = (ch: string) => {
  const code = ch.codePointAt(0) ?? 0;
  return code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4;
};

/** Lines longer than 75 bytes fold onto the next line (which starts with a space), as the format asks. */
export function fold(line: string) {
  const out: string[] = [];
  let current = '';
  let bytes = 0;
  for (const ch of line) {
    const size = utf8Length(ch);
    if (bytes + size > (out.length ? 74 : 75)) {
      out.push(current);
      current = '';
      bytes = 0;
    }
    current += ch;
    bytes += size;
  }
  out.push(current);
  return out.join('\r\n ');
}

const compactDate = (ymd: string) => ymd.replace(/-/g, '');
const compactTime = (hm: string) => `${hm.replace(':', '')}00`;

function stamp(now: Date) {
  return now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

function ymdOf(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

/** The next date (today or later) that falls on a timetable day (0 = Monday). */
export function nextWeekday(day: number, from: Date) {
  const date = new Date(from.getFullYear(), from.getMonth(), from.getDate());
  const offset = (day - ((date.getDay() + 6) % 7) + 7) % 7;
  date.setDate(date.getDate() + offset);
  return ymdOf(date);
}

const WEEKDAY_CODES = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

/**
 * A calendar file for a shared schedule or task list: weekly classes repeat every week, dated
 * items and tasks happen once. Times are the phone's local time. Each item keeps the same UID,
 * so importing the file again updates items instead of adding them twice (where the calendar
 * app supports it).
 */
export function icsFor(share: ShareOf<'schedule'> | ShareOf<'task_list'>, now = new Date()): string {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//SchoolVault//Shared items//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
  const event = (id: string, title: string, when: string[], extra: string[] = []) => {
    lines.push('BEGIN:VEVENT', `UID:${id}-${share.id}@schoolvault`, `DTSTAMP:${stamp(now)}`, ...when, fold(`SUMMARY:${icsText(title)}`), ...extra.map(fold), 'END:VEVENT');
  };
  const items: (ScheduleBlock | TaskItem)[] = share.type === 'schedule' ? share.payload.blocks : share.payload.items;
  for (const item of items) {
    const block = share.type === 'schedule' ? (item as ScheduleBlock) : null;
    const time = block ? block.start : (item as TaskItem).time;
    const date = item.date ?? (block?.day !== undefined ? nextWeekday(block.day, now) : ymdOf(now));
    const title = block ? blockTitle(block) : item.title;
    const where = block?.venue ? [`LOCATION:${icsText(block.venue)}`] : [];
    const noteText = block ? [block.lecturer, block.note].filter(Boolean).join(' · ') : (item as TaskItem).note;
    const note = noteText ? [`DESCRIPTION:${icsText(noteText)}`] : [];
    const repeat = block?.day !== undefined && !block.date ? [`RRULE:FREQ=WEEKLY;BYDAY=${WEEKDAY_CODES[block.day]}`] : [];
    if (time) {
      const end = block?.end && block.end > time ? block.end : laterBy(time, 60);
      event(item.id, title, [`DTSTART:${compactDate(date)}T${compactTime(time)}`, `DTEND:${compactDate(date)}T${compactTime(end)}`], [...where, ...note, ...repeat]);
    } else {
      const next = new Date(`${date}T00:00:00`);
      next.setDate(next.getDate() + 1);
      event(item.id, title, [`DTSTART;VALUE=DATE:${compactDate(date)}`, `DTEND;VALUE=DATE:${compactDate(ymdOf(next))}`], [...where, ...note, ...repeat]);
    }
  }
  lines.push('END:VCALENDAR');
  return `${lines.join('\r\n')}\r\n`;
}

export type CalendarFileOutcome = 'shared' | 'downloaded' | 'unavailable' | 'failed';

/**
 * Opens a calendar file for the phone's calendar app (Google Calendar, Apple Calendar,
 * Outlook): through the share sheet on a phone, as a download on the web. Adding straight to
 * the phone's calendar needs expo-calendar, which Expo Go doesn't include.
 */
export async function exportToCalendar(share: ShareOf<'schedule'> | ShareOf<'task_list'>): Promise<CalendarFileOutcome> {
  const text = icsFor(share);
  const name = `${share.title.normalize('NFKD').replace(/[^\w.-]+/g, '-').replace(/-+/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 50) || 'schoolvault'}.ics`;
  try {
    if (Platform.OS === 'web') {
      if (typeof document === 'undefined') return 'unavailable';
      const url = URL.createObjectURL(new Blob([text], { type: 'text/calendar' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      return 'downloaded';
    }
    if (!(await Sharing.isAvailableAsync())) return 'unavailable';
    const file = new File(Paths.cache, name);
    file.create({ overwrite: true });
    await file.write(text);
    await Sharing.shareAsync(file.uri, { mimeType: 'text/calendar', UTI: 'com.apple.ical.ics', dialogTitle: 'Add to your calendar' });
    return 'shared';
  } catch {
    return 'failed';
  }
}
