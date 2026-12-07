import { getInstitution } from '@/data/institutions';
import { useStore } from '@/store/app-store';
import type { AppData } from '@/store/types';

/** The id of the school the app is focused on: the one picked in School Hub, else the student's own. */
export function activeSchoolIdOf(data: AppData) {
  return data.activeSchoolId ?? data.profile.schoolId;
}

/**
 * Active School Mode: news, the campus map, portal data and school alerts all follow this school.
 * It is the student's own school until they switch to another one in School Hub.
 */
export function useActiveSchool() {
  const { data } = useStore();
  return getInstitution(activeSchoolIdOf(data));
}
