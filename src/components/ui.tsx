/**
 * The app's older component names, now drawn by the shared UI kit in `src/ui`. Screens can keep
 * importing these; new code can use `@/ui` directly.
 */
import { useState, type ReactNode, type Ref } from 'react';
import { StyleSheet, TextInput, View, type StyleProp, type TextInputInstance, type TextInputProps, type TextStyle, type ViewStyle } from 'react-native';

import { Icon, type IconName } from '@/components/icon';
import { AppText } from '@/components/text';
import { createStyles, useScheme, useTokens } from '@/theme';
import { type AccentName, alpha, type as t, noFocusRing, quietSurface, radius, size as sizes, softShadow, space, tint } from '@/theme/tokens';
import { StatusPill } from '@/ui/badges';
import { Button, IconButton as KitIconButton } from '@/ui/button';
import { Card as KitCard } from '@/ui/card';
import { Chip as KitChip } from '@/ui/chip';
import { useOnCard } from '@/ui/on-card';
import { PressableScale } from '@/ui/pressable-scale';
import { haptic } from '@/utils/haptics';

/** The dark card. `gradient` gives it the deep-blue wash used for focal cards (or `accent`'s wash). */
export function Card({
  children,
  style,
  gradient,
  accent,
  padded,
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  gradient?: boolean;
  accent?: AccentName;
  /** False for a card whose photo runs to its edges. */
  padded?: boolean;
}) {
  return (
    <KitCard variant={gradient ? 'hero' : 'default'} accent={accent} padded={padded} style={style}>
      {children}
    </KitCard>
  );
}

/**
 * An icon on a soft tinted rounded square, as in list rows. With `accent` it takes that section's
 * colour (tint behind, `fg` icon), so a row says at a glance which part of the app it opens.
 */
export function IconBadge({
  name,
  size = 40,
  tone = 'accent',
  accent,
}: {
  name: IconName;
  size?: number;
  tone?: 'accent' | 'muted';
  accent?: AccentName;
}) {
  const { accents, color } = useTokens();
  const styles = useStyles();
  const hue = accent ? accents[accent] : null;
  return (
    <View
      style={[
        styles.iconBadge,
        { width: size, height: size, borderRadius: size * 0.3 },
        tone === 'muted' && { backgroundColor: color.cardHigh },
        accent && hue ? { backgroundColor: tint(accent) } : null,
      ]}>
      <Icon name={name} size={size * 0.5} color={hue ? hue.fg : tone === 'accent' ? color.accent : color.textMuted} />
    </View>
  );
}

export function ListRow({
  icon,
  accent,
  title,
  subtitle,
  onPress,
  right,
  accessibilityLabel,
}: {
  icon?: IconName;
  /** The section the row opens: its icon tile takes that accent. */
  accent?: AccentName;
  title: string;
  subtitle?: string;
  onPress?: () => void;
  right?: ReactNode;
  accessibilityLabel?: string;
}) {
  const { color } = useTokens();
  const styles = useStyles();
  return (
    <PressableScale
      onPress={() => {
        haptic.tap();
        onPress?.();
      }}
      disabled={!onPress}
      accessibilityLabel={accessibilityLabel ?? title}
      highlight
      style={styles.row}>
      {icon ? <IconBadge name={icon} accent={accent} /> : null}
      <View style={styles.rowText}>
        <AppText variant="bodyStrong">
          {title}
        </AppText>
        {subtitle ? (
          <AppText variant="small">
            {subtitle}
          </AppText>
        ) : null}
      </View>
      {right ?? (onPress ? <Icon name="chevronRight" size={16} color={color.textFaint} /> : null)}
    </PressableScale>
  );
}

/** A square tile with an icon and a label (Syllabus / Questions / Solutions). */
export function Tile({
  icon,
  accent,
  label,
  onPress,
  selected,
  style,
}: {
  icon: IconName;
  /** The section the tile opens: the icon sits on that accent's tile. */
  accent?: AccentName;
  label: string;
  onPress: () => void;
  selected?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const { color } = useTokens();
  const styles = useStyles();
  return (
    <PressableScale
      onPress={() => {
        haptic.select();
        onPress();
      }}
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      style={[styles.tile, selected && styles.tileSelected, style]}>
      {accent ? <IconBadge name={icon} accent={accent} size={44} /> : <Icon name={icon} size={26} color={color.accent} />}
      <AppText variant="smallStrong" style={styles.center}>
        {label}
      </AppText>
    </PressableScale>
  );
}

export function PrimaryButton({
  label,
  onPress,
  disabled,
  icon,
  loading,
  style,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  icon?: IconName;
  loading?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  return <Button label={label} onPress={onPress} disabled={disabled} icon={icon} loading={loading} style={style} />;
}

export function GhostButton({
  label,
  onPress,
  icon,
  style,
  tone = 'default',
  disabled,
}: {
  label: string;
  onPress: () => void;
  icon?: IconName;
  style?: StyleProp<ViewStyle>;
  tone?: 'default' | 'danger';
  disabled?: boolean;
}) {
  return <Button label={label} onPress={onPress} icon={icon} variant={tone === 'danger' ? 'danger' : 'secondary'} disabled={disabled} style={style} />;
}

/** A small round icon button for headers and toolbars. It always takes a 44 pt touch. */
export function IconButton({
  icon,
  onPress,
  label,
  disabled,
  color: tint,
  size = 40,
  variant,
}: {
  icon: IconName;
  onPress: () => void;
  label: string;
  disabled?: boolean;
  color?: string;
  size?: number;
  /** `ghost`: just the icon, for a button inside a bar or card that is already a surface. */
  variant?: 'surface' | 'ghost';
}) {
  return <KitIconButton icon={icon} onPress={onPress} label={label} disabled={disabled} color={tint} size={size} variant={variant} />;
}

export function Badge({ label, tone = 'accent' }: { label: string; tone?: 'accent' | 'success' | 'muted' | 'danger' }) {
  const styles = useStyles();
  return <StatusPill label={label} tone={tone === 'muted' ? 'neutral' : tone} dot={false} style={styles.badge} />;
}

export function SectionHeader({ title, action, onAction }: { title: string; action?: string; onAction?: () => void }) {
  const { color } = useTokens();
  const styles = useStyles();
  return (
    <View style={styles.sectionHeader}>
      <AppText variant="section" accessibilityRole="header">
        {title}
      </AppText>
      {action && onAction ? (
        <PressableScale onPress={onAction} hitSlop={12} accessibilityLabel={action}>
          <AppText variant="label" color={color.accent}>
            {action}
          </AppText>
        </PressableScale>
      ) : null}
    </View>
  );
}

export function EmptyState({
  icon,
  title,
  body,
  action,
  onAction,
}: {
  icon: IconName;
  title: string;
  body?: string;
  action?: string;
  onAction?: () => void;
}) {
  const styles = useStyles();
  return (
    <KitCard style={styles.empty}>
      <IconBadge name={icon} size={52} />
      <AppText variant="headline" style={styles.center}>
        {title}
      </AppText>
      {body ? (
        <AppText variant="small" style={styles.center}>
          {body}
        </AppText>
      ) : null}
      {action && onAction ? <Button label={action} variant="secondary" onPress={onAction} style={styles.emptyAction} /> : null}
    </KitCard>
  );
}

export function Chip({
  label,
  selected,
  onPress,
  icon,
  count,
  accent,
}: {
  label: string;
  selected?: boolean;
  onPress: () => void;
  icon?: IconName;
  /** A number shown after the label, like how many results the filter has. */
  count?: number;
  /** The accent of the section this chip filters. */
  accent?: AccentName;
}) {
  return <KitChip label={label} selected={selected} onPress={onPress} icon={icon} count={count} accent={accent} />;
}

/**
 * A text field. A password field (`secureTextEntry`) gets an eye button that shows what's been
 * typed, so it can be checked before it's sent; pass `right` to put something else there.
 */
export function TextField({
  icon,
  style,
  inputStyle,
  onFocus,
  onBlur,
  right,
  ref,
  secureTextEntry,
  bare = false,
  ...rest
}: TextInputProps & {
  icon?: IconName;
  style?: StyleProp<ViewStyle>;
  inputStyle?: StyleProp<TextStyle>;
  /** Shown at the end of the field, like a clear button. */
  right?: ReactNode;
  ref?: Ref<TextInputInstance>;
  /**
   * No box of its own (no fill, shadow or focus border), for a field inside a bar that already
   * is one, like a message bar. A see-through field that kept the shadow showed as a grey box on Android.
   */
  bare?: boolean;
}) {
  const scheme = useScheme();
  const { color } = useTokens();
  const styles = useStyles();
  const onCard = useOnCard();
  const [focused, setFocused] = useState(false);
  const [shown, setShown] = useState(false);
  const eye = secureTextEntry && right === undefined;
  return (
    <View style={[styles.field, bare ? styles.fieldBare : [quietSurface(color, scheme, onCard), focused && styles.fieldFocused], style]}>
      {icon ? <Icon name={icon} size={18} color={focused ? color.accent : color.textMuted} /> : null}
      <TextInput
        ref={ref}
        placeholderTextColor={color.textFaint}
        selectionColor={color.accent}
        cursorColor={color.accent}
        style={[styles.input, inputStyle]}
        keyboardAppearance={scheme}
        secureTextEntry={secureTextEntry && !shown}
        onFocus={(e) => {
          setFocused(true);
          onFocus?.(e);
        }}
        onBlur={(e) => {
          setFocused(false);
          onBlur?.(e);
        }}
        {...rest}
      />
      {eye ? (
        <PressableScale
          scaleTo={0.88}
          hitSlop={10}
          onPress={() => {
            haptic.select();
            setShown((v) => !v);
          }}
          accessibilityRole="switch"
          accessibilityLabel="Show password"
          accessibilityState={{ checked: shown }}
          style={styles.eye}>
          <Icon name={shown ? 'eyeOff' : 'eye'} size={20} color={shown ? color.accent : color.textMuted} />
        </PressableScale>
      ) : (
        right
      )}
    </View>
  );
}

export function Divider() {
  const styles = useStyles();
  return <View style={styles.divider} />;
}

const useStyles = createStyles((_c, scheme, { color }) => ({
  iconBadge: { backgroundColor: alpha(color.accent, 0.12), alignItems: 'center', justifyContent: 'center' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 64,
    padding: space.md,
    backgroundColor: color.card,
    borderRadius: radius.card,
    ...softShadow(scheme),
  },
  rowText: { flex: 1, gap: space.xxs },
  tile: {
    flex: 1,
    minHeight: 92,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    padding: space.md,
    backgroundColor: color.card,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: 'transparent',
    ...softShadow(scheme),
  },
  tileSelected: { borderColor: color.primary, backgroundColor: color.cardHigh },
  center: { textAlign: 'center' },
  badge: { alignSelf: 'flex-start' },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: space.sm, minHeight: 32 },
  empty: { alignItems: 'center', paddingVertical: space.xl, gap: space.md },
  emptyAction: { alignSelf: 'stretch', marginTop: space.xs },
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.md + space.xxs,
    minHeight: sizes.input,
    borderRadius: radius.input,
    // No outline: the border is see-through until the field takes focus, then takes the accent.
    borderWidth: 1.5,
    borderColor: 'transparent',
  },
  fieldFocused: { borderColor: color.accent },
  fieldBare: { borderWidth: 0 },
  // No browser focus outline: the field's own border takes the accent instead (the web draws one otherwise).
  input: { flex: 1, minWidth: 0, ...t.body, color: color.text, paddingVertical: (sizes.input - 3 - t.body.lineHeight) / 2, ...noFocusRing },
  eye: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: color.border },
}));
