import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';

import { Icon } from '@/components/icon';
import { expandLayout, Reveal, revealEntering } from '@/components/motion';
import { PressableScale } from '@/components/pressable-scale';
import { Screen, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { Badge, Card, Chip, EmptyState, PrimaryButton, IconButton, TextField } from '@/components/ui';
import { Motion, Radius, Spacing } from '@/constants/theme';
import { useNow } from '@/hooks/use-now';
import { makeId, useStore } from '@/store/app-store';
import type { ClassEntry, ClassKind } from '@/store/types';
import { createStyles, SchemeProvider, useColors, useMotion } from '@/theme';
import { confirmAction } from '@/utils/confirm';
import { haptic } from '@/utils/haptics';
import { DAY_NAMES, DAYS, formatTime, minutesOf, sortClasses, todayIndex } from '@/utils/time';

const KINDS: { kind: ClassKind; label: string }[] = [
  { kind: 'lecture', label: 'Lecture' },
  { kind: 'lab', label: 'Practical' },
  { kind: 'tutorial', label: 'Tutorial' },
  { kind: 'study', label: 'Study' },
];

const KIND_LABEL: Record<ClassKind, string> = { lecture: 'Lecture', lab: 'Practical', tutorial: 'Tutorial', study: 'Study' };

const START_HOURS = [7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18];

const pad = (n: number) => String(n).padStart(2, '0');

export default function TimetableScreen() {
  const styles = useStyles();
  const level = useMotion();
  const now = useNow();
  const { data, dispatch } = useStore();
  const today = todayIndex(now);
  const [day, setDay] = useState(today > 5 ? 0 : today);
  const [adding, setAdding] = useState(false);

  const classes = sortClasses(data.timetable.filter((c) => c.day === day));
  const minute = now.getHours() * 60 + now.getMinutes();
  const isToday = day === today;
  const current = isToday ? classes.find((c) => minutesOf(c.start) <= minute && minutesOf(c.end) > minute) : undefined;
  const next = isToday ? classes.find((c) => minutesOf(c.start) > minute) : undefined;

  return (
    <Screen
      header={
        <StackHeader
          title="Timetable"
          right={<IconButton icon={adding ? 'close' : 'plus'} label={adding ? 'Close form' : 'Add a class'} size={38} onPress={() => setAdding(!adding)} />}
        />
      }>
      <Reveal>
        <View style={styles.days}>
          {DAYS.map((name, i) => (
            <DayPill
              key={name}
              label={name}
              count={data.timetable.filter((c) => c.day === i).length}
              selected={day === i}
              today={today === i}
              onPress={() => setDay(i)}
            />
          ))}
        </View>
      </Reveal>

      <Reveal index={1}>
        <AppText variant="heading">
          {isToday ? `Today, ${DAY_NAMES[day]}` : DAY_NAMES[day]}
          <AppText variant="small">
            {'  '}
            {classes.length} {classes.length === 1 ? 'class' : 'classes'}
          </AppText>
        </AppText>
      </Reveal>

      {adding ? (
        <Animated.View entering={revealEntering(level)} layout={expandLayout(level)}>
          <AddClassForm
            day={day}
            existing={classes}
            onAdd={(entry) => {
              dispatch({ type: 'addClass', entry });
              haptic.success();
              setAdding(false);
            }}
          />
        </Animated.View>
      ) : null}

      {classes.length ? (
        classes.map((entry, i) => (
          <Animated.View key={entry.id} entering={revealEntering(level, 2 + i)} layout={expandLayout(level)}>
            <ClassCard
              entry={entry}
              state={entry === current ? 'now' : entry === next ? 'next' : 'none'}
              onDelete={() =>
                confirmAction(`Remove ${entry.code}?`, `It will be taken off ${DAY_NAMES[entry.day]}.`, 'Remove').then((ok) => {
                  if (ok) dispatch({ type: 'removeClass', id: entry.id });
                })
              }
            />
          </Animated.View>
        ))
      ) : !adding ? (
        <Animated.View entering={revealEntering(level, 2)} layout={expandLayout(level)}>
          <EmptyState
            icon="calendar"
            title={`Nothing on ${DAY_NAMES[day]}`}
            body="Add your lectures, practicals and study time. Home shows your next class."
            action="Add a class"
            onAction={() => setAdding(true)}
          />
        </Animated.View>
      ) : null}
    </Screen>
  );
}

function DayPill({
  label,
  count,
  selected,
  today,
  onPress,
}: {
  label: string;
  count: number;
  selected: boolean;
  today: boolean;
  onPress: () => void;
}) {
  const styles = useStyles();
  const colors = useColors();
  return (
    <PressableScale
      scaleTo={0.94}
      onPress={() => {
        haptic.select();
        onPress();
      }}
      accessibilityLabel={`${label}, ${count} classes${today ? ', today' : ''}`}
      accessibilityState={{ selected }}
      style={[styles.day, selected && styles.daySelected]}>
      <AppText variant="smallStrong" color={selected ? colors.onAccent : colors.text}>
        {label}
      </AppText>
      <AppText variant="small" color={selected ? colors.onAccent : colors.textMuted} style={styles.dayCount}>
        {count || '–'}
      </AppText>
      {today ? <View style={[styles.todayDot, selected && styles.todayDotSelected]} /> : null}
    </PressableScale>
  );
}

/**
 * One class. The class happening now is filled with the accent, like the highlighted lesson of a
 * dashboard schedule; the next one has an accent outline.
 */
function ClassCard({ entry, state, onDelete }: { entry: ClassEntry; state: 'now' | 'next' | 'none'; onDelete: () => void }) {
  const card = (
    <ClassCardBody entry={entry} state={state} onDelete={onDelete} />
  );
  // The accent "now" card keeps dark text in both modes, so it uses the dark palette's onAccent text.
  return state === 'now' ? <SchemeProvider scheme="dark">{card}</SchemeProvider> : card;
}

function ClassCardBody({ entry, state, onDelete }: { entry: ClassEntry; state: 'now' | 'next' | 'none'; onDelete: () => void }) {
  const styles = useStyles();
  const colors = useColors();
  const now = state === 'now';
  const text = now ? colors.onAccent : undefined;
  return (
    <View style={[styles.classCard, now && styles.classNow, state === 'next' && styles.classNext]}>
      <View style={styles.times}>
        <AppText variant="smallStrong" color={text}>
          {formatTime(entry.start)}
        </AppText>
        <View style={[styles.timeLine, now && styles.timeLineNow]} />
        <AppText variant="small" color={now ? colors.onAccent : undefined}>
          {formatTime(entry.end)}
        </AppText>
      </View>
      <View style={styles.classBody}>
        <View style={styles.classHead}>
          <AppText variant="bodyStrong" color={text} numberOfLines={1} style={styles.flex}>
            {entry.code}
            {entry.title ? ` · ${entry.title}` : ''}
          </AppText>
          {now ? (
            <View style={styles.nowBadge}>
              <AppText variant="caption" color={colors.onAccent} style={styles.nowText}>
                Now
              </AppText>
            </View>
          ) : state === 'next' ? (
            <Badge label="Next" />
          ) : null}
        </View>
        {entry.venue ? (
          <View style={styles.meta}>
            <Icon name="location" size={13} color={now ? colors.onAccent : colors.textMuted} />
            <AppText variant="small" color={now ? colors.onAccent : undefined} numberOfLines={1}>
              {entry.venue}
            </AppText>
          </View>
        ) : null}
        {entry.lecturer ? (
          <View style={styles.meta}>
            <Icon name="person" size={13} color={now ? colors.onAccent : colors.textMuted} />
            <AppText variant="small" color={now ? colors.onAccent : undefined} numberOfLines={1}>
              {entry.lecturer}
            </AppText>
          </View>
        ) : null}
        <View style={styles.classFoot}>
          <AppText variant="caption" color={now ? colors.onAccent : colors.textMuted}>
            {KIND_LABEL[entry.kind]}
          </AppText>
          <PressableScale hitSlop={10} onPress={onDelete} accessibilityLabel={`Remove ${entry.code}`}>
            <Icon name="trash" size={16} color={now ? colors.onAccent : colors.textMuted} />
          </PressableScale>
        </View>
      </View>
    </View>
  );
}

function AddClassForm({ day, existing, onAdd }: { day: number; existing: ClassEntry[]; onAdd: (entry: ClassEntry) => void }) {
  const styles = useStyles();
  const colors = useColors();
  const [code, setCode] = useState('');
  const [title, setTitle] = useState('');
  const [venue, setVenue] = useState('');
  const [lecturer, setLecturer] = useState('');
  const [start, setStart] = useState(8);
  const [hours, setHours] = useState(2);
  const [kind, setKind] = useState<ClassKind>('lecture');

  const startTime = `${pad(start)}:00`;
  const endTime = `${pad(Math.min(start + hours, 23))}:00`;
  const clash = existing.find((c) => minutesOf(c.start) < minutesOf(endTime) && minutesOf(c.end) > minutesOf(startTime));

  return (
    <Card>
      <AppText variant="caption">New class · {DAY_NAMES[day]}</AppText>
      <View style={styles.formRow}>
        <TextField
          placeholder="Code, e.g. CHM 101"
          value={code}
          onChangeText={setCode}
          autoCapitalize="characters"
          autoCorrect={false}
          maxLength={12}
          style={styles.flex}
          accessibilityLabel="Course code"
        />
      </View>
      <TextField placeholder="Title (optional)" value={title} onChangeText={setTitle} maxLength={60} accessibilityLabel="Course title" />
      <View style={styles.formRow}>
        <TextField icon="location" placeholder="Venue" value={venue} onChangeText={setVenue} maxLength={40} style={styles.flex} accessibilityLabel="Venue" />
        <TextField icon="person" placeholder="Lecturer" value={lecturer} onChangeText={setLecturer} maxLength={40} style={styles.flex} accessibilityLabel="Lecturer" />
      </View>

      <AppText variant="smallStrong">Starts</AppText>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
        {START_HOURS.map((h) => (
          <Chip key={h} label={formatTime(`${pad(h)}:00`)} selected={start === h} onPress={() => setStart(h)} />
        ))}
      </ScrollView>
      <AppText variant="smallStrong">Length</AppText>
      <View style={styles.chipRow}>
        {[1, 2, 3, 4].map((h) => (
          <Chip key={h} label={`${h} hr${h > 1 ? 's' : ''}`} selected={hours === h} onPress={() => setHours(h)} />
        ))}
      </View>
      <AppText variant="smallStrong">Type</AppText>
      <View style={styles.chipRow}>
        {KINDS.map((k) => (
          <Chip key={k.kind} label={k.label} selected={kind === k.kind} onPress={() => setKind(k.kind)} />
        ))}
      </View>

      {clash ? (
        <Animated.View entering={FadeIn.duration(Motion.base)} style={styles.clash}>
          <Icon name="info" size={15} color={colors.danger} />
          <AppText variant="small" style={styles.flex}>
            Clashes with {clash.code} ({formatTime(clash.start)}–{formatTime(clash.end)}).
          </AppText>
        </Animated.View>
      ) : null}

      <PrimaryButton
        label={`Add ${formatTime(startTime)}–${formatTime(endTime)}`}
        icon="plus"
        disabled={!code.trim()}
        onPress={() =>
          onAdd({
            id: makeId(),
            day,
            start: startTime,
            end: endTime,
            code: code.trim().toUpperCase(),
            title: title.trim(),
            venue: venue.trim(),
            lecturer: lecturer.trim(),
            kind,
          })
        }
      />
    </Card>
  );
}

const useStyles = createStyles((c) => ({
  flex: { flex: 1 },
  days: { flexDirection: 'row', gap: 6, paddingVertical: 2 },
  day: {
    flex: 1,
    minWidth: 0,
    paddingVertical: Spacing.sm,
    alignItems: 'center',
    gap: 2,
    borderRadius: Radius.md,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.border,
    boxShadow: c.shadowCard,
  },
  daySelected: { backgroundColor: c.accentFill, borderColor: c.accentFill },
  dayCount: { fontSize: 12 },
  todayDot: { width: 5, height: 5, borderRadius: 3, backgroundColor: c.accentFill, marginTop: 2 },
  todayDotSelected: { backgroundColor: c.onAccent },
  classCard: {
    flexDirection: 'row',
    gap: Spacing.md,
    padding: Spacing.md,
    borderRadius: Radius.lg,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.border,
    boxShadow: c.shadowCard,
  },
  classNow: { backgroundColor: c.accentFill, borderColor: c.accentFill },
  classNext: { borderColor: c.accentFill },
  times: { width: 58, alignItems: 'center', gap: 4 },
  timeLine: { flex: 1, width: 2, minHeight: 12, borderRadius: 1, backgroundColor: c.borderStrong },
  timeLineNow: { backgroundColor: 'rgba(26,20,5,0.35)' },
  classBody: { flex: 1, gap: 4 },
  classHead: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  classFoot: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 4 },
  nowBadge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: Radius.pill, backgroundColor: 'rgba(26,20,5,0.14)' },
  nowText: { fontSize: 10, letterSpacing: 0.8 },
  formRow: { flexDirection: 'row', gap: Spacing.sm },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  clash: {
    flexDirection: 'row',
    gap: Spacing.sm,
    alignItems: 'center',
    padding: Spacing.sm,
    borderRadius: Radius.sm,
    backgroundColor: c.dangerSoft,
  },
}));
