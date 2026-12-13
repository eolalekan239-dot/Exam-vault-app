import type { StyleProp, ViewStyle } from 'react-native';

import { useStore } from '@/store/app-store';
import type { AppearancePreference } from '@/store/types';
import { SegmentedPills, type PillOption } from '@/ui/segmented-pills';

const OPTIONS: PillOption<AppearancePreference>[] = [
  { value: 'system', label: 'System', icon: 'phone' },
  { value: 'light', label: 'Light', icon: 'sun' },
  { value: 'dark', label: 'Dark', icon: 'moon' },
];

const PLAIN = OPTIONS.map(({ icon: _icon, ...option }) => option);

/**
 * System (follow the phone), Light or Dark: the saved choice, applied straight away. `compact`
 * leaves out the icons, so the words fit the side panel on narrow phones.
 */
export function AppearancePicker({ compact, style }: { compact?: boolean; style?: StyleProp<ViewStyle> }) {
  const { data, dispatch } = useStore();
  return (
    <SegmentedPills
      options={compact ? PLAIN : OPTIONS}
      value={data.appearance}
      onChange={(value) => dispatch({ type: 'appearance', value })}
      stretch
      style={style}
      accessibilityLabel="Appearance"
    />
  );
}
