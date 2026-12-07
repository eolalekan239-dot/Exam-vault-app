import type { AppData } from '@/store/types';

/** The student's course codes, from their timetable and the courses synced from their portal. */
export function myCourseCodes(data: Pick<AppData, 'timetable' | 'portal'>) {
  const codes = new Set<string>();
  for (const entry of data.timetable) {
    const code = entry.code.trim().toUpperCase();
    if (code) codes.add(code);
  }
  for (const snapshot of Object.values(data.portal)) {
    for (const course of snapshot.courses) {
      const code = course.code.trim().toUpperCase();
      if (code) codes.add(code);
    }
  }
  return [...codes].sort();
}
