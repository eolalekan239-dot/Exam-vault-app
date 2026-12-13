import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View, type LayoutRectangle, type ScrollViewInstance, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';

import { AppText } from '@/components/text';
import { createStyles, useMotion, useTokens } from '@/theme';
import { springTo } from '@/theme/motion';
import { alpha, radius, space } from '@/theme/tokens';
import { PressableScale } from '@/ui/pressable-scale';
import { haptic } from '@/utils/haptics';

const WEEKDAYS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const pad = (n: number) => String(n).padStart(2, '0');
/** A local date as YYYY-MM-DD, the key the calendar and planner stores use. */
export const dateKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export type DayMark = { color: string; label: string };

/** The weeks shown for a month: whole weeks, so leading and trailing days of the next/previous months fill the grid. */
function monthWeeks(year: number, month: number, weekStartsOn: number) {
  const first = new Date(year, month, 1);
  const offset = (first.getDay() - weekStartsOn + 7) % 7;
  const start = new Date(year, month, 1 - offset);
  const days = new Date(year, month + 1, 0).getDate();
  const weeks = Math.ceil((offset + days) / 7);
  return Array.from({ length: weeks }, (_, w) =>
    Array.from({ length: 7 }, (_, d) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + w * 7 + d)),
  );
}

const DayCell = memo(function DayCell({
  date,
  inMonth,
  isToday,
  isSelected,
  marks,
  onSelect,
}: {
  date: Date;
  inMonth: boolean;
  isToday: boolean;
  isSelected: boolean;
  marks?: DayMark[];
  onSelect: (key: string) => void;
}) {
  const { color } = useTokens();
  const styles = useStyles();
  const key = dateKey(date);
  const shown = marks?.slice(0, 3) ?? [];
  const more = (marks?.length ?? 0) - shown.length;
  const label = `${WEEKDAY_NAMES[date.getDay()]} ${date.getDate()} ${MONTHS[date.getMonth()]}${isToday ? ', today' : ''}${
    marks?.length ? `, ${marks.length} ${marks.length === 1 ? 'item' : 'items'}: ${marks.map((m) => m.label).join(', ')}` : ''
  }`;
  return (
    <PressableScale
      scaleTo={0.94}
      onPress={() => {
        haptic.select();
        onSelect(key);
      }}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected: isSelected }}
      style={[styles.cell, isSelected && styles.cellSelected]}>
      <View style={[styles.dayNum, isToday && styles.today]}>
        <AppText variant="label" tabular color={isToday ? color.white : inMonth ? color.text : color.textFaint}>
          {date.getDate()}
        </AppText>
      </View>
      <View style={styles.marks}>
        {shown.map((m, i) => (
          <View key={i} style={[styles.mark, { backgroundColor: inMonth ? m.color : alpha(m.color, 0.45) }]} />
        ))}
        {more > 0 ? (
          <AppText variant="caption" tabular color={color.textMuted} style={styles.more}>
            +{more}
          </AppText>
        ) : null}
      </View>
    </PressableScale>
  );
});

/**
 * A month as a grid of days. Each day shows up to three coloured bars for what's on it (an
 * exam, a class, a task) and "+N" past that; today is a filled blue circle and the selected
 * day is outlined.
 */
export function CalendarMonthGrid({
  year,
  month,
  selected,
  today,
  marks,
  onSelect,
  weekStartsOn = 0,
  style,
}: {
  year: number;
  /** 0–11. */
  month: number;
  selected?: string;
  today: string;
  /** Keyed by `dateKey`. */
  marks?: Record<string, DayMark[]>;
  onSelect: (key: string) => void;
  weekStartsOn?: 0 | 1;
  style?: StyleProp<ViewStyle>;
}) {
  const { color } = useTokens();
  const styles = useStyles();
  const weeks = useMemo(() => monthWeeks(year, month, weekStartsOn), [year, month, weekStartsOn]);
  const heads = useMemo(() => Array.from({ length: 7 }, (_, i) => (i + weekStartsOn) % 7), [weekStartsOn]);
  return (
    <View style={style}>
      <View style={styles.headRow} aria-hidden>
        {heads.map((d) => (
          <AppText key={d} variant="caption" color={color.textFaint} style={styles.head}>
            {WEEKDAYS[d]}
          </AppText>
        ))}
      </View>
      {weeks.map((week, w) => (
        <View key={w} style={styles.week}>
          {week.map((date) => {
            const key = dateKey(date);
            return (
              <DayCell
                key={key}
                date={date}
                inMonth={date.getMonth() === month}
                isToday={key === today}
                isSelected={key === selected}
                marks={marks?.[key]}
                onSelect={onSelect}
              />
            );
          })}
        </View>
      ))}
    </View>
  );
}

export type DayStripItem = { key: string; label: string; detail?: string; dot?: boolean };

/**
 * A scrolling row of days ("Today", "Fri 4", "Sat 5"…) with a blue underline that slides to
 * the selected one. Use it above a list for a single day.
 */
export function DayStrip({
  days,
  value,
  onChange,
  inset = space.gutter,
  style,
}: {
  days: DayStripItem[];
  value: string;
  onChange: (key: string) => void;
  inset?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const { color } = useTokens();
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

  const line = useAnimatedStyle(() => ({ opacity: shown.get(), width: w.get(), transform: [{ translateX: x.get() }] }));

  return (
    <View style={[styles.stripWrap, style]}>
      <ScrollView
        ref={scroller}
        horizontal
        showsHorizontalScrollIndicator={false}
        accessibilityRole="tablist"
        contentContainerStyle={[styles.strip, { paddingHorizontal: inset }]}>
        {days.map((d) => {
          const selected = d.key === value;
          return (
            <PressableScale
              key={d.key}
              scaleTo={0.95}
              onLayout={(e) => {
                layouts.current.set(d.key, e.nativeEvent.layout);
                if (d.key === value) setMeasured((n) => n + 1);
              }}
              onPress={() => {
                if (selected) return;
                haptic.select();
                onChange(d.key);
              }}
              accessibilityRole="tab"
              accessibilityLabel={d.detail ? `${d.label}, ${d.detail}` : d.label}
              accessibilityState={{ selected }}
              style={styles.stripItem}>
              <AppText variant={selected ? 'label' : 'body'} tabular color={selected ? color.text : color.textMuted}>
                {d.label}
              </AppText>
              {d.dot ? <View style={[styles.stripDot, selected && styles.stripDotOn]} /> : null}
            </PressableScale>
          );
        })}
        <Animated.View pointerEvents="none" style={[styles.underline, line]} />
      </ScrollView>
      <View style={styles.rule} />
    </View>
  );
}

const useStyles = createStyles((_c, _scheme, { color }) => ({
  headRow: { flexDirection: 'row', marginBottom: space.xs },
  head: { flex: 1, textAlign: 'center' },
  week: { flexDirection: 'row' },
  cell: {
    flex: 1,
    minHeight: 56,
    alignItems: 'center',
    paddingTop: space.xs,
    gap: space.xs,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  cellSelected: { borderColor: color.accent, backgroundColor: alpha(color.accent, 0.08) },
  dayNum: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  today: { backgroundColor: color.primary },
  marks: { width: '100%', paddingHorizontal: space.xs, gap: space.xxs, alignItems: 'stretch' },
  mark: { height: 4, borderRadius: 2 },
  more: { textAlign: 'center', marginTop: -space.xxs },
  stripWrap: {},
  strip: { flexDirection: 'row', gap: space.xl },
  stripItem: { minHeight: 44, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: space.sm },
  stripDot: { width: 5, height: 5, borderRadius: 3, backgroundColor: color.textFaint },
  stripDotOn: { backgroundColor: color.accent },
  underline: { position: 'absolute', left: 0, bottom: 0, height: 2.5, borderRadius: 2, backgroundColor: color.accent },
  rule: { height: StyleSheet.hairlineWidth, backgroundColor: color.border },
}));
