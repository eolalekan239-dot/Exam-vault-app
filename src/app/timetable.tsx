import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '@/components/icon';
import { expandLayout, Reveal, revealEntering } from '@/components/motion';
import { Screen, StackHeader } from '@/components/screen';
import { useShareSheet } from '@/components/share/share-sheet';
import { AppText } from '@/components/text';
import { EmptyState, TextField } from '@/components/ui';
import { useNow } from '@/hooks/use-now';
import { classDraft, timetableDraft } from '@/services/share/drafts';
import { makeId, useStore } from '@/store/app-store';
import type { ClassEntry, ClassKind } from '@/store/types';
import { createStyles, useMotion, useTokens } from '@/theme';
import { fadeIn } from '@/theme/motion';
import { alpha, radius, size, space, tint, type AccentName } from '@/theme/tokens';
import { StatusPill } from '@/ui/badges';
import { BottomSheet } from '@/ui/bottom-sheet';
import { Button, Fab, IconButton } from '@/ui/button';
import { DayStrip, type DayStripItem } from '@/ui/calendar';
import { Chip } from '@/ui/chip';
import { SegmentedPills } from '@/ui/segmented-pills';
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

/** Colour of each kind of class: lectures blue, practicals violet, tutorials green, study time teal. */
const KIND_ACCENT: Record<ClassKind, AccentName> = {
  lecture: 'blue',
  lab: 'violet',
  tutorial: 'green',
  study: 'teal',
};

export default function TimetableScreen() {
  const { color } = useTokens();
  const styles = useStyles();
  const level = useMotion();
  const insets = useSafeAreaInsets();
  const now = useNow();
  const { data, dispatch } = useStore();
  const today = todayIndex(now);
  const [day, setDay] = useState(today > 5 ? 0 : today);
  const [adding, setAdding] = useState(false);
  const shareSheet = useShareSheet();

  const classes = sortClasses(data.timetable.filter((c) => c.day === day));
  const minute = now.getHours() * 60 + now.getMinutes();
  const isToday = day === today;
  const current = isToday ? classes.find((c) => minutesOf(c.start) <= minute && minutesOf(c.end) > minute) : undefined;
  const next = isToday ? classes.find((c) => minutesOf(c.start) > minute) : undefined;
  const days: DayStripItem[] = DAYS.map((name, i) => {
    const count = data.timetable.filter((c) => c.day === i).length;
    return { key: String(i), label: i === today ? 'Today' : name, detail: count ? `${count} ${count === 1 ? 'class' : 'classes'}` : 'Free', dot: count > 0 };
  });

  return (
    <>
      <Screen
        header={
          <StackHeader
            title="Timetable"
            subtitle={`${data.timetable.length} ${data.timetable.length === 1 ? 'class' : 'classes'} a week`}
            right={
              data.timetable.length ? (
                <IconButton icon="share" label="Share your timetable" variant="surface" size={36} onPress={() => shareSheet.open({ draft: timetableDraft(data.timetable) })} />
              ) : null
            }
          />
        }
        contentStyle={{ paddingBottom: insets.bottom + size.fab + space.xxl * 2 }}>
        <Reveal>
          <DayStrip days={days} value={String(day)} onChange={(key) => setDay(Number(key))} />
        </Reveal>

        <Reveal index={1}>
          <AppText variant="headline" accessibilityRole="header">
            {isToday ? `Today, ${DAY_NAMES[day]}` : DAY_NAMES[day]}
            <AppText variant="small" color={color.textMuted} tabular>
              {'  '}
              {classes.length} {classes.length === 1 ? 'class' : 'classes'}
            </AppText>
          </AppText>
        </Reveal>

        {classes.length ? (
          classes.map((entry, i) => (
            <Animated.View key={entry.id} entering={revealEntering(level, 2 + i)} layout={expandLayout(level)}>
              <ClassCard
                entry={entry}
                state={entry === current ? 'now' : entry === next ? 'next' : 'none'}
                onShare={() => shareSheet.open({ draft: classDraft(entry) })}
                onDelete={() =>
                  confirmAction(`Remove ${entry.code}?`, `It will be taken off ${DAY_NAMES[entry.day]}.`, 'Remove').then((ok) => {
                    if (ok) dispatch({ type: 'removeClass', id: entry.id });
                  })
                }
              />
            </Animated.View>
          ))
        ) : (
          <Animated.View entering={revealEntering(level, 2)} layout={expandLayout(level)}>
            <EmptyState
              icon="calendar"
              title={`Nothing on ${DAY_NAMES[day]}`}
              body="Add your lectures, practicals and study time. Home shows your next class."
              action="Add a class"
              onAction={() => setAdding(true)}
            />
          </Animated.View>
        )}
      </Screen>

      <Fab accessibilityLabel="Add a class" onPress={() => setAdding(true)} style={[styles.fab, { bottom: insets.bottom + space.lg }]} />

      <BottomSheet visible={adding} onClose={() => setAdding(false)} title={`New class · ${DAY_NAMES[day]}`}>
        <AddClassForm
          day={day}
          existing={classes}
          onAdd={(entry) => {
            dispatch({ type: 'addClass', entry });
            haptic.success();
            setAdding(false);
          }}
        />
      </BottomSheet>
    </>
  );
}

/**
 * One class as a calendar block: its kind's tint with a solid 3 px edge in the same colour. The
 * class happening now is filled brand blue; the next one has an outline in its colour.
 */
function ClassCard({ entry, state, onShare, onDelete }: { entry: ClassEntry; state: 'now' | 'next' | 'none'; onShare: () => void; onDelete: () => void }) {
  const { accents, color } = useTokens();
  const styles = useStyles();
  const now = state === 'now';
  const soft = now ? alpha(color.white, 0.78) : color.textMuted;
  return (
    <View
      style={[
        styles.classCard,
        !now && { backgroundColor: tint(KIND_ACCENT[entry.kind], 0.12), borderColor: alpha(accents[KIND_ACCENT[entry.kind]].fg, 0.22) },
        now && styles.classNow,
        state === 'next' && { borderColor: accents[KIND_ACCENT[entry.kind]].fg },
      ]}>
      <View style={[styles.bar, { backgroundColor: now ? color.white : accents[KIND_ACCENT[entry.kind]].solid }]} />
      <View style={styles.times}>
        <AppText variant="label" tabular color={now ? color.white : color.text}>
          {formatTime(entry.start)}
        </AppText>
        <AppText variant="caption" tabular color={soft}>
          {formatTime(entry.end)}
        </AppText>
      </View>
      <View style={styles.classBody}>
        <View style={styles.classHead}>
          <AppText variant="bodyStrong" color={now ? color.white : color.text} numberOfLines={1} style={styles.flex}>
            {entry.code}
            {entry.title ? ` · ${entry.title}` : ''}
          </AppText>
          {now ? (
            // A white pill: the tinted kit pill would be too faint on the blue card.
            <View style={styles.nowPill}>
              <View style={styles.nowDot} />
              <AppText variant="caption" color={color.primary} style={styles.nowText}>
                Now
              </AppText>
            </View>
          ) : state === 'next' ? (
            <StatusPill label="Next" accent={KIND_ACCENT[entry.kind]} />
          ) : null}
        </View>
        {entry.venue ? (
          <View style={styles.meta}>
            <Icon name="location" size={14} color={soft} />
            <AppText variant="small" color={soft} numberOfLines={1}>
              {entry.venue}
            </AppText>
          </View>
        ) : null}
        {entry.lecturer ? (
          <View style={styles.meta}>
            <Icon name="person" size={14} color={soft} />
            <AppText variant="small" color={soft} numberOfLines={1}>
              {entry.lecturer}
            </AppText>
          </View>
        ) : null}
        <View style={styles.classFoot}>
          <AppText variant="caption" color={soft}>
            {KIND_LABEL[entry.kind]}
          </AppText>
          <View style={styles.footActions}>
            <IconButton icon="share" label={`Share ${entry.code}`} variant="ghost" size={36} color={soft} onPress={onShare} />
            <IconButton icon="trash" label={`Remove ${entry.code}`} variant="ghost" size={36} color={soft} onPress={onDelete} />
          </View>
        </View>
      </View>
    </View>
  );
}

function AddClassForm({ day, existing, onAdd }: { day: number; existing: ClassEntry[]; onAdd: (entry: ClassEntry) => void }) {
  const { color } = useTokens();
  const styles = useStyles();
  const level = useMotion();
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
    <ScrollView style={styles.form} contentContainerStyle={styles.formContent} keyboardShouldPersistTaps="handled">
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

      <AppText variant="label" color={color.textMuted}>
        Starts
      </AppText>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
        {START_HOURS.map((h) => (
          <Chip key={h} label={formatTime(`${pad(h)}:00`)} selected={start === h} onPress={() => setStart(h)} />
        ))}
      </ScrollView>
      <AppText variant="label" color={color.textMuted}>
        Length
      </AppText>
      <View style={styles.chipRow}>
        {[1, 2, 3, 4].map((h) => (
          <Chip key={h} label={`${h} hr${h > 1 ? 's' : ''}`} selected={hours === h} onPress={() => setHours(h)} />
        ))}
      </View>
      <AppText variant="label" color={color.textMuted}>
        Type
      </AppText>
      <SegmentedPills options={KINDS.map((k) => ({ value: k.kind, label: k.label }))} value={kind} onChange={setKind} accessibilityLabel="Type" />

      {clash ? (
        <Animated.View entering={fadeIn(level)} style={styles.clash}>
          <Icon name="info" size={15} color={color.danger} />
          <AppText variant="small" style={styles.flex}>
            Clashes with {clash.code} ({formatTime(clash.start)}–{formatTime(clash.end)}).
          </AppText>
        </Animated.View>
      ) : null}

      <Button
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
    </ScrollView>
  );
}

const useStyles = createStyles((c, _scheme, { color }) => ({
  flex: { flex: 1 },
  fab: { position: 'absolute', right: space.gutter },
  classCard: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: space.md,
    paddingVertical: space.md,
    paddingRight: space.sm,
    borderRadius: radius.card,
    overflow: 'hidden',
    backgroundColor: color.card,
    borderWidth: 1,
    borderColor: color.border,
  },
  classNow: { backgroundColor: color.primary, borderColor: color.primary },
  bar: { width: 3 },
  times: { width: 64, gap: space.xxs, paddingTop: space.xxs },
  classBody: { flex: 1, gap: space.xs },
  classHead: { flexDirection: 'row', alignItems: 'center', gap: space.sm, minHeight: 24 },
  nowPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    paddingHorizontal: space.sm,
    paddingVertical: space.xxs,
    borderRadius: radius.pill,
    backgroundColor: color.white,
  },
  nowDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: color.primary },
  nowText: { fontWeight: '700' },
  meta: { flexDirection: 'row', alignItems: 'center', gap: space.xs + space.xxs },
  classFoot: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  footActions: { flexDirection: 'row', alignItems: 'center' },
  form: { flexGrow: 0 },
  formContent: { gap: space.md, paddingBottom: space.sm },
  formRow: { flexDirection: 'row', gap: space.sm },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  clash: {
    flexDirection: 'row',
    gap: space.sm,
    alignItems: 'center',
    padding: space.md,
    borderRadius: radius.sm,
    backgroundColor: c.dangerSoft,
  },
}));
