import { useId, useMemo, useState } from 'react';
import { View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';

import { Icon, type IconName } from '@/components/icon';
import { AppText } from '@/components/text';
import { createStyles, useTokens } from '@/theme';
import { alpha, size, space } from '@/theme/tokens';
import { PressableScale } from '@/ui/pressable-scale';
import { haptic } from '@/utils/haptics';

export type Metric = {
  /** The number, already formatted ("5:31", "0.57", "72"). */
  value: string;
  unit?: string;
  label: string;
  /** Colours the value: a score that passed, a timer that's running low. */
  tone?: 'success' | 'warning' | 'danger' | 'accent';
};


/** Big numbers in a grid, each with a small unit and a label under it (time, answered, pace). */
export function MetricGrid({ items, columns = 3, style }: { items: Metric[]; columns?: number; style?: StyleProp<ViewStyle> }) {
  const { color } = useTokens();
  const styles = useStyles();
  return (
    <View style={[styles.grid, style]}>
      {items.map((m) => (
        <View
          key={m.label}
          style={[styles.cell, { width: `${100 / columns}%` }]}
          accessible
          accessibilityLabel={`${m.label}: ${m.value}${m.unit ? ` ${m.unit}` : ''}`}>
          <View style={styles.valueRow}>
            <AppText variant="title" tabular color={m.tone ? color[m.tone] : color.text} numberOfLines={1} adjustsFontSizeToFit>
              {m.value}
            </AppText>
            {m.unit ? (
              <AppText variant="label" color={color.textMuted} style={styles.unit}>
                {m.unit}
              </AppText>
            ) : null}
          </View>
          <AppText variant="caption" color={color.textMuted} numberOfLines={1}>
            {m.label}
          </AppText>
        </View>
      ))}
    </View>
  );
}

/** A stretch of the chart to shade, by index into `values` (slow questions, a hard section). */
export type SparkBand = { from: number; to: number; tone?: 'warning' | 'danger' | 'accent' };

/**
 * A small line chart with a soft fill under it: time per question, a score over attempts.
 * Optional shaded bands mark stretches worth noticing, and short labels sit under the axis.
 */
export function Sparkline({
  values,
  height = 96,
  bands,
  axis,
  maxLabel,
  minLabel,
  stroke: strokeProp,
  style,
  accessibilityLabel,
}: {
  values: number[];
  height?: number;
  bands?: SparkBand[];
  /** Labels spread evenly under the chart ("Q1", "Q20", "Q40"). */
  axis?: string[];
  maxLabel?: string;
  minLabel?: string;
  stroke?: string;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}) {
  const { color } = useTokens();
  const stroke = strokeProp ?? color.accent;
  const styles = useStyles();
  const [width, setWidth] = useState(0);
  const id = useId().replace(/:/g, '');
  const { line, area, xAt } = useMemo(() => {
    if (!width || values.length < 2) return { line: '', area: '', xAt: () => 0 };
    const min = Math.min(...values);
    const max = Math.max(...values);
    const span = max - min || 1;
    const pad = 4;
    const xAt = (i: number) => (i / (values.length - 1)) * width;
    const yAt = (v: number) => pad + (1 - (v - min) / span) * (height - pad * 2);
    let line = `M${xAt(0)},${yAt(values[0])}`;
    for (let i = 1; i < values.length; i++) {
      // A gentle curve through the midpoints keeps the line smooth without overshooting.
      const px = xAt(i - 1);
      const py = yAt(values[i - 1]);
      const x = xAt(i);
      const y = yAt(values[i]);
      const mx = (px + x) / 2;
      line += ` C${mx},${py} ${mx},${y} ${x},${y}`;
    }
    const area = `${line} L${width},${height} L0,${height} Z`;
    return { line, area, xAt };
  }, [values, width, height]);

  return (
    <View style={style} accessible accessibilityRole="image" accessibilityLabel={accessibilityLabel}>
      <View style={styles.chartRow}>
        <View style={styles.flex} onLayout={(e: LayoutChangeEvent) => setWidth(Math.round(e.nativeEvent.layout.width))}>
          {width ? (
            <Svg width={width} height={height}>
              <Defs>
                <LinearGradient id={`fill${id}`} x1="0" y1="0" x2="0" y2="1">
                  <Stop offset="0" stopColor={stroke} stopOpacity={0.28} />
                  <Stop offset="1" stopColor={stroke} stopOpacity={0} />
                </LinearGradient>
              </Defs>
              {bands?.map((b, i) => {
                const x0 = xAt(Math.max(0, b.from));
                const x1 = xAt(Math.min(values.length - 1, b.to));
                const tint = b.tone === 'danger' ? color.danger : b.tone === 'accent' ? color.accent : color.warning;
                return <Rect key={i} x={x0} y={0} width={Math.max(2, x1 - x0)} height={height} fill={alpha(tint, 0.14)} />;
              })}
              <Path d={area} fill={`url(#fill${id})`} />
              <Path d={line} stroke={stroke} strokeWidth={2} fill="none" strokeLinecap="round" strokeLinejoin="round" />
            </Svg>
          ) : (
            <View style={{ height }} />
          )}
        </View>
        {maxLabel || minLabel ? (
          <View style={[styles.yAxis, { height }]}>
            <AppText variant="caption" color={color.textFaint} tabular>
              {maxLabel ?? ''}
            </AppText>
            <AppText variant="caption" color={color.textFaint} tabular>
              {minLabel ?? ''}
            </AppText>
          </View>
        ) : null}
      </View>
      {axis?.length ? (
        <View style={styles.xAxis}>
          {axis.map((a, i) => (
            <AppText key={`${a}${i}`} variant="caption" color={color.textFaint} tabular>
              {a}
            </AppText>
          ))}
        </View>
      ) : null}
    </View>
  );
}

export type SessionAction = { icon: IconName; label: string; onPress: () => void; disabled?: boolean };

/**
 * The controls along the bottom of a running session: a small button at each end, and in the
 * middle a large play/pause and a large stop/finish.
 */
export function SessionControls({
  running,
  onToggle,
  onStop,
  stopLabel = 'Finish',
  left,
  right,
  style,
}: {
  running: boolean;
  onToggle: () => void;
  onStop: () => void;
  stopLabel?: string;
  left?: SessionAction;
  right?: SessionAction;
  style?: StyleProp<ViewStyle>;
}) {
  const { color } = useTokens();
  const styles = useStyles();
  const side = (a?: SessionAction) =>
    a ? (
      <PressableScale scaleTo={0.92} onPress={a.onPress} disabled={a.disabled} accessibilityLabel={a.label} style={[styles.small, a.disabled && styles.dim]}>
        <Icon name={a.icon} size={20} color={color.text} />
      </PressableScale>
    ) : (
      <View style={styles.smallGhost} />
    );
  return (
    <View style={[styles.controls, style]}>
      {side(left)}
      <View style={styles.center}>
        <PressableScale
          scaleTo={0.94}
          onPress={() => {
            haptic.tap();
            onToggle();
          }}
          accessibilityLabel={running ? 'Pause' : 'Resume'}
          style={[styles.big, styles.toggle]}>
          <Icon name={running ? 'pause' : 'play'} size={28} color={color.white} />
        </PressableScale>
        <PressableScale
          scaleTo={0.94}
          onPress={() => {
            haptic.select();
            onStop();
          }}
          accessibilityLabel={stopLabel}
          style={[styles.big, styles.stop]}>
          <Icon name="stop" size={24} color={color.bg} />
        </PressableScale>
      </View>
      {side(right)}
    </View>
  );
}

const useStyles = createStyles((_c, _scheme, { color }) => ({
  flex: { flex: 1 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: space.lg },
  cell: { paddingRight: space.sm, gap: space.xxs },
  valueRow: { flexDirection: 'row', alignItems: 'baseline', gap: space.xxs },
  unit: { fontWeight: '500' },
  chartRow: { flexDirection: 'row', gap: space.sm },
  yAxis: { justifyContent: 'space-between', alignItems: 'flex-end', paddingVertical: 0 },
  xAxis: { flexDirection: 'row', justifyContent: 'space-between', marginTop: space.xs },
  controls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  center: { flexDirection: 'row', gap: space.lg },
  small: {
    width: size.touch,
    height: size.touch,
    borderRadius: size.touch / 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.cardHigh,
  },
  smallGhost: { width: size.touch, height: size.touch },
  dim: { opacity: 0.45 },
  big: { width: 68, height: 68, borderRadius: 34, alignItems: 'center', justifyContent: 'center' },
  toggle: { backgroundColor: color.primary },
  stop: { backgroundColor: color.text },
}));
