/**
 * The student's course and subjects (utils/admissionChoice.ts), saved on the phone under
 * `examvault:workspace:admission-choice:v1` so every Admission screen reads the same choice and it
 * works offline. Step 4 (the School Vault website) adds a copy on the student's account; until
 * then it stays on this phone only.
 */
import { useCallback } from 'react';

import { savedStore, useSaved } from '@/services/workspaceStore';
import { EMPTY_CHOICE, readAdmissionChoice, type AdmissionChoice } from '@/utils/admissionChoice';

export const admissionChoiceStore = savedStore<AdmissionChoice>('admission-choice', EMPTY_CHOICE, readAdmissionChoice);

/** The saved choice, whether it has been read yet, and `update`, which stamps the time of a change. */
export function useAdmissionChoice() {
  const [choice, set, loaded] = useSaved(admissionChoiceStore);
  const update = useCallback(
    (change: (current: AdmissionChoice) => AdmissionChoice) =>
      set((current) => {
        const next = change(current);
        return next === current ? current : { ...next, updatedAt: Date.now() };
      }),
    [set],
  );
  return { choice, loaded, update };
}

/** The choice as saved now, for SchoolVault AI's context (reading it the first time it's asked for). */
export function admissionChoiceNow(): AdmissionChoice {
  if (!admissionChoiceStore.isLoaded()) void admissionChoiceStore.load();
  return admissionChoiceStore.get();
}
