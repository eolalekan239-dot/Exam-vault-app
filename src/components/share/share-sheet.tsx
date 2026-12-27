/**
 * The Share sheet: the same three ways to share anything (a place, a timetable, a task list or
 * study plan, a PDF, a photo or video, a link) from every screen. Chats: one or more friends or
 * rooms. Social Feed: a post with an optional message (not photos or videos: those go to chats).
 * Other apps: the phone's own share sheet, with a plain-text summary and a link back into
 * SchoolVault (a photo, video or PDF goes as the file itself).
 *
 * Open it with `useShareSheet().open(...)`. What's sent to chats and the feed goes through the
 * share outbox, so it waits on the phone while offline and shows "Sending…".
 */
import * as Clipboard from 'expo-clipboard';
import { router } from 'expo-router';
import * as Sharing from 'expo-sharing';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Platform, ScrollView, Share, View, type ScrollViewInstance } from 'react-native';

import { Icon } from '@/components/icon';
import { ShareCard } from '@/components/share/share-card';
import { StudyBreakButtons } from '@/components/study-mode';
import { AppText } from '@/components/text';
import { TextField } from '@/components/ui';
import { getInstitution } from '@/data/institutions';
import { NOT_READY_MESSAGE, SocialError, toSocialError } from '@/services/social/client';
import { friendName, loadConversations, loadFriends } from '@/services/social/friends';
import { loadRooms } from '@/services/social/rooms';
import type { Topic } from '@/services/social/types';
import { linkRuleMessage, textLinkRule } from '@/services/social/validate';
import { SHARE_LOOK } from '@/services/share/actions';
import { saveShare, targetKey, uploadSharedPdf, type LocalPdf, type ShareTarget } from '@/services/share/api';
import { CHAT_MEDIA_PENDING, checkChatMediaServer, knownChatMediaServer, markChatMediaMissing, mediaDraft, uploadChatMedia, type ChatMediaServer, type LocalMedia } from '@/services/share/chat-media';
import { draftPreview, newShareId, shareLink, shareText, toShare, type ShareDraft, type ShareType } from '@/services/share/model';
import { enqueueShare } from '@/services/share/outbox';
import { useStudyMode } from '@/services/studyMode';
import { useSocial } from '@/store/social-store';
import { createStyles, useTokens } from '@/theme';
import { moduleAccent, radius, space } from '@/theme/tokens';
import { Avatar } from '@/ui/avatar';
import { BottomSheet } from '@/ui/bottom-sheet';
import { Button } from '@/ui/button';
import { IconTile } from '@/ui/icon-tile';
import { PressableScale } from '@/ui/pressable-scale';
import { haptic } from '@/utils/haptics';

/** A friend's private chat or a room. */
export type ChatTarget = ShareTarget & { kind: 'friend' | 'room' };

/**
 * What to share: a ready draft, or a PDF, photo or video on the phone (uploaded when it's sent).
 * `to` is the chat it was started from (the "+" in a chat), ticked already.
 */
export type ShareInput = ({ draft: ShareDraft } | { pdf: LocalPdf; title: string; pages?: number } | { media: LocalMedia }) & { to?: ChatTarget };

type ShareSheetValue = { open: (input: ShareInput) => void };

const ShareSheetContext = createContext<ShareSheetValue | null>(null);

export function useShareSheet(): ShareSheetValue {
  const value = useContext(ShareSheetContext);
  if (!value) throw new Error('useShareSheet needs ShareSheetProvider');
  return value;
}

export function ShareSheetProvider({ children }: { children: ReactNode }) {
  const [input, setInput] = useState<ShareInput | null>(null);
  const [opened, setOpened] = useState(0);
  const open = useCallback((next: ShareInput) => {
    setInput(next);
    setOpened((n) => n + 1);
  }, []);
  const value = useMemo(() => ({ open }), [open]);
  return (
    <ShareSheetContext.Provider value={value}>
      {children}
      {input ? <ShareSheet key={opened} input={input} onClose={() => setInput(null)} /> : null}
    </ShareSheetContext.Provider>
  );
}

/** The feed topic a share is posted under. */
const TOPIC: Record<ShareType, Topic> = {
  location: 'campus_life',
  live_location: 'campus_life',
  schedule: 'study',
  task_list: 'study',
  pdf: 'resources',
  photo: 'campus_life',
  video: 'campus_life',
  link: 'resources',
};

/** A PDF's card before it's uploaded (its link is made when it's sent). */
function pdfDraft(input: { pdf: LocalPdf; title: string; pages?: number }, url = 'https://pending.invalid/file.pdf', expiresAt?: string): ShareDraft {
  return {
    type: 'pdf',
    title: input.title.slice(0, 140),
    summary: '',
    payload: { url, name: input.pdf.name, ...(input.pdf.bytes ? { bytes: input.pdf.bytes } : null), ...(input.pages ? { pages: input.pages } : null) },
    expires_at: expiresAt ?? null,
  };
}

type ChatOption = { target: ChatTarget; name: string; detail: string; avatar?: string | null };

/** What the footer says when a photo, video or link card was refused for the chat media update. */
const NOT_SENT: Partial<Record<ShareType, string>> = {
  photo: 'Not sent. Send the photo to other apps below for now.',
  video: 'Not sent. Send the video to other apps below for now.',
  link: 'Not sent. Paste the link into a chat, or send it to other apps below.',
};

function optionFor(target: ChatTarget): ChatOption {
  return { target, name: target.name, detail: target.kind === 'friend' ? 'Friend' : 'Room' };
}

function ShareSheet({ input, onClose }: { input: ShareInput; onClose: () => void }) {
  const { accents, color } = useTokens();
  const styles = useStyles();
  const social = useSocial();
  const userId = social.configured ? social.userId : null;
  const ready = !!userId && social.server !== 'not_ready';
  const draft = 'draft' in input ? input.draft : 'media' in input ? mediaDraft(input.media) : pdfDraft(input);
  // Photos and videos go to chats only, never the feed.
  const media = 'media' in input ? input.media : null;
  const look = SHARE_LOOK[draft.type];
  const hue = accents[look.accent];
  const chatHue = accents[moduleAccent.chat];
  // Study Mode pauses chats and the feed; other apps stay open. A live location still goes to
  // chats, so a friend can follow the walk.
  const study = useStudyMode();
  const chatsPaused = study.locked && draft.type !== 'live_location';
  const feedPaused = study.locked;
  const feedOff = !!media;

  const to = input.to;
  const toKey = to ? targetKey(to) : null;
  // The chat it was started from shows (ticked) straight away, before the rest load.
  const [options, setOptions] = useState<ChatOption[] | null>(() => (to ? [optionFor(to)] : null));
  const [chatsProblem, setChatsProblem] = useState<string | null>(null);
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set(toKey ? [toKey] : []));
  const [toFeed, setToFeed] = useState(false);
  const [caption, setCaption] = useState('');
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState<'send' | 'apps' | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  /** On the web without a share sheet: the text to copy. */
  const [copyText, setCopyText] = useState<string | null>(null);

  // Photos, videos and link cards need the server's chat media update: until it has run, chats
  // (and the feed, for a link) aren't offered for them, and the Chats section says why. Until the
  // server has answered, the chats stay on "Loading…" so the list doesn't show and then go; if it
  // can't answer (a bad connection), the chats show and a refused send says why.
  const afterUpdate = CHAT_MEDIA_PENDING[draft.type] ?? null;
  const [mediaServer, setMediaServer] = useState<ChatMediaServer | 'unknown' | null>(() => (afterUpdate ? knownChatMediaServer() : 'ready'));
  const online = social.online;
  const waiting = !!afterUpdate && mediaServer === 'missing';
  const checking = !!afterUpdate && mediaServer === null && ready && online;
  const holding = waiting || checking;
  useEffect(() => {
    if (!afterUpdate || !ready || !online) return;
    let alive = true;
    checkChatMediaServer().then((found) => {
      if (alive) setMediaServer((was) => found ?? was ?? 'unknown');
    });
    return () => {
      alive = false;
    };
  }, [afterUpdate, ready, online]);

  // When the keyboard comes up, the sheet gets shorter: the text box being typed in moves to the
  // top of what's left, with the chats under it.
  const scroll = useRef<ScrollViewInstance>(null);
  const fieldAt = useRef({ caption: 0, search: 0 });
  const typing = useRef<'caption' | 'search' | null>(null);
  const keepTypingInView = () => {
    const field = typing.current;
    if (field) scroll.current?.scrollTo({ y: Math.max(0, fieldAt.current[field] - space.sm), animated: true });
  };

  const schoolId = social.profile?.school_id ?? null;
  const schoolName = getInstitution(schoolId ?? undefined)?.acronym ?? social.profile?.school_name ?? null;

  // Friends (the ones talked to most recently first) and rooms (the student's school room first).
  useEffect(() => {
    if (!userId || !ready) return;
    let alive = true;
    Promise.allSettled([loadConversations(userId), loadFriends(userId), loadRooms(schoolId && schoolName ? { id: schoolId, name: schoolName } : null)]).then(
      ([conversations, friends, rooms]) => {
        if (!alive) return;
        const recent = conversations.status === 'fulfilled' ? conversations.value.conversations : [];
        const order = new Map(recent.map((c, i) => [c.friend.id, i]));
        const people = (friends.status === 'fulfilled' ? friends.value.friends : [])
          .filter((f) => f.status === 'friends')
          .map((f) => f.friend)
          .sort((a, b) => (order.get(a.id) ?? 1e6) - (order.get(b.id) ?? 1e6) || friendName(a).localeCompare(friendName(b)));
        const list: ChatOption[] = [
          ...people.map((p) => ({
            target: { kind: 'friend' as const, id: p.id, name: friendName(p) },
            name: friendName(p),
            detail: p.username ? `@${p.username}` : 'Friend',
            avatar: p.avatar_url,
          })),
          ...(rooms.status === 'fulfilled' ? rooms.value.rooms : []).map((r) => ({
            target: { kind: 'room' as const, id: r.id, name: r.name },
            name: r.name,
            detail: r.mine ? 'Your school’s room' : 'Room',
          })),
        ];
        // The chat it was started from first (even when it couldn't be loaded).
        const first = to ? (list.find((o) => targetKey(o.target) === toKey) ?? optionFor(to)) : null;
        setOptions(first ? [first, ...list.filter((o) => o !== first)] : list);
        const failed = [conversations, friends, rooms].find((r) => r.status === 'rejected');
        setChatsProblem(failed && !list.length ? toSocialError((failed as PromiseRejectedResult).reason).message : null);
      },
    );
    return () => {
      alive = false;
    };
  }, [userId, ready, schoolId, schoolName, to, toKey]);

  const typed = query.trim().toLowerCase();
  const shown = (options ?? []).filter((o) => !typed || o.name.toLowerCase().includes(typed) || o.detail.toLowerCase().includes(typed));
  const chosen = chatsPaused ? [] : (options ?? []).filter((o) => picked.has(targetKey(o.target)));
  const feedOn = toFeed && !feedPaused && !feedOff;
  const count = chosen.length + (feedOn ? 1 : 0);
  // A payment, checkout or shortened link in the message goes nowhere; said as it's typed, in
  // the words for a public room or the feed when it goes to one, else for a private chat.
  const captionRule = textLinkRule(caption);
  const captionPlace = feedOn || chosen.some((o) => o.target.kind === 'room') ? 'posts' : 'chat';
  const canSend = ready && !holding && count > 0 && !busy && !done && !captionRule;

  const toggle = (option: ChatOption) => {
    haptic.select();
    const key = targetKey(option.target);
    setPicked((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const send = async () => {
    if (!userId || !canSend) return;
    setBusy('send');
    setProblem(null);
    try {
      const id = newShareId();
      let final: ShareDraft = draft;
      if ('pdf' in input) {
        if (!social.online) throw new SocialError('offline', 'A PDF is uploaded when it’s shared. Connect to the internet and try again.');
        const uploaded = await uploadSharedPdf(userId, id, input.pdf);
        final = pdfDraft({ ...input, pdf: { ...input.pdf, bytes: uploaded.bytes } }, uploaded.url, uploaded.expiresAt);
      } else if ('media' in input) {
        if (!social.online) throw new SocialError('offline', `A ${input.media.kind} is uploaded when it’s sent. Connect to the internet and try again.`);
        final = mediaDraft(input.media, await uploadChatMedia(userId, id, input.media));
      }
      const targets: ShareTarget[] = [...chosen.map((o) => o.target), ...(feedOn ? [{ kind: 'feed' as const, topic: TOPIC[final.type] }] : [])];
      const share = toShare(final, id, userId, feedOn ? 'feed' : 'chat');
      await enqueueShare({ userId, share, targets, caption });
      haptic.success();
      const where = [chosen.length ? `${chosen.length === 1 ? chosen[0]!.name : `${chosen.length} chats`}` : null, feedOn ? 'the feed' : null].filter(Boolean).join(' and ');
      setDone(social.online ? `Sending to ${where}.` : `Saved on your phone. It goes to ${where} when you’re back online.`);
      setTimeout(onClose, social.online ? 900 : 1800);
    } catch (error) {
      haptic.error();
      const failure = toSocialError(error, "That couldn't be shared. Try again.");
      if (afterUpdate && failure.kind === 'not_ready') {
        // The server hasn't had the chat media update: the Chats section says so from now on.
        markChatMediaMissing();
        setMediaServer('missing');
        setProblem(NOT_SENT[draft.type] ?? afterUpdate);
      } else setProblem(failure.message);
    } finally {
      setBusy(null);
    }
  };

  const toOtherApps = async () => {
    setBusy('apps');
    setProblem(null);
    try {
      // A PDF, photo or video goes as the file itself on a phone: WhatsApp, Telegram, email and Drive all take it.
      if ('pdf' in input && Platform.OS !== 'web' && (await Sharing.isAvailableAsync())) {
        await Sharing.shareAsync(input.pdf.uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf', dialogTitle: input.title });
        return;
      }
      if ('media' in input) {
        if (Platform.OS === 'web' || !(await Sharing.isAvailableAsync())) throw new SocialError('unknown', 'This device can’t send the file to other apps from here.');
        await Sharing.shareAsync(input.media.uri, { mimeType: input.media.mime, dialogTitle: draft.title });
        return;
      }
      let text = draft;
      let link: string | undefined;
      // Signed in and online: the text carries a link that opens the share in SchoolVault (a
      // link card's own address says it all).
      if (userId && ready && social.online && draft.type !== 'link') {
        try {
          const id = newShareId();
          if ('pdf' in input) {
            const uploaded = await uploadSharedPdf(userId, id, input.pdf);
            text = pdfDraft({ ...input, pdf: { ...input.pdf, bytes: uploaded.bytes } }, uploaded.url, uploaded.expiresAt);
          }
          await saveShare(toShare(text, id, userId, 'link'));
          link = shareLink(id);
        } catch (error) {
          if ('pdf' in input) throw error;
          // The text alone still says it all.
        }
      } else if ('pdf' in input) {
        throw new SocialError('offline', 'Sign in and connect to the internet to send a PDF from here.');
      }
      const message = shareText(text, link);
      try {
        await Share.share(Platform.OS === 'ios' ? { message } : { message, title: text.title });
      } catch {
        // No share sheet (a desktop browser): show the text to copy.
        setCopyText(message);
      }
    } catch (error) {
      setProblem(toSocialError(error, "That couldn't be shared. Try again.").message);
    } finally {
      setBusy(null);
    }
  };

  const signIn = () => {
    onClose();
    router.push('/social/account');
  };

  return (
    <BottomSheet
      visible
      onClose={onClose}
      title="Share"
      subtitle={look.noun}
      snapPoints={[0.9]}
      footer={
        <View style={styles.footer}>
          {problem ? (
            <AppText variant="small" color={color.danger} accessibilityLiveRegion="polite">
              {problem}
            </AppText>
          ) : null}
          {done ? (
            <View style={styles.doneRow} accessibilityLiveRegion="polite">
              <Icon name="check" size={16} color={accents.green.fg} />
              <AppText variant="small" color={accents.green.fg} style={styles.flex}>
                {done}
              </AppText>
            </View>
          ) : null}
          {ready && !chatsPaused && !holding ? (
            <Button
              label={count ? `Send${count > 1 ? ` to ${count}` : ''}` : feedPaused ? 'Pick a chat' : 'Pick a chat or the feed'}
              icon="send"
              onPress={send}
              loading={busy === 'send'}
              disabled={!canSend}
              accessibilityHint="Sends it to the chats you picked and the feed"
            />
          ) : null}
        </View>
      }>
      <ScrollView ref={scroll} onLayout={keepTypingInView} contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
        <ShareCard preview={draftPreview(draft)} still localUri={media?.kind === 'photo' ? media.uri : undefined} />

        {ready && !chatsPaused && !holding ? (
          <View
            onLayout={(e) => {
              fieldAt.current.caption = e.nativeEvent.layout.y;
            }}>
            <TextField
              value={caption}
              onChangeText={setCaption}
              placeholder="Add a message (optional)"
              icon="chat"
              multiline
              maxLength={500}
              accessibilityLabel="Message to send with it"
              onFocus={() => {
                typing.current = 'caption';
              }}
              onBlur={() => {
                if (typing.current === 'caption') typing.current = null;
              }}
            />
          </View>
        ) : null}
        {ready && !chatsPaused && !holding && captionRule ? (
          <AppText variant="caption" color={color.danger} accessibilityLiveRegion="polite">
            {linkRuleMessage(captionRule, captionPlace)}
          </AppText>
        ) : null}

        <Section title="Chats" icon="chat" fg={chatHue.fg} />
        {!social.configured ? (
          <Note text="Campus social isn’t switched on in this version, so sharing to chats and the feed isn’t available. Other apps work." />
        ) : !userId ? (
          <View style={styles.gate}>
            <Note text="Sign in to your School Vault account to send this to friends, rooms or the feed." />
            <Button label="Sign in" icon="login" variant="secondary" compact onPress={signIn} />
          </View>
        ) : chatsPaused ? (
          <View style={styles.gate}>
            <Note text="Study Mode is on, so sending to chats and the feed is paused. Take a break to send it now, or share it to other apps below." />
            <StudyBreakButtons compact />
          </View>
        ) : social.server === 'not_ready' ? (
          <Note text={NOT_READY_MESSAGE} />
        ) : waiting && afterUpdate ? (
          <Note text={afterUpdate} />
        ) : options === null || checking ? (
          <Note text="Loading your friends and rooms…" />
        ) : (
          <>
            {options.length > 8 ? (
              <View
                onLayout={(e) => {
                  fieldAt.current.search = e.nativeEvent.layout.y;
                }}>
                <TextField
                  value={query}
                  onChangeText={setQuery}
                  placeholder="Search friends and rooms"
                  icon="search"
                  accessibilityLabel="Search friends and rooms"
                  onFocus={() => {
                    typing.current = 'search';
                  }}
                  onBlur={() => {
                    if (typing.current === 'search') typing.current = null;
                  }}
                />
              </View>
            ) : null}
            {chatsProblem ? <Note text={chatsProblem} /> : null}
            {!options.length && !chatsProblem ? <Note text="Add friends or join a room to share in chats." /> : null}
            {shown.map((option) => {
              const on = picked.has(targetKey(option.target));
              return (
                <PressableScale
                  key={targetKey(option.target)}
                  onPress={() => toggle(option)}
                  highlight
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: on }}
                  accessibilityLabel={`${option.name}, ${option.detail}`}
                  style={styles.option}>
                  {option.target.kind === 'friend' ? (
                    <Avatar name={option.name} url={option.avatar} size={36} />
                  ) : (
                    <IconTile icon="people" accent={moduleAccent.chat} size={36} />
                  )}
                  <View style={styles.flex}>
                    <AppText variant="bodyStrong">
                      {option.name}
                    </AppText>
                    <AppText variant="caption" color={color.textMuted}>
                      {option.detail}
                    </AppText>
                  </View>
                  <Tick on={on} fg={chatHue.fg} />
                </PressableScale>
              );
            })}
          </>
        )}

        {ready && feedOff && !chatsPaused ? (
          <>
            <Section title="Social Feed" icon="feed" fg={accents[moduleAccent.feed].fg} />
            <Note
              text={
                media?.kind === 'video'
                  ? 'Videos go to chats only. On the feed, post a YouTube or Drive link to it.'
                  : 'Photos sent here go to chats only. To post a photo on the feed, use the Photo button in New post.'
              }
            />
          </>
        ) : ready && feedPaused && !chatsPaused ? (
          <>
            <Section title="Social Feed" icon="feed" fg={accents[moduleAccent.feed].fg} />
            <Note text="Posting on the feed is paused while Study Mode is on. Your live location still goes to the chats you pick." />
          </>
        ) : ready && !feedPaused && !holding ? (
          <>
            <Section title="Social Feed" icon="feed" fg={accents[moduleAccent.feed].fg} />
            <PressableScale
              onPress={() => {
                haptic.select();
                setToFeed((on) => !on);
              }}
              highlight
              accessibilityRole="checkbox"
              accessibilityState={{ checked: toFeed }}
              accessibilityLabel="Post it on the campus feed"
              style={styles.option}>
              <IconTile icon="feed" accent={moduleAccent.feed} size={36} />
              <View style={styles.flex}>
                <AppText variant="bodyStrong">Post on the campus feed</AppText>
                <AppText variant="caption" color={color.textMuted}>
                  With your message, for students across schools
                </AppText>
              </View>
              <Tick on={toFeed} fg={accents[moduleAccent.feed].fg} />
            </PressableScale>
          </>
        ) : null}

        {draft.type !== 'live_location' && !(media && Platform.OS === 'web') ? (
          <>
            <Section title="Other apps" icon="share" fg={hue.fg} />
            <PressableScale onPress={toOtherApps} disabled={!!busy} highlight accessibilityRole="button" accessibilityLabel="Share to other apps" style={styles.option}>
              <IconTile icon="share" accent={look.accent} size={36} />
              <View style={styles.flex}>
                <AppText variant="bodyStrong">{busy === 'apps' ? 'Getting it ready…' : 'WhatsApp, Telegram, SMS and more'}</AppText>
                <AppText variant="caption" color={color.textMuted}>
                  {media
                    ? `Sends the ${media.kind} itself`
                    : 'pdf' in input && Platform.OS !== 'web'
                      ? 'Sends the PDF file itself'
                      : draft.type === 'link'
                        ? 'The link with its title'
                        : 'A short summary with a link back into SchoolVault'}
                </AppText>
              </View>
              <Icon name="forward" size={18} color={color.textMuted} />
            </PressableScale>
            {copyText ? (
              <View style={styles.copy}>
                <AppText variant="small" selectable>
                  {copyText}
                </AppText>
                <Button
                  label="Copy"
                  icon="copy"
                  variant="secondary"
                  compact
                  onPress={() => {
                    Clipboard.setStringAsync(copyText).catch(() => {});
                    haptic.success();
                    setDone('Copied. Paste it wherever you like.');
                  }}
                />
              </View>
            ) : null}
          </>
        ) : null}
      </ScrollView>
    </BottomSheet>
  );
}

function Section({ title, icon, fg }: { title: string; icon: 'chat' | 'feed' | 'share'; fg: string }) {
  const styles = useStyles();
  return (
    <View style={styles.section}>
      <Icon name={icon} size={14} color={fg} />
      <AppText variant="eyebrow" color={fg} accessibilityRole="header">
        {title}
      </AppText>
    </View>
  );
}

function Note({ text }: { text: string }) {
  const { color } = useTokens();
  return (
    <AppText variant="small" color={color.textMuted}>
      {text}
    </AppText>
  );
}

function Tick({ on, fg }: { on: boolean; fg: string }) {
  const { color } = useTokens();
  const styles = useStyles();
  return (
    <View style={[styles.tick, on ? { backgroundColor: fg, borderColor: fg } : { borderColor: color.borderStrong }]}>
      {on ? <Icon name="check" size={14} color={color.bg} /> : null}
    </View>
  );
}

const useStyles = createStyles((_c, _scheme, { color }) => ({
  body: { gap: space.sm, paddingBottom: space.lg },
  footer: { gap: space.sm, paddingHorizontal: space.gutter, paddingTop: space.sm },
  doneRow: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  flex: { flex: 1, minWidth: 0 },
  section: { flexDirection: 'row', alignItems: 'center', gap: space.xs, marginTop: space.md },
  gate: { gap: space.sm, alignItems: 'flex-start' },
  option: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.sm, paddingHorizontal: space.xs, borderRadius: radius.button },
  tick: { width: 24, height: 24, borderRadius: 12, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  copy: { gap: space.sm, padding: space.md, borderRadius: radius.input, backgroundColor: color.fill, alignItems: 'flex-start' },
}));
