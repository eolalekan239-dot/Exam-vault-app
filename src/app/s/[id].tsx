/**
 * The ShareRouter: every way into a share ends here: a card in a chat or the feed, or a link
 * (`/s/<id>`) opened cold or while the app runs. It shows the copy saved on the phone straight
 * away, asks the server (which checks it was shared with this student), shows a preview sheet,
 * and runs the chosen action in the matching part of the app: the campus map, the timetable,
 * the study calendar, the Study Notebook, the in-app browser. A photo or video shows here in
 * full. `?run=<action>` runs one as soon as it has loaded.
 */
import * as Clipboard from 'expo-clipboard';
import { router, useLocalSearchParams } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { Linking, Platform, ScrollView, View } from 'react-native';

import { Icon, type IconName } from '@/components/icon';
import { ChatPhoto, ChatVideo, mediaRatio } from '@/components/share/chat-media';
import { ShareCard } from '@/components/share/share-card';
import { AppText } from '@/components/text';
import { getInstitution } from '@/data/institutions';
import { NOT_READY_MESSAGE, toSocialError } from '@/services/social/client';
import { downloadFile } from '@/services/social/media';
import { isChatMedia, isShareAction, moreActions, primaryAction, SHARE_LOOK, type ShareAction, type ShareActionKey } from '@/services/share/actions';
import { cachedShare, deleteShare, openShare, type OpenResult } from '@/services/share/api';
import { saveChatMedia } from '@/services/share/chat-media';
import { applyClasses, applyEvents, classesToAdd, copyMessage, eventsToAdd, exportToCalendar, pinToAdd, saveLinkToNotebook, savePdfToNotebook } from '@/services/share/copy';
import { clock, fetchLivePoint, mapsUrl, stopLive } from '@/services/share/live';
import {
  blockWhen,
  formatBytes,
  formatDuration,
  isShareId,
  kindLabel,
  newShareId,
  previewOf,
  shareLink,
  shareText,
  type Share,
  type ShareOf,
  type ShareType,
} from '@/services/share/model';
import { useStore } from '@/store/app-store';
import { useSocial } from '@/store/social-store';
import { createStyles, useTokens } from '@/theme';
import { categoryAccent, radius, size, space, tint } from '@/theme/tokens';
import { Button } from '@/ui/button';
import { IconTile } from '@/ui/icon-tile';
import { SkeletonCard } from '@/ui/skeleton';
import { StatusBanner } from '@/ui/status-banner';
import { KIND_CATEGORY, ymd } from '@/utils/calendar';
import { confirmAction } from '@/utils/confirm';
import { haptic } from '@/utils/haptics';
import { shareOrCopy } from '@/utils/share-or-copy';
import { formatTime } from '@/utils/time';
import { useSheetFrame } from '@/utils/sheets';

/** What an action left behind: a message, and where to go next. */
type Outcome = { message: string; tone: 'done' | 'problem'; next?: { label: string; icon: IconName; go: () => void } };

const close = () => (router.canGoBack() ? router.back() : router.replace('/'));

export default function ShareRoute() {
  const { accents, color } = useTokens();
  const styles = useStyles();
  const { id, run } = useLocalSearchParams<{ id: string; run?: string }>();
  const social = useSocial();
  const { data, dispatch } = useStore();
  const frame = useSheetFrame();
  const valid = isShareId(id);
  const signedIn = social.configured && !!social.userId;

  const [result, setResult] = useState<OpenResult | null>(null);
  const [saved, setSaved] = useState<Share | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [working, setWorking] = useState<ShareActionKey | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  // A video plays straight away when it was opened with "Play video".
  const [play, setPlay] = useState(run === 'view');
  const ran = useRef(false);

  // The copy on the phone first, then the server's answer.
  useEffect(() => {
    if (!valid || !signedIn) return;
    let alive = true;
    cachedShare(id).then((share) => {
      if (alive && share) setSaved(share);
    });
    openShare(id)
      .then((answer) => {
        if (alive) setResult(answer);
      })
      .catch(() => {
        if (alive) setResult({ status: 'offline' });
      });
    return () => {
      alive = false;
    };
  }, [id, valid, signedIn, attempt]);

  const share = result?.status === 'ok' ? result.share : !result || result.status === 'offline' ? saved : null;
  const offlineCopy = (result?.status === 'ok' && result.offline) || (result?.status === 'offline' && !!saved);

  const runAction = async (key: ShareActionKey, target: Share) => {
    setWorking(key);
    setOutcome(null);
    try {
      const done = await perform(key, target);
      if (done) setOutcome(done);
      if (done?.tone === 'done') haptic.success();
    } catch (error) {
      setOutcome({ tone: 'problem', message: toSocialError(error, "That didn't work. Try again.").message });
    } finally {
      setWorking(null);
    }
  };

  /** Runs one action; returns what to tell the student, or nothing when the app moved on. */
  const perform = async (key: ShareActionKey, target: Share): Promise<Outcome | null> => {
    const today = ymd(new Date());
    switch (target.type) {
      case 'location': {
        const p = target.payload;
        const schoolId = getInstitution(p.schoolId)?.id ?? data.activeSchoolId ?? data.profile.schoolId;
        if (key === 'directions') {
          // The same route view as a live location, without the live updates.
          router.replace({ pathname: '/trace/[id]', params: { id: target.id } });
          return null;
        }
        if (key === 'map') {
          router.replace({
            pathname: '/campus',
            params: {
              ...(schoolId ? { school: schoolId } : null),
              lat: String(p.lat),
              lon: String(p.lon),
              name: p.name,
              cat: p.category ?? 'other',
              share: target.id,
              walk: '0',
              // A fresh token each time, so opening the same place again still moves the map.
              go: newShareId(),
            },
          });
          return null;
        }
        if (key === 'save') {
          if (!schoolId) return { tone: 'problem', message: 'Pick your school first: saved places live on its campus map.' };
          const pin = pinToAdd(target, data.campusPins[schoolId] ?? []);
          const short = getInstitution(schoolId)?.acronym ?? 'campus';
          if (pin) dispatch({ type: 'saveCampusPin', schoolId, pin });
          return {
            tone: 'done',
            message: pin ? `Saved ${p.name} to your places on the ${short} map.` : `${p.name} is already in your places.`,
            next: { label: 'View on map', icon: 'map', go: () => void runAction('map', target) },
          };
        }
        break;
      }
      case 'schedule': {
        const weekly = target.payload.blocks.some((b) => b.day !== undefined && !b.date);
        if (key === 'timetable' || key === 'calendar') {
          let message = '';
          if (weekly) {
            const plan = classesToAdd(target, data.timetable);
            applyClasses(plan, dispatch);
            message = copyMessage(plan, ['class', 'classes'], 'timetable');
          }
          const dated = eventsToAdd(target, data.calendar, today);
          if (dated.add.length || dated.already || !weekly) {
            applyEvents(dated, dispatch);
            message = [message, copyMessage(dated, ['item', 'items'], 'study calendar')].filter(Boolean).join(' ');
          }
          return {
            tone: 'done',
            message,
            next: weekly ? { label: 'Open timetable', icon: 'calendar', go: () => router.replace('/timetable') } : { label: 'Open calendar', icon: 'calendar', go: () => router.replace('/calendar') },
          };
        }
        if (key === 'device') return calendarFile(target);
        if (key === 'view') return null;
        break;
      }
      case 'task_list': {
        if (key === 'planner') {
          const plan = eventsToAdd(target, data.calendar, today);
          applyEvents(plan, dispatch);
          const noun: [string, string] = target.payload.label === 'study_plan' ? ['step', 'steps'] : ['task', 'tasks'];
          return { tone: 'done', message: copyMessage(plan, noun, 'planner'), next: { label: 'Open planner', icon: 'checklist', go: () => router.replace('/calendar') } };
        }
        if (key === 'view') return null;
        break;
      }
      case 'pdf': {
        const p = target.payload;
        if (key === 'view') {
          if (Platform.OS === 'ios') await WebBrowser.openBrowserAsync(p.url, { presentationStyle: WebBrowser.WebBrowserPresentationStyle.PAGE_SHEET });
          else await Linking.openURL(p.url);
          return null;
        }
        if (key === 'notebook') {
          const saved = await savePdfToNotebook(target, data.notebook, dispatch);
          if (!saved.ok) return { tone: 'problem', message: saved.problem };
          return {
            tone: 'done',
            message: saved.already ? 'It’s already in your Study Notebook.' : 'Saved in your Study Notebook, under “Shared with me”. You can study it offline now.',
            next: { label: 'Open in Notebook', icon: 'notebook', go: () => router.replace({ pathname: '/notebook/source/[id]', params: { id: saved.sourceId } }) },
          };
        }
        if (key === 'download') {
          const got = await downloadFile(p.url, p.name, 'application/pdf');
          if (!got.ok) return { tone: 'problem', message: got.problem };
          return got.how === 'browser' ? { tone: 'done', message: 'Downloading in your browser.' } : null;
        }
        break;
      }
      case 'photo':
      case 'video': {
        if (key === 'view') {
          // It's on screen already: a video starts playing.
          if (target.type === 'video') setPlay(true);
          return null;
        }
        if (key === 'gallery') {
          const saved = await saveChatMedia(target.payload.path, target.type);
          if (!saved.ok) {
            return {
              tone: 'problem',
              message: saved.problem,
              ...(saved.settings ? { next: { label: 'Open phone settings', icon: 'settings' as const, go: () => void Linking.openSettings().catch(() => {}) } } : null),
            };
          }
          if (saved.how === 'browser') return { tone: 'done', message: 'Opened in a new tab: save it from there.' };
          return { tone: 'done', message: target.type === 'video' ? 'Saved to your phone’s videos.' : 'Saved to your phone’s photos.' };
        }
        break;
      }
      case 'link': {
        const p = target.payload;
        if (key === 'open') {
          router.replace({ pathname: '/portal', params: { url: p.url, title: target.title } });
          return null;
        }
        if (key === 'copy') {
          const copied = await Clipboard.setStringAsync(p.url).then(
            () => true,
            () => false,
          );
          return copied ? { tone: 'done', message: 'Link copied. Paste it wherever you like.' } : { tone: 'problem', message: 'The link couldn’t be copied. Press and hold it below to copy it.' };
        }
        if (key === 'notebook') {
          const saved = await saveLinkToNotebook(target, data.notebook, dispatch);
          if (!saved.ok) return { tone: 'problem', message: saved.problem };
          return {
            tone: 'done',
            message: saved.already ? 'It’s already in your Study Notebook.' : 'Saved in your Study Notebook, under “Shared with me”. You can study the page offline now.',
            next: { label: 'Open in Notebook', icon: 'notebook', go: () => router.replace({ pathname: '/notebook/source/[id]', params: { id: saved.sourceId } }) },
          };
        }
        break;
      }
      case 'live_location': {
        if (key === 'trace') {
          router.replace({ pathname: '/trace/[id]', params: { id: target.id } });
          return null;
        }
        if (key === 'maps') {
          const point = await fetchLivePoint(target.id);
          if (!point) return { tone: 'problem', message: 'Their live location isn’t available right now. It may have ended.' };
          await Linking.openURL(mapsUrl(point).url);
          return null;
        }
        if (key === 'stop') {
          await stopLive(target.id);
          setResult({ status: 'expired', type: 'live_location', title: target.title });
          return { tone: 'done', message: 'Stopped. The chat no longer sees your location.' };
        }
        break;
      }
    }
    if (key === 'apps') {
      // Only a link share opens for people outside the chat it was sent in, so others get the text alone.
      const link = target.visibility === 'link' ? shareLink(target.id) : undefined;
      const how = await shareOrCopy(shareText(target, link), target.title);
      if (how === 'copied') return { tone: 'done', message: 'The share screen didn’t open, so the text is copied. Paste it into any app.' };
      if (how === 'failed') return { tone: 'problem', message: 'The share screen didn’t open. Try again in a moment.' };
      return null;
    }
    if (key === 'delete') {
      if (!(await confirmAction('Delete this share?', 'Anyone you sent it to will see that it was deleted. Copies they made stay theirs.'))) return null;
      await deleteShare(target);
      setResult({ status: 'deleted', type: target.type, title: target.title });
      return { tone: 'done', message: 'Deleted.' };
    }
    return null;
  };

  // `?run=` from a card's button: once, as soon as the share has loaded.
  const runFromLink = useEffectEvent((key: ShareActionKey, target: Share) => {
    void runAction(key, target);
  });
  useEffect(() => {
    if (ran.current || !isShareAction(run) || !share) return;
    if (result === null && !saved) return;
    // Just after this render: the action changes what the screen shows.
    const timer = setTimeout(() => {
      if (ran.current) return;
      ran.current = true;
      runFromLink(run, share);
    }, 0);
    return () => clearTimeout(timer);
  }, [run, share, result, saved]);

  const body = () => {
    if (!valid) return <Calm icon="link" title="This link doesn’t open anything" body="It isn’t a SchoolVault share link, or part of it is missing." />;
    if (!social.configured) return <Calm icon="people" title="Sharing isn’t on in this version" body="Shares open through campus social, which isn’t switched on in this version of the app." />;
    if (!social.ready) return <Loading />;
    if (!signedIn) {
      return (
        <Calm
          icon="lock"
          title="Sign in to open this"
          body="Shares open for the students they were sent to. Sign in to your School Vault account, then you’ll come straight back here."
          action={{ label: 'Sign in', icon: 'login', onPress: () => router.push({ pathname: '/social/account', params: { next: 'back' } }) }}
        />
      );
    }
    if (!share) {
      if (!result) return <Loading />;
      switch (result.status) {
        case 'expired':
          if (result.type === 'live_location') {
            return <Calm icon="clock" title="Live location ended" body="Sharing was stopped, or the time chosen ran out. Ask them to share it again." type="live_location" />;
          }
          return <Calm icon="clock" title={result.title ? `“${result.title}” has expired` : 'This share has expired'} body="Ask the sender to share it again." type={result.type} />;
        case 'deleted':
          return <Calm icon="trash" title={result.title ? `“${result.title}” was deleted` : 'This share was deleted'} body="The sender deleted it. Anything you copied from it is still yours." type={result.type} />;
        case 'forbidden':
          return <Calm icon="lock" title="This wasn’t shared with you" body="Ask the sender to share it with you in a chat." />;
        case 'unsupported':
          return <Calm icon="info" title="Update SchoolVault to open this" body="It was shared from a newer version of the app." />;
        case 'not_ready':
          return <Calm icon="info" title="Not ready yet" body={NOT_READY_MESSAGE} action={{ label: 'Try again', icon: 'retry', onPress: () => setAttempt((n) => n + 1) }} />;
        case 'offline':
          return (
            <Calm
              icon="offline"
              title="You’re offline"
              body="This share isn’t saved on this phone yet. Connect to the internet and try again."
              action={{ label: 'Try again', icon: 'retry', onPress: () => setAttempt((n) => n + 1) }}
            />
          );
        default:
          return <Calm icon="search" title="This share isn’t there" body="It may have been removed, or the link is incomplete." />;
      }
    }
    const mine = share.owner_id === social.userId;
    const media = isChatMedia(share.type);
    // A photo or video is already open here, so saving it is the main thing left to do.
    const primary: ShareAction = media ? { key: 'gallery', label: 'Save to phone', icon: 'download' } : primaryAction(previewOf(share), mine);
    const more = moreActions(previewOf(share), mine).filter((a) => a.key !== primary.key && (a.key !== 'view' || share.type === 'pdf'));
    return (
      <>
        {offlineCopy ? <StatusBanner label="Offline" detail="Showing the copy saved on this phone." icon="offline" /> : null}
        {share.type === 'photo' ? (
          <ChatPhoto path={share.payload.path} ratio={mediaRatio(share.payload.width, share.payload.height)} />
        ) : share.type === 'video' ? (
          <ChatVideo path={share.payload.path} ratio={mediaRatio(share.payload.width, share.payload.height, 16 / 9)} autoPlay={play} />
        ) : (
          <ShareCard preview={previewOf(share)} still />
        )}
        <Details share={share} />
        {outcome ? (
          <View style={[styles.outcome, { backgroundColor: tint(outcome.tone === 'done' ? 'green' : 'coral', 0.12) }]} accessibilityLiveRegion="polite">
            <Icon name={outcome.tone === 'done' ? 'check' : 'info'} size={18} color={outcome.tone === 'done' ? accents.green.fg : color.danger} />
            <AppText variant="small" style={styles.flex}>
              {outcome.message}
            </AppText>
          </View>
        ) : null}
        {outcome?.next ? (
          <Button label={outcome.next.label} icon={outcome.next.icon} onPress={outcome.next.go} />
        ) : (
          <Button label={primary.label} icon={primary.icon} loading={working === primary.key} disabled={!!working} onPress={() => void runAction(primary.key, share)} />
        )}
        <View style={styles.more}>
          {more.map((action) => (
            <Button
              key={action.key}
              label={action.label}
              icon={action.icon}
              variant={action.key === 'delete' ? 'danger' : 'secondary'}
              compact
              loading={working === action.key}
              disabled={!!working}
              onPress={() => void runAction(action.key, share)}
            />
          ))}
        </View>
      </>
    );
  };

  return (
    <ScrollView
      style={[styles.scroll, frame.scroll]}
      contentContainerStyle={[styles.sheet, frame.content]}
      nestedScrollEnabled
      showsVerticalScrollIndicator={false}>
      {body()}
    </ScrollView>
  );

  async function calendarFile(target: ShareOf<'schedule'>): Promise<Outcome | null> {
    const how = await exportToCalendar(target);
    if (how === 'downloaded') return { tone: 'done', message: 'Downloaded a calendar file. Open it to add these to your calendar app.' };
    if (how === 'unavailable') return { tone: 'problem', message: 'This phone can’t send calendar files from here.' };
    if (how === 'failed') return { tone: 'problem', message: 'The calendar file couldn’t be made. Try again.' };
    return null;
  }
}

function Loading() {
  const styles = useStyles();
  return (
    <View accessibilityLabel="Opening the share" accessible style={styles.loading}>
      <SkeletonCard media lines={3} />
    </View>
  );
}

/** A calm message with one action (or Close). */
function Calm({ icon, title, body, action, type }: { icon: IconName; title: string; body: string; action?: { label: string; icon: IconName; onPress: () => void }; type?: ShareType }) {
  const { color } = useTokens();
  const styles = useStyles();
  const accent = type ? SHARE_LOOK[type].accent : 'blue';
  return (
    <View style={styles.calm}>
      <IconTile icon={icon} accent={accent} size={52} />
      <AppText variant="headline" style={styles.center} accessibilityRole="header">
        {title}
      </AppText>
      <AppText variant="small" color={color.textMuted} style={styles.center}>
        {body}
      </AppText>
      {action ? <Button label={action.label} icon={action.icon} onPress={action.onPress} style={styles.wide} /> : <Button label="Close" variant="secondary" onPress={close} style={styles.wide} />}
    </View>
  );
}

/** Everything in the share, under its card. */
function Details({ share }: { share: Share }) {
  const { accents, color } = useTokens();
  const styles = useStyles();
  switch (share.type) {
    case 'location': {
      const p = share.payload;
      return (
        <View style={styles.details}>
          {p.schoolName ? <Line icon="school" text={p.schoolName} /> : null}
          {p.note ? <Line icon="note" text={p.note} /> : null}
          <Line icon="pin" text={`${p.lat.toFixed(5)}, ${p.lon.toFixed(5)}`} tabular />
        </View>
      );
    }
    case 'schedule':
      return (
        <View style={styles.details}>
          {share.payload.blocks.map((block) => {
            const category = categoryAccent[KIND_CATEGORY[block.kind as keyof typeof KIND_CATEGORY] ?? (block.kind === 'study' ? 'study' : 'lecture')];
            const time = block.start ? `${formatTime(block.start)}${block.end ? `–${formatTime(block.end)}` : ''}` : '';
            return (
              <View key={block.id} style={[styles.block, { borderLeftColor: accents[category].fg, backgroundColor: tint(category, 0.1) }]}>
                <AppText variant="label">
                  {block.code && block.title !== block.code ? `${block.code} · ${block.title}` : block.title}
                </AppText>
                <AppText variant="caption" color={color.textMuted} tabular>
                  {[blockWhen({ ...block, start: undefined }), time, block.venue, kindLabel(block.kind)].filter(Boolean).join(' · ')}
                </AppText>
              </View>
            );
          })}
        </View>
      );
    case 'task_list':
      return (
        <View style={styles.details}>
          {share.payload.items.map((item) => (
            <View key={item.id} style={styles.task}>
              <Icon name={item.done ? 'check' : 'circle'} size={16} color={item.done ? accents.violet.fg : color.textFaint} />
              <View style={styles.flex}>
                <AppText variant="label" style={item.done ? styles.doneText : undefined}>
                  {item.title}
                </AppText>
                {item.date ? (
                  <AppText variant="caption" color={color.textMuted} tabular>
                    {blockWhen({ date: item.date, start: item.time })} · {kindLabel(item.kind)}
                  </AppText>
                ) : null}
              </View>
            </View>
          ))}
        </View>
      );
    case 'pdf': {
      const p = share.payload;
      return (
        <View style={styles.details}>
          <Line icon="doc" text={[p.name, formatBytes(p.bytes), p.pages ? `${p.pages} pages` : null].filter(Boolean).join(' · ')} />
          {share.expires_at ? <Line icon="clock" text={`The link works until ${new Date(share.expires_at).toLocaleDateString([], { day: 'numeric', month: 'short' })}. Save it to keep it.`} /> : null}
        </View>
      );
    }
    case 'live_location':
      return (
        <View style={styles.details}>
          <Line icon="clock" text={`Live until ${clock(Date.parse(share.payload.until))}. It stops sooner if they stop sharing.`} />
          <Line icon="lock" text="Only the people in the chat it was shared in can see it." />
        </View>
      );
    case 'photo':
    case 'video': {
      const p = share.payload;
      const shape = p.width && p.height ? `${p.width} × ${p.height}` : null;
      const facts = share.type === 'video' ? [formatDuration(share.payload.seconds), formatBytes(p.bytes), shape] : [formatBytes(p.bytes), shape];
      return (
        <View style={styles.details}>
          <Line icon={share.type === 'video' ? 'video' : 'image'} text={facts.filter(Boolean).join(' · ')} tabular />
          <Line icon="lock" text="Only the sender and the people in the chat it was sent in can open it." />
        </View>
      );
    }
    case 'link':
      return (
        <View style={styles.details}>
          <Line icon="globe" text={share.payload.url} selectable />
        </View>
      );
  }
}

function Line({ icon, text, tabular, selectable }: { icon: IconName; text: string; tabular?: boolean; selectable?: boolean }) {
  const { color } = useTokens();
  const styles = useStyles();
  return (
    <View style={styles.line}>
      <Icon name={icon} size={16} color={color.textMuted} />
      <AppText variant="small" color={color.textMuted} tabular={tabular} selectable={selectable} style={styles.flex}>
        {text}
      </AppText>
    </View>
  );
}

const useStyles = createStyles((_c, _scheme, { color }) => ({
  scroll: { backgroundColor: color.bg },
  sheet: { gap: space.md, paddingHorizontal: space.gutter, width: '100%', maxWidth: size.maxContent, alignSelf: 'center' },
  flex: { flex: 1, minWidth: 0 },
  loading: { gap: space.md },
  calm: { alignItems: 'center', gap: space.sm, paddingVertical: space.lg },
  center: { textAlign: 'center' },
  wide: { alignSelf: 'stretch', marginTop: space.sm },
  details: { gap: space.xs },
  line: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  block: { borderLeftWidth: 3, borderRadius: radius.sm, paddingVertical: space.xs, paddingHorizontal: space.sm, gap: 2 },
  task: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm, paddingVertical: 4 },
  doneText: { textDecorationLine: 'line-through', color: color.textMuted },
  outcome: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm, padding: space.md, borderRadius: radius.input },
  more: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
}));
