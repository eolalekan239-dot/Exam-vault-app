import { router } from 'expo-router';
import { useState } from 'react';
import { AccessibilityInfo, View } from 'react-native';

import { Icon } from '@/components/icon';
import { Reveal } from '@/components/motion';
import { Screen, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { Chip, SectionHeader } from '@/components/ui';
import {
  dismissStudyModeEnded,
  endStudyBreak,
  endStudyMode,
  startStudyMode,
  takeStudyBreak,
  useStudyMode,
  type StudyMode,
} from '@/services/studyMode';
import { useSocial } from '@/store/social-store';
import { createStyles, useTokens } from '@/theme';
import { moduleAccent, radius, softShadow, space, tint, type AccentName } from '@/theme/tokens';
import { Button } from '@/ui/button';
import { IconTile } from '@/ui/icon-tile';
import { haptic } from '@/utils/haptics';
import { countdown, minutesLeftText, minutesText, PAUSED_LIST, STATUS_LABEL, STAYS_OPEN, STUDY_LENGTHS, type StudyBreakMinutes } from '@/utils/studyMode';
import { formatTime } from '@/utils/time';

const FOCUS: AccentName = moduleAccent.focus;

function timeOf(at: number) {
  const d = new Date(at);
  return formatTime(`${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`);
}

function say(message: string) {
  AccessibilityInfo.announceForAccessibility(message);
}

/** Study Mode: turn it on (open-ended or for a set time), take a 5- or 10-minute social break, end it. */
export default function StudyModeScreen() {
  const styles = useStyles();
  const study = useStudyMode(1000);
  const social = useSocial();
  const [length, setLength] = useState<number | null>(null);
  const running = study.status === 'active' || study.status === 'break';

  const start = () => {
    haptic.success();
    startStudyMode(length);
    say(length ? `Study Mode is on for ${minutesText(length * 60_000)}. Campus social is paused.` : 'Study Mode is on. Campus social is paused.');
  };
  const pause = (minutes: StudyBreakMinutes) => {
    haptic.select();
    takeStudyBreak(minutes);
    say(`Social features are open for ${minutes} minutes.`);
  };
  const endBreak = () => {
    haptic.tap();
    endStudyBreak();
    say('Break ended. Campus social is paused again.');
  };
  const end = () => {
    haptic.tap();
    endStudyMode();
    say('Study Mode ended. Campus social is open again.');
  };

  return (
    <Screen header={<StackHeader title="Study Mode" subtitle={STATUS_LABEL[study.status]} />}>
      <Reveal>
        <StatusCard study={study} />
      </Reveal>

      <Reveal index={1} style={styles.section}>
        {running ? (
          <View style={styles.actions}>
            {study.status === 'break' ? (
              <Button label="End break now" icon="target" onPress={endBreak} />
            ) : (
              <>
                <Button label="Open social features for 5 minutes" icon="timer" variant="secondary" onPress={() => pause(5)} />
                <Button label="Open social features for 10 minutes" icon="timer" variant="secondary" onPress={() => pause(10)} />
              </>
            )}
            <Button label="End Study Mode" icon="stop" variant="danger" onPress={end} />
          </View>
        ) : (
          <>
            <SectionHeader title="How long" />
            <View style={styles.chips} accessibilityRole="radiogroup">
              {STUDY_LENGTHS.map((option) => (
                <Chip
                  key={option.label}
                  label={option.label}
                  selected={length === option.minutes}
                  accent={FOCUS}
                  onPress={() => {
                    haptic.select();
                    setLength(option.minutes);
                  }}
                />
              ))}
            </View>
            <View style={styles.actions}>
              <Button label="Activate Study Mode" icon="target" onPress={start} />
              {study.status === 'ended' ? (
                <Button
                  label="Done"
                  icon="check"
                  variant="ghost"
                  onPress={() => {
                    haptic.tap();
                    dismissStudyModeEnded();
                  }}
                />
              ) : null}
            </View>
          </>
        )}
      </Reveal>

      <Reveal index={2} style={styles.section}>
        <SectionHeader title="Paused in Study Mode" />
        <List items={PAUSED_LIST} icon="lock" accent="coral" />
      </Reveal>

      <Reveal index={3} style={styles.section}>
        <SectionHeader title="Always open" />
        <List items={STAYS_OPEN} icon="checkCircle" accent="green" />
      </Reveal>

      <Reveal index={4} style={styles.section}>
        <Note icon="bell">
          Nothing is deleted. Messages, posts and notifications that come in during Study Mode are kept, and show when it ends or
          during a break. If you&apos;ve allowed notifications, SchoolVault tells you when a break or a timed session ends.
        </Note>
        <Note icon="info">
          Study Mode works inside SchoolVault only. It doesn&apos;t block other apps, such as WhatsApp or Instagram, or their
          notifications.
        </Note>
        <Note icon="sync">
          {social.userId
            ? 'Saved with your School Vault account, so it’s on in SchoolVault on your other phones too.'
            : 'Saved on this phone. Once you sign in to your School Vault account, it follows your account too.'}
        </Note>
        <Button label="How Study Mode works" icon="help" variant="ghost" onPress={() => router.push({ pathname: '/help/[id]', params: { id: 'study-mode-start' } })} />
      </Reveal>
    </Screen>
  );
}

function StatusCard({ study }: { study: StudyMode }) {
  const { accents, color } = useTokens();
  const styles = useStyles();
  const { record } = study;

  let accent: AccentName = FOCUS;
  let icon: 'target' | 'timer' | 'checkCircle' | 'lockOpen' = 'lockOpen';
  let title = 'Campus social is open';
  let body = 'Turn on Study Mode to pause the Campus Feed, chats and friend requests while you study. Your study tools stay open.';
  let big: string | null = null;

  if (study.status === 'active') {
    icon = 'target';
    title = 'Campus social is paused';
    const since = study.startedAt ? `On since ${timeOf(study.startedAt)}` : 'On';
    body =
      study.sessionLeft !== null && record.endsAt
        ? `${since}. Ends at ${timeOf(record.endsAt)}, in ${minutesLeftText(study.sessionLeft)}.`
        : `${since}, until you end it.`;
    if (record.breaks) body += ` Breaks taken: ${record.breaks}.`;
  } else if (study.status === 'break') {
    accent = 'amber';
    icon = 'timer';
    title = 'Social features are open';
    big = countdown(study.breakLeft);
    body = record.breakUntil
      ? `Until ${timeOf(record.breakUntil)}. Then Study Mode comes back on by itself, even if the app is closed.`
      : 'Study Mode comes back on by itself.';
  } else if (study.status === 'ended') {
    accent = 'green';
    icon = 'checkCircle';
    title = 'Nice work';
    const studied = study.endedAt && study.startedAt ? minutesText(study.endedAt - study.startedAt) : null;
    const breaks = record.breaks ? ` with ${record.breaks} ${record.breaks === 1 ? 'break' : 'breaks'}` : '';
    body = `${studied ? `You studied for ${studied}${breaks}` : 'Your session is over'}. Campus social is open again.`;
  }

  return (
    <View style={[styles.status, { backgroundColor: tint(accent, 0.16) }]} accessibilityLiveRegion="polite">
      <View style={styles.statusHead}>
        <IconTile icon={icon} accent={accent} size={48} />
        <View style={styles.flex}>
          <AppText variant="eyebrow" color={accents[accent].fg}>
            {STATUS_LABEL[study.status]}
          </AppText>
          <AppText variant="heading" accessibilityRole="header">
            {title}
          </AppText>
        </View>
      </View>
      {big ? (
        <AppText variant="display" tabular accessibilityLabel={`${minutesLeftText(study.breakLeft)} left`}>
          {big}
        </AppText>
      ) : null}
      <AppText variant="body" color={color.textMuted}>
        {body}
      </AppText>
    </View>
  );
}

function List({ items, icon, accent }: { items: readonly string[]; icon: 'lock' | 'checkCircle'; accent: AccentName }) {
  const { accents } = useTokens();
  const styles = useStyles();
  return (
    <View style={styles.list}>
      {items.map((item) => (
        <View key={item} style={styles.item}>
          <Icon name={icon} size={16} color={accents[accent].fg} />
          <AppText variant="body" style={styles.flex}>
            {item}
          </AppText>
        </View>
      ))}
    </View>
  );
}

function Note({ icon, children }: { icon: 'bell' | 'info' | 'sync'; children: string | string[] }) {
  const { color } = useTokens();
  const styles = useStyles();
  return (
    <View style={styles.note}>
      <Icon name={icon} size={16} color={color.textMuted} />
      <AppText variant="small" color={color.textMuted} style={styles.flex}>
        {children}
      </AppText>
    </View>
  );
}

const useStyles = createStyles((_c, scheme, { color }) => ({
  flex: { flex: 1, minWidth: 0 },
  section: { gap: space.sm },
  actions: { gap: space.sm },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  status: { gap: space.md, padding: space.lg, borderRadius: radius.card },
  statusHead: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  list: { gap: space.sm, padding: space.lg, borderRadius: radius.card, backgroundColor: color.card, ...softShadow(scheme) },
  item: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  note: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
}));
