import { router } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';

import { Icon } from '@/components/icon';
import { Reveal } from '@/components/motion';
import { Segmented } from '@/components/segmented';
import { StatusNote, type Status } from '@/components/storefront';
import { AppText } from '@/components/text';
import { Card, GhostButton, PrimaryButton, IconBadge, TextField } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { aiFetch } from '@/services/ai/http';
import { checkKey } from '@/services/ai/llm';
import { PROVIDER_IDS, PROVIDERS, type ProviderId } from '@/services/ai/providers';
import { keyProblem, maskKey, setAiKey, updateAiSettings, useAiConfig } from '@/services/ai/settings';
import { createStyles, useColors } from '@/theme';
import { confirmAction } from '@/utils/confirm';
import { AUTOFILL_OFF } from '@/utils/autofill';
import { haptic } from '@/utils/haptics';
import { openPortal } from '@/utils/portal';

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/**
 * Checks a pasted key with its service (for free) and keeps it in secure storage.
 * Returns a problem to show, or a note when it couldn't be checked yet.
 */
export async function saveProviderKey(provider: ProviderId, value: string, activate: boolean): Promise<{ error?: string; note?: string }> {
  const problem = keyProblem(provider, value);
  if (problem) return { error: problem };
  const check = await checkKey(provider, value.trim(), aiFetch);
  if (check.status === 'invalid') {
    return {
      error:
        provider === 'gemini'
          ? `Google didn't accept that key: ${clip(check.error.message, 120)} Copy it again from Google AI Studio.`
          : `Pollinations didn't accept that key: ${clip(check.error.message, 160)}`,
    };
  }
  await setAiKey(provider, value);
  if (activate) await updateAiSettings({ provider });
  haptic.success();
  if (check.status === 'offline') return { note: "Saved. You seem to be offline, so it'll be checked with your first question." };
  if (check.status === 'error') return { note: `Saved. ${PROVIDERS[provider].short} couldn't check it just now, so it'll be checked with your first question.` };
  return {};
}

/** How to get a key, in a few steps the student can follow on their phone. */
export function KeySteps({ provider }: { provider: ProviderId }) {
  const styles = useStyles();
  const steps =
    provider === 'gemini'
      ? ['Open Google AI Studio and sign in with any Google account.', 'Tap "Create API key". It is free.', 'Copy the key and paste it here.']
      : ['Open enter.pollinations.ai and sign in.', 'Create a secret key (it starts with sk_). Each answer uses a little pollen.', 'Copy the key and paste it here.'];
  return (
    <View style={styles.steps}>
      {steps.map((step, i) => (
        <View key={step} style={styles.step}>
          <AppText variant="smallStrong" style={styles.stepNumber}>
            {i + 1}
          </AppText>
          <AppText variant="small" style={styles.flex}>
            {step}
          </AppText>
        </View>
      ))}
    </View>
  );
}

/**
 * Adding or changing the key for one service. With `choose`, the student can switch between
 * Gemini and Pollinations here, and the one they save becomes the service SchoolVault AI uses.
 */
export function AiKeyCard({ provider: initial, choose = false, onClose }: { provider: ProviderId; choose?: boolean; onClose?: () => void }) {
  const styles = useStyles();
  const colors = useColors();
  const config = useAiConfig();
  const [provider, setProvider] = useState<ProviderId>(initial);
  const [value, setValue] = useState('');
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<Status>(null);
  const info = PROVIDERS[provider];
  const current = config.keys[provider];

  const save = async () => {
    setSaving(true);
    setStatus(null);
    const result = await saveProviderKey(provider, value, choose);
    setSaving(false);
    if (result.error) setStatus({ tone: 'danger', text: result.error });
    else {
      setValue('');
      setStatus({ tone: 'success', text: result.note ?? `Saved. ${info.short} is ready.` });
      if (!result.note) onClose?.();
    }
  };

  const remove = async () => {
    if (!(await confirmAction(`Remove your ${info.keyName}?`, 'It is deleted from this phone. SchoolVault AI needs a key to answer.', 'Remove'))) return;
    await setAiKey(provider, null);
    setStatus(null);
  };

  return (
    <Reveal>
      <Card gradient style={styles.card}>
        <View style={styles.head}>
          <IconBadge name="sparkles" />
          <View style={styles.flex}>
            <AppText variant="heading">{current ? `Your ${info.keyName}` : 'Turn on SchoolVault AI'}</AppText>
            <AppText variant="small">
              SchoolVault AI answers with {choose ? 'Google Gemini (free) or Pollinations' : info.name}, on your own key. The key stays in this phone&apos;s secure storage
              and goes only to {info.short}.
            </AppText>
          </View>
        </View>
        {choose ? (
          <Segmented
            options={PROVIDER_IDS.map((id) => ({ value: id, label: id === 'gemini' ? 'Gemini (free)' : 'Pollinations' }))}
            value={provider}
            onChange={(next) => {
              setProvider(next);
              setValue('');
              setStatus(null);
            }}
          />
        ) : null}
        <AppText variant="small">{info.cost}</AppText>
        {current ? (
          <AppText variant="small">
            Key in use: <AppText variant="smallStrong">{maskKey(current)}</AppText>
          </AppText>
        ) : (
          <KeySteps provider={provider} />
        )}
        <TextField
          icon="key"
          placeholder={current ? 'Paste a new key' : info.keyPlaceholder}
          value={value}
          onChangeText={setValue}
          secureTextEntry
          {...AUTOFILL_OFF}
          accessibilityLabel={info.keyName}
          onSubmitEditing={save}
        />
        <StatusNote status={status} />
        <PrimaryButton label={saving ? 'Checking the key…' : 'Save key'} icon="check" loading={saving} disabled={!value.trim()} onPress={save} />
        <GhostButton label={`Get a key at ${info.keySite}`} icon="openExternal" onPress={() => openPortal(info.keyUrl, info.keySite)} />
        <View style={styles.privacy}>
          <Icon name="info" size={14} color={colors.textMuted} />
          <AppText variant="caption" style={styles.flex}>
            {info.privacy}
          </AppText>
        </View>
        {current ? <GhostButton label="Remove this key" icon="trash" tone="danger" onPress={remove} /> : null}
        {choose ? <GhostButton label="More AI settings" icon="settings" onPress={() => router.push('/ai-settings')} /> : null}
        {onClose ? <GhostButton label="Back" onPress={onClose} /> : null}
      </Card>
    </Reveal>
  );
}

/** The numbered circle before each step: its number sits in the middle. */
const STEP_NUMBER = 22;

const useStyles = createStyles((c) => ({
  flex: { flex: 1 },
  card: { gap: Spacing.md },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.md },
  steps: { gap: Spacing.xs },
  step: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.sm },
  stepNumber: {
    width: STEP_NUMBER,
    height: STEP_NUMBER,
    borderRadius: STEP_NUMBER / 2,
    textAlign: 'center',
    lineHeight: STEP_NUMBER,
    overflow: 'hidden',
    backgroundColor: c.accentSoft,
    color: c.accent,
  },
  privacy: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.xs },
}));
