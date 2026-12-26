/**
 * Shares made from the student's own things: a campus place, their timetable or one class, a
 * calendar item, a set of tasks or a reading plan, a PDF from a link, a link card. Each copies only what the
 * card and the copy need, never the student's whole data.
 */
import { hostOf, type ScheduleBlock, type ShareDraftOf, type TaskItem } from '@/services/share/model';
import type { CalendarEvent, CampusCategory, ClassEntry } from '@/store/types';
import { KIND_LABEL, shortDate } from '@/utils/calendar';
import { DAYS, formatTime } from '@/utils/time';

const MAX = 120;

/** Coordinates to about 10 cm: plenty for a building, and no false precision. */
const round = (value: number) => Math.round(value * 1e6) / 1e6;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function placeDraft(place: { name: string; lat: number; lon: number; category?: CampusCategory; note?: string }, school?: { id: string; name: string } | null): ShareDraftOf<'location'> {
  const name = place.name.slice(0, 120);
  return {
    type: 'location',
    title: name.slice(0, 140),
    summary: (place.note ?? (school ? `On the ${school.name} campus` : '')).slice(0, 300),
    payload: {
      name,
      lat: round(place.lat),
      lon: round(place.lon),
      ...(place.category ? { category: place.category } : null),
      ...(place.note ? { note: place.note.slice(0, 300) } : null),
      ...(school ? { schoolId: school.id, schoolName: school.name.slice(0, 160) } : null),
    },
  };
}

function classBlock(entry: ClassEntry): ScheduleBlock {
  return {
    id: entry.id,
    title: (entry.title || entry.code || 'Class').slice(0, 140),
    ...(entry.code ? { code: entry.code.slice(0, 20) } : null),
    kind: entry.kind,
    day: entry.day,
    start: entry.start,
    end: entry.end,
    ...(entry.venue ? { venue: entry.venue.slice(0, 120) } : null),
    ...(entry.lecturer ? { lecturer: entry.lecturer.slice(0, 120) } : null),
  };
}

const byWeek = (a: ClassEntry, b: ClassEntry) => a.day - b.day || a.start.localeCompare(b.start);

/** The whole weekly timetable (or one day of it). */
export function timetableDraft(classes: ClassEntry[], title = 'My timetable'): ShareDraftOf<'schedule'> {
  const blocks = [...classes].sort(byWeek).slice(0, MAX).map(classBlock);
  const days = new Set(blocks.map((b) => b.day)).size;
  return {
    type: 'schedule',
    title: title.slice(0, 140),
    summary: `${plural(blocks.length, 'class', 'classes')} over ${plural(days, 'day', 'days')} a week`,
    payload: { from: 'timetable', blocks },
  };
}

/** One weekly class. */
export function classDraft(entry: ClassEntry): ShareDraftOf<'schedule'> {
  const block = classBlock(entry);
  const name = entry.code && entry.title && entry.code !== entry.title ? `${entry.code} ${entry.title}` : block.title;
  return {
    type: 'schedule',
    title: name.slice(0, 140),
    summary: [`${DAYS[entry.day] ?? ''} ${formatTime(entry.start)}–${formatTime(entry.end)}`.trim(), entry.venue].filter(Boolean).join(' · ').slice(0, 300),
    payload: { from: 'timetable', blocks: [block] },
  };
}

/** One study-calendar item (an exam, a test, a deadline, an event). */
export function eventDraft(event: CalendarEvent): ShareDraftOf<'schedule'> {
  return {
    type: 'schedule',
    title: event.title.slice(0, 140),
    summary: [KIND_LABEL[event.kind], shortDate(event.date), event.time ? formatTime(event.time) : null].filter(Boolean).join(' · ').slice(0, 300),
    payload: {
      from: 'calendar',
      blocks: [
        {
          id: event.id,
          title: event.title.slice(0, 140),
          kind: event.kind,
          date: event.date,
          ...(event.time ? { start: event.time } : null),
          ...(event.note ? { note: event.note.slice(0, 300) } : null),
        },
      ],
    },
  };
}

/** A set of tasks, or a reading plan (`study_plan`), from the study calendar. */
export function tasksDraft(events: CalendarEvent[], label: 'tasks' | 'study_plan', title?: string): ShareDraftOf<'task_list'> {
  const items: TaskItem[] = [...events]
    .sort((a, b) => a.date.localeCompare(b.date) || (a.time ?? '').localeCompare(b.time ?? ''))
    .slice(0, MAX)
    .map((e) => ({
      id: e.id,
      title: e.title.slice(0, 140),
      kind: e.kind,
      date: e.date,
      ...(e.time ? { time: e.time } : null),
      ...(e.note ? { note: e.note.slice(0, 300) } : null),
      ...(e.done ? { done: true } : null),
    }));
  const days = new Set(items.map((i) => i.date)).size;
  const noun = label === 'study_plan' ? ['step', 'steps'] : ['task', 'tasks'];
  return {
    type: 'task_list',
    title: (title ?? (label === 'study_plan' ? 'My reading plan' : 'My tasks')).slice(0, 140),
    summary: `${plural(items.length, noun[0]!, noun[1]!)} over ${plural(days, 'day', 'days')}`,
    payload: { label, items },
  };
}

function fileNameOf(url: string) {
  const last = url.split(/[?#]/)[0]!.split('/').pop() ?? '';
  try {
    return decodeURIComponent(last);
  } catch {
    return last;
  }
}

/** A PDF that's already on the web (added to the notebook from a link): no upload needed. */
/** A link card for a web page: its address, a title (the site's name when none is given) and an optional note. */
export function linkDraft(link: { url: string; title?: string; note?: string }): ShareDraftOf<'link'> {
  const host = hostOf(link.url);
  return {
    type: 'link',
    title: (link.title?.replace(/\s+/g, ' ').trim() || host || link.url).slice(0, 140),
    summary: (link.note?.replace(/\s+/g, ' ').trim() ?? '').slice(0, 300),
    payload: { url: link.url, host },
  };
}

export function linkPdfDraft(pdf: { url: string; title: string; name?: string; bytes?: number; pages?: number }): ShareDraftOf<'pdf'> {
  const name = (pdf.name || fileNameOf(pdf.url)).slice(0, 200) || `${pdf.title}.pdf`;
  return {
    type: 'pdf',
    title: pdf.title.slice(0, 140),
    summary: '',
    payload: { url: pdf.url, name, ...(pdf.bytes ? { bytes: pdf.bytes } : null), ...(pdf.pages ? { pages: pdf.pages } : null) },
  };
}
