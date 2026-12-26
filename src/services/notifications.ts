/**
 * Local notifications, in two groups with their own switches and (on Android) their own
 * channels, so a student can silence one without the other:
 *   1. App & Study: class reminders from the timetable, a daily study nudge, reading-timer
 *      alarms and calendar reminders. All scheduled on the phone; they work offline.
 *   2. School News Alerts: new stories on the active school's website, found by a background
 *      check (see newsAlerts.ts).
 * Nothing is sent from a server, so this works in Expo Go. Web has no scheduled notifications.
 *
 * Study Mode adds two alarms of its own (a break or a timed session ending) and, while it's on,
 * holds back campus social notifications that reach the app while it's open. Study reminders,
 * reading alarms, school news and account notices still show.
 */
import * as Notifications from 'expo-notifications';
import { AndroidImportance, IosAuthorizationStatus } from 'expo-notifications';
import { Platform } from 'react-native';

import { studyModeLockedNow } from '@/services/studyMode';
import type { AppData, CalendarEvent, ClassEntry } from '@/store/types';
import { isSocialNotificationData } from '@/utils/studyMode';
import { formatTime, minutesOf } from '@/utils/time';

export const NOTIFICATIONS_AVAILABLE = Platform.OS === 'ios' || Platform.OS === 'android';

export const CHANNELS = { study: 'study', news: 'school-news' } as const;

/** Where a tapped notification should take the student. */
export type NotificationRoute =
  | { route: 'timetable' }
  | { route: 'calendar' }
  | { route: 'reading' }
  | { route: 'feed-news' }
  | { route: 'study-mode' }
  | { route: 'article'; school: string; id: string };

/** Recurring study reminders carry this group, so they can be replaced in one go. */
const STUDY_GROUP = 'study-plan';
const READING_GROUP = 'reading-alarm';
const STUDY_MODE_GROUP = 'study-mode';
/** iOS keeps at most 64 pending notifications per app; this leaves room for 8 reading alarms and 2 Study Mode alarms. */
const MAX_SCHEDULED = 54;

let configured = false;

/**
 * Whether a notification that reaches the app while it's open is shown. While Study Mode is on
 * (not on a break), campus social ones (likes, comments, replies, friend requests, messages) wait.
 */
export function showsWhileOpen(data: unknown, locked: boolean): boolean {
  return !(locked && isSocialNotificationData(data));
}

/** Shows notifications as banners while the app is open. Call once, at start. */
export function configureNotifications() {
  if (!NOTIFICATIONS_AVAILABLE || configured) return;
  configured = true;
  Notifications.setNotificationHandler({
    handleNotification: async (notification) => {
      const show = showsWhileOpen(notification.request.content.data, studyModeLockedNow());
      return {
        shouldShowBanner: show,
        shouldShowList: show,
        shouldPlaySound: show,
        shouldSetBadge: false,
      };
    },
  });
}

/** Android asks for permission when the first channel exists, so channels come first. */
async function ensureChannels() {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(CHANNELS.study, {
    name: 'App & study reminders',
    description: 'Classes, reading alarms, calendar tasks and your daily study time',
    importance: AndroidImportance.HIGH,
  });
  await Notifications.setNotificationChannelAsync(CHANNELS.news, {
    name: 'School news alerts',
    description: "New stories on your school's website",
    importance: AndroidImportance.DEFAULT,
  });
}

export type PermissionState = 'granted' | 'denied' | 'undetermined' | 'unavailable';

export async function notificationPermission(): Promise<PermissionState> {
  if (!NOTIFICATIONS_AVAILABLE) return 'unavailable';
  try {
    const status = await Notifications.getPermissionsAsync();
    if (status.granted || status.ios?.status === IosAuthorizationStatus.PROVISIONAL) return 'granted';
    return status.canAskAgain ? 'undetermined' : 'denied';
  } catch {
    return 'unavailable';
  }
}

/** Asks for permission (once the student has turned something on). True when notifications can be shown. */
export async function requestNotificationPermission(): Promise<boolean> {
  if (!NOTIFICATIONS_AVAILABLE) return false;
  try {
    await ensureChannels();
    const current = await notificationPermission();
    if (current === 'granted') return true;
    if (current === 'denied') return false;
    const result = await Notifications.requestPermissionsAsync();
    return result.granted || result.ios?.status === IosAuthorizationStatus.PROVISIONAL;
  } catch {
    return false;
  }
}

/** Shows a notification now, if the student allowed notifications. */
export async function notifyNow(group: keyof typeof CHANNELS, title: string, body: string, data: NotificationRoute) {
  if ((await notificationPermission()) !== 'granted') return null;
  await ensureChannels();
  return Notifications.scheduleNotificationAsync({
    content: { title, body, data },
    trigger: Platform.OS === 'android' ? { channelId: CHANNELS[group] } : null,
  }).catch(() => null);
}

/** Monday-first day index (0–6) to Expo's weekday (1 = Sunday … 7 = Saturday). */
export function expoWeekday(day: number) {
  return ((day + 1) % 7) + 1;
}

/** A weekly reminder `lead` minutes before a class, moved to the day before when it crosses midnight. */
export function classReminderTime(entry: Pick<ClassEntry, 'day' | 'start'>, lead: number) {
  const week = 7 * 24 * 60;
  const at = (((entry.day * 24 * 60 + minutesOf(entry.start) - lead) % week) + week) % week;
  return { day: Math.floor(at / (24 * 60)), hour: Math.floor((at % (24 * 60)) / 60), minute: at % 60 };
}

/** When a calendar event's reminder should fire, or null when there is none to give. */
export function eventReminderDate(event: CalendarEvent, now = new Date()): Date | null {
  if (event.done) return null;
  const [y, m, d] = event.date.split('-').map(Number);
  if (!y || !m || !d) return null;
  let at: Date;
  if (event.time) {
    const minutes = minutesOf(event.time);
    at = new Date(y, m - 1, d, Math.floor(minutes / 60), minutes % 60);
    at = new Date(at.getTime() - (event.remind ?? 30) * 60_000);
  } else {
    at = new Date(y, m - 1, d, 7, 30);
  }
  return at.getTime() > now.getTime() + 30_000 ? at : null;
}

type Planned = { title: string; body: string; data: NotificationRoute; trigger: Notifications.SchedulableNotificationTriggerInput; when: number };

/** Every study reminder the student's settings ask for, soonest first. */
export function planStudyReminders(data: Pick<AppData, 'timetable' | 'calendar' | 'notifications'>, now = new Date()): Planned[] {
  const prefs = data.notifications;
  if (!prefs.study) return [];
  const channelId = CHANNELS.study;
  const plan: Planned[] = [];
  if (prefs.classLead > 0) {
    for (const entry of data.timetable) {
      const at = classReminderTime(entry, prefs.classLead);
      plan.push({
        title: `${entry.code || entry.title} in ${prefs.classLead} min`,
        body: [entry.title !== entry.code ? entry.title : '', `${formatTime(entry.start)}–${formatTime(entry.end)}`, entry.venue].filter(Boolean).join(' · '),
        data: { route: 'timetable' },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.WEEKLY, weekday: expoWeekday(at.day), hour: at.hour, minute: at.minute, channelId },
        when: 0,
      });
    }
  }
  if (prefs.dailyStudy && /^\d{2}:\d{2}$/.test(prefs.dailyStudy)) {
    const minutes = minutesOf(prefs.dailyStudy);
    plan.push({
      title: 'Study time',
      body: 'Your daily study session is due. Open SchoolVault to start the reading timer.',
      data: { route: 'reading' },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DAILY, hour: Math.floor(minutes / 60), minute: minutes % 60, channelId },
      when: 0,
    });
  }
  if (prefs.calendarReminders) {
    const dated: Planned[] = [];
    for (const event of data.calendar) {
      const at = eventReminderDate(event, now);
      if (at) {
        dated.push({
          title: event.kind === 'exam' ? `Exam: ${event.title}` : event.title,
          body: event.time ? `${formatTime(event.time)} today${event.note ? ` · ${event.note}` : ''}` : event.note || 'Today, from your calendar',
          data: { route: 'calendar' },
          trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: at, channelId },
          when: at.getTime(),
        });
      }
      // The evening before an exam or test.
      if ((event.kind === 'exam' || event.kind === 'test') && !event.done) {
        const [y, m, d] = event.date.split('-').map(Number);
        const eve = new Date(y, m - 1, d - 1, 19, 0);
        if (eve.getTime() > now.getTime()) {
          dated.push({
            title: `${event.kind === 'exam' ? 'Exam' : 'Test'} tomorrow: ${event.title}`,
            body: 'A short revision session tonight helps. Your notes and past questions are in SchoolVault.',
            data: { route: 'calendar' },
            trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: eve, channelId },
            when: eve.getTime(),
          });
        }
      }
    }
    plan.push(...dated.sort((a, b) => a.when - b.when));
  }
  return plan.slice(0, MAX_SCHEDULED);
}

/** Replaces the scheduled study reminders with what the current settings ask for. */
export async function rescheduleStudyReminders(data: Pick<AppData, 'timetable' | 'calendar' | 'notifications'>) {
  if (!NOTIFICATIONS_AVAILABLE) return;
  try {
    await cancelGroup(STUDY_GROUP);
    if ((await notificationPermission()) !== 'granted') return;
    await ensureChannels();
    for (const item of planStudyReminders(data)) {
      await Notifications.scheduleNotificationAsync({
        content: { title: item.title, body: item.body, data: { ...item.data, group: STUDY_GROUP }, sound: true },
        trigger: item.trigger,
      });
    }
  } catch {
    // Reminders are a convenience: a phone that refuses them leaves the app working as before.
  }
}

let readingRun = 0;

async function cancelGroup(group: string) {
  const scheduled = await Notifications.getAllScheduledNotificationsAsync();
  await Promise.all(
    scheduled
      .filter((n) => (n.content.data as { group?: string } | null)?.group === group)
      .map((n) => Notifications.cancelScheduledNotificationAsync(n.identifier)),
  );
}

/**
 * Replaces the reading timer's alarms (the ends of the focus rounds and breaks still to come)
 * with these; an empty list clears them, as on pause or stop. A newer call wins over one
 * still scheduling, so a quick pause never leaves an alarm behind.
 */
export async function setReadingAlarms(alarms: { at: number; title: string; body: string }[]) {
  if (!NOTIFICATIONS_AVAILABLE) return;
  const run = ++readingRun;
  try {
    await cancelGroup(READING_GROUP);
    if (!alarms.length || (await notificationPermission()) !== 'granted') return;
    await ensureChannels();
    for (const alarm of alarms) {
      if (run !== readingRun) return;
      if (alarm.at <= Date.now() + 5_000) continue;
      const id = await Notifications.scheduleNotificationAsync({
        content: { title: alarm.title, body: alarm.body, data: { route: 'reading', group: READING_GROUP }, sound: true },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(alarm.at), channelId: CHANNELS.study },
      });
      if (run !== readingRun) {
        await Notifications.cancelScheduledNotificationAsync(id);
        return;
      }
    }
  } catch {
    // Alarms are a convenience; the timer on screen keeps time either way.
  }
}

let studyModeRun = 0;

/**
 * Replaces Study Mode's alarms (a break ending, a timed session ending) with these; an empty
 * list clears them. Only when the student has already allowed notifications: Study Mode never
 * asks.
 */
export async function setStudyModeAlarms(alarms: { at: number; title: string; body: string }[]) {
  if (!NOTIFICATIONS_AVAILABLE) return;
  const run = ++studyModeRun;
  try {
    await cancelGroup(STUDY_MODE_GROUP);
    if (!alarms.length || (await notificationPermission()) !== 'granted') return;
    await ensureChannels();
    for (const alarm of alarms) {
      if (run !== studyModeRun) return;
      if (alarm.at <= Date.now() + 5_000) continue;
      const id = await Notifications.scheduleNotificationAsync({
        content: { title: alarm.title, body: alarm.body, data: { route: 'study-mode', group: STUDY_MODE_GROUP }, sound: true },
        trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(alarm.at), channelId: CHANNELS.study },
      });
      if (run !== studyModeRun) {
        await Notifications.cancelScheduledNotificationAsync(id);
        return;
      }
    }
  } catch {
    // Alarms are a convenience; Study Mode keeps time from its timestamps either way.
  }
}

/** Reads where a tapped notification points. */
export function routeOf(data: unknown): NotificationRoute | null {
  if (!data || typeof data !== 'object') return null;
  const value = data as Record<string, unknown>;
  switch (value.route) {
    case 'timetable':
    case 'calendar':
    case 'reading':
    case 'feed-news':
    case 'study-mode':
      return { route: value.route };
    case 'article':
      return typeof value.school === 'string' && typeof value.id === 'string' ? { route: 'article', school: value.school, id: value.id } : null;
    default:
      return null;
  }
}
