import { router, type Href } from 'expo-router';
import { useEffect, useRef } from 'react';

import { executeAppAction, type ExecResult } from '@/services/ai/aiActionExecutor';
import { activeSetup, useAiConfig } from '@/services/ai/settings';
import type { AppAction } from '@/services/ai/types';
import { startRun } from '@/services/notebook/runs';
import { setReadingAlarms } from '@/services/notifications';
import { makeId, useStore } from '@/store/app-store';
import type { AppData } from '@/store/types';
import { openPortal } from '@/utils/portal';

/** The tab bar's screens (src/app/(tabs)). */
const TAB_ROUTES = new Set(['/', '/questions', '/vault', '/school-hub', '/feed']);

/**
 * Does AppActions (SchoolVault AI's chips, and the app's own "practise this pack" buttons) with
 * the app's navigator, store, reading alarms and Study Notebook runs.
 *
 * Screens open on top of the one asking, so from the chat, Back comes back to the chat. Tabs
 * are the exception: they sit under everything, so going to one closes what's on top.
 */
export function useAppActions(): (action: AppAction) => ExecResult {
  const { data, dispatch } = useStore();
  const config = useAiConfig();
  const dataRef = useRef<AppData>(data);
  useEffect(() => {
    dataRef.current = data;
  }, [data]);

  return (action) => {
    const setup = activeSetup(config);
    return executeAppAction(action, {
      data: () => dataRef.current,
      dispatch,
      navigate: (pathname, params) => {
        const href = { pathname, params } as Href;
        // A tab lives under every other screen: go back down to the tabs (closing the chat) and
        // switch to it. Navigating would stack a second set of tabs over the chat.
        if (TAB_ROUTES.has(pathname)) router.dismissTo(href);
        else router.navigate(href);
      },
      push: (pathname, params) => router.push({ pathname, params } as Href),
      openWeb: (url, title) => openPortal(url, title),
      setReadingAlarms: (alarms) => void setReadingAlarms(alarms),
      startNotebookRun: ({ action: kind, sources, question }) =>
        setup ? startRun({ action: kind, sources, question, setup, data: () => dataRef.current, dispatch }) : null,
      makeId,
      now: () => Date.now(),
    });
  };
}
