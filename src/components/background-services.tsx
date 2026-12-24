import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { useEffect, useRef } from 'react';

import { setNewsAlerts } from '@/services/newsAlerts';
import { configureNotifications, NOTIFICATIONS_AVAILABLE, rescheduleStudyReminders, routeOf, type NotificationRoute } from '@/services/notifications';
import { useStore } from '@/store/app-store';

configureNotifications();

function open(target: NotificationRoute) {
  switch (target.route) {
    case 'timetable':
      router.push('/timetable');
      break;
    case 'calendar':
      router.push('/calendar');
      break;
    case 'reading':
      router.push('/reading');
      break;
    case 'feed-news':
      router.navigate({ pathname: '/feed', params: { tab: 'news' } });
      break;
    case 'study-mode':
      router.push('/study-mode');
      break;
    case 'article':
      router.push({ pathname: '/article', params: { school: target.school, id: target.id } });
      break;
  }
}

/** Keeps reminders and the background news check in step with the student's settings. Draws nothing. */
export function BackgroundServices() {
  if (!NOTIFICATIONS_AVAILABLE) return null;
  return <Services />;
}

function Services() {
  const { data, ready } = useStore();
  const { timetable, calendar, notifications } = data;
  const handled = useRef<string | null>(null);
  const last = Notifications.useLastNotificationResponse();

  useEffect(() => {
    if (ready) setNewsAlerts(notifications.news);
  }, [ready, notifications.news]);

  useEffect(() => {
    if (!ready) return;
    // Wait for a pause in editing before replacing the scheduled reminders.
    const timer = setTimeout(() => rescheduleStudyReminders({ timetable, calendar, notifications }), 1500);
    return () => clearTimeout(timer);
  }, [ready, timetable, calendar, notifications]);

  useEffect(() => {
    if (!ready || !last) return;
    const id = last.notification.request.identifier;
    if (handled.current === id) return;
    handled.current = id;
    const target = routeOf(last.notification.request.content.data);
    if (target) open(target);
  }, [ready, last]);

  return null;
}
