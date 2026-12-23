import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ScrollView, View, type LayoutRectangle, type ScrollViewInstance, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';

import { Icon, type IconName } from '@/components/icon';
import { AppText } from '@/components/text';
import { createStyles, useMotion, useTokens } from '@/theme';
import { springTo } from '@/theme/motion';
import { radius, size, space, tint, type AccentName, type Accents } from '@/theme/tokens';
import { PressableScale } from '@/ui/pressable-scale';
import { haptic } from '@/utils/haptics';

const VERTICAL_SLOP = (size.touch - size.chip) / 2;

/**
 * A pill filter or choice. Idle chips are neutral (card fill, hairline); a selected chip takes
 * the accent of the section it filters: its tint, an `fg` outline and `fg` text. `caret` adds ⌄
 * for chips that open a menu ("Sort by ⌄").
 */
export function Chip({
  label,
  selected,
  onPress,
  icon,
  count,
  caret,
  accent = 'blue',
  scaleTo = 0.95,
  style,
}: {
  label: string;
  selected?: boolean;
  onPress: () => void;
  /** The accent of the section this chip filters. */
  accent?: AccentName;
  icon?: IconName;
  /** A number after the label, like how many results the filter has. */
  count?: number;
  caret?: boolean;
  /** How far the chip shrinks while pressed. */
  scaleTo?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const { accents, color } = useTokens();
  const styles = useStyles();
  const fg = selected ? accents[accent].fg : color.text;
  return (
    <PressableScale
      scaleTo={scaleTo}
      onPress={() => {
        haptic.select();
        onPress();
      }}
      hitSlop={{ top: VERTICAL_SLOP, bottom: VERTICAL_SLOP, left: 2, right: 2 }}
      accessibilityLabel={count === undefined ? label : `${label}, ${count}`}
      accessibilityState={{ selected: !!selected }}
      style={[styles.chip, styles.fit, selected ? selectedLook(accents, accent) : styles.chipIdle, style]}>
      <ChipContent label={label} icon={icon} count={count} caret={caret} fg={fg} muted={selected ? fg : color.textMuted} />
    </PressableScale>
  );
}

function ChipContent({
  label,
  icon,
  count,
  caret,
  fg,
  muted,
}: {
  label: string;
  icon?: IconName;
  count?: number;
  caret?: boolean;
  fg: string;
  muted: string;
}) {
  const styles = useStyles();
  return (
    <>
      {icon ? <Icon name={icon} size={15} color={fg} /> : null}
      <AppText variant="label" color={fg} style={styles.label}>
        {label}
      </AppText>
      {count !== undefined ? (
        <AppText variant="caption" color={muted} tabular>
          {count}
        </AppText>
      ) : null}
      {caret ? <Icon name="chevronDown" size={14} color={muted} /> : null}
    </>
  );
}

/** A selected chip: a stronger tint of the accent, with no outline. */
function selectedLook(_accents: Accents, accent: AccentName): ViewStyle {
  return { backgroundColor: tint(accent, 0.24) };
}

export type ChipBarItem<T extends string> = { value: T; label: string; icon?: IconName; count?: number };

/**
 * A scrollable row of chips with one selected. A pill in the section's accent slides under the
 * selected chip (the `indicator` spring) and the row scrolls to keep it in view.
 */
export function ChipBar<T extends string>({
  items,
  value,
  onChange,
  style,
  inset = space.gutter,
  accent = 'blue',
  accessibilityLabel,
}: {
  items: ChipBarItem<T>[];
  value: T;
  onChange: (value: T) => void;
  style?: StyleProp<ViewStyle>;
  /** Side padding inside the scroll, so the first chip lines up with the screen gutter. */
  inset?: number;
  /** The accent of the section the bar filters. */
  accent?: AccentName;
  accessibilityLabel?: string;
}) {
  const { accents, color } = useTokens();
  const styles = useStyles();
  const reduced = useMotion() === 'reduced';
  const scroller = useRef<ScrollViewInstance>(null);
  const layouts = useRef(new Map<string, LayoutRectangle>());
  const x = useSharedValue(0);
  const w = useSharedValue(0);
  const shown = useSharedValue(0);
  const [measured, setMeasured] = useState(0);
  const placed = useRef(false);

  useEffect(() => {
    const box = layouts.current.get(value);
    if (!box) return;
    if (!placed.current) {
      x.set(box.x);
      w.set(box.width);
      shown.set(1);
      placed.current = true;
    } else {
      x.set(springTo(box.x, 'indicator', reduced));
      w.set(springTo(box.width, 'indicator', reduced));
      scroller.current?.scrollTo({ x: Math.max(0, box.x - inset * 2), animated: !reduced });
    }
  }, [value, measured, reduced, inset, x, w, shown]);

  const pill = useAnimatedStyle(() => ({
    opacity: shown.get(),
    width: w.get(),
    transform: [{ translateX: x.get() }],
  }));

  return (
    <ScrollView
      ref={scroller}
      horizontal
      showsHorizontalScrollIndicator={false}
      style={[styles.scroller, style]}
      accessibilityRole="tablist"
      accessibilityLabel={accessibilityLabel}
      contentContainerStyle={[styles.bar, { paddingHorizontal: inset }]}>
      <Animated.View pointerEvents="none" style={[styles.indicator, selectedLook(accents, accent), pill]} />
      {items.map((item) => {
        const selected = item.value === value;
        return (
          <PressableScale
            key={item.value}
            scaleTo={0.95}
            onLayout={(e) => {
              layouts.current.set(item.value, e.nativeEvent.layout);
              if (item.value === value) setMeasured((n) => n + 1);
            }}
            onPress={() => {
              if (selected) return;
              haptic.select();
              onChange(item.value);
            }}
            hitSlop={{ top: VERTICAL_SLOP, bottom: VERTICAL_SLOP }}
            accessibilityRole="tab"
            accessibilityLabel={item.count === undefined ? item.label : `${item.label}, ${item.count}`}
            accessibilityState={{ selected }}
            style={[styles.chip, selected ? styles.chipOnIndicator : styles.chipIdle]}>
            <ChipContent
              label={item.label}
              icon={item.icon}
              count={item.count}
              fg={selected ? accents[accent].fg : color.text}
              muted={selected ? accents[accent].fg : color.textMuted}
            />
          </PressableScale>
        );
      })}
    </ScrollView>
  );
}

/** A non-scrolling wrap of chips, for forms. */
export function ChipWrap({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  const styles = useStyles();
  return <View style={[styles.wrap, style]}>{children}</View>;
}

const useStyles = createStyles((_c, _scheme, { color }) => ({
  // A ScrollView grows to fill spare height by default. In a column with room to spare (a chat
  // room's header) the row would stretch, the chips would sit in its middle and the pill at its
  // top, so the bar is only as tall as its chips.
  scroller: { flexGrow: 0 },
  bar: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingVertical: VERTICAL_SLOP },
  chip: {
    minHeight: size.chip,
    paddingVertical: space.xs,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.md,
    borderRadius: radius.chip,
  },
  // A chip in a wrap or a column is never wider than its row: a long label wraps onto a second
  // line, centred, instead of running off the screen. (Not in ChipBar, whose row scrolls.)
  fit: { maxWidth: '100%' },
  label: { flexShrink: 1, textAlign: 'center' },
  // A soft fill, no outline.
  chipIdle: { backgroundColor: color.fill },
  chipOnIndicator: { backgroundColor: 'transparent' },
  indicator: {
    position: 'absolute',
    left: 0,
    top: VERTICAL_SLOP,
    height: size.chip,
    borderRadius: radius.chip,
  },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
}));
