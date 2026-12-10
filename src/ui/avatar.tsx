import { Image } from 'expo-image';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { AppText } from '@/components/text';
import { alpha, color } from '@/theme/tokens';
import { PressableScale } from '@/ui/pressable-scale';

/** Initials for a name: "Ada Okafor" → "AO", "@tolu" → "T". */
export function initials(name: string): string {
  const parts = name.replace(/^@/, '').trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return '?';
  const first = parts[0]?.[0] ?? '';
  const last = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? '') : '';
  return (first + last).toUpperCase();
}

const TINTS = [color.primary, color.accent, color.success, color.warning, color.danger];

function tintFor(name: string) {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) | 0;
  return TINTS[Math.abs(hash) % TINTS.length] ?? color.primary;
}

/**
 * A person's photo, or their initials on a tint picked from their name. `ring` draws the
 * accent "active" ring used for speakers and online friends.
 */
export function Avatar({
  name,
  url,
  size = 40,
  ring,
  shape = 'circle',
  onPress,
  style,
}: {
  name: string;
  url?: string | null;
  size?: number;
  ring?: boolean;
  shape?: 'circle' | 'squircle';
  onPress?: () => void;
  style?: StyleProp<ViewStyle>;
}) {
  const corner = shape === 'circle' ? size / 2 : size * 0.38;
  const tint = tintFor(name);
  const face = url ? (
    <Image
      source={{ uri: url }}
      style={{ width: size, height: size, borderRadius: corner }}
      contentFit="cover"
      transition={150}
      accessibilityIgnoresInvertColors
    />
  ) : (
    <View style={[styles.initials, { width: size, height: size, borderRadius: corner, backgroundColor: alpha(tint, 0.22) }]}>
      <AppText
        variant="label"
        color={tint === color.primary ? color.accent : tint}
        style={{ fontSize: Math.max(11, size * 0.36), lineHeight: Math.max(14, size * 0.44) }}
        maxFontSizeMultiplier={1}>
        {initials(name)}
      </AppText>
    </View>
  );
  const framed = ring ? (
    <View style={[styles.ring, { borderRadius: corner + 4, padding: 2 }]}>{face}</View>
  ) : (
    face
  );
  if (onPress) {
    return (
      <PressableScale scaleTo={0.94} onPress={onPress} accessibilityLabel={`${name}'s profile`} hitSlop={Math.max(0, (44 - size) / 2)} style={style}>
        {framed}
      </PressableScale>
    );
  }
  return (
    <View style={style} accessibilityLabel={name} accessible>
      {framed}
    </View>
  );
}

export type ClusterPerson = { id: string; name: string; url?: string | null };

/**
 * A compact cluster of faces with a "+N" bubble: one larger face and up to two smaller ones in
 * a square, like a room's participants. `layout="row"` overlaps them in a line instead.
 */
export function AvatarCluster({
  people,
  total,
  size = 64,
  layout = 'grid',
}: {
  people: ClusterPerson[];
  /** Everyone in the group, when more exist than the faces passed in. */
  total?: number;
  /** The square's side (grid) or one face's diameter (row). */
  size?: number;
  layout?: 'grid' | 'row';
}) {
  const count = total ?? people.length;
  const label = `${count} ${count === 1 ? 'person' : 'people'}`;

  if (layout === 'row') {
    const shown = people.slice(0, 3);
    const extra = count - shown.length;
    return (
      <View style={styles.rowCluster} accessible accessibilityLabel={label}>
        {shown.map((p, i) => (
          <View key={p.id} style={[styles.overlap, { marginLeft: i === 0 ? 0 : -size * 0.3, borderRadius: size / 2 + 2 }]}>
            <Avatar name={p.name} url={p.url} size={size} />
          </View>
        ))}
        {extra > 0 ? (
          <View style={[styles.overlap, styles.more, { marginLeft: -size * 0.3, width: size, height: size, borderRadius: size / 2 }]}>
            <AppText variant="caption" color={color.textMuted} tabular maxFontSizeMultiplier={1}>
              +{extra > 99 ? 99 : extra}
            </AppText>
          </View>
        ) : null}
      </View>
    );
  }

  const big = size * 0.58;
  const small = size * 0.42;
  const [a, b, c] = people;
  const extra = count - Math.min(people.length, 3);
  return (
    <View style={{ width: size, height: size }} accessible accessibilityLabel={label}>
      {a ? <Avatar name={a.name} url={a.url} size={big} shape="squircle" style={styles.topLeft} /> : null}
      {b ? <Avatar name={b.name} url={b.url} size={small} shape="squircle" style={styles.topRight} /> : null}
      {c ? <Avatar name={c.name} url={c.url} size={small} shape="squircle" style={styles.bottomLeft} /> : null}
      {extra > 0 ? (
        <View style={[styles.more, styles.bottomRight, { width: small, height: small, borderRadius: small * 0.38 }]}>
          <AppText variant="caption" color={color.textMuted} tabular maxFontSizeMultiplier={1}>
            +{extra > 99 ? 99 : extra}
          </AppText>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  initials: { alignItems: 'center', justifyContent: 'center' },
  ring: { borderWidth: 2, borderColor: color.accent },
  rowCluster: { flexDirection: 'row', alignItems: 'center' },
  overlap: { borderWidth: 2, borderColor: color.card },
  more: { alignItems: 'center', justifyContent: 'center', backgroundColor: color.cardHigh },
  topLeft: { position: 'absolute', top: 0, left: 0 },
  topRight: { position: 'absolute', top: 0, right: 0 },
  bottomLeft: { position: 'absolute', bottom: 0, left: 2 },
  bottomRight: { position: 'absolute', bottom: 0, right: 0 },
});
