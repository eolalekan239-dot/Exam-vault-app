/**
 * Where a sheet or card in a Modal sits while the keyboard is up. useModalKeyboard
 * (src/hooks/use-keyboard-inset.ts) measures what goes in; this works out the lift and the room.
 *
 * The keyboard covers the bottom of the screen: its height from the keyboard event, plus, on
 * Android, the navigation bar under it (React Native leaves the bar out of the height there). The
 * Modal's own window may already have shrunk by some of that: its height while the keyboard was
 * down, less its height now. The sheet rises by what's left, never twice.
 */
export type ModalKeyboardInput = {
  /** The keyboard's height from the keyboard event; 0 while it's down. */
  keyboard: number;
  android: boolean;
  /** The safe area's bottom (navigation bar or home indicator) and top (status bar). */
  bottomInset: number;
  topInset: number;
  /** The Modal root's height now; 0 before it has been laid out. */
  height: number;
  /** The tallest the Modal root was while the keyboard was down; 0 if it never was. */
  full: number;
  /** The screen's height: an Android Modal never seen with the keyboard down fills it. */
  screenHeight: number;
};

export type ModalKeyboard = {
  open: boolean;
  /** How far to raise the sheet's bottom edge off the Modal's bottom edge. */
  lift: number;
  /** The tallest the sheet may be: from under the status bar down to the keyboard. */
  room: number;
};

export function modalKeyboard({ keyboard, android, bottomInset, topInset, height, full, screenHeight }: ModalKeyboardInput): ModalKeyboard {
  const open = keyboard > 0;
  const before = full > 0 ? full : android ? screenHeight : height;
  const cover = open ? keyboard + (android ? bottomInset : 0) : 0;
  const shrunk = open && height > 0 ? Math.max(0, before - height) : 0;
  const lift = Math.max(0, Math.round(cover - shrunk));
  const room = height > 0 ? Math.max(0, height - lift - topInset) : Number.POSITIVE_INFINITY;
  return { open, lift, room };
}

export type ModalRoot = { height: number; full: number; width: number };

/**
 * The Modal root after a layout. The window can shrink a moment before the keyboard is reported,
 * so the full height is the tallest seen while the keyboard was down; a new window width (the
 * phone turned) starts again.
 */
export function nextModalRoot(was: ModalRoot, height: number, width: number, keyboardDown: boolean): ModalRoot {
  const full = was.width === width ? was.full : 0;
  return { height, full: keyboardDown ? Math.max(full, height) : full, width };
}
