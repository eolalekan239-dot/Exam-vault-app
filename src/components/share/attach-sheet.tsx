/**
 * The "+" in a chat: send a photo or video (from the gallery or the camera), a link card, or
 * share something from the app into this chat — a place on campus, the student's live location,
 * the weekly timetable, the week's tasks, a reading plan or a PDF from the phone. Picking one opens
 * the share sheet with this chat already ticked, where a message, more chats or the feed can be
 * added. Live location goes to this chat only, after the student picks how long.
 */
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Linking, Platform, ScrollView, View } from 'react-native';

import { Icon, type IconName } from '@/components/icon';
import { useShareSheet, type ChatTarget, type ShareInput } from '@/components/share/share-sheet';
import { AppText } from '@/components/text';
import { TextField } from '@/components/ui';
import { useActiveSchool } from '@/hooks/use-active-school';
import { useNow } from '@/hooks/use-now';
import { ensureCampusData, useCampusData } from '@/services/campusData';
import { SHARE_LOOK } from '@/services/share/actions';
import { pickPdf } from '@/services/share/api';
import { pickChatMedia, type MediaSource } from '@/services/share/chat-media';
import { linkDraft, placeDraft, tasksDraft, timetableDraft } from '@/services/share/drafts';
import { linkRuleMessage, linkRuleOf, textLinkRule } from '@/services/social/validate';
import { LIVE_DURATIONS, startLive, stopLive, timeLeft, useLiveSession, type LiveMinutes } from '@/services/share/live';
import { useStore } from '@/store/app-store';
import { useSocial } from '@/store/social-store';
import { createStyles, useTokens } from '@/theme';
import { radius, space, type AccentName } from '@/theme/tokens';
import type { EmblemName } from '@/ui/emblems';
import { BottomSheet } from '@/ui/bottom-sheet';
import { Button } from '@/ui/button';
import { Chip } from '@/ui/chip';
import { IconTile } from '@/ui/icon-tile';
import { PressableScale } from '@/ui/pressable-scale';
import { addDays, ymd } from '@/utils/calendar';
import { categoryInfo } from '@/utils/campus';
import { allDestinations, searchDestinations, type Destination } from '@/utils/campus-places';
import { haptic } from '@/utils/haptics';
import { parseLink } from '@/utils/portal';

/** How far ahead "this week's tasks" and the reading plan look. */
const WEEK_DAYS = 7;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function AttachSheet({ visible, onClose, to }: { visible: boolean; onClose: () => void; to: ChatTarget }) {
  const { color } = useTokens();
  const styles = useStyles();
  const { data } = useStore();
  const school = useActiveSchool();
  const shareSheet = useShareSheet();
  const now = useNow(15_000);
  const today = ymd(now);
  const live = useLiveSession();
  const sharingHere = !!live && live.chat.kind === to.kind && live.chat.id === to.id;
  const [step, setStep] = useState<'menu' | 'place' | 'live' | 'link'>('menu');
  const [problem, setProblem] = useState<{ text: string; settings?: boolean } | null>(null);
  const [picking, setPicking] = useState<MediaSource | 'pdf' | null>(null);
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
    setPicking('pdf');
    const picked = await pickPdf();
    setPicking(null);
    if (picked.ok) share({ pdf: picked.pdf, title: picked.title });
    else if (picked.problem) setProblem({ text: picked.problem });
  };

  // Runs straight from the tap: a browser opens its file picker only then.
  const media = async (from: MediaSource) => {
    if (picking) return;
    setProblem(null);
    setPicking(from);
    const picked = await pickChatMedia(from);
    setPicking(null);
    if (picked.ok) share({ media: picked.value });
    else if ('problem' in picked) setProblem({ text: picked.problem, settings: picked.settings });
  };

  // The camera needs a phone; a computer's browser picks a file instead.
  const tiles: Tile[] = [
    { key: 'photos', label: 'Photo', icon: 'image', accent: 'pink', spoken: 'Send a photo from your gallery', onPress: () => void media('photos') },
    ...(Platform.OS !== 'web' ? [{ key: 'camera', label: 'Camera', icon: 'camera', accent: 'pink', spoken: 'Take a photo and send it', onPress: () => void media('camera') } satisfies Tile] : []),
    { key: 'video', label: 'Video', icon: 'video', accent: 'coral', spoken: 'Send a video from your gallery, up to 20 MB', onPress: () => void media('video') },
    ...(Platform.OS !== 'web' ? [{ key: 'record', label: 'Record', icon: 'film', accent: 'coral', spoken: 'Record a video of up to 1 minute and send it', onPress: () => void media('record') } satisfies Tile] : []),
    { key: 'link', label: 'Link', icon: 'link', accent: 'sky', spoken: 'Send a link card', onPress: () => setStep('link') },
  ];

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
      key: 'live',
      title: sharingHere ? 'Sharing your live location here' : 'My live location',
      detail: sharingHere && live ? `${timeLeft(live.until, now.getTime())}. Stop it here or from the bar at the top.` : 'Share where you are for 15 min, 1 hour or 8 hours',
      look: 'live_location',
      onPress: () => setStep('live'),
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
      title: picking === 'pdf' ? 'Opening your files…' : 'A PDF from this phone',
      detail: 'Up to 10 MB. Its link works for 7 days.',
      look: 'pdf',
      disabled: !!picking,
      onPress: () => void pdf(),
    },
  ];

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={step === 'menu' ? `Share in ${to.name}` : step === 'live' ? 'Share your live location' : step === 'link' ? 'Send a link' : 'Share a place'}
      subtitle={
        step === 'menu'
          ? 'You can add a message before it sends'
          : step === 'live'
            ? `In ${to.name} only`
            : step === 'link'
              ? 'It shows as a card with its title'
              : school
                ? school.acronym || school.name
                : undefined
      }
      snapPoints={step === 'place' ? [0.85] : undefined}
      headerRight={
        step !== 'menu' ? (
          <PressableScale onPress={() => setStep('menu')} accessibilityRole="button" accessibilityLabel="Back to the share menu" style={styles.back}>
            <Icon name="back" size={18} color={color.textMuted} />
          </PressableScale>
        ) : null
      }>
      {step === 'menu' ? (
        <ScrollView contentContainerStyle={styles.menu} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          <View style={styles.tiles}>
            {tiles.map((tile) => (
              <TileButton key={tile.key} tile={tile} busy={picking === tile.key} disabled={!!picking} />
            ))}
          </View>
          {problem ? (
            <View style={styles.problem}>
              <AppText variant="small" color={color.danger} accessibilityLiveRegion="polite">
                {problem.text}
              </AppText>
              {problem.settings ? <Button label="Open phone settings" variant="secondary" compact onPress={() => void Linking.openSettings().catch(() => {})} /> : null}
            </View>
          ) : null}
          {options.map((option) => (
            <OptionRow key={option.key} option={option} />
          ))}
        </ScrollView>
      ) : step === 'link' ? (
        <LinkForm place={to.kind === 'friend' ? 'chat' : 'posts'} onNext={(link) => share({ draft: linkDraft(link) })} />
      ) : step === 'live' ? (
        <LiveConsent to={to} onShared={onClose} />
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

/**
 * Consent for live location: who will see it, for how long (the student picks; nothing is on by
 * default), and what happens in the background. Sharing starts only when they tap the button.
 */
function LiveConsent({ to, onShared }: { to: ChatTarget; onShared: () => void }) {
  const { accents, color } = useTokens();
  const styles = useStyles();
  const social = useSocial();
  const live = useLiveSession();
  const now = useNow(15_000).getTime();
  const [minutes, setMinutes] = useState<LiveMinutes>(15);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ text: string; settings?: boolean } | null>(null);
  const here = !!live && live.chat.kind === to.kind && live.chat.id === to.id;
  const elsewhere = live && !here ? live.chat.name : null;
  const green = accents.green;

  const start = async () => {
    if (!social.userId || busy) return;
    setBusy(true);
    setProblem(null);
    const result = await startLive({ userId: social.userId, chat: { kind: to.kind, id: to.id, name: to.name }, minutes });
    setBusy(false);
    if (result.ok) {
      haptic.success();
      onShared();
    } else {
      haptic.error();
      setProblem({ text: result.problem, settings: result.openSettings });
    }
  };

  if (here && live) {
    return (
      <View style={styles.live}>
        <View style={styles.liveNote}>
          <Icon name="location" size={18} color={green.fg} />
          <AppText variant="small" style={styles.flex}>
            You’re sharing your live location here: {timeLeft(live.until, now)}.
          </AppText>
        </View>
        <Button
          label="Stop sharing"
          icon="stop"
          variant="danger"
          onPress={() => {
            stopLive().catch(() => {});
            onShared();
          }}
        />
      </View>
    );
  }

  return (
    <View style={styles.live}>
      <AppText variant="small" color={color.textMuted}>
        {to.name} will see where you are on a map, moving as you move, until the time runs out or you stop. Nobody outside this chat can see it.
      </AppText>
      <View style={styles.durations} accessibilityRole="radiogroup" accessibilityLabel="How long to share">
        {LIVE_DURATIONS.map((option) => (
          <Chip key={option.minutes} label={option.label} accent="green" selected={minutes === option.minutes} onPress={() => setMinutes(option.minutes)} />
        ))}
      </View>
      <View style={styles.liveNote}>
        <Icon name="info" size={16} color={color.textMuted} />
        <AppText variant="caption" color={color.textMuted} style={styles.flex}>
          While SchoolVault is in the background or closed, sharing pauses and the chat sees that it’s paused. It picks up again when you come back.
        </AppText>
      </View>
      {elsewhere ? (
        <View style={styles.liveNote}>
          <Icon name="info" size={16} color={accents.amber.fg} />
          <AppText variant="caption" color={accents.amber.fg} style={styles.flex}>
            This stops sharing in {elsewhere}. You can share in one chat at a time.
          </AppText>
        </View>
      ) : null}
      {!social.online ? (
        <AppText variant="small" color={color.danger}>
          You’re offline. Live location needs a connection.
        </AppText>
      ) : null}
      {problem ? (
        <AppText variant="small" color={color.danger} accessibilityLiveRegion="polite">
          {problem.text}
        </AppText>
      ) : null}
      <Button
        label={`Share for ${LIVE_DURATIONS.find((d) => d.minutes === minutes)?.long ?? 'a while'}`}
        icon="location"
        loading={busy}
        disabled={!social.online || !social.userId || busy}
        onPress={() => void start()}
      />
      {problem?.settings ? <Button label="Open phone settings" variant="secondary" onPress={() => void Linking.openSettings().catch(() => {})} /> : null}
    </View>
  );
}

type Tile = { key: MediaSource | 'link'; label: string; icon: IconName; accent: AccentName; spoken: string; onPress: () => void };

/** One of the quick buttons along the top: an icon in its colour with a short name under it. */
function TileButton({ tile, busy, disabled }: { tile: Tile; busy: boolean; disabled: boolean }) {
  const { color } = useTokens();
  const styles = useStyles();
  return (
    <PressableScale
      onPress={tile.onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={busy ? `${tile.spoken}. Opening…` : tile.spoken}
      accessibilityState={{ disabled, busy }}
      style={[styles.tile, disabled && !busy && styles.off]}>
      <IconTile icon={tile.icon} accent={tile.accent} size={48} />
      <AppText variant="caption" color={busy ? color.textMuted : color.text} style={styles.center}>
        {busy ? 'Opening…' : tile.label}
      </AppText>
    </PressableScale>
  );
}

/**
 * A link card: its address and, if wanted, a title. A payment, checkout or shortened link is
 * refused here (and by the server), in the words for this chat.
 */
function LinkForm({ place, onNext }: { place: 'chat' | 'posts'; onNext: (link: { url: string; title?: string }) => void }) {
  const { color } = useTokens();
  const styles = useStyles();
  const [address, setAddress] = useState('');
  const [title, setTitle] = useState('');
  const [tried, setTried] = useState(false);
  const url = parseLink(address);
  const rule = url ? linkRuleOf(url) : null;
  const titleRule = textLinkRule(title);
  const problem = !address.trim()
    ? tried
      ? 'Type or paste a web address, like ug.fulokoja.edu.ng'
      : null
    : url === null
      ? 'That doesn’t look like a web address. Try one like ug.fulokoja.edu.ng'
      : rule
        ? linkRuleMessage(rule, place)
        : titleRule
          ? linkRuleMessage(titleRule, place)
          : null;
  const next = () => {
    setTried(true);
    if (!url || rule || titleRule) {
      haptic.error();
      return;
    }
    onNext({ url, title: title.trim() || undefined });
  };
  return (
    <ScrollView contentContainerStyle={styles.link} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
      <TextField
        value={address}
        onChangeText={setAddress}
        placeholder="Web address, like ug.fulokoja.edu.ng"
        icon="link"
        accessibilityLabel="Web address"
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        returnKeyType="next"
        maxLength={2000}
      />
      <TextField value={title} onChangeText={setTitle} placeholder="Title (optional)" icon="note" accessibilityLabel="Title for the link" maxLength={140} returnKeyType="done" onSubmitEditing={next} />
      {problem ? (
        <AppText variant="small" color={color.danger} accessibilityLiveRegion="polite">
          {problem}
        </AppText>
      ) : (
        <AppText variant="caption" color={color.textMuted}>
          With no title, the card shows the site’s name. School-fee and portal links are fine; payment checkout and shortened links can’t be sent.
        </AppText>
      )}
      <Button label="Next" icon="forward" onPress={next} disabled={!!address.trim() && !!problem} />
    </ScrollView>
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
  const { accents, color } = useTokens();
  const styles = useStyles();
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
        <AppText variant="bodyStrong">
          {option.title}
        </AppText>
        <AppText variant="caption" color={color.textMuted}>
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
  const { accents, color } = useTokens();
  const styles = useStyles();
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
                <AppText variant="bodyStrong">
                  {place.name}
                </AppText>
                <AppText variant="caption" color={color.textMuted}>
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

const useStyles = createStyles((_c, _scheme, { color }) => ({
  flex: { flex: 1, minWidth: 0 },
  menu: { gap: space.xs, paddingBottom: space.sm },
  tiles: { flexDirection: 'row', justifyContent: 'space-between', gap: space.xs, paddingBottom: space.sm },
  tile: { flex: 1, minWidth: 0, alignItems: 'center', gap: space.xs, paddingVertical: space.xs, borderRadius: radius.button },
  center: { textAlign: 'center' },
  problem: { gap: space.sm, alignItems: 'flex-start', paddingBottom: space.xs },
  link: { gap: space.md, paddingBottom: space.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.sm, paddingHorizontal: space.xs, borderRadius: radius.button },
  off: { opacity: 0.5 },
  back: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center', borderRadius: radius.pill, backgroundColor: color.card },
  picker: { flex: 1, gap: space.sm },
  places: { gap: space.xxs, paddingBottom: space.lg },
  place: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.sm, paddingHorizontal: space.xs, borderRadius: radius.button },
  dot: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  empty: { gap: space.sm, paddingVertical: space.md, alignItems: 'flex-start' },
  mapLink: { flexDirection: 'row', alignItems: 'center', gap: space.xs, minHeight: 36 },
  live: { gap: space.md, paddingBottom: space.sm },
  liveNote: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  durations: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
}));
