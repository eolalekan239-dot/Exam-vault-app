/**
 * After a sign-in, the phone's own profile (from setup and Settings) takes what it is missing
 * from the account's campus profile: name, school, department and level. Nothing the student
 * typed or picked on this phone is replaced, and their workspace and what they study stay as
 * they chose. (The other way round, a new campus profile starts from the phone's profile.)
 */
import { categoryForTrack, getInstitution } from '@/data/institutions';
import { levelOptionsFor, workspaceOf } from '@/services/roles';
import type { SocialProfile } from '@/services/social/types';
import type { Profile } from '@/store/types';

export function profileFillFromAccount(local: Profile, account: SocialProfile | null): Partial<Profile> | null {
  if (!account) return null;
  const patch: Partial<Profile> = {};

  const name = account.display_name?.trim();
  if (!local.name.trim() && name) patch.name = name;

  // Only a school of the kind the student studies for, so a polytechnic never lands on a
  // university track.
  if (!local.schoolId && account.school_id) {
    const school = getInstitution(account.school_id);
    const kind = categoryForTrack(local.track);
    if (school && (!kind || school.category === kind)) patch.schoolId = school.id;
  }

  const department = account.department?.trim();
  if (!local.department?.trim() && department) patch.department = department;

  // Only a level the phone's profile can show for this workspace and track.
  const level = account.level?.trim();
  if (!local.level && level && levelOptionsFor(workspaceOf(local), local.track).includes(level)) patch.level = level;

  return Object.keys(patch).length ? patch : null;
}
