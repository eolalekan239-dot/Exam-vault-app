import { BlurView } from 'expo-blur';
import { useState, type ReactNode, type Ref } from 'react';
import { Platform, StyleSheet, TextInput, View, type StyleProp, type TextInputInstance, type ViewStyle } from 'react-native';

import { Icon } from '@/components/icon';
import { AppText } from '@/components/text';
import { createStyles, useScheme, useTokens } from '@/theme';
import { alpha, noFocusRing, quietSurface, radius, softShadow, space, type as t } from '@/theme/tokens';
import { useOnCard } from '@/ui/on-card';
import { PressableScale } from '@/ui/pressable-scale';

/**
 * Search field. `filled` is the pill above lists ("Find a school"); `floating` sits over a map
 * with a frosted surface, optional leading button (menu) and trailing actions. With `onPress`
 * and no `onChangeText` it is a button that opens a search screen.
 */
export function SearchBar({
  value = '',
  onChangeText,
  onSubmitEditing,
  onPress,
  placeholder = 'Search',
  variant = 'filled',
  leading,
  trailing,
  autoFocus,
  style,
  ref,
  accessibilityLabel,
  onFocus,
  onBlur,
  maxLength,
}: {
  value?: string;
  onChangeText?: (text: string) => void;
  onSubmitEditing?: () => void;
  onPress?: () => void;
  placeholder?: string;
  variant?: 'filled' | 'floating';
  leading?: ReactNode;
  trailing?: ReactNode;
  autoFocus?: boolean;
  style?: StyleProp<ViewStyle>;
  ref?: Ref<TextInputInstance>;
  accessibilityLabel?: string;
  onFocus?: () => void;
  onBlur?: () => void;
  maxLength?: number;
}) {
  const scheme = useScheme();
  const { color } = useTokens();
  const styles = useStyles();
  const onCard = useOnCard();
  const [focused, setFocused] = useState(false);
  const floating = variant === 'floating';
  const shell = [styles.shell, floating ? styles.floating : [styles.filled, quietSurface(color, scheme, onCard)], focused && styles.focused, style];

  const inner = (
    <>
      {floating && Platform.OS === 'ios' ? <BlurView tint={scheme} intensity={40} style={StyleSheet.absoluteFill} /> : null}
      {leading}
      <Icon name="search" size={18} color={focused ? color.accent : color.textMuted} />
      {onChangeText ? (
        <TextInput
          ref={ref}
          value={value}
          onChangeText={onChangeText}
          onSubmitEditing={onSubmitEditing}
          placeholder={placeholder}
          placeholderTextColor={color.textFaint}
          selectionColor={color.accent}
          cursorColor={color.accent}
          keyboardAppearance={scheme}
          returnKeyType="search"
          autoCorrect={false}
          autoFocus={autoFocus}
          maxLength={maxLength}
          accessibilityLabel={accessibilityLabel ?? placeholder}
          onFocus={() => {
            setFocused(true);
            onFocus?.();
          }}
          onBlur={() => {
            setFocused(false);
            onBlur?.();
          }}
          style={styles.input}
        />
      ) : (
        <AppText variant="body" color={color.textFaint} numberOfLines={1} style={styles.flex}>
          {placeholder}
        </AppText>
      )}
      {value && onChangeText ? (
        <PressableScale
          scaleTo={0.9}
          hitSlop={10}
          onPress={() => onChangeText('')}
          accessibilityLabel="Clear search"
          style={styles.clear}>
          <Icon name="close" size={14} color={color.bg} />
        </PressableScale>
      ) : null}
      {trailing}
    </>
  );

  if (onPress && !onChangeText) {
    return (
      <PressableScale onPress={onPress} accessibilityLabel={accessibilityLabel ?? placeholder} style={shell}>
        {inner}
      </PressableScale>
    );
  }
  return <View style={shell}>{inner}</View>;
}

const useStyles = createStyles((_c, scheme, { color }) => ({
  flex: { flex: 1 },
  shell: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.lg,
    // No outline: see-through until the field takes focus, then the accent.
    borderWidth: 1.5,
    borderColor: 'transparent',
    overflow: 'hidden',
  },
  // The fill comes from `quietSurface`: its own soft card on the page, the soft fill on a card.
  filled: {
    height: 48,
    borderRadius: radius.pill,
  },
  // Over a map or photo: near-solid, with the soft shadow in light.
  floating: {
    height: 52,
    borderRadius: radius.button + 2,
    backgroundColor: Platform.OS === 'ios' ? alpha(color.surface, 0.72) : alpha(color.surface, 0.97),
    paddingHorizontal: space.md,
    ...softShadow(scheme),
  },
  focused: { borderColor: color.accent },
  input: {
    flex: 1,
    ...t.body,
    lineHeight: undefined,
    color: color.text,
    paddingVertical: 0,
    height: '100%',
    ...noFocusRing,
  },
  clear: {
    width: 22,
    height: 22,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.textMuted,
  },
}));
