import type { ClassEntry } from '@/store/types';

export const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** 0 = Monday … 6 = Sunday */
export function todayIndex(date = new Date()) {
  return (date.getDay() + 6) % 7;
}

export function minutesOf(time: string) {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + (m || 0);
}

export function formatTime(time: string) {
  const [h, m] = time.split(':').map(Number);
  const suffix = h >= 12 ? 'pm' : 'am';
  const hour = h % 12 === 0 ? 12 : h % 12;
  return `${hour}:${String(m || 0).padStart(2, '0')}${suffix}`;
}

export function sortClasses(list: ClassEntry[]) {
  return [...list].sort((a, b) => a.day - b.day || minutesOf(a.start) - minutesOf(b.start));
}

/** The class happening now or next today, else the first class of the next day with classes. */
export function nextClass(list: ClassEntry[], now = new Date()) {
  const sorted = sortClasses(list);
  if (!sorted.length) return null;
  const day = todayIndex(now);
  const minute = now.getHours() * 60 + now.getMinutes();
  const today = sorted.find((c) => c.day === day && minutesOf(c.end) > minute);
  if (today) return { entry: today, when: minutesOf(today.start) <= minute ? 'Now' : 'Today' };
  for (let offset = 1; offset <= 7; offset++) {
    const d = (day + offset) % 7;
    const first = sorted.find((c) => c.day === d);
    if (first) return { entry: first, when: offset === 1 ? 'Tomorrow' : DAY_NAMES[d] };
  }
  return null;
}

export function timeAgo(timestamp: number, now = Date.now()) {
  const s = Math.max(0, Math.round((now - timestamp) / 1000));
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h`;
  const d = Math.round(h / 24);
  if (d < 7) return `${d}d`;
  return new Date(timestamp).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
}

export function greeting(now = new Date()) {
  const h = now.getHours();
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  return 'Good evening';
}

/** A length of time as a clock: 75 → "1:15", 3725 → "1:02:05". */
export function voiceClock(seconds: number) {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rest = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${rest}` : `${m}:${rest}`;
}

const DAY = 86_400_000;

/**
 * A chat timestamp: "9:16 AM" today, "Yesterday, 9:16 AM", "Mon, 9:16 AM" within the week,
 * "12 Dec, 9:16 AM" before that.
 */
export function chatStamp(timestamp: number, now = new Date()) {
  const at = new Date(timestamp);
  const time = at.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (timestamp >= today) return time;
  if (timestamp >= today - DAY) return `Yesterday, ${time}`;
  if (timestamp >= today - 6 * DAY) return `${at.toLocaleDateString(undefined, { weekday: 'short' })}, ${time}`;
  return `${at.toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}, ${time}`;
}

/** Whether two chat messages are far enough apart (15 minutes, or another day) for a new timestamp. */
export function chatGap(earlier: number, later: number) {
  return later - earlier > 15 * 60_000 || new Date(earlier).toDateString() !== new Date(later).toDateString();
}
