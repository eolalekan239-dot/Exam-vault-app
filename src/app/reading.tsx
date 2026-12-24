import { router } from 'expo-router';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';

import { Icon } from '@/components/icon';
import { ProgressBar, Reveal, ScoreRing } from '@/components/motion';
import { Screen, StackHeader } from '@/components/screen';
import { Segmented } from '@/components/segmented';
import { AppText } from '@/components/text';
import { Card, Chip, GhostButton, PrimaryButton, ListRow, SectionHeader } from '@/components/ui';
import { Radius, Spacing } from '@/constants/theme';
import { useNotificationPermission } from '@/hooks/use-notification-permission';
import { useNow } from '@/hooks/use-now';
import { useReadingTimer } from '@/hooks/use-reading-timer';
import { NOTIFICATIONS_AVAILABLE } from '@/services/notifications';
import { useStore } from '@/store/app-store';
import type { ReadingPlan } from '@/store/types';
import { createStyles, useColors } from '@/theme';
import { MetricGrid, SessionControls, type Metric } from '@/ui/metrics';
import { StatusBanner } from '@/ui/status-banner';
import { relativeDay, streak, WEEKDAYS, weekdayOf, ymd } from '@/utils/calendar';
import { clock } from '@/utils/cbtSession';
import { confirmAction } from '@/utils/confirm';
import { haptic } from '@/utils/haptics';
import { myCourseCodes } from '@/utils/my-courses';
import { focusMinutes, hoursMinutes, minutesOn, readingDays, readingTitle, totalSeconds, weekTotals } from '@/utils/reading';
import { formatTime } from '@/utils/time';
import { moduleAccent, space, type as t } from '@/theme/tokens';

const FOCUS = [25, 30, 45, 50, 60, 90, 120];
const RESTS = [5, 10, 15, 20, 30];
const ROUNDS = [2, 3, 4, 5, 6];
const GOALS = [30, 60, 90, 120, 180, 240];

/** "3h 30m", "45m": short enough for a metric cell. */
function shortDuration(minutes: number) {
  const total = Math.max(0, Math.round(minutes));
  const h = Math.floor(total / 60);
  const m = total % 60;
  return h ? `${h}h${m ? ` ${m}m` : ''}` : `${m}m`;
}

function timeOf(at: number) {
  const d = new Date(at);
  return formatTime(`${d.getHours()}:${d.getMinutes()}`);
}

/** Reading timer and marathon: focus rounds with breaks, alarms, a daily goal and a streak. */
export default function ReadingScreen() {
  const styles = useStyles();
  const colors = useColors();
  const { data, dispatch } = useStore();
  const timer = useReadingTimer();
  const permission = useNotificationPermission();
  // Ticks with the timer, so "Ends at" doesn't drift between minute ticks.
  const now = useNow(1000);
  const today = ymd(now);
  const [plan, setPlan] = useState<ReadingPlan>({ mode: 'focus', focus: 45, rest: 10, rounds: 4 });

  const { sessions, dailyGoal } = data.reading;
  const todayMinutes = minutesOn(sessions, today);
  const days = streak(readingDays(sessions), today);
  const week = weekTotals(sessions, today);
  const courses = myCourseCodes(data);
  const { active, status } = timer;
  const running = !!active?.runningSince;

  const set = (patch: Partial<ReadingPlan>) => {
    haptic.select();
    setPlan((p) => ({ ...p, ...patch }));
  };

  const endSession = async () => {
    if (!status) return;
    const minutes = Math.round(status.focusSeconds / 60);
    const ok = await confirmAction(
      'End this session?',
      minutes >= 1 ? `${hoursMinutes(minutes)} of reading goes into your log.` : 'Less than a minute is on the clock, so nothing is logged.',
      'End session',
      false,
    );
    if (ok) timer.end(true);
  };

  // The session at a glance, under the ring: what's read, the day's goal, and when it ends.
  const readMinutes = status ? Math.floor(status.focusSeconds / 60) : 0;
  const goalShare = Math.round(((todayMinutes + readMinutes) / Math.max(1, dailyGoal)) * 100);
  const sessionMetrics: Metric[] = status
    ? [
        { value: String(readMinutes), unit: 'min', label: 'Read so far' },
        { value: String(Math.min(goalShare, 999)), unit: '%', label: "Today's goal", tone: goalShare >= 100 ? 'success' : undefined },
        { value: running ? timeOf(now.getTime() + status.totalRemaining * 1000) : '–', label: status.rounds > 1 ? 'Marathon ends' : 'Ends at' },
        ...(status.rounds > 1
          ? ([
              { value: `${status.round}/${status.rounds}`, label: 'Round' },
              { value: shortDuration(status.totalRemaining / 60), label: 'Left in all' },
              { value: String(days), unit: days === 1 ? 'day' : 'days', label: 'Streak', tone: days ? 'warning' : undefined },
            ] satisfies Metric[])
          : []),
      ]
    : [];

  const turnOnAlarms = async () => {
    dispatch({ type: 'notifications', patch: { study: true, readingAlarms: true } });
    if (permission.granted || (await permission.request())) timer.syncAlarms(true);
  };

  return (
    <Screen
      header={
        <StackHeader
          title="Reading timer"
          subtitle={`Today: ${hoursMinutes(todayMinutes)} of ${hoursMinutes(dailyGoal)}`}
        />
      }>
      {active && status && !running ? (
        <StatusBanner label="Paused" detail="The clock is stopped. Tap play to carry on." tone="warning" icon="pause" />
      ) : null}
      {active && status ? (
        <Reveal>
          <Card gradient style={styles.timerCard}>
            <AppText variant="caption">
              {status.kind === 'break' ? 'Break' : 'Focus'}
              {status.rounds > 1 ? ` · Round ${status.round} of ${status.rounds}` : ''}
            </AppText>
            <ScoreRing value={status.phaseElapsed / status.phaseSeconds} size={220} stroke={12}>
              <AppText variant="display" style={styles.digits} accessibilityLabel={`${Math.ceil(status.remaining / 60)} minutes left`}>
                {clock(Math.ceil(status.remaining))}
              </AppText>
              <AppText variant="small" style={styles.ringLabel}>
                {!running ? 'Paused' : status.kind === 'break' ? 'Rest your eyes' : readingTitle(active) || 'Reading'}
              </AppText>
            </ScoreRing>
            {status.rounds > 1 ? (
              <View style={styles.rounds} accessibilityLabel={`Round ${status.round} of ${status.rounds}`}>
                {Array.from({ length: status.rounds }, (_, i) => {
                  const round = i + 1;
                  const complete = round < status.round || (round === status.round && status.kind === 'break');
                  return <View key={round} style={[styles.round, complete && styles.roundDone, round === status.round && status.kind === 'focus' && styles.roundNow]} />;
                })}
              </View>
            ) : null}
            <MetricGrid items={sessionMetrics} style={styles.metrics} />
            <SessionControls
              running={running}
              onToggle={running ? timer.pause : timer.resume}
              onStop={endSession}
              stopLabel="End session"
              right={status.kind === 'break' ? { icon: 'forward', label: 'Skip the break', onPress: timer.skipBreak } : undefined}
              style={styles.controls}
            />
            {status.kind === 'break' ? (
              <AppText variant="caption" color={colors.textMuted} style={styles.center}>
                Skip the break with the arrow on the right.
              </AppText>
            ) : null}
          </Card>
        </Reveal>
      ) : (
        <Reveal>
          <Card style={styles.card}>
            <Segmented
              options={[
                { value: 'focus', label: 'Focus session' },
                { value: 'marathon', label: 'Marathon' },
              ]}
              value={plan.mode}
              onChange={(mode) => set({ mode })}
            />
            <AppText variant="caption" color={colors.textMuted}>
              {plan.mode === 'marathon' ? 'Each round' : 'Read for'}
            </AppText>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
              {FOCUS.map((m) => (
                <Chip key={m} label={hoursMinutes(m)} selected={plan.focus === m} onPress={() => set({ focus: m })} />
              ))}
            </ScrollView>
            {plan.mode === 'marathon' ? (
              <>
                <AppText variant="caption" color={colors.textMuted}>
                  Rounds
                </AppText>
                <View style={styles.wrap}>
                  {ROUNDS.map((n) => (
                    <Chip key={n} label={String(n)} selected={plan.rounds === n} onPress={() => set({ rounds: n })} />
                  ))}
                </View>
                <AppText variant="caption" color={colors.textMuted}>
                  Break between rounds
                </AppText>
                <View style={styles.wrap}>
                  {RESTS.map((m) => (
                    <Chip key={m} label={`${m} min`} selected={plan.rest === m} onPress={() => set({ rest: m })} />
                  ))}
                </View>
              </>
            ) : null}
            {courses.length ? (
              <>
                <AppText variant="caption" color={colors.textMuted}>
                  Course (optional)
                </AppText>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
                  <Chip label="Any" selected={!plan.courseCode} onPress={() => set({ courseCode: undefined })} />
                  {courses.map((code) => (
                    <Chip key={code} label={code} selected={plan.courseCode === code} onPress={() => set({ courseCode: code })} />
                  ))}
                </ScrollView>
              </>
            ) : null}
            <AppText variant="small">
              {plan.mode === 'marathon'
                ? `${plan.rounds} rounds of ${plan.focus} min with ${plan.rest}-min breaks: ${hoursMinutes(focusMinutes(plan))} of reading, ${hoursMinutes(totalSeconds(plan) / 60)} in all.`
                : `${hoursMinutes(plan.focus)} of focused reading. Put the phone face down and start.`}
            </AppText>
            <PrimaryButton label={plan.mode === 'marathon' ? 'Start the marathon' : 'Start reading'} icon="play" onPress={() => timer.start(plan)} />
          </Card>
        </Reveal>
      )}

      {NOTIFICATIONS_AVAILABLE ? (
        timer.alarmsOn && permission.granted ? (
          <View style={styles.note}>
            <Icon name="bell" size={14} color={colors.textMuted} />
            <AppText variant="small" color={colors.textMuted} style={styles.flex}>
              An alarm rings at the end of each round and break, even with the phone locked.
            </AppText>
          </View>
        ) : permission.askable || !timer.alarmsOn ? (
          <Card style={styles.card}>
            <View style={styles.row}>
              <Icon name="bell" size={18} color={colors.accent} />
              <AppText variant="bodyStrong" style={styles.flex}>
                {timer.alarmsOn ? 'Allow alarms' : 'Reading alarms are off'}
              </AppText>
            </View>
            <AppText variant="small">
              {timer.alarmsOn
                ? 'Allow notifications so an alarm can ring when a round or break ends, even with the phone locked.'
                : 'Turn them on to hear when a round or break ends.'}
            </AppText>
            <GhostButton
              label={timer.alarmsOn && permission.state === 'denied' ? 'Open phone settings' : 'Turn on alarms'}
              icon="bell"
              onPress={turnOnAlarms}
            />
          </Card>
        ) : null
      ) : (
        <View style={styles.note}>
          <Icon name="info" size={14} color={colors.textMuted} />
          <AppText variant="small" color={colors.textMuted} style={styles.flex}>
            Alarms ring in the phone app. Here, keep this page open to see the time.
          </AppText>
        </View>
      )}

      <Reveal index={1}>
        <Card style={styles.card}>
          <View style={styles.row}>
            <View style={styles.flex}>
              <AppText variant="caption" color={colors.textMuted}>
                Today
              </AppText>
              <AppText variant="title">
                {hoursMinutes(todayMinutes)} <AppText variant="small">of {hoursMinutes(dailyGoal)}</AppText>
              </AppText>
            </View>
            {days ? (
              <View style={styles.streak}>
                <Icon name="flame" size={16} color={colors.accent} />
                <AppText variant="smallStrong" color={colors.accent}>
                  {days}-day streak
                </AppText>
              </View>
            ) : null}
          </View>
          <ProgressBar value={dailyGoal ? todayMinutes / dailyGoal : 0} />
          <WeekBars week={week} goal={dailyGoal} today={today} />
          <AppText variant="caption" color={colors.textMuted}>
            Daily goal
          </AppText>
          <View style={styles.wrap}>
            {GOALS.map((g) => (
              <Chip key={g} label={hoursMinutes(g)} selected={dailyGoal === g} onPress={() => dispatch({ type: 'readingGoal', minutes: g })} />
            ))}
          </View>
        </Card>
      </Reveal>

      <ListRow
        icon="target"
        accent={moduleAccent.focus}
        title="Study Mode"
        subtitle="Pause the feed, chats and friend requests while you read"
        onPress={() => router.push('/study-mode')}
      />

      <ListRow
        icon="clock"
        title="Daily study reminder"
        subtitle={data.notifications.dailyStudy ? `Every day at ${formatTime(data.notifications.dailyStudy)}` : 'Off. Pick a time in notification settings'}
        onPress={() => router.push('/notifications')}
      />

      {sessions.length ? (
        <>
          <SectionHeader title="Recent sessions" />
          {sessions.slice(0, 8).map((s) => (
            <ListRow
              key={s.id}
              icon={s.mode === 'marathon' ? 'flame' : 'timer'}
              title={`${hoursMinutes(s.minutes)}${readingTitle(s) ? ` · ${readingTitle(s)}` : ''}`}
              subtitle={`${s.mode === 'marathon' ? 'Marathon' : 'Focus session'} · ${relativeDay(ymd(new Date(s.at)), today)}, ${timeOf(s.at)}`}
            />
          ))}
        </>
      ) : null}
    </Screen>
  );
}

function WeekBars({ week, goal, today }: { week: { day: string; minutes: number }[]; goal: number; today: string }) {
  const styles = useStyles();
  const colors = useColors();
  const top = Math.max(goal, ...week.map((d) => d.minutes), 1);
  return (
    <View style={styles.week}>
      {week.map((d) => (
        <View key={d.day} style={styles.bar} accessibilityLabel={`${WEEKDAYS[weekdayOf(d.day)]}: ${hoursMinutes(d.minutes)}`}>
          <View style={styles.barTrack}>
            <View
              style={[
                styles.barFill,
                { height: `${Math.max(d.minutes ? 6 : 0, (d.minutes / top) * 100)}%`, backgroundColor: d.minutes >= goal ? colors.accentFill : colors.accentLight },
                d.minutes < goal && styles.barShort,
              ]}
            />
          </View>
          <AppText variant="small" color={d.day === today ? colors.accent : colors.textMuted}>
            {WEEKDAYS[weekdayOf(d.day)].slice(0, 1)}
          </AppText>
        </View>
      ))}
    </View>
  );
}

const useStyles = createStyles((c) => ({
  flex: { flex: 1 },
  center: { textAlign: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  card: { gap: Spacing.md },
  timerCard: { gap: Spacing.md, alignItems: 'center' },
  digits: { ...t.timer, fontVariant: ['tabular-nums'] },
  ringLabel: { maxWidth: 150, textAlign: 'center' },
  rounds: { flexDirection: 'row', gap: space.sm },
  round: { width: 22, height: 6, borderRadius: 3, backgroundColor: c.surfaceRaised },
  roundDone: { backgroundColor: c.accentFill },
  roundNow: { backgroundColor: c.accentLight },
  metrics: { alignSelf: 'stretch' },
  controls: { alignSelf: 'stretch' },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  chips: { gap: Spacing.sm },
  note: { flexDirection: 'row', gap: space.sm, alignItems: 'flex-start' },
  streak: { flexDirection: 'row', alignItems: 'center', gap: space.xs, paddingHorizontal: Spacing.sm, paddingVertical: space.xs, borderRadius: Radius.pill, backgroundColor: c.accentSoft },
  week: { flexDirection: 'row', gap: Spacing.sm, height: 96 },
  bar: { flex: 1, alignItems: 'center', gap: space.xs },
  barTrack: { flex: 1, width: '100%', justifyContent: 'flex-end', borderRadius: Radius.sm, backgroundColor: c.surfaceRaised, overflow: 'hidden' },
  barFill: { width: '100%', borderRadius: Radius.sm },
  barShort: { opacity: 0.55 },
}));
