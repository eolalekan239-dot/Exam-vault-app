import { router } from 'expo-router';
import { useState } from 'react';
import { ScrollView, Switch, View } from 'react-native';

import { Icon, type IconName } from '@/components/icon';
import { Reveal } from '@/components/motion';
import { Screen, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { Card, Chip, GhostButton, PrimaryButton, IconBadge, SectionHeader } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { useActiveSchool } from '@/hooks/use-active-school';
import { useNotificationPermission } from '@/hooks/use-notification-permission';
import { useReadingTimer } from '@/hooks/use-reading-timer';
import { NOTIFICATIONS_AVAILABLE, notifyNow, planStudyReminders, rescheduleStudyReminders } from '@/services/notifications';
import { useStore } from '@/store/app-store';
import type { NotificationPrefs } from '@/store/types';
import { createStyles, useColors, useTokens } from '@/theme';
import { haptic } from '@/utils/haptics';
import { formatTime } from '@/utils/time';

const LEADS = [0, 5, 10, 15, 30, 60];
const STUDY_TIMES = ['06:00', '07:00', '16:00', '18:00', '19:00', '20:00', '21:00', '22:00'];

/**
 * Notification settings, in two groups that switch on and off on their own:
 * App & Study reminders (scheduled on the phone), and School News Alerts.
 */
export default function NotificationsScreen() {
  const styles = useStyles();
  const colors = useColors();
  const { data, dispatch } = useStore();
  const prefs = data.notifications;
  const school = useActiveSchool();
  const permission = useNotificationPermission();
  const timer = useReadingTimer();
  const [test, setTest] = useState<'sent' | 'blocked' | null>(null);

  const plan = planStudyReminders(data);
  const classCount = prefs.study && prefs.classLead > 0 ? data.timetable.length : 0;
  const datedCount = plan.filter((p) => p.when > 0).length;

  const update = async (patch: Partial<NotificationPrefs>) => {
    haptic.select();
    const next = { ...prefs, ...patch };
    dispatch({ type: 'notifications', patch });
    if ('readingAlarms' in patch || 'study' in patch) timer.syncAlarms(next.study && next.readingAlarms);
    // Ask for permission when the student turns something on, then schedule what they asked for.
    if ((next.study || next.news) && permission.state === 'undetermined' && (await permission.request())) {
      rescheduleStudyReminders({ timetable: data.timetable, calendar: data.calendar, notifications: next });
      if (next.study && next.readingAlarms) timer.syncAlarms(true);
    }
  };

  const sendTest = async () => {
    const id = await notifyNow('study', 'SchoolVault reminders are on', 'Class, calendar and reading reminders will look like this.', { route: 'calendar' });
    setTest(id ? 'sent' : 'blocked');
    if (id) haptic.success();
  };

  return (
    <Screen header={<StackHeader title="Notifications" subtitle="Study reminders · school news" />}>
      {!NOTIFICATIONS_AVAILABLE ? (
        <Card style={styles.card}>
          <View style={styles.row}>
            <Icon name="info" size={18} color={colors.accent} />
            <AppText variant="bodyStrong" style={styles.flex}>
              Reminders ring in the phone app
            </AppText>
          </View>
          <AppText variant="small">Your choices here are saved and take effect when you open SchoolVault on your phone.</AppText>
        </Card>
      ) : permission.askable ? (
        <Reveal>
          <Card gradient style={styles.card}>
            <AppText variant="caption">Notifications are off</AppText>
            <AppText variant="small">
              {permission.state === 'denied'
                ? 'Your phone is blocking SchoolVault notifications. Turn them on in the phone’s settings to get reminders and school news.'
                : 'Allow notifications to get class reminders, exam and deadline alerts, reading alarms and school news.'}
            </AppText>
            <PrimaryButton
              label={permission.state === 'denied' ? 'Open phone settings' : 'Allow notifications'}
              icon="bell"
              onPress={async () => {
                if (await permission.request()) {
                  rescheduleStudyReminders(data);
                  if (prefs.study && prefs.readingAlarms) timer.syncAlarms(true);
                }
              }}
            />
          </Card>
        </Reveal>
      ) : null}

      <Reveal index={1}>
        <SectionHeader title="1 · App & study" />
      </Reveal>
      <Card style={styles.card}>
        <SwitchRow
          icon="calendar"
          title="Study reminders"
          body="Classes, exams and deadlines, reading alarms and your daily study time. Set on this phone, so they work offline."
          value={prefs.study}
          onChange={(study) => update({ study })}
        />
        {prefs.study ? (
          <>
            <View style={styles.divider} />
            <AppText variant="bodyStrong">Before each class</AppText>
            <View style={styles.wrap}>
              {LEADS.map((m) => (
                <Chip key={m} label={m ? `${m} min` : 'Off'} selected={prefs.classLead === m} onPress={() => update({ classLead: m })} />
              ))}
            </View>
            <AppText variant="small">
              {data.timetable.length
                ? `${data.timetable.length} ${data.timetable.length === 1 ? 'class' : 'classes'} a week on your timetable.`
                : 'Your timetable is empty, so there is nothing to remind you of yet.'}
            </AppText>
            {!data.timetable.length ? <GhostButton label="Add your classes" icon="plus" onPress={() => router.push('/timetable')} /> : null}
            <View style={styles.divider} />
            <SwitchRow
              icon="flag"
              title="Calendar reminders"
              body="At the time you choose for each item, and at 7 pm the evening before an exam or test."
              value={prefs.calendarReminders}
              onChange={(calendarReminders) => update({ calendarReminders })}
            />
            <SwitchRow
              icon="timer"
              title="Reading alarms"
              body="When a reading round or break ends, even with the phone locked."
              value={prefs.readingAlarms}
              onChange={(readingAlarms) => update({ readingAlarms })}
            />
            <View style={styles.divider} />
            <AppText variant="bodyStrong">Daily study time</AppText>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
              <Chip label="Off" selected={!prefs.dailyStudy} onPress={() => update({ dailyStudy: undefined })} />
              {STUDY_TIMES.map((t) => (
                <Chip key={t} label={formatTime(t)} selected={prefs.dailyStudy === t} onPress={() => update({ dailyStudy: t })} />
              ))}
            </ScrollView>
            <AppText variant="small" color={colors.textMuted}>
              {[
                classCount ? `${classCount} class ${classCount === 1 ? 'reminder' : 'reminders'} a week` : null,
                prefs.calendarReminders ? `${datedCount} calendar ${datedCount === 1 ? 'reminder' : 'reminders'} coming up` : null,
                prefs.dailyStudy ? `study time daily at ${formatTime(prefs.dailyStudy)}` : null,
              ]
                .filter(Boolean)
                .join(' · ') || 'Nothing to remind you of yet.'}
            </AppText>
          </>
        ) : null}
      </Card>

      <Reveal index={2}>
        <SectionHeader title="2 · School news alerts" />
      </Reveal>
      <Card style={styles.card}>
        <SwitchRow
          icon="news"
          title={school ? `${school.acronym || school.name} news` : 'School news'}
          body={
            school
              ? `New stories on ${school.acronym || 'your school'}’s website, checked every few hours in the background. The phone picks the exact time.`
              : 'Pick your school in Settings to get its news.'
          }
          value={prefs.news}
          onChange={(news) => update({ news })}
        />
        {!school ? <GhostButton label="Choose your school" icon="school" onPress={() => router.push('/settings')} /> : null}
      </Card>

      {NOTIFICATIONS_AVAILABLE && permission.granted ? (
        <View style={styles.test}>
          <GhostButton label="Send a test notification" icon="bell" onPress={sendTest} />
          {test ? (
            <AppText variant="small" color={test === 'sent' ? colors.success : colors.danger} style={styles.center}>
              {test === 'sent' ? 'Sent. It should appear in a moment.' : 'It could not be shown. Check the phone’s notification settings.'}
            </AppText>
          ) : null}
        </View>
      ) : null}
    </Screen>
  );
}

function SwitchRow({ icon, title, body, value, onChange }: { icon: IconName; title: string; body: string; value: boolean; onChange: (value: boolean) => void }) {
  const { color } = useTokens();
  const styles = useStyles();
  const colors = useColors();
  return (
    <View style={styles.switchRow}>
      <IconBadge name={icon} size={36} />
      <View style={styles.flex}>
        <AppText variant="bodyStrong">{title}</AppText>
        <AppText variant="small">{body}</AppText>
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        trackColor={{ true: colors.accentFill, false: colors.surfaceRaised }}
        thumbColor={color.white}
        accessibilityLabel={title}
      />
    </View>
  );
}

const useStyles = createStyles((c) => ({
  flex: { flex: 1 },
  center: { textAlign: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  card: { gap: Spacing.md },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  chips: { gap: Spacing.sm },
  divider: { height: 1, backgroundColor: c.border },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
  test: { gap: Spacing.sm },
}));
