import { router } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, View } from 'react-native';

import { AiKeyCard } from '@/components/ai-setup';
import { Icon } from '@/components/icon';
import { Reveal } from '@/components/motion';
import { PressableScale } from '@/components/pressable-scale';
import { Screen, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { Badge, Card, GhostButton, ListRow, SectionHeader } from '@/components/ui';
import { Radius, Spacing } from '@/constants/theme';
import { describeProviderError, ProviderError } from '@/services/ai/errors';
import { aiFetch } from '@/services/ai/http';
import { listModels } from '@/services/ai/llm';
import { modelLabel, PROVIDER_IDS, PROVIDERS, type ModelOption, type ProviderId } from '@/services/ai/providers';
import { updateAiSettings, useAiConfig } from '@/services/ai/settings';
import { createStyles, useColors } from '@/theme';
import { haptic } from '@/utils/haptics';

/**
 * AI settings: which service SchoolVault AI answers with (Google Gemini's free tier or
 * Pollinations), the student's key for each, and the model.
 */
export default function AiSettingsScreen() {
  const styles = useStyles();
  const colors = useColors();
  const config = useAiConfig();
  const { settings, keys } = config;
  const provider = settings.provider;
  const chosenModel = provider === 'gemini' ? settings.gemini : settings.pollinations;
  const [all, setAll] = useState<{ provider: ProviderId; models: ModelOption[] } | null>(null);
  const [loadingModels, setLoadingModels] = useState(false);
  const [modelError, setModelError] = useState<string | null>(null);

  const presets = PROVIDERS[provider].models;
  const listed = all?.provider === provider ? all.models : presets;
  // A model chosen from the full list stays in view after the list closes.
  const models = listed.some((m) => m.id === chosenModel) ? listed : [{ id: chosenModel, label: modelLabel(provider, chosenModel) }, ...listed];

  const choose = (next: ProviderId) => {
    if (next === provider) return;
    haptic.select();
    setModelError(null);
    updateAiSettings({ provider: next });
  };

  const pickModel = (model: ModelOption) => {
    haptic.select();
    if (provider === 'gemini') updateAiSettings({ gemini: model.id });
    else updateAiSettings({ pollinations: model.id, pollinationsTools: model.tools !== false });
  };

  const loadAll = async () => {
    if (provider === 'gemini' && !keys.gemini) {
      setModelError('Save your Gemini key first: Google lists the models your key can use.');
      return;
    }
    setLoadingModels(true);
    setModelError(null);
    try {
      const list = await listModels(provider, keys[provider], aiFetch);
      setAll({ provider, models: list.length ? list : presets });
    } catch (error) {
      setModelError(error instanceof ProviderError ? describeProviderError(error).text : "Couldn't load the list. Try again.");
    }
    setLoadingModels(false);
  };

  return (
    <Screen header={<StackHeader title="AI settings" subtitle="SchoolVault AI" ai={false} />}>
      <Reveal>
        <SectionHeader title="Answer with" />
      </Reveal>
      <View style={styles.providers}>
        {PROVIDER_IDS.map((id) => {
          const info = PROVIDERS[id];
          const selected = id === provider;
          return (
            <PressableScale
              key={id}
              onPress={() => choose(id)}
              accessibilityRole="radio"
              accessibilityState={{ selected }}
              accessibilityLabel={`${info.name}. ${keys[id] ? 'Key saved.' : 'No key yet.'}`}
              style={[styles.provider, selected && styles.providerOn]}>
              <View style={styles.providerHead}>
                <Icon name={selected ? 'checkCircle' : id === 'gemini' ? 'sparkles' : 'bolt'} size={20} color={selected ? colors.accent : colors.textMuted} />
                <AppText variant="bodyStrong" style={styles.flex}>
                  {info.name}
                </AppText>
              </View>
              <AppText variant="small">{id === 'gemini' ? 'Free daily limit' : 'Pay per answer in pollen'}</AppText>
              <Badge label={keys[id] ? 'Key saved' : 'No key yet'} tone={keys[id] ? 'success' : 'muted'} />
            </PressableScale>
          );
        })}
      </View>

      {config.loaded ? <AiKeyCard key={provider} provider={provider} /> : null}

      <Reveal index={1}>
        <SectionHeader title={`${PROVIDERS[provider].short} model`} />
      </Reveal>
      <Card style={styles.card}>
        {models.map((model) => {
          const selected = model.id === chosenModel;
          return (
            <PressableScale
              key={model.id}
              onPress={() => pickModel(model)}
              accessibilityRole="radio"
              accessibilityState={{ selected }}
              accessibilityLabel={model.label}
              style={[styles.model, selected && styles.modelOn]}>
              <Icon name={selected ? 'checkCircle' : 'sparkles'} size={18} color={selected ? colors.accent : colors.textMuted} />
              <View style={styles.flex}>
                <AppText variant="bodyStrong">{model.label}</AppText>
                <AppText variant="small" numberOfLines={2}>
                  {model.note ?? model.id}
                </AppText>
              </View>
              {model.tools === false ? <Badge label="Chat only" tone="muted" /> : null}
              {model.paid ? <Badge label="Paid pollen" tone="muted" /> : null}
            </PressableScale>
          );
        })}
        {modelError ? (
          <AppText variant="small" color={colors.danger}>
            {modelError}
          </AppText>
        ) : null}
        {loadingModels ? (
          <View style={styles.loading}>
            <ActivityIndicator color={colors.accent} />
            <AppText variant="small">Loading models…</AppText>
          </View>
        ) : all?.provider === provider ? (
          <GhostButton label="Show the suggested models" icon="filter" onPress={() => setAll(null)} />
        ) : (
          <GhostButton label={`Show every ${PROVIDERS[provider].short} model`} icon="layers" onPress={loadAll} />
        )}
        <AppText variant="caption">
          {provider === 'gemini'
            ? 'When a free model reaches its limit, SchoolVault AI answers with the next free model and tells you.'
            : 'Models marked "Chat only" can’t add notes, calendar items or practice packs for you.'}
        </AppText>
      </Card>

      <Reveal index={2}>
        <SectionHeader title="Your data" />
      </Reveal>
      <Card style={styles.card}>
        <AppText variant="small">
          SchoolVault AI sends your question, what you were looking at and the parts of your study data it needs to the service you chose, from this phone. There is
          no SchoolVault server in between. Your portal login is never sent.
        </AppText>
        <AppText variant="small">Reading pictures and scanned PDFs in the Study Notebook uses Gemini, so it needs a Gemini key.</AppText>
      </Card>
      <ListRow icon="book" title="Study Notebook" subtitle="Your files, links and saved AI answers, offline" onPress={() => router.push('/notebook')} />
    </Screen>
  );
}

const useStyles = createStyles((c) => ({
  flex: { flex: 1 },
  card: { gap: Spacing.md },
  providers: { flexDirection: 'row', gap: Spacing.md },
  provider: {
    flex: 1,
    gap: Spacing.sm,
    padding: Spacing.md,
    borderRadius: Radius.lg,
    borderWidth: 1,
    borderColor: c.border,
    backgroundColor: c.surface,
    alignItems: 'flex-start',
  },
  providerOn: { borderColor: c.accentFill, backgroundColor: c.accentSoft },
  providerHead: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  model: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md, padding: Spacing.sm, borderRadius: Radius.md },
  modelOn: { backgroundColor: c.accentSoft },
  loading: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
}));
