import type { AiFocus } from '@/services/ai/types';

/** How SchoolVault AI was opened: from which screen, about what, and maybe with a question to ask at once. */
export type Launch = { id: number; screen: string; focus?: AiFocus; prompt?: string };

let current: Launch = { id: 0, screen: 'SchoolVault' };

/** Remembers how the assistant is being opened, just before the screen opens. */
export function setLaunch(launch: Omit<Launch, 'id'>) {
  current = { ...launch, id: current.id + 1 };
  return current;
}

/** The latest launch. Reading it changes nothing, so a screen can read it while it renders. */
export function currentLaunch(): Launch {
  return current;
}
