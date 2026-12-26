import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { useDeferredValue, useMemo, useState, type ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon, type IconName } from '@/components/icon';
import { Reveal, stepEntering, stepExiting } from '@/components/motion';
import { PressableScale } from '@/components/pressable-scale';
import { Backdrop } from '@/components/screen';
import { AppText } from '@/components/text';
import { Chip, GhostButton, IconBadge, PrimaryButton, TextField, Tile } from '@/components/ui';
import { MaxContentWidth, Radius, Spacing } from '@/constants/theme';
import { STATS, TRACKS } from '@/data/catalog';
import { categoryForTrack, getInstitution, placeAfterName, placeOf } from '@/data/institutions';
import { useKeyboardInset } from '@/hooks/use-keyboard-inset';
import { useStore } from '@/store/app-store';
import { useSocial } from '@/store/social-store';
import type { Profile } from '@/store/types';
import { createStyles, useColors, useMotion, useTokens } from '@/theme';
import { alpha, moduleAccent, softShadow, space, type AccentName } from '@/theme/tokens';
import { StatusPill } from '@/ui/badges';
import { Button } from '@/ui/button';
import { GlowMark } from '@/ui/glow-mark';
import { haptic } from '@/utils/haptics';
import { levelOptionsFor, switchWorkspacePatch, WORKSPACE_INFO, WORKSPACES } from '@/services/roles';
import { searchSchools } from '@/utils/schoolSearch';
import { STORE_BUILD } from '@/utils/storeBuild';
import { SHOW_PARTNER_WEBSITE } from '@/utils/website';

type Step = 'welcome' | 'you' | 'track' | 'school' | 'account';

export default function OnboardingScreen() {
  const styles = useStyles();
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const level = useMotion();
  const { data, dispatch } = useStore();
  const social = useSocial();
  const [step, setStep] = useState<Step>('welcome');
  const [draft, setDraft] = useState<Profile>({ ...data.profile });

  const track = TRACKS.find((t) => t.slug === draft.track);
  const tertiary = track?.kind === 'tertiary';
  // Applicants pick a target school whatever they're writing; postgraduates and lecturers always have a school.
  const withSchool = tertiary || (!!draft.workspace && draft.workspace !== 'undergraduate');
  // Last, the School Vault account, for anyone not signed in on a build connected to the server.
  const withAccount = social.configured && (!social.userId || step === 'account');
  const steps: Step[] = ['welcome', 'you', 'track', ...(withSchool ? (['school'] as const) : []), ...(withAccount ? (['account'] as const) : [])];
  const index = steps.indexOf(step);
  const lastStep = steps[steps.length - 1];

  const patch = (p: Partial<Profile>) => setDraft((d) => ({ ...d, ...p }));
  /** Saves the profile and opens Home; with `account`, the sign-in screen opens over Home. */
  const finish = (profile: Profile, account = false) => {
    dispatch({ type: 'profile', patch: { ...profile, name: profile.name.trim(), onboarded: true } });
    haptic.success();
    router.replace('/');
    if (account) router.push('/social/account');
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
          {step === 'track' ? <TrackStep draft={draft} onChange={patch} onNext={next} last={lastStep === 'track'} /> : null}
          {step === 'school' ? <SchoolStep draft={draft} onChange={patch} onNext={next} last={lastStep === 'school'} /> : null}
          {step === 'account' ? <AccountStep onAccount={() => finish(draft, true)} onLater={() => finish(draft)} /> : null}
        </Animated.View>
      </View>
    </Backdrop>
  );
}

/**
 * The welcome screen: a deep navy wash with a soft glow, the SCV mark lit from behind, the
 * app's name, a few facts and a "Get started →" pill at the bottom.
 */
function Welcome({ onStart }: { onStart: () => void }) {
  const { color } = useTokens();
  const styles = useStyles();
  return (
    <View style={styles.welcome}>
      <LinearGradient
        colors={[alpha(color.primary, 0.3), alpha(color.primary, 0.08), alpha(color.bg, 0)]}
        locations={[0, 0.45, 1]}
        style={styles.wash}
        pointerEvents="none"
      />
      <View style={styles.welcomeMark}>
        <Reveal>
          <GlowMark size={260} />
        </Reveal>
      </View>
      <Reveal index={1} style={styles.welcomeText}>
        <AppText variant="display" style={styles.center} accessibilityRole="header">
          School Vault
        </AppText>
        <AppText variant="body" color={color.textMuted} style={styles.center}>
          {SHOW_PARTNER_WEBSITE
            ? 'Past questions with marking schemes, free key points, practice quizzes and your campus, in one app.'
            : 'UTME and CBT practice, course key points and quizzes, and your campus, in one app.'}
        </AppText>
      </Reveal>
      <Reveal index={2} style={styles.facts}>
        <StatusPill icon="questions" label={`${STATS.courses} courses`} accent={moduleAccent.exams} />
        {SHOW_PARTNER_WEBSITE ? <StatusPill icon="free" label={`${STATS.free} free`} tone="success" /> : null}
        <StatusPill icon="school" label="Uni · Poly · COE · WAEC" accent={moduleAccent.directory} />
      </Reveal>
      <Reveal index={3} style={styles.fill}>
        <Button label="Get started" iconRight="arrowRight" pill onPress={onStart} />
      </Reveal>
    </View>
  );
}

function StepShell({ title, body, children, footer }: { title: string; body: string; children: ReactNode; footer: ReactNode }) {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  // With the keyboard up, padded by as much of it as the screen's own bottom margin doesn't already
  // clear: the list gets shorter (Android keeps the field being typed in on screen) and the button
  // sits just above the keyboard instead of under it.
  const keyboard = useKeyboardInset();
  const lift = keyboard.open ? Math.max(0, keyboard.inset - insets.bottom - Spacing.lg + space.sm) : 0;
  return (
    <View style={[styles.flex, { paddingBottom: lift }]}>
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
  return (
    <StepShell
      title="About you"
      body="Pick how you'll use School Vault: Home and your second tab follow it. Switch any time from the shield at the top left."
      footer={<PrimaryButton label="Continue" icon="arrowRight" onPress={onNext} />}>
      <Reveal index={1} style={styles.roleGrid}>
        {WORKSPACES.map((w) => (
          <View key={w} style={styles.roleCell}>
            <Tile
              icon={WORKSPACE_INFO[w].icon}
              accent={WORKSPACE_INFO[w].accent}
              label={WORKSPACE_INFO[w].label}
              selected={draft.workspace === w}
              onPress={() => onChange(switchWorkspacePatch(draft, w))}
            />
          </View>
        ))}
      </Reveal>
      {draft.workspace ? (
        <AppText variant="small" style={styles.roleBlurb}>
          {WORKSPACE_INFO[draft.workspace].who}. {WORKSPACE_INFO[draft.workspace].blurb}
        </AppText>
      ) : null}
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
      title={draft.role === 'lecturer' ? 'Where do you teach?' : draft.workspace === 'applicant' ? 'What are you preparing for?' : 'What are you studying for?'}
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
                onChange({
                  track: t.slug,
                  level: undefined,
                  schoolId: t.kind === 'tertiary' || (draft.workspace && draft.workspace !== 'undergraduate') ? draft.schoolId : undefined,
                });
              }}
              accessibilityLabel={t.name}
              accessibilityState={{ selected }}
              style={[styles.option, selected && styles.optionSelected]}>
              <View style={styles.flex}>
                <AppText variant="bodyStrong">{t.name}</AppText>
                <AppText variant="small">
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

function SchoolStep({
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
  const [query, setQuery] = useState('');
  // Typing stays instant on slow phones: the list catches up a moment later.
  const search = useDeferredValue(query);
  const category = categoryForTrack(draft.track) ?? 'all';
  const found = useMemo(() => searchSchools(search, category), [search, category]);
  const chosen = getInstitution(draft.schoolId);
  const shown = found.slice(0, SCHOOL_LIMIT);
  // The chosen school stays at the top, even when the search no longer matches it.
  const schools = chosen && !shown.includes(chosen) ? [chosen, ...shown] : shown;
  const levels = levelOptionsFor(draft.workspace ?? null, draft.track);

  return (
    <StepShell
      title={draft.workspace === 'applicant' ? 'Your target school' : draft.workspace === 'lecturer' ? 'Where you teach' : 'Your school'}
      body={
        draft.workspace === 'applicant'
          ? 'The Admission Hub opens its admission portal, Post-UTME practice and news inside the app. You can skip this.'
          : draft.workspace === 'lecturer'
            ? 'The Faculty Hub opens its staff portal, and the campus map and news follow it.'
            : 'School Hub opens your portal, course registration, results and news inside the app.'
      }
      footer={<PrimaryButton label={last ? 'Finish' : 'Continue'} icon={last ? 'check' : 'arrowRight'} onPress={onNext} />}>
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
                <AppText variant="small">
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

/** What the one account keeps, shown on the last setup step. */
const ACCOUNT_POINTS: { icon: IconName; accent: AccentName; title: string; body: string }[] = [
  {
    icon: 'ticket',
    accent: moduleAccent.admission,
    title: STORE_BUILD ? 'Your packages' : 'Your packages and codes',
    body: 'They stay on your account, so signing in on a new phone brings them back.',
  },
  {
    icon: 'people',
    accent: moduleAccent.feed,
    title: 'Campus Social',
    body: 'Post, chat in rooms and add friends from any school.',
  },
  {
    icon: 'note',
    accent: moduleAccent.notebook,
    title: 'Your study tools',
    body: 'Notes, your timetable and other study tools work without an account and stay on this phone.',
  },
];

function AccountStep({ onAccount, onLater }: { onAccount: () => void; onLater: () => void }) {
  const styles = useStyles();
  return (
    <StepShell
      title="Your School Vault account"
      body="One free account for School Vault: sign in now, or later in Settings."
      footer={
        <View style={styles.footerButtons}>
          <PrimaryButton label="Sign in or create account" icon="login" onPress={onAccount} />
          <GhostButton label="Not now" onPress={onLater} />
        </View>
      }>
      {ACCOUNT_POINTS.map((point, i) => (
        <Reveal key={point.title} index={1 + i} style={styles.point}>
          <IconBadge name={point.icon} accent={point.accent} size={44} />
          <View style={styles.flex}>
            <AppText variant="bodyStrong">{point.title}</AppText>
            <AppText variant="small">{point.body}</AppText>
          </View>
        </Reveal>
      ))}
    </StepShell>
  );
}

const useStyles = createStyles((c, scheme) => ({
  flex: { flex: 1 },
  fill: { alignSelf: 'stretch' },
  center: { textAlign: 'center' },
  top: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: space.gutter,
    paddingBottom: Spacing.sm,
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
  },
  topButton: { minWidth: 44, height: 40, alignItems: 'center', justifyContent: 'center' },
  dots: { flexDirection: 'row', gap: space.sm },
  dot: { width: 18, height: 4, borderRadius: 2, backgroundColor: c.borderStrong },
  dotOn: { backgroundColor: c.accentFill },
  welcome: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: space.xl,
    paddingHorizontal: space.xl,
    width: '100%',
    maxWidth: 520,
    alignSelf: 'center',
  },
  // The wash runs past the screen's edges so its glow never shows a hard side.
  wash: { position: 'absolute', top: -200, left: -400, right: -400, height: '85%' },
  welcomeMark: { flex: 1, width: '100%', alignItems: 'center', justifyContent: 'center' },
  welcomeText: { alignItems: 'center', gap: space.md },
  facts: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: space.sm },
  stepContent: {
    gap: Spacing.md,
    paddingHorizontal: space.gutter,
    paddingBottom: Spacing.xl,
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
  },
  stepHead: { gap: Spacing.xs, marginBottom: Spacing.sm },
  footer: { paddingHorizontal: space.gutter, paddingTop: Spacing.sm, width: '100%', maxWidth: MaxContentWidth, alignSelf: 'center' },
  footerButtons: { gap: Spacing.sm },
  point: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  row: { flexDirection: 'row', gap: Spacing.md },
  roleGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.md },
  roleCell: { flexBasis: '46%', flexGrow: 1, flexDirection: 'row' },
  roleBlurb: { marginTop: -Spacing.xs },
  group: { gap: Spacing.sm, marginTop: Spacing.sm },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  list: { gap: Spacing.md },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    minHeight: 64,
    padding: Spacing.md,
    borderRadius: Radius.lg,
    backgroundColor: c.surface,
    borderWidth: 1.5,
    borderColor: 'transparent',
    ...softShadow(scheme),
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
