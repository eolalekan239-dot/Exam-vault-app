import { createContext, useContext, type ReactNode } from 'react';

const OnCardContext = createContext(false);

/**
 * Marks what's inside as sitting on a card or sheet. Nothing has an outline, so a quiet control
 * (a secondary button, an icon button, a field) takes a different fill on each: straight on the
 * page it is a small card of its own (white with a soft shadow in light), on a card it takes the
 * soft `fill`, so white never sits on white.
 */
export function OnCard({ children, on = true }: { children: ReactNode; on?: boolean }) {
  return <OnCardContext.Provider value={on}>{children}</OnCardContext.Provider>;
}

/** True inside a card, sheet or side panel. */
export function useOnCard(): boolean {
  return useContext(OnCardContext);
}
