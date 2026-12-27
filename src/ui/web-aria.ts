import { Platform, type AccessibilityState } from 'react-native';

const SELECTABLE = new Set(['tab', 'option', 'row', 'gridcell', 'treeitem']);
const CHECKABLE = new Set(['checkbox', 'radio', 'switch', 'menuitemcheckbox', 'menuitemradio']);

/**
 * React Native Web turns only aria-* props into HTML, so `accessibilityState` never reached the page:
 * in the web build a picked chip or a ticked box sounded unpicked to a screen reader. This gives the
 * same states as the aria attribute that fits the role: aria-selected on tabs and options,
 * aria-checked on boxes and radios, aria-pressed on buttons. Nothing on phones, which already read
 * `accessibilityState`.
 */
export function webAriaState(role: string | undefined, state: AccessibilityState | null | undefined): object | null {
  if (Platform.OS !== 'web' || !state) return null;
  const aria: Record<string, boolean | 'mixed'> = {};
  const on = state.selected ?? state.checked;
  if (on != null) {
    const kind = role ?? 'button';
    if (SELECTABLE.has(kind)) aria['aria-selected'] = on === true;
    else if (CHECKABLE.has(kind)) aria['aria-checked'] = on;
    else aria['aria-pressed'] = on;
  }
  if (state.expanded != null) aria['aria-expanded'] = state.expanded;
  if (state.busy != null) aria['aria-busy'] = state.busy;
  return aria;
}
