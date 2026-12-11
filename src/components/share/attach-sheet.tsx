/**
 * The "+" in a chat: share something from the app into this chat — a place on campus, the weekly
 * timetable, the week's tasks, a reading plan or a PDF from the phone. Picking one opens the share
 * sheet with this chat already ticked, where a message, more chats or the feed can be added.
 */
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import { Icon, type IconName } from '@/components/icon';
import { useShareSheet, type ChatTarget, type ShareInput } from '@/components/share/share-sheet';
import { AppText } from '@/components/text';
import { TextField } from '@/components/ui';
import { useActiveSchool } from '@/hooks/use-active-school';
import { useNow } from '@/hooks/use-now';
import { ensureCampusData, useCampusData } from '@/services/campusData';
import { SHARE_LOOK } from '@/services/share/actions';
import { pickPdf } from '@/services/share/api';
import { placeDraft, tasksDraft, timetableDraft } from '@/services/share/drafts';
import { useStore } from '@/store/app-store';
import { accents, color, radius, space, type AccentName } from '@/theme/tokens';
import type { EmblemName } from '@/ui/emblems';
import { BottomSheet } from '@/ui/bottom-sheet';
import { IconTile } from '@/ui/icon-tile';
import { PressableScale } from '@/ui/pressable-scale';
import { addDays, ymd } from '@/utils/calendar';
import { categoryInfo } from '@/utils/campus';
import { allDestinations, searchDestinations, type Destination } from '@/utils/campus-places';
import { haptic } from '@/utils/haptics';

/** How far ahead "this week's tasks" and the reading plan look. */
const WEEK_DAYS = 7;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function AttachSheet({ visible, onClose, to }: { visible: boolean; onClose: () => void; to: ChatTarget }) {
  const { data } = useStore();
  const school = useActiveSchool();
  const shareSheet = useShareSheet();
  const today = ymd(useNow());
  const [step, setStep] = useState<'menu' | 'place'>('menu');
  const [problem, setProblem] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  // Each time it opens, it starts at the menu.
  const [shown, setShown] = useState(visible);
  if (visible !== shown) {
    setShown(visible);
    if (visible) {
      setStep('menu');
      setProblem(null);
    }
  }

  const last = addDays(today, WEEK_DAYS - 1);
  const week = data.calendar.filter((e) => !e.done && e.date >= today && e.date <= last);
  const tasks = week.filter((e) => e.kind !== 'reading' && e.kind !== 'class');
  const reading = week.filter((e) => e.kind === 'reading');
  const classes = data.timetable;
  const pins = school ? (data.campusPins[school.id] ?? []) : [];

  const share = (input: ShareInput) => {
    haptic.tap();
    onClose();
    // The share sheet opens once this one has slid away.
    shareSheet.open({ ...input, to });
  };

  const pdf = async () => {
    setProblem(null);
    setPicking(true);
    const picked = await pickPdf();
    setPicking(false);
    if (picked.ok) share({ pdf: picked.pdf, title: picked.title });
    else if (picked.problem) setProblem(picked.problem);
  };

  const options: Option[] = [
    {
      key: 'place',
      title: 'A place',
      detail: school ? `Your places and buildings at ${school.acronym || school.name}` : 'Pick your school in School Hub first',
      look: 'location',
      disabled: !school,
      onPress: () => setStep('place'),
    },
    {
      key: 'timetable',
      title: 'My timetable',
      detail: classes.length ? `${plural(classes.length, 'class', 'classes')} a week` : 'Your timetable is empty',
      look: 'schedule',
      disabled: !classes.length,
      onPress: () => share({ draft: timetableDraft(classes) }),
    },
    {
      key: 'tasks',
      title: "This week's tasks",
      detail: tasks.length ? `${plural(tasks.length, 'exam, test or deadline', 'exams, tests and deadlines')} in the next 7 days` : 'Nothing due in the next 7 days',
      look: 'task_list',
      disabled: !tasks.length,
      onPress: () => share({ draft: tasksDraft(tasks, 'tasks', "This week's tasks") }),
    },
    {
      key: 'reading',
      title: 'My reading plan',
      detail: reading.length ? `${plural(reading.length, 'reading session', 'reading sessions')} in the next 7 days` : 'No reading sessions planned this week',
      look: 'task_list',
      accent: 'teal',
      icon: 'book',
      disabled: !reading.length,
      onPress: () => share({ draft: tasksDraft(reading, 'study_plan') }),
    },
    {
      key: 'pdf',
      title: picking ? 'Opening your files…' : 'A PDF from this phone',
      detail: 'Up to 10 MB. Its link works for 7 days.',
      look: 'pdf',
      disabled: picking,
      onPress: () => void pdf(),
    },
  ];

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={step === 'menu' ? `Share in ${to.name}` : 'Share a place'}
      subtitle={step === 'menu' ? 'You can add a message before it sends' : school ? (school.acronym || school.name) : undefined}
      snapPoints={step === 'place' ? [0.85] : undefined}
      headerRight={
        step === 'place' ? (
          <PressableScale onPress={() => setStep('menu')} accessibilityRole="button" accessibilityLabel="Back to the share menu" style={styles.back}>
            <Icon name="back" size={18} color={color.textMuted} />
          </PressableScale>
        ) : null
      }>
      {step === 'menu' ? (
        <View style={styles.menu}>
          {options.map((option) => (
            <OptionRow key={option.key} option={option} />
          ))}
          {problem ? (
            <AppText variant="small" color={color.danger} accessibilityLiveRegion="polite">
              {problem}
            </AppText>
          ) : null}
        </View>
      ) : school ? (
        <PlacePicker
          schoolId={school.id}
          school={school}
          pins={pins}
          onPick={(place) => share({ draft: placeDraft(place, { id: school.id, name: school.name }) })}
          onOpenMap={() => {
            onClose();
            router.navigate('/campus');
          }}
        />
      ) : null}
    </BottomSheet>
  );
}

type Option = {
  key: string;
  title: string;
  detail: string;
  look: keyof typeof SHARE_LOOK;
  /** Overrides the share type's colour and emblem. */
  accent?: AccentName;
  icon?: IconName;
  disabled?: boolean;
  onPress: () => void;
};

function OptionRow({ option }: { option: Option }) {
  const look = SHARE_LOOK[option.look];
  const accent = option.accent ?? look.accent;
  const emblem: EmblemName | undefined = option.icon ? undefined : look.emblem;
  return (
    <PressableScale
      onPress={option.onPress}
      disabled={option.disabled}
      highlight
      accessibilityRole="button"
      accessibilityLabel={`${option.title}. ${option.detail}`}
      accessibilityState={{ disabled: !!option.disabled }}
      style={[styles.row, option.disabled && styles.off]}>
      <IconTile emblem={emblem} icon={option.icon} accent={accent} size={44} />
      <View style={styles.flex}>
        <AppText variant="bodyStrong" numberOfLines={1}>
          {option.title}
        </AppText>
        <AppText variant="caption" color={color.textMuted} numberOfLines={2}>
          {option.detail}
        </AppText>
      </View>
      {option.disabled ? null : <Icon name="forward" size={18} color={accents[accent].fg} />}
    </PressableScale>
  );
}

/** The school's places (the student's own first) with a search, to pick one to share. */
function PlacePicker({
  schoolId,
  school,
  pins,
  onPick,
  onOpenMap,
}: {
  schoolId: string;
  school: { id: string; name: string; acronym?: string };
  pins: Parameters<typeof allDestinations>[0];
  onPick: (place: Destination) => void;
  onOpenMap: () => void;
}) {
  const [query, setQuery] = useState('');
  const state = useCampusData(schoolId);
  const places = state.status === 'idle' ? [] : (state.data?.places ?? []);
  // The map saves its places on the phone: read them (nothing is downloaded from here).
  useEffect(() => {
    void ensureCampusData(school, null).catch(() => {});
  }, [school]);

  const all = allDestinations(pins, places);
  const typed = query.trim();
  const results = typed ? searchDestinations(typed, all, { limit: 40 }).map((r) => r.destination) : all.slice(0, 60);
  const green = accents.green;

  return (
    <View style={styles.picker}>
      <TextField value={query} onChangeText={setQuery} placeholder="Search buildings, halls, faculties" icon="search" accessibilityLabel="Search places" autoCorrect={false} />
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.places}>
        {results.map((place) => {
          const info = categoryInfo(place.category);
          return (
            <PressableScale
              key={place.id}
              onPress={() => onPick(place)}
              highlight
              accessibilityRole="button"
              accessibilityLabel={`${place.name}, ${place.saved ? 'your place' : info.one}`}
              style={styles.place}>
              <View style={[styles.dot, { backgroundColor: place.saved ? green.solid : color.cardHigh }]}>
                <Icon name={place.saved ? 'star' : 'pin'} size={14} color={place.saved ? color.bg : green.fg} />
              </View>
              <View style={styles.flex}>
                <AppText variant="bodyStrong" numberOfLines={1}>
                  {place.name}
                </AppText>
                <AppText variant="caption" color={color.textMuted} numberOfLines={1}>
                  {place.saved ? 'Your place' : place.kind}
                </AppText>
              </View>
            </PressableScale>
          );
        })}
        {!results.length ? (
          <View style={styles.empty}>
            <AppText variant="small" color={color.textMuted}>
              {typed
                ? `No place called “${typed}” on your map yet.`
                : state.status === 'loading'
                  ? 'Reading the campus map…'
                  : 'Open the campus map once to load your school’s buildings, or save your own places there.'}
            </AppText>
            <PressableScale onPress={onOpenMap} accessibilityRole="button" accessibilityLabel="Open the campus map" style={styles.mapLink}>
              <Icon name="map" size={16} color={green.fg} />
              <AppText variant="label" color={green.fg}>
                Open the campus map
              </AppText>
            </PressableScale>
          </View>
        ) : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, minWidth: 0 },
  menu: { gap: space.xs, paddingBottom: space.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.sm, paddingHorizontal: space.xs, borderRadius: radius.button },
  off: { opacity: 0.5 },
  back: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center', borderRadius: radius.pill, backgroundColor: color.card },
  picker: { flex: 1, gap: space.sm },
  places: { gap: space.xxs, paddingBottom: space.lg },
  place: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.sm, paddingHorizontal: space.xs, borderRadius: radius.button },
  dot: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  empty: { gap: space.sm, paddingVertical: space.md, alignItems: 'flex-start' },
  mapLink: { flexDirection: 'row', alignItems: 'center', gap: space.xs, minHeight: 36 },
});
