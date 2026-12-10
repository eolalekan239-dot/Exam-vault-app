import { router } from 'expo-router';
import { useDeferredValue, useMemo, useState, type ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { VaultShield, Wordmark } from '@/components/brand';
import { Icon } from '@/components/icon';
import { AmbientRipples, Reveal, stepEntering, stepExiting } from '@/components/motion';
import { PressableScale } from '@/components/pressable-scale';
import { Backdrop } from '@/components/screen';
import { AppText } from '@/components/text';
import { Chip, PrimaryButton, TextField, Tile } from '@/components/ui';
import { MaxContentWidth, Radius, Spacing } from '@/constants/theme';
import { STATS, TRACKS } from '@/data/catalog';
import { categoryForTrack, getInstitution, placeAfterName, placeOf } from '@/data/institutions';
import { useStore } from '@/store/app-store';
import type { Profile, Role } from '@/store/types';
import { createStyles, useColors, useMotion } from '@/theme';
import { haptic } from '@/utils/haptics';
import { levelOptions } from '@/utils/profile';
import { searchSchools } from '@/utils/schoolSearch';

type Step = 'welcome' | 'you' | 'track' | 'school';

export default function OnboardingScreen() {
  const styles = useStyles();
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const level = useMotion();
  const { data, dispatch } = useStore();
  const [step, setStep] = useState<Step>('welcome');
  const [draft, setDraft] = useState<Profile>({ ...data.profile });

  const track = TRACKS.find((t) => t.slug === draft.track);
  const tertiary = track?.kind === 'tertiary';
  const steps: Step[] = tertiary ? ['welcome', 'you', 'track', 'school'] : ['welcome', 'you', 'track'];
  const index = steps.indexOf(step);

  const patch = (p: Partial<Profile>) => setDraft((d) => ({ ...d, ...p }));
  const finish = (profile: Profile) => {
    dispatch({ type: 'profile', patch: { ...profile, name: profile.name.trim(), onboarded: true } });
    haptic.success();
    router.replace('/');
  };
  const next = () => {
    if (index < steps.length - 1) {
      haptic.tap();
      setStep(steps[index + 1]);
    } else finish(draft);
  };
  const back = () => index > 0 && setStep(steps[index - 1]);

  const entering = stepEntering(level);
  const exiting = stepExiting(level);

  return (
    <Backdrop>
      <View style={[styles.flex, { paddingTop: insets.top + Spacing.sm, paddingBottom: insets.bottom + Spacing.lg }]}>
        {step !== 'welcome' ? (
          <View style={styles.top}>
            <PressableScale onPress={back} accessibilityLabel="Back" hitSlop={10} style={styles.topButton}>
              <Icon name="back" size={20} color={colors.text} />
            </PressableScale>
            <View style={styles.dots}>
              {steps.slice(1).map((s, i) => (
                <View key={s} style={[styles.dot, i + 1 <= index && styles.dotOn]} />
              ))}
            </View>
            <PressableScale onPress={() => finish(draft)} accessibilityLabel="Skip" hitSlop={10} style={styles.topButton}>
              <AppText variant="smallStrong" color={colors.textSecondary}>
                Skip
              </AppText>
            </PressableScale>
          </View>
        ) : null}

        <Animated.View key={step} entering={entering} exiting={exiting} style={styles.flex}>
          {step === 'welcome' ? <Welcome onStart={next} /> : null}
          {step === 'you' ? <AboutYou draft={draft} onChange={patch} onNext={next} /> : null}
          {step === 'track' ? <TrackStep draft={draft} onChange={patch} onNext={next} last={!tertiary} /> : null}
          {step === 'school' ? <SchoolStep draft={draft} onChange={patch} onNext={next} /> : null}
        </Animated.View>
      </View>
    </Backdrop>
  );
}

function Welcome({ onStart }: { onStart: () => void }) {
  const styles = useStyles();
  return (
    <View style={styles.welcome}>
      <View style={styles.welcomeMark}>
        <AmbientRipples size={360} centered />
        <Reveal>
          <VaultShield size={136} />
        </Reveal>
      </View>
      <Reveal index={1} style={styles.welcomeText}>
        <Wordmark size={30} />
        <AppText variant="body" style={styles.center}>
          Past questions with marking schemes, free key points, practice quizzes and your campus, in one app.
        </AppText>
      </Reveal>
      <Reveal index={2} style={styles.facts}>
        <Fact icon="questions" text={`${STATS.courses} courses`} />
        <Fact icon="free" text={`${STATS.free} free`} />
        <Fact icon="school" text="Uni · Poly · COE · WAEC" />
      </Reveal>
      <Reveal index={3} style={styles.fill}>
        <PrimaryButton label="Get started" icon="arrowRight" onPress={onStart} />
      </Reveal>
    </View>
  );
}

function Fact({ icon, text }: { icon: 'questions' | 'free' | 'school'; text: string }) {
  const styles = useStyles();
  const colors = useColors();
  return (
    <View style={styles.fact}>
      <Icon name={icon} size={14} color={colors.accent} />
      <AppText variant="smallStrong">{text}</AppText>
    </View>
  );
}

function StepShell({ title, body, children, footer }: { title: string; body: string; children: ReactNode; footer: ReactNode }) {
  const styles = useStyles();
  return (
    <View style={styles.flex}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.stepContent} showsVerticalScrollIndicator={false}>
        <Reveal style={styles.stepHead}>
          <AppText variant="display">{title}</AppText>
          <AppText variant="small">{body}</AppText>
        </Reveal>
        {children}
      </ScrollView>
      <View style={styles.footer}>{footer}</View>
    </View>
  );
}

function AboutYou({ draft, onChange, onNext }: { draft: Profile; onChange: (p: Partial<Profile>) => void; onNext: () => void }) {
  const styles = useStyles();
  const roles: { role: Role; label: string; icon: 'person' | 'people' }[] = [
    { role: 'student', label: 'Student', icon: 'people' },
    { role: 'lecturer', label: 'Lecturer', icon: 'person' },
  ];
  return (
    <StepShell
      title="About you"
      body="SchoolVault shapes Home and the Feed around you. You can change this later."
      footer={<PrimaryButton label="Continue" icon="arrowRight" onPress={onNext} />}>
      <Reveal index={1} style={styles.row}>
        {roles.map((r) => (
          <Tile key={r.role} icon={r.icon} label={r.label} selected={draft.role === r.role} onPress={() => onChange({ role: r.role })} />
        ))}
      </Reveal>
      <Reveal index={2} style={styles.group}>
        <AppText variant="smallStrong">Your name</AppText>
        <TextField
          icon="person"
          placeholder={draft.role === 'lecturer' ? 'e.g. Dr. Ada Okafor' : 'e.g. Tolu Adebayo'}
          value={draft.name}
          onChangeText={(name) => onChange({ name })}
          autoCapitalize="words"
          autoComplete="name"
          maxLength={40}
          returnKeyType="next"
          onSubmitEditing={onNext}
          accessibilityLabel="Your name"
        />
      </Reveal>
    </StepShell>
  );
}

function TrackStep({
  draft,
  onChange,
  onNext,
  last,
}: {
  draft: Profile;
  onChange: (p: Partial<Profile>) => void;
  onNext: () => void;
  last: boolean;
}) {
  const styles = useStyles();
  const colors = useColors();
  return (
    <StepShell
      title={draft.role === 'lecturer' ? 'Where do you teach?' : 'What are you studying for?'}
      body="Pick the one that fits. Past questions and practice follow it."
      footer={<PrimaryButton label={last ? 'Finish' : 'Continue'} icon={last ? 'check' : 'arrowRight'} onPress={onNext} disabled={!draft.track} />}>
      {TRACKS.map((t, i) => {
        const selected = draft.track === t.slug;
        return (
          <Reveal key={t.slug} index={1 + i}>
            <PressableScale
              highlight
              onPress={() => {
                haptic.select();
                onChange({ track: t.slug, level: undefined, schoolId: t.kind === 'tertiary' ? draft.schoolId : undefined });
              }}
              accessibilityLabel={t.name}
              accessibilityState={{ selected }}
              style={[styles.option, selected && styles.optionSelected]}>
              <View style={styles.flex}>
                <AppText variant="bodyStrong">{t.name}</AppText>
                <AppText variant="small" numberOfLines={2}>
                  {t.description}
                </AppText>
              </View>
              <View style={[styles.radio, selected && styles.radioOn]}>
                {selected ? <Icon name="check" size={12} color={colors.onAccent} /> : null}
              </View>
            </PressableScale>
          </Reveal>
        );
      })}
    </StepShell>
  );
}

/** Schools listed at once while choosing; typing narrows the list down. */
const SCHOOL_LIMIT = 30;

function SchoolStep({ draft, onChange, onNext }: { draft: Profile; onChange: (p: Partial<Profile>) => void; onNext: () => void }) {
  const styles = useStyles();
  const colors = useColors();
  const [query, setQuery] = useState('');
  // Typing stays instant on slow phones: the list catches up a moment later.
  const search = useDeferredValue(query);
  const category = categoryForTrack(draft.track) ?? 'all';
  const found = useMemo(() => searchSchools(search, category), [search, category]);
  const chosen = getInstitution(draft.schoolId);
  const shown = found.slice(0, SCHOOL_LIMIT);
  // The chosen school stays at the top, even when the search no longer matches it.
  const schools = chosen && !shown.includes(chosen) ? [chosen, ...shown] : shown;
  const levels = levelOptions(draft.track);

  return (
    <StepShell
      title="Your school"
      body="School Hub opens your portal, course registration, results and news inside the app."
      footer={<PrimaryButton label="Finish" icon="check" onPress={onNext} />}>
      {levels.length ? (
        <Reveal index={1} style={styles.group}>
          <AppText variant="smallStrong">Level</AppText>
          <View style={styles.chips}>
            {levels.map((l) => (
              <Chip key={l} label={l} selected={draft.level === l} onPress={() => onChange({ level: draft.level === l ? undefined : l })} />
            ))}
          </View>
        </Reveal>
      ) : null}
      <Reveal index={2} style={styles.group}>
        <AppText variant="smallStrong">School</AppText>
        <TextField
          icon="search"
          placeholder="Name, acronym, town or state"
          value={query}
          onChangeText={setQuery}
          autoCorrect={false}
          autoCapitalize="none"
          returnKeyType="search"
          accessibilityLabel="Search schools by name, acronym, town or state"
        />
      </Reveal>
      <Reveal index={3} style={styles.list}>
        {schools.map((s) => {
          const selected = draft.schoolId === s.id || chosen?.id === s.id;
          return (
            <PressableScale
              key={s.id}
              highlight
              onPress={() => {
                haptic.select();
                onChange({ schoolId: selected ? undefined : s.id });
              }}
              accessibilityLabel={`${s.name}, ${s.acronym}, ${placeOf(s)}`}
              accessibilityState={{ selected }}
              style={[styles.option, selected && styles.optionSelected]}>
              <View style={styles.flex}>
                <AppText variant="bodyStrong">{s.acronym}</AppText>
                <AppText variant="small" numberOfLines={2}>
                  {s.name} · {placeAfterName(s)}
                </AppText>
              </View>
              <View style={[styles.radio, selected && styles.radioOn]}>
                {selected ? <Icon name="check" size={12} color={colors.onAccent} /> : null}
              </View>
            </PressableScale>
          );
        })}
        {found.length > SCHOOL_LIMIT ? (
          <AppText variant="small" style={styles.center}>
            Showing {SCHOOL_LIMIT} of {found.length}. Type part of your school&apos;s name to find it faster.
          </AppText>
        ) : null}
        {!found.length ? (
          <AppText variant="small" style={styles.center}>
            No school matches “{search.trim()}”. Try its acronym or town, or skip this: you can choose it any time in School Hub.
          </AppText>
        ) : null}
      </Reveal>
    </StepShell>
  );
}

const useStyles = createStyles((c) => ({
  flex: { flex: 1 },
  fill: { alignSelf: 'stretch' },
  center: { textAlign: 'center' },
  top: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.lg,
    paddingBottom: Spacing.sm,
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
  },
  topButton: { minWidth: 44, height: 40, alignItems: 'center', justifyContent: 'center' },
  dots: { flexDirection: 'row', gap: 6 },
  dot: { width: 18, height: 4, borderRadius: 2, backgroundColor: c.borderStrong },
  dotOn: { backgroundColor: c.accentFill },
  welcome: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: Spacing.xl,
    paddingHorizontal: Spacing.xl,
    width: '100%',
    maxWidth: 520,
    alignSelf: 'center',
  },
  welcomeMark: { flex: 1, width: '100%', alignItems: 'center', justifyContent: 'center' },
  welcomeText: { alignItems: 'center', gap: Spacing.md },
  facts: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: Spacing.sm },
  fact: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: Radius.pill,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.border,
  },
  stepContent: {
    gap: Spacing.md,
    paddingHorizontal: Spacing.lg,
    paddingBottom: Spacing.xl,
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
  },
  stepHead: { gap: Spacing.xs, marginBottom: Spacing.sm },
  footer: { paddingHorizontal: Spacing.lg, paddingTop: Spacing.sm, width: '100%', maxWidth: MaxContentWidth, alignSelf: 'center' },
  row: { flexDirection: 'row', gap: Spacing.md },
  group: { gap: Spacing.sm, marginTop: Spacing.sm },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  list: { gap: Spacing.md },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    padding: Spacing.md,
    borderRadius: Radius.lg,
    backgroundColor: c.surface,
    borderWidth: 1.5,
    borderColor: c.border,
    boxShadow: c.shadowCard,
  },
  optionSelected: { borderColor: c.accentFill },
  radio: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1.5,
    borderColor: c.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioOn: { backgroundColor: c.accentFill, borderColor: c.accentFill },
}));
