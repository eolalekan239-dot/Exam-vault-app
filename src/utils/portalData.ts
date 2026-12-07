import { router } from 'expo-router';

import type { PortalSnapshot } from '@/store/types';
import { timeAgo } from '@/utils/time';

/** Opens the school's portal in sync mode: whatever courses or profile page the student opens is copied in. */
export function syncPortal(schoolId: string) {
  router.push({ pathname: '/portal', params: { school: schoolId, action: 'courseReg', sync: '1' } });
}

/** The name for a CGPA semester made from synced courses, like "2025/2026 · First semester". */
export function semesterLabel(snapshot: PortalSnapshot) {
  const parts = [snapshot.profile.session, snapshot.profile.semester].filter(Boolean);
  return parts.length ? parts.join(' · ') : 'Registered courses';
}

/** "just now", "5m ago", "on 3 Dec". */
export function whenSynced(timestamp: number, now = Date.now()) {
  const ago = timeAgo(timestamp, now);
  if (ago === 'just now') return ago;
  return /^\d+[mhd]$/.test(ago) ? `${ago} ago` : `on ${ago}`;
}
