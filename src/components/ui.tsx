import { LinearGradient } from 'expo-linear-gradient';
import { useState, type ReactNode, type Ref } from 'react';
import {
  ActivityIndicator,
  StyleSheet,
  TextInput,
  View,
  type StyleProp,
  type TextInputInstance,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';

import { Icon, type IconName } from '@/components/icon';
import { PressableScale } from '@/components/pressable-scale';
import { AppText } from '@/components/text';
import { Motion, Radius, Spacing } from '@/constants/theme';
import { createStyles, useColors, useGradients, useMotion, useScheme } from '@/theme';
import { haptic } from '@/utils/haptics';

/** Navy surface card with a hairline border. */
export function Card({
  children,
  style,
  gradient,
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  gradient?: boolean;
}) {
  const gradients = useGradients();
  const styles = useStyles();
  if (gradient) {
    return (
      <LinearGradient colors={gradients.card} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={[styles.card, style]}>
        {children}
      </LinearGradient>
    );
  }
  return <View style={[styles.card, style]}>{children}</View>;
}

/** Accent icon in a soft rounded square, as in the mockup's list rows. */
export function IconBadge({ name, size = 40, tone = 'accent' }: { name: IconName; size?: number; tone?: 'accent' | 'muted' }) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <View
      style={[
        styles.iconBadge,
        { width: size, height: size, borderRadius: size * 0.3 },
        tone === 'muted' && { backgroundColor: colors.surfaceRaised },
      ]}>
      <Icon name={name} size={size * 0.5} color={tone === 'accent' ? colors.accent : colors.textSecondary} />
    </View>
  );
}

export function ListRow({
  icon,
  title,
  subtitle,
  onPress,
  right,
  accessibilityLabel,
}: {
  icon?: IconName;
  title: string;
  subtitle?: string;
  onPress?: () => void;
  right?: ReactNode;
  accessibilityLabel?: string;
}) {
  const colors = useColors();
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
      {icon ? <IconBadge name={icon} /> : null}
      <View style={styles.rowText}>
        <AppText variant="bodyStrong" numberOfLines={1}>
          {title}
        </AppText>
        {subtitle ? (
          <AppText variant="small" numberOfLines={2}>
            {subtitle}
          </AppText>
        ) : null}
      </View>
      {right ?? (onPress ? <Icon name="chevronRight" size={16} color={colors.textMuted} /> : null)}
    </PressableScale>
  );
}

/** Square tile with an accent icon and a label (Syllabus / Questions / Solutions). */
export function Tile({
  icon,
  label,
  onPress,
  selected,
  style,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
  selected?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const colors = useColors();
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
      <Icon name={icon} size={26} color={colors.accent} />
      <AppText variant="smallStrong" style={styles.tileLabel} numberOfLines={1}>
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
  const colors = useColors();
  const gradients = useGradients();
  const styles = useStyles();
  const level = useMotion();
  const inactive = !!disabled && !loading;
  // Once a button has waited in its neutral state, its accent fades in when it becomes ready.
  const [waited, setWaited] = useState(inactive);
  if (inactive && !waited) setWaited(true);
  return (
    <PressableScale
      onPress={() => {
        haptic.tap();
        onPress();
      }}
      disabled={disabled || loading}
      accessibilityLabel={label}
      accessibilityState={{ disabled: disabled || loading }}
      style={[styles.buttonShell, style]}>
      {inactive ? (
        <View style={[styles.button, styles.buttonInactive]}>
          {icon ? <Icon name={icon} size={18} color={colors.textMuted} /> : null}
          <AppText variant="bodyStrong" color={colors.textMuted}>
            {label}
          </AppText>
        </View>
      ) : (
        <Animated.View entering={waited && level !== 'reduced' ? FadeIn.duration(Motion.base) : undefined}>
          <LinearGradient colors={gradients.accent} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.button}>
            {loading ? <ActivityIndicator color={colors.onAccent} /> : null}
            {icon && !loading ? <Icon name={icon} size={18} color={colors.onAccent} /> : null}
            <AppText variant="bodyStrong" color={colors.onAccent}>
              {label}
            </AppText>
          </LinearGradient>
        </Animated.View>
      )}
    </PressableScale>
  );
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
  const colors = useColors();
  const styles = useStyles();
  const color = tone === 'danger' ? colors.danger : colors.text;
  return (
    <PressableScale
      onPress={() => {
        haptic.tap();
        onPress();
      }}
      disabled={disabled}
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      style={[styles.ghost, disabled && styles.disabled, style]}>
      {icon ? <Icon name={icon} size={18} color={tone === 'danger' ? colors.danger : colors.accent} /> : null}
      <AppText variant="bodyStrong" color={color}>
        {label}
      </AppText>
    </PressableScale>
  );
}

/** Small round icon button used in headers and toolbars. */
export function IconButton({
  icon,
  onPress,
  label,
  disabled,
  color,
  size = 40,
}: {
  icon: IconName;
  onPress: () => void;
  label: string;
  disabled?: boolean;
  color?: string;
  size?: number;
}) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <PressableScale
      scaleTo={0.9}
      onPress={() => {
        haptic.tap();
        onPress();
      }}
      disabled={disabled}
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      hitSlop={6}
      style={[
        styles.iconButton,
        { width: size, height: size, borderRadius: size / 2 },
        disabled && styles.disabled,
      ]}>
      <Icon name={icon} size={size * 0.45} color={color ?? colors.text} />
    </PressableScale>
  );
}

export function Badge({ label, tone = 'accent' }: { label: string; tone?: 'accent' | 'success' | 'muted' | 'danger' }) {
  const colors = useColors();
  const styles = useStyles();
  const palette = {
    accent: { bg: colors.accentSoft, fg: colors.accent },
    success: { bg: colors.successSoft, fg: colors.success },
    danger: { bg: colors.dangerSoft, fg: colors.danger },
    muted: { bg: colors.surfaceRaised, fg: colors.textSecondary },
  }[tone];
  return (
    <View style={[styles.badge, { backgroundColor: palette.bg }]}>
      <AppText variant="caption" color={palette.fg} style={styles.badgeText}>
        {label}
      </AppText>
    </View>
  );
}

export function SectionHeader({ title, action, onAction }: { title: string; action?: string; onAction?: () => void }) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <View style={styles.sectionHeader}>
      <AppText variant="heading">{title}</AppText>
      {action && onAction ? (
        <PressableScale onPress={onAction} hitSlop={8} accessibilityLabel={action}>
          <AppText variant="smallStrong" color={colors.accent}>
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
    <Card style={styles.empty}>
      <IconBadge name={icon} size={52} />
      <AppText variant="heading" style={styles.center}>
        {title}
      </AppText>
      {body ? (
        <AppText variant="small" style={styles.center}>
          {body}
        </AppText>
      ) : null}
      {action && onAction ? <GhostButton label={action} onPress={onAction} style={styles.emptyAction} /> : null}
    </Card>
  );
}

export function Chip({
  label,
  selected,
  onPress,
  icon,
  count,
}: {
  label: string;
  selected?: boolean;
  onPress: () => void;
  icon?: IconName;
  /** A number shown after the label, like how many results the filter has. */
  count?: number;
}) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <PressableScale
      scaleTo={0.94}
      onPress={() => {
        haptic.select();
        onPress();
      }}
      accessibilityLabel={count === undefined ? label : `${label}, ${count}`}
      accessibilityState={{ selected }}
      style={[styles.chip, selected && styles.chipSelected]}>
      {icon ? <Icon name={icon} size={14} color={selected ? colors.onAccent : colors.accent} /> : null}
      <AppText variant="smallStrong" color={selected ? colors.onAccent : colors.text}>
        {label}
      </AppText>
      {count !== undefined ? (
        <AppText variant="small" color={selected ? colors.onAccent : colors.textMuted} style={styles.chipCount}>
          {count}
        </AppText>
      ) : null}
    </PressableScale>
  );
}

export function TextField({
  icon,
  style,
  inputStyle,
  onFocus,
  onBlur,
  right,
  ref,
  ...rest
}: TextInputProps & {
  icon?: IconName;
  style?: StyleProp<ViewStyle>;
  inputStyle?: StyleProp<TextStyle>;
  /** Shown at the end of the field, like a clear button. */
  right?: ReactNode;
  ref?: Ref<TextInputInstance>;
}) {
  const colors = useColors();
  const styles = useStyles();
  const scheme = useScheme();
  const [focused, setFocused] = useState(false);
  return (
    <View style={[styles.field, focused && styles.fieldFocused, style]}>
      {icon ? <Icon name={icon} size={18} color={focused ? colors.accent : colors.textMuted} /> : null}
      <TextInput
        ref={ref}
        placeholderTextColor={colors.textMuted}
        selectionColor={colors.accent}
        style={[styles.input, inputStyle]}
        keyboardAppearance={scheme}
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
      {right}
    </View>
  );
}

export function Divider() {
  const styles = useStyles();
  return <View style={styles.divider} />;
}

const useStyles = createStyles((c) => ({
  card: {
    backgroundColor: c.surface,
    borderRadius: Radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
    padding: Spacing.lg,
    gap: Spacing.sm,
    overflow: 'hidden',
    boxShadow: c.shadowCard,
  },
  iconBadge: { backgroundColor: c.accentSoft, alignItems: 'center', justifyContent: 'center' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    padding: Spacing.md,
    backgroundColor: c.surface,
    borderRadius: Radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
    boxShadow: c.shadowCard,
  },
  rowText: { flex: 1, gap: 2 },
  tile: {
    flex: 1,
    minHeight: 92,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.sm,
    padding: Spacing.md,
    backgroundColor: c.surface,
    borderRadius: Radius.md,
    borderWidth: 1,
    borderColor: c.border,
    boxShadow: c.shadowCard,
  },
  tileSelected: { borderColor: c.accentFill, backgroundColor: c.surfaceRaised },
  tileLabel: { textAlign: 'center' },
  buttonShell: { borderRadius: Radius.md, overflow: 'hidden' },
  button: {
    height: 52,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.sm,
    paddingHorizontal: Spacing.xl,
  },
  disabled: { opacity: 0.45 },
  buttonInactive: { backgroundColor: c.surfaceRaised, borderWidth: 1, borderColor: c.border, borderRadius: Radius.md },
  ghost: {
    height: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.sm,
    paddingHorizontal: Spacing.lg,
    borderRadius: Radius.md,
    borderWidth: 1,
    borderColor: c.borderStrong,
    backgroundColor: c.surface,
  },
  iconButton: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.borderStrong,
  },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: Radius.pill, alignSelf: 'flex-start' },
  badgeText: { fontSize: 10, letterSpacing: 0.8 },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: Spacing.sm,
  },
  empty: { alignItems: 'center', paddingVertical: Spacing.xl, gap: Spacing.md },
  center: { textAlign: 'center' },
  emptyAction: { alignSelf: 'stretch', marginTop: Spacing.xs },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: Radius.pill,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.border,
  },
  chipSelected: { backgroundColor: c.accentFill, borderColor: c.accentFill },
  chipCount: { fontVariant: ['tabular-nums'] },
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    paddingHorizontal: Spacing.md,
    minHeight: 48,
    borderRadius: Radius.md,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surface,
  },
  fieldFocused: { borderColor: c.accentFill },
  // No focus outline: the field's own border takes the accent instead (the web draws one otherwise).
  input: { flex: 1, color: c.text, fontSize: 15, paddingVertical: 12, outlineWidth: 0 },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: c.border },
}));
