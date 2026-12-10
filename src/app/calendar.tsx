import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';

import { Icon } from '@/components/icon';
import { Reveal } from '@/components/motion';
import { PressableScale } from '@/components/pressable-scale';
import { Screen, StackHeader } from '@/components/screen';
import { Sheet } from '@/components/sheet';
import { AppText } from '@/components/text';
import { Badge, Card, Chip, EmptyState, GhostButton, PrimaryButton, IconButton, SectionHeader, TextField } from '@/components/ui';
import { Radius, Spacing } from '@/constants/theme';
import { useNotificationPermission } from '@/hooks/use-notification-permission';
import { useNow } from '@/hooks/use-now';
import { rescheduleStudyReminders } from '@/services/notifications';
import { makeId, useStore } from '@/store/app-store';
import type { CalendarEvent, CalendarKind } from '@/store/types';
import { createStyles, useColors, type ThemeColors } from '@/theme';
import { addDays, eventsOn, KIND_LABEL, monthGrid, MONTHS, parseYmd, relativeDay, shortDate, upcoming, WEEKDAYS, weekdayOf, ymd } from '@/utils/calendar';
import { confirmAction } from '@/utils/confirm';
import { haptic } from '@/utils/haptics';
import { formatTime } from '@/utils/time';

const KINDS: CalendarKind[] = ['exam', 'test', 'assignment', 'class', 'reading', 'other'];
const HOURS = [7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21];
const MINUTES = [0, 15, 30, 45];
const REMINDERS = [
  { minutes: 0, label: 'At the time' },
  { minutes: 15, label: '15 min before' },
  { minutes: 30, label: '30 min before' },
  { minutes: 60, label: '1 hour before' },
  { minutes: 1440, label: '1 day before' },
];
const pad = (n: number) => String(n).padStart(2, '0');

function kindColor(kind: CalendarKind, c: ThemeColors) {
  switch (kind) {
    case 'exam':
      return c.danger;
    case 'test':
      return c.accentFill;
    case 'assignment':
      return c.success;
    case 'reading':
      return c.accentLight;
    default:
      return c.textMuted;
  }
}

type Draft = Omit<CalendarEvent, 'id'> & { id?: string };

/** The student's calendar: exams, tests, assignments and reading plans, with reminders. */
export default function CalendarScreen() {
  const styles = useStyles();
  const colors = useColors();
  const { data, dispatch } = useStore();
  const now = useNow();
  const today = ymd(now);
  const params = useLocalSearchParams<{ date?: string }>();
  const [selected, setSelected] = useState(() => (params.date && parseYmd(params.date) ? params.date : ymd(new Date())));
  const [month, setMonth] = useState(() => {
    const d = parseYmd(selected) ?? new Date();
    return { year: d.getFullYear(), month: d.getMonth() };
  });
  const [draft, setDraft] = useState<Draft | null>(null);
  const permission = useNotificationPermission();

  const grid = monthGrid(month.year, month.month);
  const dayEvents = eventsOn(data.calendar, selected);
  const classes = data.timetable.filter((c) => c.day === weekdayOf(selected)).sort((a, b) => a.start.localeCompare(b.start));
  const next = upcoming(data.calendar, today, 8);
  const reminding = data.notifications.study && data.notifications.calendarReminders;

  const shiftMonth = (delta: number) => {
    const d = new Date(month.year, month.month + delta, 1);
    setMonth({ year: d.getFullYear(), month: d.getMonth() });
  };
  const pick = (day: string) => {
    setSelected(day);
    const d = parseYmd(day);
    if (d && (d.getMonth() !== month.month || d.getFullYear() !== month.year)) setMonth({ year: d.getFullYear(), month: d.getMonth() });
  };
  const newDraft = (date = selected): Draft => ({ title: '', date, kind: 'exam', remind: 30 });

  const save = (event: Draft) => {
    dispatch({ type: 'saveEvent', event: { ...event, id: event.id ?? makeId(), title: event.title.trim() } });
    haptic.success();
    setDraft(null);
    pick(event.date);
  };
  const remove = async (event: CalendarEvent) => {
    if (!(await confirmAction(`Delete "${event.title}"?`, 'It will be removed from your calendar.'))) return;
    dispatch({ type: 'deleteEvent', id: event.id });
    setDraft(null);
  };
  const toggleDone = (event: CalendarEvent) => {
    haptic.select();
    dispatch({ type: 'saveEvent', event: { ...event, done: !event.done } });
  };

  return (
    <Screen
      header={
        <StackHeader
          title="Calendar"
          subtitle={`${next.length ? `${next.length} coming up` : 'Nothing coming up'}`}
          right={<IconButton icon="plus" label="Add to calendar" onPress={() => setDraft(newDraft())} size={38} />}
        />
      }>
      {reminding && next.length && permission.askable ? (
        <Reveal>
          <Card style={styles.card}>
            <View style={styles.row}>
              <Icon name="bell" size={18} color={colors.accent} />
              <AppText variant="bodyStrong" style={styles.flex}>
                Turn on reminders
              </AppText>
            </View>
            <AppText variant="small">Allow notifications and SchoolVault reminds you before each exam, test and deadline, even offline.</AppText>
            <PrimaryButton
              label={permission.state === 'denied' ? 'Open phone settings' : 'Allow notifications'}
              icon="bell"
              onPress={async () => {
                if (await permission.request()) rescheduleStudyReminders(data);
              }}
            />
          </Card>
        </Reveal>
      ) : null}

      <Reveal>
        <Card style={styles.card}>
          <View style={styles.row}>
            <IconButton icon="chevronLeft" label="Previous month" onPress={() => shiftMonth(-1)} size={34} />
            <AppText variant="heading" style={[styles.flex, styles.center]}>
              {MONTHS[month.month]} {month.year}
            </AppText>
            <IconButton icon="chevronRight" label="Next month" onPress={() => shiftMonth(1)} size={34} />
          </View>
          <View style={styles.week}>
            {WEEKDAYS.map((d) => (
              <AppText key={d} variant="small" color={colors.textMuted} style={styles.weekday}>
                {d}
              </AppText>
            ))}
          </View>
          {grid.map((week, w) => (
            <View key={w} style={styles.week}>
              {week.map((day, i) => {
                if (!day) return <View key={i} style={styles.cell} />;
                const events = data.calendar.filter((e) => e.date === day);
                const isSelected = day === selected;
                return (
                  <PressableScale
                    key={day}
                    scaleTo={0.9}
                    onPress={() => pick(day)}
                    accessibilityLabel={`${shortDate(day)}${events.length ? `, ${events.length} ${events.length === 1 ? 'event' : 'events'}` : ''}`}
                    accessibilityState={{ selected: isSelected }}
                    style={[styles.cell, styles.day, day === today && styles.today, isSelected && styles.selected]}>
                    <AppText variant="smallStrong" color={isSelected ? colors.onAccent : day < today ? colors.textMuted : colors.text}>
                      {Number(day.slice(8))}
                    </AppText>
                    <View style={styles.dots}>
                      {events.slice(0, 3).map((e) => (
                        <View key={e.id} style={[styles.dot, { backgroundColor: isSelected ? colors.onAccent : kindColor(e.kind, colors) }]} />
                      ))}
                    </View>
                  </PressableScale>
                );
              })}
            </View>
          ))}
          {selected !== today ? (
            <PressableScale onPress={() => pick(today)} hitSlop={8} accessibilityLabel="Go to today" style={styles.todayLink}>
              <AppText variant="smallStrong" color={colors.accent}>
                Today
              </AppText>
            </PressableScale>
          ) : null}
        </Card>
      </Reveal>

      <Reveal index={1}>
        <SectionHeader title={`${relativeDay(selected, today)}${relativeDay(selected, today) === shortDate(selected) ? '' : ` · ${shortDate(selected)}`}`} action="Add" onAction={() => setDraft(newDraft())} />
      </Reveal>
      {dayEvents.length || classes.length ? (
        <>
          {dayEvents.map((event) => (
            <EventRow key={event.id} event={event} today={today} onPress={() => setDraft(event)} onToggle={() => toggleDone(event)} />
          ))}
          {classes.map((entry) => (
            <View key={entry.id} style={styles.classRow}>
              <Icon name="clock" size={14} color={colors.textMuted} />
              <AppText variant="small" style={styles.flex} numberOfLines={1}>
                {formatTime(entry.start)}–{formatTime(entry.end)} · {entry.code}
                {entry.venue ? ` · ${entry.venue}` : ''}
              </AppText>
              <Badge label="Class" tone="muted" />
            </View>
          ))}
        </>
      ) : (
        <AppText variant="small">Nothing on this day. Tap Add to plan an exam, test, assignment or reading session.</AppText>
      )}

      <Reveal index={2}>
        <SectionHeader title="Coming up" />
      </Reveal>
      {next.length ? (
        next.map((event) => <EventRow key={event.id} event={event} today={today} showDate onPress={() => setDraft(event)} onToggle={() => toggleDone(event)} />)
      ) : (
        <EmptyState icon="calendar" title="Nothing planned yet" body="Add your exam dates, tests and deadlines. SchoolVault reminds you before each one." action="Add to calendar" onAction={() => setDraft(newDraft())} />
      )}

      <Sheet visible={!!draft} onClose={() => setDraft(null)} title={draft?.id ? 'Edit' : 'Add to calendar'}>
        {draft ? <EventForm draft={draft} today={today} onChange={setDraft} onSave={save} onDelete={draft.id ? () => remove(draft as CalendarEvent) : undefined} /> : null}
      </Sheet>
    </Screen>
  );
}

function EventRow({ event, today, showDate, onPress, onToggle }: { event: CalendarEvent; today: string; showDate?: boolean; onPress: () => void; onToggle: () => void }) {
  const styles = useStyles();
  const colors = useColors();
  const color = kindColor(event.kind, colors);
  return (
    // The row and its done button sit side by side: a button can't hold another button on the web.
    <View style={[styles.event, event.done && styles.eventDone]}>
      <PressableScale highlight onPress={onPress} accessibilityLabel={`${KIND_LABEL[event.kind]}: ${event.title}. Edit`} style={styles.eventMain}>
        <View style={[styles.bar, { backgroundColor: color }]} />
        <View style={styles.flex}>
          <AppText variant="bodyStrong" numberOfLines={2} style={event.done ? styles.strike : undefined}>
            {event.title}
          </AppText>
          <AppText variant="small" numberOfLines={2}>
            {[showDate ? relativeDay(event.date, today) : null, event.time ? formatTime(event.time) : 'All day', KIND_LABEL[event.kind], event.note].filter(Boolean).join(' · ')}
          </AppText>
        </View>
      </PressableScale>
      <PressableScale
        onPress={onToggle}
        hitSlop={10}
        accessibilityRole="checkbox"
        accessibilityLabel={event.done ? 'Mark as not done' : 'Mark as done'}
        accessibilityState={{ checked: !!event.done }}
        style={styles.checkHit}>
        <View style={[styles.check, event.done && { backgroundColor: colors.success, borderColor: colors.success }]}>
          {event.done ? <Icon name="check" size={12} color={colors.onAccent} /> : null}
        </View>
      </PressableScale>
    </View>
  );
}

function EventForm({
  draft,
  today,
  onChange,
  onSave,
  onDelete,
}: {
  draft: Draft;
  today: string;
  onChange: (draft: Draft) => void;
  onSave: (draft: Draft) => void;
  onDelete?: () => void;
}) {
  const styles = useStyles();
  const colors = useColors();
  const set = (patch: Partial<Draft>) => onChange({ ...draft, ...patch });
  const hour = draft.time ? Number(draft.time.slice(0, 2)) : null;
  const minute = draft.time ? Number(draft.time.slice(3, 5)) : 0;
  return (
    <ScrollView style={styles.form} contentContainerStyle={styles.formContent} keyboardShouldPersistTaps="handled">
      <TextField placeholder="What is it? e.g. MTH 201 exam" value={draft.title} onChangeText={(title) => set({ title })} maxLength={80} accessibilityLabel="Title" />
      <View style={styles.wrap}>
        {KINDS.map((kind) => (
          <Chip key={kind} label={KIND_LABEL[kind]} selected={draft.kind === kind} onPress={() => set({ kind })} />
        ))}
      </View>
      <View style={styles.row}>
        <IconButton icon="chevronLeft" label="Day before" onPress={() => set({ date: addDays(draft.date, -1) })} size={34} />
        <AppText variant="bodyStrong" style={[styles.flex, styles.center]}>
          {relativeDay(draft.date, today)}
          {relativeDay(draft.date, today) === shortDate(draft.date) ? '' : ` · ${shortDate(draft.date)}`}
        </AppText>
        <IconButton icon="chevronRight" label="Day after" onPress={() => set({ date: addDays(draft.date, 1) })} size={34} />
      </View>
      <AppText variant="caption" color={colors.textMuted}>
        Time
      </AppText>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        <Chip label="All day" selected={hour === null} onPress={() => set({ time: undefined })} />
        {HOURS.map((h) => (
          <Chip key={h} label={formatTime(`${pad(h)}:00`).replace(':00', '')} selected={hour === h} onPress={() => set({ time: `${pad(h)}:${pad(minute)}` })} />
        ))}
      </ScrollView>
      {hour !== null ? (
        <>
          <View style={styles.wrap}>
            {MINUTES.map((m) => (
              <Chip key={m} label={`:${pad(m)}`} selected={minute === m} onPress={() => set({ time: `${pad(hour)}:${pad(m)}` })} />
            ))}
          </View>
          <AppText variant="caption" color={colors.textMuted}>
            Remind me
          </AppText>
          <View style={styles.wrap}>
            {REMINDERS.map((r) => (
              <Chip key={r.minutes} label={r.label} selected={(draft.remind ?? 30) === r.minutes} onPress={() => set({ remind: r.minutes })} />
            ))}
          </View>
        </>
      ) : (
        <AppText variant="small">All-day items remind you at 7:30 am on the day.</AppText>
      )}
      <TextField placeholder="Note (venue, topics, what to bring)" value={draft.note ?? ''} onChangeText={(note) => set({ note })} maxLength={200} multiline accessibilityLabel="Note" />
      <PrimaryButton label={draft.id ? 'Save changes' : 'Add to calendar'} icon="check" disabled={!draft.title.trim()} onPress={() => onSave(draft)} />
      {onDelete ? <GhostButton label="Delete" icon="trash" tone="danger" onPress={onDelete} /> : null}
    </ScrollView>
  );
}

const useStyles = createStyles((c) => ({
  flex: { flex: 1 },
  center: { textAlign: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  card: { gap: Spacing.sm },
  week: { flexDirection: 'row', gap: 4 },
  weekday: { flex: 1, textAlign: 'center' },
  cell: { flex: 1, aspectRatio: 1, maxHeight: 52 },
  day: { alignItems: 'center', justifyContent: 'center', gap: 2, borderRadius: Radius.sm, borderWidth: 1, borderColor: 'transparent' },
  today: { borderColor: c.accentFill },
  selected: { backgroundColor: c.accentFill, borderColor: c.accentFill },
  dots: { flexDirection: 'row', gap: 2, height: 5 },
  dot: { width: 5, height: 5, borderRadius: 3 },
  todayLink: { alignSelf: 'center', paddingTop: Spacing.xs },
  event: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: Radius.lg,
    overflow: 'hidden',
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.border,
    boxShadow: c.shadowCard,
  },
  eventMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: Spacing.md, padding: Spacing.md },
  checkHit: { paddingVertical: Spacing.md, paddingRight: Spacing.lg, paddingLeft: Spacing.xs },
  eventDone: { opacity: 0.6 },
  strike: { textDecorationLine: 'line-through' },
  bar: { width: 4, alignSelf: 'stretch', borderRadius: 2 },
  check: { width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: c.borderStrong, alignItems: 'center', justifyContent: 'center' },
  classRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, paddingHorizontal: Spacing.sm },
  form: { flexGrow: 0 },
  formContent: { gap: Spacing.md, paddingBottom: Spacing.sm },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  chips: { gap: Spacing.sm },
}));
