/**
 * Dates for the student calendar. Events keep their day as "YYYY-MM-DD" in the phone's own
 * time zone, so an exam on the 12th stays on the 12th wherever the phone is.
 */
import type { CalendarEvent, CalendarKind } from '@/store/types';
import type { Category } from '@/theme/tokens';

const pad = (n: number) => String(n).padStart(2, '0');

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export const KIND_LABEL: Record<CalendarKind, string> = {
  exam: 'Exam',
  test: 'Test',
  assignment: 'Assignment',
  class: 'Class',
  reading: 'Reading',
  event: 'Event',
  other: 'Other',
};

/**
 * The colour group each kind of calendar item belongs to: classes are lectures (blue), reading is
 * study (teal), exams and tests are exams (amber), assignments are deadlines (coral), events are
 * pink and anything else is a task (violet).
 */
export const KIND_CATEGORY: Record<CalendarKind, Category> = {
  class: 'lecture',
  reading: 'study',
  exam: 'exam',
  test: 'exam',
  assignment: 'deadline',
  event: 'event',
  other: 'task',
};

export function ymd(date: Date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Midnight at the start of a "YYYY-MM-DD" day, or null for a malformed one. */
export function parseYmd(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return null;
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return ymd(date) === value ? date : null;
}

export function addDays(value: string, days: number) {
  const date = parseYmd(value);
  if (!date) return value;
  date.setDate(date.getDate() + days);
  return ymd(date);
}

/** Whole days from `today` to `value` (negative when it has passed). */
export function daysBetween(today: string, value: string) {
  const a = parseYmd(today);
  const b = parseYmd(value);
  if (!a || !b) return 0;
  // Noon avoids daylight-saving surprises on the days the clocks change.
  a.setHours(12);
  b.setHours(12);
  return Math.round((b.getTime() - a.getTime()) / 86_400_000);
}

/** Monday-first weeks covering a month; days outside it are null. */
export function monthGrid(year: number, month: number): (string | null)[][] {
  const first = new Date(year, month, 1);
  const lead = (first.getDay() + 6) % 7;
  const days = new Date(year, month + 1, 0).getDate();
  const cells: (string | null)[] = [...Array<null>(lead).fill(null)];
  for (let d = 1; d <= days; d++) cells.push(`${year}-${pad(month + 1)}-${pad(d)}`);
  while (cells.length % 7) cells.push(null);
  const weeks: (string | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

/** Monday = 0 … Sunday = 6, as the timetable counts days. */
export function weekdayOf(value: string) {
  const date = parseYmd(value);
  return date ? (date.getDay() + 6) % 7 : 0;
}

const byTime = (a: CalendarEvent, b: CalendarEvent) => (a.time ?? '').localeCompare(b.time ?? '') || a.title.localeCompare(b.title);

export function eventsOn(events: CalendarEvent[], day: string) {
  return events.filter((e) => e.date === day).sort(byTime);
}

/** Events still to come (today included), soonest first. */
export function upcoming(events: CalendarEvent[], today: string, limit = 20) {
  return events
    .filter((e) => !e.done && e.date >= today)
    .sort((a, b) => a.date.localeCompare(b.date) || byTime(a, b))
    .slice(0, limit);
}

/** "Today", "Tomorrow", "In 3 days", "Yesterday", "Mon 12 Jan". */
export function relativeDay(value: string, today: string) {
  const diff = daysBetween(today, value);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  if (diff === -1) return 'Yesterday';
  if (diff > 1 && diff < 7) return `In ${diff} days`;
  return shortDate(value);
}

/** "Mon 12 Jan" (and the year when it isn't this one). */
export function shortDate(value: string, thisYear = new Date().getFullYear()) {
  const date = parseYmd(value);
  if (!date) return value;
  const text = `${WEEKDAYS[(date.getDay() + 6) % 7]} ${date.getDate()} ${MONTHS[date.getMonth()].slice(0, 3)}`;
  return date.getFullYear() === thisYear ? text : `${text} ${date.getFullYear()}`;
}

/** Days in a row, ending today or yesterday, with at least one entry. */
export function streak(days: Set<string>, today: string) {
  let day = days.has(today) ? today : addDays(today, -1);
  let count = 0;
  while (days.has(day)) {
    count++;
    day = addDays(day, -1);
  }
  return count;
}
