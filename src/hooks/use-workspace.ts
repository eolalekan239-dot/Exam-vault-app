import { canUse, workspaceOf, type Feature } from '@/services/roles';
import { useStore } from '@/store/app-store';
import type { Workspace } from '@/store/types';

/** The workspace in front (null until one is picked), and whether it shows a feature. */
export function useWorkspace(): { workspace: Workspace | null; can: (feature: Feature) => boolean } {
  const { data } = useStore();
  const workspace = workspaceOf(data.profile);
  return { workspace, can: (feature: Feature) => canUse(workspace, feature) };
}
