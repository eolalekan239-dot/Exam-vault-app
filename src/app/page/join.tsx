import { router } from 'expo-router';
import { useRef, useState, type ComponentRef } from 'react';
import { Pressable, TextInput, View } from 'react-native';
import Animated, { FadeIn, ZoomIn } from 'react-native-reanimated';

import { Icon } from '@/components/icon';
import { Reveal, useShake } from '@/components/motion';
import { Screen, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { PrimaryButton, IconBadge } from '@/components/ui';
import { Motion, Radius, Spacing } from '@/constants/theme';
import { useStore } from '@/store/app-store';
import { createStyles, useColors, useScheme } from '@/theme';
import { haptic } from '@/utils/haptics';
import { type as t } from '@/theme/tokens';

const LENGTH = 6;

export default function JoinPageScreen() {
  const styles = useStyles();
  const colors = useColors();
  const { data, dispatch } = useStore();
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const shake = useShake();

  const join = () => {
    const page = data.pages.find((p) => p.inviteCode === code);
    if (!page) {
      haptic.error();
      shake.shake();
      setError(
        'No page with this code on this phone yet. Codes from other phones start working once the SchoolVault campus server is live.',
      );
      return;
    }
    dispatch({ type: 'joinPage', pageId: page.id });
    haptic.success();
    router.replace({ pathname: '/page/[id]', params: { id: page.id } });
  };

  return (
    <Screen header={<StackHeader title="Join a page" backIcon="close" />}>
      <Reveal style={styles.intro}>
        <IconBadge name="key" size={56} />
        <AppText variant="title" style={styles.center}>
          Enter the invite code
        </AppText>
        <AppText variant="small" style={styles.center}>
          Your lecturer or class rep shares a 6-character code for their page.
        </AppText>
      </Reveal>

      <Reveal index={1}>
        <Animated.View style={shake.style}>
          <CodeInput
            value={code}
            invalid={!!error}
            onChange={(next) => {
              setCode(next);
              setError('');
            }}
            onDone={join}
          />
        </Animated.View>
      </Reveal>

      {error ? (
        <Animated.View entering={FadeIn.duration(Motion.base)} style={styles.error}>
          <Icon name="info" size={16} color={colors.danger} />
          <AppText variant="small" style={styles.flex}>
            {error}
          </AppText>
        </Animated.View>
      ) : null}

      <Reveal index={2}>
        <PrimaryButton label="Join page" icon="arrowRight" onPress={join} disabled={code.length < LENGTH} />
      </Reveal>
    </Screen>
  );
}

/** Six boxes that fill as the code is typed; the active box has an accent border. */
function CodeInput({
  value,
  invalid,
  onChange,
  onDone,
}: {
  value: string;
  invalid: boolean;
  onChange: (value: string) => void;
  onDone: () => void;
}) {
  const styles = useStyles();
  const scheme = useScheme();
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const [focused, setFocused] = useState(true);

  return (
    <Pressable onPress={() => input.current?.focus()} accessibilityLabel="Invite code" style={styles.cells}>
      {Array.from({ length: LENGTH }, (_, i) => {
        const ch = value[i];
        const active = focused && i === Math.min(value.length, LENGTH - 1);
        return (
          <View key={i} style={[styles.cell, ch ? styles.cellFilled : null, active && styles.cellActive, invalid && styles.cellInvalid]}>
            {ch ? (
              <Animated.Text entering={ZoomIn.duration(Motion.fast)} style={styles.cellChar}>
                {ch}
              </Animated.Text>
            ) : null}
          </View>
        );
      })}
      <TextInput
        ref={input}
        value={value}
        onChangeText={(text) => onChange(text.replace(/[^a-z0-9]/gi, '').toUpperCase().slice(0, LENGTH))}
        onSubmitEditing={onDone}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        autoFocus
        autoCapitalize="characters"
        autoCorrect={false}
        autoComplete="off"
        keyboardAppearance={scheme}
        maxLength={LENGTH}
        returnKeyType="go"
        caretHidden
        style={styles.hiddenInput}
        accessibilityLabel="Invite code"
      />
    </Pressable>
  );
}

const useStyles = createStyles((c) => ({
  flex: { flex: 1 },
  center: { textAlign: 'center' },
  intro: { alignItems: 'center', gap: Spacing.sm, marginTop: Spacing.lg },
  cells: { flexDirection: 'row', gap: Spacing.sm, justifyContent: 'center' },
  cell: {
    flex: 1,
    maxWidth: 54,
    aspectRatio: 0.82,
    borderRadius: Radius.md,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.fill,
    borderWidth: 1.5,
    borderColor: 'transparent',
  },
  cellFilled: { backgroundColor: c.surfaceRaised },
  cellActive: { borderColor: c.accentFill },
  cellInvalid: { borderColor: c.danger },
  cellChar: { ...t.title, color: c.text },
  hiddenInput: { position: 'absolute', opacity: 0, width: 1, height: 1 },
  error: {
    flexDirection: 'row',
    gap: Spacing.sm,
    alignItems: 'flex-start',
    padding: Spacing.md,
    borderRadius: Radius.md,
    backgroundColor: c.dangerSoft,
  },
}));
