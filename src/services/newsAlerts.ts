/**
 * School News Alerts: a background check, every few hours when the phone allows it, for new
 * stories on the active school's website. New ones become one notification on the
 * "School news alerts" channel. The check reads the app's saved settings itself, because it
 * can run while the app is closed.
 *
 * TaskManager.defineTask must run when the app's JavaScript loads, so the root layout imports
 * this file.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as BackgroundTask from 'expo-background-task';
import * as TaskManager from 'expo-task-manager';
import { Platform } from 'react-native';

import { getInstitution } from '@/data/institutions';
import { syncNews } from '@/services/newsSync';
import { notificationPermission, notifyNow } from '@/services/notifications';
import { STORAGE_KEY } from '@/store/app-store';

export const NEWS_TASK = 'examvault-school-news';

/** The phone decides the exact time; this is the shortest gap it may use, in minutes. */
const CHECK_EVERY_MINUTES = 180;

const SUPPORTED = Platform.OS === 'ios' || Platform.OS === 'android';

/** The two settings the check needs, read from the app's saved data. */
async function savedSettings(): Promise<{ news: boolean; schoolId?: string }> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (!raw) return { news: false };
    const data = JSON.parse(raw) as { activeSchoolId?: string; profile?: { schoolId?: string }; notifications?: { news?: boolean } };
    return { news: data.notifications?.news !== false, schoolId: data.activeSchoolId ?? data.profile?.schoolId };
  } catch {
    return { news: false };
  }
}

/** One check: fetch the school's news and announce stories no earlier check had seen. */
export async function checkSchoolNews(): Promise<number> {
  const { news, schoolId } = await savedSettings();
  const school = getInstitution(schoolId);
  if (!news || !school) return 0;
  const { fresh } = await syncNews(school, { force: true });
  if (!fresh.length || (await notificationPermission()) !== 'granted') return fresh.length;
  const first = fresh[0];
  await notifyNow(
    'news',
    fresh.length === 1 ? `${school.acronym} news` : `${fresh.length} new stories from ${school.acronym}`,
    fresh.length === 1 ? first.title : `${first.title} and ${fresh.length - 1} more`,
    fresh.length === 1 ? { route: 'article', school: school.id, id: first.id } : { route: 'feed-news' },
  );
  return fresh.length;
}

if (SUPPORTED) {
  TaskManager.defineTask(NEWS_TASK, async () => {
    try {
      await checkSchoolNews();
      return BackgroundTask.BackgroundTaskResult.Success;
    } catch {
      return BackgroundTask.BackgroundTaskResult.Failed;
    }
  });
}

/** Turns the background check on or off to match the School News Alerts switch. */
export async function setNewsAlerts(enabled: boolean) {
  if (!SUPPORTED) return;
  try {
    const registered = await TaskManager.isTaskRegisteredAsync(NEWS_TASK);
    if (enabled && !registered) {
      const status = await BackgroundTask.getStatusAsync();
      if (status === BackgroundTask.BackgroundTaskStatus.Available) {
        await BackgroundTask.registerTaskAsync(NEWS_TASK, { minimumInterval: CHECK_EVERY_MINUTES });
      }
    } else if (!enabled && registered) {
      await BackgroundTask.unregisterTaskAsync(NEWS_TASK);
    }
  } catch {
    // Some phones restrict background work; alerts then come only while the app is open.
  }
}
