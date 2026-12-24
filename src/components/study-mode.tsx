/**
 * Study Mode on screen:
 * - `StudyModeBar`: a slim bar above every screen while Study Mode is on or on a break (with the
 *   break's countdown), and once when a timed session ends by itself.
 * - `withStudyMode`: wraps a campus social screen, which shows a calm Study Mode notice instead
 *   while social is paused. The real screen isn't drawn at all, so it doesn't load posts or
 *   listen for messages until a break or the end of Study Mode.
 * - `StudyModePaused`: that notice (Back to studying, 5- and 10-minute breaks), also used inside
 *   the Feed and the share sheet.
 * - `StudyModeRunner`: saves Study Mode with the account and sets its two alarms.
 */
import { router } from 'expo-router';
import { useEffect, type ComponentType, type ReactNode } from 'react';
import { AppState, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon, type IconName } from '@/components/icon';
import { Screen, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { setStudyModeAlarms } from '@/services/notifications';
import { useLiveSession } from '@/services/share/live';
import {
  dismissStudyModeEnded,
  endStudyBreak,
  requestStudyModeSync,
  setStudyModeAccount,
  startStudyMode,
  takeStudyBreak,
  useStudyMode,
} from '@/services/studyMode';
import { useSocial } from '@/store/social-store';
import { createStyles, useTokens } from '@/theme';
import { alpha, moduleAccent, radius, softShadow, space, tint, type AccentName } from '@/theme/tokens';
import { Button } from '@/ui/button';
import { IconTile } from '@/ui/icon-tile';
import { PressableScale } from '@/ui/pressable-scale';
import { haptic } from '@/utils/haptics';
import { countdown, minutesLeftText, STATUS_LABEL, STUDY_AREAS, type StudyArea, type StudyBreakMinutes } from '@/utils/studyMode';

/** The bar's height under the status bar (the same as the live location bar). */
export const STUDY_BAR_HEIGHT = 44;

const FOCUS: AccentName = moduleAccent.focus;

/** Whether the Study Mode bar is showing, so screens start below it. */
export function useStudyBarShown(): boolean {
  const study = useStudyMode();
  return study.ready && (study.status === 'active' || study.status === 'break' || (study.status === 'ended' && study.endedByTimer));
}

/** Back to whatever the student was studying, or Home. */
function backToStudying() {
  haptic.tap();
  if (router.canGoBack()) router.back();
  else router.navigate('/');
}

function startBreak(minutes: StudyBreakMinutes) {
  haptic.select();
  takeStudyBreak(minutes);
}

/* ------------------------------------------------------------------------- the bar */

export function StudyModeBar() {
  const { accents, color } = useTokens();
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const live = useLiveSession();
  const study = useStudyMode(1000);
  const shown = study.ready && (study.status === 'active' || study.status === 'break' || (study.status === 'ended' && study.endedByTimer));
  if (!shown) return null;
  // Under the live location bar, which already sits below the status bar.
  const top = live ? 0 : insets.top;
  const open = () => {
    haptic.tap();
    router.push('/study-mode');
  };

  let icon: IconName = 'target';
  let accent: AccentName = FOCUS;
  let title = 'Study Mode on';
  let detail = study.sessionLeft !== null ? `Social paused · ${minutesLeftText(study.sessionLeft)} left` : 'Social paused · tap for a break';
  let action: ReactNode = <Icon name="chevronRight" size={14} color={color.textMuted} />;
  if (study.status === 'break') {
    icon = 'timer';
    accent = 'amber';
    title = 'Social break';
    detail = `${countdown(study.breakLeft)} left, then Study Mode is back`;
    action = <BarButton label="End break" icon="target" accent={FOCUS} onPress={endStudyBreak} hint="Ends the break and pauses social again" />;
  } else if (study.status === 'ended') {
    icon = 'checkCircle';
    accent = 'green';
    title = 'Study Mode ended';
    detail = 'Your session is done. Social is open again.';
    action = <BarButton label="OK" icon="check" accent="green" onPress={dismissStudyModeEnded} hint="Hides this bar" />;
  }

  return (
    <View style={[styles.bar, { paddingTop: top }]}>
      <View style={[StyleSheet.absoluteFill, { backgroundColor: tint(accent, 0.16) }]} />
      <View style={styles.row}>
        <PressableScale
          onPress={open}
          scaleTo={0.98}
          accessibilityRole="button"
          accessibilityLabel={`${title}. ${detail}. Opens Study Mode`}
          style={styles.what}>
          <Icon name={icon} size={18} color={accents[accent].fg} />
          <View style={styles.flex}>
            <AppText variant="label">{title}</AppText>
            <AppText variant="caption" color={color.textMuted} tabular>
              {detail}
            </AppText>
          </View>
        </PressableScale>
        {action}
      </View>
    </View>
  );
}

function BarButton({ label, icon, accent, hint, onPress }: { label: string; icon: IconName; accent: AccentName; hint: string; onPress: () => void }) {
  const { accents } = useTokens();
  const styles = useStyles();
  const fg = accents[accent].fg;
  return (
    <PressableScale
      onPress={() => {
        haptic.select();
        onPress();
      }}
      hitSlop={4}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      style={[styles.barButton, { backgroundColor: alpha(fg, 0.14) }]}>
      <Icon name={icon} size={12} color={fg} />
      <AppText variant="caption" color={fg}>
        {label}
      </AppText>
    </PressableScale>
  );
}

/* ------------------------------------------------------------------------- the card */

/**
 * Study Mode in the profile panel: what it's doing now, with Activate to start it at once
 * (until you end it). Tapping the card opens Study Mode, for a set time, breaks and ending it.
 */
export function StudyModeCard({ onOpen }: { onOpen: () => void }) {
  const { color } = useTokens();
  const styles = useStyles();
  const study = useStudyMode(1000);
  const running = study.status === 'active' || study.status === 'break';
  const accent: AccentName = study.status === 'break' ? 'amber' : FOCUS;
  const detail =
    study.status === 'break'
      ? `Social break · ${countdown(study.breakLeft)} left`
      : study.status === 'active'
        ? study.sessionLeft !== null
          ? `Social paused · ${minutesLeftText(study.sessionLeft)} left`
          : 'Social paused until you end it'
        : 'Pause the feed, chats and friend requests while you study';
  return (
    <View style={[styles.mini, { backgroundColor: tint(accent, 0.14) }]}>
      <PressableScale
        onPress={onOpen}
        scaleTo={0.98}
        accessibilityRole="button"
        accessibilityLabel={`Study Mode. ${STATUS_LABEL[study.status]}. ${detail}`}
        style={styles.miniRow}>
        <IconTile icon={study.status === 'break' ? 'timer' : 'target'} accent={accent} size={34} />
        <View style={styles.flex}>
          <AppText variant="bodyStrong">{running ? STATUS_LABEL[study.status] : 'Study Mode'}</AppText>
          <AppText variant="caption" color={color.textMuted} tabular>
            {detail}
          </AppText>
        </View>
        <Icon name="chevronRight" size={14} color={color.textMuted} />
      </PressableScale>
      {/* On its own row, so the line above keeps the card's whole width on a narrow phone. */}
      {running ? null : (
        <View style={styles.miniAction}>
          <Button
            label="Activate"
            icon="target"
            compact
            pill
            accessibilityLabel="Activate Study Mode"
            onPress={() => {
              haptic.success();
              startStudyMode(null);
            }}
          />
        </View>
      )}
    </View>
  );
}

/* ------------------------------------------------------------------------- the notice */

/**
 * What a paused part of the app shows while Study Mode is on: no pop-up, just this card with a
 * way back to studying and the two breaks. `children` adds actions for that place.
 */
export function StudyModePaused({ area, children }: { area: StudyArea; children?: ReactNode }) {
  const { accents, color } = useTokens();
  const styles = useStyles();
  const study = useStudyMode();
  const words = STUDY_AREAS[area];
  return (
    <View style={styles.card}>
      <View style={styles.cardHead}>
        <IconTile icon="target" accent={FOCUS} size={48} />
        <View style={styles.flex}>
          <AppText variant="eyebrow" color={accents[FOCUS].fg}>
            Study Mode is on
          </AppText>
          <AppText variant="heading" accessibilityRole="header">
            {words.title}
          </AppText>
        </View>
      </View>
      <AppText variant="body" color={color.textMuted}>
        Campus social is paused so you can focus. Nothing is lost: messages, posts and notifications wait for you and show when
        Study Mode ends or during a break.
      </AppText>
      {study.sessionLeft !== null ? (
        <AppText variant="small" color={color.textMuted}>
          {`Your session ends in ${minutesLeftText(study.sessionLeft)}.`}
        </AppText>
      ) : null}
      <View style={styles.actions}>
        <Button label="Back to studying" icon="book" onPress={backToStudying} />
        <Button label="Open social features for 5 minutes" icon="timer" variant="secondary" onPress={() => startBreak(5)} />
        <Button label="Open social features for 10 minutes" icon="timer" variant="secondary" onPress={() => startBreak(10)} />
      </View>
      {children}
      <PressableScale
        onPress={() => {
          haptic.tap();
          router.push('/study-mode');
        }}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel="Study Mode settings"
        style={styles.link}>
        <Icon name="settings" size={14} color={accents[FOCUS].fg} />
        <AppText variant="smallStrong" color={accents[FOCUS].fg}>
          Study Mode settings
        </AppText>
      </PressableScale>
    </View>
  );
}

/** The two break buttons, for a paused part of a screen that otherwise stays open (the share sheet). */
export function StudyBreakButtons({ compact }: { compact?: boolean }) {
  const styles = useStyles();
  return (
    <View style={styles.actions}>
      <Button label="Open social features for 5 minutes" icon="timer" variant="secondary" compact={compact} onPress={() => startBreak(5)} />
      <Button label="Open social features for 10 minutes" icon="timer" variant="secondary" compact={compact} onPress={() => startBreak(10)} />
    </View>
  );
}

/** A paused screen: its own header, then the notice. */
function StudyModePausedScreen({ area }: { area: StudyArea }) {
  return (
    <Screen header={<StackHeader title="Study Mode" ai={false} />}>
      <StudyModePaused area={area}>
        {area === 'rooms' ? <SuggestionsNote /> : null}
      </StudyModePaused>
    </Screen>
  );
}

/** In Study Mode the Suggestions room waits too; support email doesn't. */
function SuggestionsNote() {
  const { color } = useTokens();
  return (
    <AppText variant="small" color={color.textMuted}>
      To send a suggestion or report a problem now, use Contact support in Settings → Help Center.
    </AppText>
  );
}

/**
 * Pauses a campus social screen while Study Mode is on. The screen itself isn't drawn, so it
 * doesn't load or listen to anything until a break or the end of Study Mode; when a break ends
 * it closes again by itself.
 */
export function withStudyMode<P extends object>(Screen: ComponentType<P>, area: StudyArea) {
  function StudyModeGate(props: P) {
    const study = useStudyMode();
    // A moment while the phone's copy is read (it's read when the app opens).
    if (!study.ready) return <View style={gateStyles.fill} />;
    if (study.locked) return <StudyModePausedScreen area={area} />;
    return <Screen {...props} />;
  }
  StudyModeGate.displayName = `withStudyMode(${Screen.displayName || Screen.name || 'Screen'})`;
  return StudyModeGate;
}

const gateStyles = StyleSheet.create({ fill: { flex: 1 } });

/* ------------------------------------------------------------------------- the runner */

/** Saves Study Mode with the account and keeps its alarms in step. Draws nothing. */
export function StudyModeRunner() {
  const { configured, ready, userId, online } = useSocial();
  const study = useStudyMode();

  useEffect(() => {
    setStudyModeAccount(configured && ready ? userId : null);
  }, [configured, ready, userId]);

  useEffect(() => {
    if (online) requestStudyModeSync();
  }, [online]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') requestStudyModeSync();
    });
    return () => sub.remove();
  }, []);

  // A phone alarm when the break or a timed session ends, if notifications are allowed.
  const running = study.status === 'active' || study.status === 'break';
  const breakUntil = study.status === 'break' ? study.record.breakUntil : null;
  const endsAt = running ? study.record.endsAt : null;
  useEffect(() => {
    if (!study.ready) return;
    const alarms: { at: number; title: string; body: string }[] = [];
    if (breakUntil) alarms.push({ at: breakUntil, title: 'Break over', body: 'Study Mode is back on, so campus social is paused again.' });
    if (endsAt) alarms.push({ at: endsAt, title: 'Study session complete', body: 'Well done. Study Mode has ended and campus social is open again.' });
    void setStudyModeAlarms(alarms);
  }, [study.ready, breakUntil, endsAt]);

  return null;
}

const useStyles = createStyles((_c, scheme, { color }) => ({
  flex: { flex: 1, minWidth: 0 },
  bar: { backgroundColor: color.card, ...softShadow(scheme), overflow: 'hidden' },
  row: { height: STUDY_BAR_HEIGHT, flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.md },
  what: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: STUDY_BAR_HEIGHT },
  barButton: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 30, paddingHorizontal: space.sm, borderRadius: radius.pill },
  card: { gap: space.md, padding: space.lg, borderRadius: radius.card, backgroundColor: color.card, ...softShadow(scheme) },
  mini: { gap: space.xs, padding: space.md, borderRadius: radius.card },
  miniRow: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 40 },
  miniAction: { flexDirection: 'row', paddingLeft: 34 + space.sm },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  actions: { gap: space.sm },
  link: { flexDirection: 'row', alignItems: 'center', gap: space.xs, alignSelf: 'flex-start', paddingVertical: space.xs },
}));
