import * as Updates from 'expo-updates';
import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';

import { SPLASH_BACKGROUND } from '@/constants/theme';

/** What the opening screen says about the launch update check, and whether it is still going. */
export type StartupUpdate = {
  /** The launch check or its download is still running. */
  busy: boolean;
  /** A short status line, e.g. "Downloading update · 42%". */
  label: string;
  /** 0–1 while an update downloads. */
  progress?: number;
};

/**
 * Over-the-air updates work in app builds only. Expo Go loads updates itself, and on the
 * web expo-updates reports itself enabled but has nothing to check, so both are left out.
 */
export const UPDATES_ON = Platform.OS !== 'web' && Updates.isEnabled && !__DEV__;

/** The reload screen matches the opening screen, instead of expo-updates' default white one. */
const RELOAD_SCREEN: Updates.ReloadScreenOptions = {
  backgroundColor: SPLASH_BACKGROUND,
  image: require('@/assets/images/splash-icon.png'),
  imageResizeMode: 'contain',
  fade: true,
};

/**
 * The launch update check, for the opening screen. While `applyNow` is true (the opening
 * screen is still showing), an update that finishes downloading is applied straight away, so
 * the student starts on the newest version instead of waiting for the next launch.
 */
export function useStartupUpdate(applyNow: boolean): StartupUpdate {
  const state = Updates.useUpdates();
  const restarting = useRef(false);

  const pending = UPDATES_ON && state.isUpdatePending;
  useEffect(() => {
    if (!pending || !applyNow || restarting.current) return;
    restarting.current = true;
    Updates.reloadAsync({ reloadScreenOptions: RELOAD_SCREEN }).catch(() => {
      // The update stays downloaded and starts on the next launch instead.
      restarting.current = false;
    });
  }, [pending, applyNow]);

  if (!UPDATES_ON) return { busy: false, label: '' };
  if (state.isRestarting || (pending && applyNow)) return { busy: true, label: 'Update ready · restarting…' };
  if (state.isDownloading) {
    const progress = state.downloadProgress ?? 0;
    return { busy: true, label: progress > 0 ? `Downloading update · ${Math.round(progress * 100)}%` : 'Downloading update…', progress };
  }
  if (state.isChecking || state.isStartupProcedureRunning) return { busy: true, label: 'Checking for updates…' };
  return { busy: false, label: '' };
}
