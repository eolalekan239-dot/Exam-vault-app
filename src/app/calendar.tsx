import { useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '@/components/icon';
import { Reveal } from '@/components/motion';
import { Screen, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { EmptyState, SectionHeader, TextField } from '@/components/ui';
import { useNotificationPermission } from '@/hooks/use-notification-permission';
import { useNow } from '@/hooks/use-now';
import { rescheduleStudyReminders } from '@/services/notifications';
import { makeId, useStore } from '@/store/app-store';
import type { CalendarEvent, CalendarKind, ClassEntry } from '@/store/types';
import { createStyles } from '@/theme';
import { categoryColor, color, radius, size, space, type as t } from '@/theme/tokens';
import { StatusPill, type Tone } from '@/ui/badges';
import { BottomSheet } from '@/ui/bottom-sheet';
import { Button, Fab, IconButton } from '@/ui/button';
import { CalendarMonthGrid, type DayMark } from '@/ui/calendar';
import { Card } from '@/ui/card';
import { Chip } from '@/ui/chip';
import { MetaRow } from '@/ui/meta-row';
import { PressableScale } from '@/ui/pressable-scale';
import { SegmentedPills } from '@/ui/segmented-pills';
import { addDays, eventsOn, KIND_LABEL, MONTHS, parseYmd, relativeDay, shortDate, upcoming, weekdayOf, ymd } from '@/utils/calendar';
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

/** Four colour groups on the grid: lectures, study, exams and tests, and tasks. */
type Group = 'lecture' | 'study' | 'exam' | 'task';
const GROUP_OF: Record<CalendarKind, Group> = { class: 'lecture', reading: 'study', exam: 'exam', test: 'exam', assignment: 'task', other: 'task' };
const GROUP_TONE: Record<Group, Tone> = { lecture: 'primary', study: 'accent', exam: 'danger', task: 'warning' };
const LEGEND: { group: Group; label: string }[] = [
  { group: 'lecture', label: 'Lecture' },
  { group: 'study', label: 'Study' },
  { group: 'exam', label: 'Exam' },
  { group: 'task', label: 'Task' },
];
const kindColor = (kind: CalendarKind) => categoryColor[GROUP_OF[kind]];
const reminderLabel = (minutes = 30) => REMINDERS.find((r) => r.minutes === minutes)?.label ?? `${minutes} min before`;

type Draft = Omit<CalendarEvent, 'id'> & { id?: string };
/** The sheet shows one item's details, or the form to add or change one. */
type Sheet = { mode: 'detail'; id: string } | { mode: 'edit'; draft: Draft } | null;

/** The student's calendar: exams, tests, assignments and reading plans, with reminders. */
export default function CalendarScreen() {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const { data, dispatch } = useStore();
  const now = useNow();
  const today = ymd(now);
  const params = useLocalSearchParams<{ date?: string }>();
  const [selected, setSelected] = useState(() => (params.date && parseYmd(params.date) ? params.date : ymd(new Date())));
  const [month, setMonth] = useState(() => {
    const d = parseYmd(selected) ?? new Date();
    return { year: d.getFullYear(), month: d.getMonth() };
  });
  const [sheet, setSheet] = useState<Sheet>(null);
  const permission = useNotificationPermission();

  const dayEvents = eventsOn(data.calendar, selected);
  const classes = classesOn(data.timetable, selected);
  const next = upcoming(data.calendar, today, 8);
  const reminding = data.notifications.study && data.notifications.calendarReminders;
  const marks = monthMarks(data.calendar, data.timetable, month.year, month.month);
  const shown = sheet?.mode === 'detail' ? data.calendar.find((e) => e.id === sheet.id) : undefined;

  const shiftMonth = (delta: number) => {
    const d = new Date(month.year, month.month + delta, 1);
    setMonth({ year: d.getFullYear(), month: d.getMonth() });
  };
  const pick = (day: string) => {
    setSelected(day);
    const d = parseYmd(day);
    if (d && (d.getMonth() !== month.month || d.getFullYear() !== month.year)) setMonth({ year: d.getFullYear(), month: d.getMonth() });
  };
  const add = (date = selected) => setSheet({ mode: 'edit', draft: { title: '', date, kind: 'exam', remind: 30 } });

  const save = (event: Draft) => {
    dispatch({ type: 'saveEvent', event: { ...event, id: event.id ?? makeId(), title: event.title.trim() } });
    haptic.success();
    setSheet(null);
    pick(event.date);
  };
  const remove = async (event: CalendarEvent) => {
    if (!(await confirmAction(`Delete "${event.title}"?`, 'It will be removed from your calendar.'))) return;
    dispatch({ type: 'deleteEvent', id: event.id });
    setSheet(null);
  };
  const setDone = (event: CalendarEvent, done: boolean) => {
    if (!!event.done === done) return;
    haptic.select();
    dispatch({ type: 'saveEvent', event: { ...event, done } });
  };

  const dayTitle = relativeDay(selected, today);
  return (
    <>
      <Screen
        header={<StackHeader title="Calendar" subtitle={next.length ? `${next.length} coming up` : 'Nothing coming up'} />}
        contentStyle={{ paddingBottom: insets.bottom + size.fab + space.xxl * 2 }}>
        {reminding && next.length && permission.askable ? (
          <Reveal>
            <Card variant="raised" style={styles.card}>
              <View style={styles.row}>
                <Icon name="bell" size={18} color={color.accent} />
                <AppText variant="headline" style={styles.flex}>
                  Turn on reminders
                </AppText>
              </View>
              <AppText variant="small" color={color.textMuted}>
                Allow notifications and SchoolVault reminds you before each exam, test and deadline, even offline.
              </AppText>
              <Button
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
              <AppText variant="title" style={styles.flex} accessibilityRole="header">
                {MONTHS[month.month]} <AppText variant="title" color={color.textMuted} tabular>{month.year}</AppText>
              </AppText>
              {selected !== today ? (
                <Chip label="Today" onPress={() => pick(today)} />
              ) : null}
              <IconButton icon="chevronLeft" label="Previous month" onPress={() => shiftMonth(-1)} variant="ghost" />
              <IconButton icon="chevronRight" label="Next month" onPress={() => shiftMonth(1)} variant="ghost" />
            </View>
            <CalendarMonthGrid year={month.year} month={month.month} selected={selected} today={today} marks={marks} onSelect={pick} weekStartsOn={1} />
            <View style={styles.legend} aria-hidden>
              {LEGEND.map((item) => (
                <View key={item.group} style={styles.legendItem}>
                  <View style={[styles.legendDot, { backgroundColor: categoryColor[item.group] }]} />
                  <AppText variant="caption" color={color.textMuted}>
                    {item.label}
                  </AppText>
                </View>
              ))}
            </View>
          </Card>
        </Reveal>

        <Reveal index={1}>
          <SectionHeader title={dayTitle === shortDate(selected) ? dayTitle : `${dayTitle} · ${shortDate(selected)}`} action="Add" onAction={() => add()} />
        </Reveal>
        {dayEvents.length || classes.length ? (
          <View style={styles.list}>
            {dayEvents.map((event) => (
              <EventRow key={event.id} event={event} today={today} onPress={() => setSheet({ mode: 'detail', id: event.id })} onToggle={() => setDone(event, !event.done)} />
            ))}
            {classes.map((entry) => (
              <View key={entry.id} style={styles.event} accessible accessibilityLabel={`Class: ${entry.code} ${entry.title}, ${formatTime(entry.start)} to ${formatTime(entry.end)}`}>
                <View style={styles.eventMain}>
                  <View style={[styles.bar, { backgroundColor: categoryColor.lecture }]} />
                  <View style={styles.eventText}>
                    <AppText variant="bodyStrong" numberOfLines={1}>
                      {entry.code} {entry.title}
                    </AppText>
                    <AppText variant="small" color={color.textMuted} tabular numberOfLines={1}>
                      {formatTime(entry.start)}–{formatTime(entry.end)}
                      {entry.venue ? ` · ${entry.venue}` : ''}
                    </AppText>
                  </View>
                </View>
                <StatusPill label="Lecture" tone="primary" style={styles.eventPill} />
              </View>
            ))}
          </View>
        ) : (
          <AppText variant="small" color={color.textMuted}>
            Nothing on this day. Tap + to plan an exam, test, assignment or reading session.
          </AppText>
        )}

        <Reveal index={2}>
          <SectionHeader title="Coming up" />
        </Reveal>
        {next.length ? (
          <View style={styles.list}>
            {next.map((event) => (
              <EventRow key={event.id} event={event} today={today} showDate onPress={() => setSheet({ mode: 'detail', id: event.id })} onToggle={() => setDone(event, !event.done)} />
            ))}
          </View>
        ) : (
          <EmptyState icon="calendar" title="Nothing planned yet" body="Add your exam dates, tests and deadlines. SchoolVault reminds you before each one." action="Add to calendar" onAction={() => add()} />
        )}
      </Screen>

      <Fab accessibilityLabel="Add to calendar" onPress={() => add()} style={[styles.fab, { bottom: insets.bottom + space.lg }]} />

      <BottomSheet
        visible={!!sheet && (sheet.mode === 'edit' || !!shown)}
        onClose={() => setSheet(null)}
        title={sheet?.mode === 'edit' ? (sheet.draft.id ? 'Edit' : 'Add to calendar') : undefined}
        headerRight={
          sheet?.mode === 'edit' ? (
            <Button label="Save" compact disabled={!sheet.draft.title.trim()} onPress={() => save(sheet.draft)} />
          ) : shown ? (
            <View style={styles.headerActions}>
              <IconButton icon="edit" label="Edit" variant="ghost" onPress={() => setSheet({ mode: 'edit', draft: shown })} />
              <IconButton icon="trash" label="Delete" variant="ghost" color={color.danger} onPress={() => remove(shown)} />
            </View>
          ) : null
        }>
        {sheet?.mode === 'edit' ? (
          <EventForm
            draft={sheet.draft}
            today={today}
            onChange={(draft) => setSheet({ mode: 'edit', draft })}
            onDelete={sheet.draft.id ? () => remove(sheet.draft as CalendarEvent) : undefined}
          />
        ) : shown ? (
          <EventDetail event={shown} today={today} onDone={(done) => setDone(shown, done)} />
        ) : null}
      </BottomSheet>
    </>
  );
}

/** The timetable's classes on a day, earliest first. */
function classesOn(timetable: ClassEntry[], day: string) {
  const weekday = weekdayOf(day);
  return timetable.filter((c) => c.day === weekday).sort((a, b) => a.start.localeCompare(b.start));
}

/** Coloured bars for each day the grid shows: calendar items first, then the day's classes. */
function monthMarks(events: CalendarEvent[], timetable: ClassEntry[], year: number, month: number) {
  const marks: Record<string, DayMark[]> = {};
  // The grid shows whole weeks, so it reaches up to six days into the months either side.
  const from = ymd(new Date(year, month, -6));
  const to = ymd(new Date(year, month + 1, 6));
  for (const e of events) {
    if (e.date < from || e.date > to) continue;
    (marks[e.date] ??= []).push({ color: kindColor(e.kind), label: `${KIND_LABEL[e.kind]}: ${e.title}` });
  }
  if (timetable.length) {
    for (let day = from; day <= to; day = addDays(day, 1)) {
      for (const c of classesOn(timetable, day)) (marks[day] ??= []).push({ color: categoryColor.lecture, label: `Class: ${c.code}` });
    }
  }
  return marks;
}

function EventRow({ event, today, showDate, onPress, onToggle }: { event: CalendarEvent; today: string; showDate?: boolean; onPress: () => void; onToggle: () => void }) {
  const styles = useStyles();
  return (
    // The row and its done button sit side by side: a button can't hold another button on the web.
    <View style={[styles.event, event.done && styles.eventDone]}>
      <PressableScale highlight onPress={onPress} accessibilityLabel={`${KIND_LABEL[event.kind]}: ${event.title}. Details`} style={styles.eventMain}>
        <View style={[styles.bar, { backgroundColor: kindColor(event.kind) }]} />
        <View style={styles.eventText}>
          <AppText variant="bodyStrong" numberOfLines={2} style={event.done ? styles.strike : undefined}>
            {event.title}
          </AppText>
          <AppText variant="small" color={color.textMuted} tabular numberOfLines={2}>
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
        <View style={[styles.check, event.done && styles.checked]}>{event.done ? <Icon name="check" size={13} color={color.white} /> : null}</View>
      </PressableScale>
    </View>
  );
}

/** One item: its colour, title and time, its reminder and note, and whether it's done. */
function EventDetail({ event, today, onDone }: { event: CalendarEvent; today: string; onDone: (done: boolean) => void }) {
  const styles = useStyles();
  const group = GROUP_OF[event.kind];
  const when = relativeDay(event.date, today);
  return (
    <View style={styles.detail}>
      <View style={styles.detailHead}>
        <View style={[styles.swatch, { backgroundColor: kindColor(event.kind) }]} />
        <View style={styles.flex}>
          <AppText variant="title">{event.title}</AppText>
          <AppText variant="small" color={color.textMuted} tabular>
            {when === shortDate(event.date) ? when : `${when} · ${shortDate(event.date)}`} · {event.time ? formatTime(event.time) : 'All day'}
          </AppText>
        </View>
      </View>
      <StatusPill label={KIND_LABEL[event.kind]} tone={GROUP_TONE[group]} style={styles.kindPill} />
      <View>
        <MetaRow
          icon="bell"
          title={event.time ? `Reminder ${reminderLabel(event.remind).toLowerCase()}` : 'Reminder at 7:30 am on the day'}
          subtitle="Works offline, once notifications are allowed"
        />
        {event.note ? <MetaRow icon="note" title={event.note} /> : null}
      </View>
      <View style={styles.status}>
        <AppText variant="label" color={color.textMuted}>
          Status
        </AppText>
        <SegmentedPills
          options={[
            { value: 'todo', label: 'To do' },
            { value: 'done', label: 'Done', icon: 'check' },
          ]}
          value={event.done ? 'done' : 'todo'}
          onChange={(value) => onDone(value === 'done')}
          stretch
          accessibilityLabel="Status"
        />
      </View>
    </View>
  );
}

function EventForm({ draft, today, onChange, onDelete }: { draft: Draft; today: string; onChange: (draft: Draft) => void; onDelete?: () => void }) {
  const styles = useStyles();
  const set = (patch: Partial<Draft>) => onChange({ ...draft, ...patch });
  const hour = draft.time ? Number(draft.time.slice(0, 2)) : null;
  const minute = draft.time ? Number(draft.time.slice(3, 5)) : 0;
  const when = relativeDay(draft.date, today);
  return (
    <ScrollView style={styles.form} contentContainerStyle={styles.formContent} keyboardShouldPersistTaps="handled">
      <TextField placeholder="What is it? e.g. MTH 201 exam" value={draft.title} onChangeText={(title) => set({ title })} maxLength={80} accessibilityLabel="Title" />
      <SegmentedPills options={KINDS.map((kind) => ({ value: kind, label: KIND_LABEL[kind] }))} value={draft.kind} onChange={(kind) => set({ kind })} accessibilityLabel="Type" />

      <View>
        <MetaRow
          icon="calendar"
          title={when === shortDate(draft.date) ? when : `${when} · ${shortDate(draft.date)}`}
          trailing={
            <View style={styles.headerActions}>
              <IconButton icon="chevronLeft" label="Day before" variant="ghost" onPress={() => set({ date: addDays(draft.date, -1) })} />
              <IconButton icon="chevronRight" label="Day after" variant="ghost" onPress={() => set({ date: addDays(draft.date, 1) })} />
            </View>
          }
        />
        <MetaRow icon="clock" title={draft.time ? formatTime(draft.time) : 'All day'}>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips} style={styles.chipRow}>
            <Chip label="All day" selected={hour === null} onPress={() => set({ time: undefined })} />
            {HOURS.map((h) => (
              <Chip key={h} label={formatTime(`${pad(h)}:00`).replace(':00', '')} selected={hour === h} onPress={() => set({ time: `${pad(h)}:${pad(minute)}` })} />
            ))}
          </ScrollView>
          {hour !== null ? (
            <View style={styles.wrap}>
              {MINUTES.map((m) => (
                <Chip key={m} label={`:${pad(m)}`} selected={minute === m} onPress={() => set({ time: `${pad(hour)}:${pad(m)}` })} />
              ))}
            </View>
          ) : null}
        </MetaRow>
        <MetaRow icon="bell" title={hour !== null ? reminderLabel(draft.remind) : 'At 7:30 am on the day'}>
          {hour !== null ? (
            <View style={styles.wrap}>
              {REMINDERS.map((r) => (
                <Chip key={r.minutes} label={r.label} selected={(draft.remind ?? 30) === r.minutes} onPress={() => set({ remind: r.minutes })} />
              ))}
            </View>
          ) : null}
        </MetaRow>
      </View>

      <TextField placeholder="Note (venue, topics, what to bring)" value={draft.note ?? ''} onChangeText={(note) => set({ note })} maxLength={200} multiline accessibilityLabel="Note" />
      {onDelete ? <Button label="Delete" icon="trash" variant="danger" onPress={onDelete} /> : null}
    </ScrollView>
  );
}

const SWATCH = 18;

const useStyles = createStyles(() => ({
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  card: { gap: space.md },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: space.lg, paddingTop: space.xs },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: space.xs + space.xxs },
  legendDot: { width: 10, height: 10, borderRadius: 3 },
  list: { gap: space.sm },
  event: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 64,
    borderRadius: radius.card,
    overflow: 'hidden',
    backgroundColor: color.card,
    borderWidth: 1,
    borderColor: color.border,
  },
  eventMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.md },
  eventText: { flex: 1, gap: space.xxs },
  eventPill: { marginRight: space.md },
  checkHit: { minWidth: size.touch, minHeight: size.touch, alignItems: 'center', justifyContent: 'center', marginRight: space.sm },
  eventDone: { opacity: 0.6 },
  strike: { textDecorationLine: 'line-through' },
  bar: { width: 4, alignSelf: 'stretch', borderRadius: 2, marginLeft: 0 },
  check: { width: 26, height: 26, borderRadius: 13, borderWidth: 2, borderColor: color.borderStrong, alignItems: 'center', justifyContent: 'center' },
  checked: { backgroundColor: color.successSolid, borderColor: color.successSolid },
  headerActions: { flexDirection: 'row', alignItems: 'center' },
  detail: { gap: space.lg, paddingBottom: space.sm },
  detailHead: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  swatch: { width: SWATCH, height: SWATCH, borderRadius: SWATCH / 4, marginTop: (t.title.lineHeight - SWATCH) / 2 },
  kindPill: { alignSelf: 'flex-start' },
  status: { gap: space.sm },
  form: { flexGrow: 0 },
  formContent: { gap: space.md, paddingBottom: space.sm },
  chipRow: { flexGrow: 0, marginTop: space.xs },
  chips: { gap: space.sm },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, marginTop: space.sm },
  fab: { position: 'absolute', right: space.gutter },
}));
