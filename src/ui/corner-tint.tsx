import { useId } from 'react';
import { StyleSheet, View, type ViewStyle } from 'react-native';
import Svg, { Defs, RadialGradient, Rect, Stop } from 'react-native-svg';

type Corner = 'topRight' | 'topLeft' | 'bottomRight' | 'bottomLeft';

const PLACE: Record<Corner, ViewStyle> = {
  topRight: { top: 0, right: 0 },
  topLeft: { top: 0, left: 0 },
  bottomRight: { bottom: 0, right: 0 },
  bottomLeft: { bottom: 0, left: 0 },
};

/**
 * A soft wash of colour in one corner of a flat card that fades into the card itself, like the
 * tinted corners of ClassPass's "For you" cards. Nothing moves, glows or casts a shadow: it is a
 * still radial gradient that reaches nothing at its edges, so it never shows a line.
 * Put it first inside a card with `overflow: 'hidden'`.
 */
export function CornerTint({
  color,
  opacity,
  corner = 'topRight',
  width = 240,
  height = 170,
}: {
  color: string;
  /** How strong the colour is in the very corner. */
  opacity: number;
  corner?: Corner;
  width?: number;
  height?: number;
}) {
  // SVG ids must be plain letters and digits on every platform.
  const id = `tint${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const right = corner === 'topRight' || corner === 'bottomRight';
  const top = corner === 'topRight' || corner === 'topLeft';
  return (
    <View pointerEvents="none" style={[styles.box, PLACE[corner], { width, height }]} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      <Svg width={width} height={height}>
        <Defs>
          <RadialGradient id={id} cx={right ? '100%' : '0%'} cy={top ? '0%' : '100%'} r="100%">
            <Stop offset="0" stopColor={color} stopOpacity={opacity} />
            <Stop offset="0.5" stopColor={color} stopOpacity={opacity * 0.4} />
            <Stop offset="1" stopColor={color} stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Rect x={0} y={0} width={width} height={height} fill={`url(#${id})`} />
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { position: 'absolute' },
});
