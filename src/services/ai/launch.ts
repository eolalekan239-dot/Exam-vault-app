import type { AiFocus } from '@/services/ai/types';

/**
 * How SchoolVault AI was opened: from which screen, about what, and maybe with a question to ask
 * at once (`prompt`), words to put in the message box unsent (`draft`), or the microphone or the
 * attach options to open straight away (`start`).
 */
export type Launch = { id: number; screen: string; focus?: AiFocus; prompt?: string; draft?: string; start?: 'voice' | 'attach' };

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
