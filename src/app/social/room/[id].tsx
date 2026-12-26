import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { MapRequestLink } from '@/components/campus/community';
import { ChatThread, shareOfRow, withOutbox, type ThreadMessage } from '@/components/chat-thread';
import { Icon } from '@/components/icon';
import { Backdrop, Screen, StackHeader } from '@/components/screen';
import { AttachSheet } from '@/components/share/attach-sheet';
import { useChatShares } from '@/components/share/use-chat-shares';
import { useKeyboardInset } from '@/hooks/use-keyboard-inset';
import { useNow } from '@/hooks/use-now';
import { ErrorNote, LinkRuleNote, MenuSheet, OfflineNote, openProfile, ReportSheet, SocialGate, type MenuItem } from '@/components/social';
import { withStudyMode } from '@/components/study-mode';
import { AppText } from '@/components/text';
import { TextField } from '@/components/ui';
import { toSocialError } from '@/services/social/client';
import { friendName } from '@/services/social/friends';
import { block } from '@/services/social/moderation';
import { fetchAuthors } from '@/services/social/profiles';
import { deleteMessage, loadMessages, loadRooms, MESSAGE_PAGE, roomName, sendMessage, subscribeToRoom } from '@/services/social/rooms';
import type { AuthorSummary, ChatMessage, ReportTarget } from '@/services/social/types';
import {
  AREA_INFO,
  isReportArea,
  isSuggestionTag,
  REPORT_AREAS,
  REPORT_KINDS,
  SUGGESTION_GUIDELINES,
  SUGGESTION_TAGS,
  SUGGESTIONS_ROOM_DESCRIPTION,
  SUGGESTIONS_ROOM_ID,
  SUGGESTIONS_ROOM_NAME,
  TAG_INFO,
  type ReportArea,
  type ReportKind,
  type SuggestionTag,
} from '@/services/social/suggestions';
import { contentLinkRule, normalizeLink } from '@/services/social/validate';
import { useSocial } from '@/store/social-store';
import { createStyles, useMotion, useTokens } from '@/theme';
import { fadeIn, fadeOut } from '@/theme/motion';
import { alpha, moduleAccent, radius, size, softShadow, space } from '@/theme/tokens';
import { Avatar } from '@/ui/avatar';
import { IconButton } from '@/ui/button';
import { Composer } from '@/ui/chat';
import { Chip, ChipBar } from '@/ui/chip';
import { PressableScale } from '@/ui/pressable-scale';
import { StatusPill } from '@/ui/badges';
import { confirmAction } from '@/utils/confirm';
import { haptic } from '@/utils/haptics';
import { emailSupport } from '@/utils/support';

/** A live chat room. New messages arrive over Supabase Realtime; older ones load on scroll. */
function RoomScreen() {
  const { id, name } = useLocalSearchParams<{ id: string; name?: string }>();
  const social = useSocial();
  // A room opened from a link, a shared card or a live location banner comes without its name.
  const [found, setFound] = useState<{ id: string; name: string | null } | null>(null);
  useEffect(() => {
    if (name || id === SUGGESTIONS_ROOM_ID) return;
    let alive = true;
    void roomName(id).then((value) => {
      if (alive) setFound({ id, name: value });
    });
    return () => {
      alive = false;
    };
  }, [id, name]);
  // Older links name the Suggestions room "Suggestions": it always shows its official name.
  const title = id === SUGGESTIONS_ROOM_ID ? SUGGESTIONS_ROOM_NAME : name || (found?.id === id ? found.name : null) || 'Chat room';
  if (!social.configured || !social.userId || !social.profile) {
    return (
      <Screen header={<StackHeader title={title} ai={false} />}>
        <SocialGate>{null}</SocialGate>
      </Screen>
    );
  }
  return <RoomChat key={id} id={id} name={title} />;
}

/** How recently someone must have written to count as active in the room. */
const ACTIVE_MS = 10 * 60_000;

function RoomChat({ id, name }: { id: string; name: string }) {
  const { accents, color } = useTokens();
  const CHAT = accents[moduleAccent.chat];
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardInset();
  const motion = useMotion();
  const social = useSocial();
  const me = social.userId!;
  const now = useNow().getTime();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'older'>('loading');
  const [hasOlder, setHasOlder] = useState(false);
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [link, setLink] = useState('');
  const [showLink, setShowLink] = useState(false);
  const [expanded, setExpanded] = useState(true);
  const [topic, setTopic] = useState<string | null>(null);
  const [toast, setToast] = useState(true);
  const [menu, setMenu] = useState<{ title: string; items: MenuItem[] } | null>(null);
  const [reporting, setReporting] = useState<{ kind: ReportTarget; id: string; label: string } | null>(null);
  const [attaching, setAttaching] = useState(false);
  // Suggestions & App Reports: a type and the part of the app for the next message, filters for
  // the thread, and whether the server has the room yet (it comes with a database update).
  const suggestions = id === SUGGESTIONS_ROOM_ID;
  const [tag, setTag] = useState<ReportKind | null>(null);
  const [area, setArea] = useState<ReportArea | null>(null);
  const [filter, setFilter] = useState<SuggestionTag | 'all'>('all');
  const [areaFilter, setAreaFilter] = useState<ReportArea | 'all'>('all');
  const [roomMissing, setRoomMissing] = useState(false);
  const authors = useRef(new Map<string, AuthorSummary>());
  const mine = id.startsWith('school-');
  const profile = social.profile!;
  const myAuthor: AuthorSummary = { id: me, username: profile.username, display_name: profile.display_name, avatar_url: profile.avatar_url, school_name: profile.school_name };
  const target = useMemo(() => ({ kind: 'room' as const, id, name }), [id, name]);

  // Shares sent to this room: waiting ones show as "Sending…"; a delivered one joins the chat at once.
  const waiting = useChatShares(target, { id: me, name: friendName(profile), avatar: profile.avatar_url }, (row) =>
    setMessages((list) => (list.some((m) => m.id === row.id) ? list : [...list, { ...row, room_id: id, author_id: me, link_url: null, hidden: false, author: myAuthor }])),
  );

  const remember = (list: ChatMessage[]) => {
    for (const m of list) if (m.author) authors.current.set(m.author.id, m.author);
  };

  useEffect(() => {
    let alive = true;
    loadMessages(id)
      .then((result) => {
        if (!alive) return;
        remember(result.messages);
        // Anything that arrived while loading (live, or a share just delivered) stays.
        setMessages((list) => [...result.messages, ...list.filter((m) => !result.messages.some((r) => r.id === m.id))]);
        setOffline(result.offline);
        setHasOlder(!result.offline && result.messages.length === MESSAGE_PAGE);
      })
      .catch((e: unknown) => {
        if (alive) setError(toSocialError(e).message);
      })
      .finally(() => {
        if (alive) setStatus('ready');
      });
    // The room's topic, for the pinned card (the list of rooms is saved on the phone).
    loadRooms(null)
      .then(({ rooms, offline: saved }) => {
        const room = rooms.find((r) => r.id === id);
        if (!alive) return;
        setTopic(room?.description ?? (suggestions ? SUGGESTIONS_ROOM_DESCRIPTION : mine ? 'Only students of your school can read and write here.' : null));
        if (suggestions && !room && !saved) setRoomMissing(true);
      })
      .catch(() => {
        if (alive && mine) setTopic('Only students of your school can read and write here.');
        if (alive && suggestions) setTopic(SUGGESTIONS_ROOM_DESCRIPTION);
      });
    const stop = subscribeToRoom(id, async (row) => {
      let author = authors.current.get(row.author_id) ?? null;
      if (!author) {
        author = (await fetchAuthors([row.author_id]).catch(() => []))[0] ?? null;
        if (author) authors.current.set(author.id, author);
      }
      if (!alive) return;
      const incoming: ChatMessage = { ...row, author };
      setMessages((list) => {
        if (list.some((m) => m.id === incoming.id)) return list;
        // Our own message, echoed back: it replaces the copy waiting on screen.
        const waiting = list.findIndex((m) => m.pending && m.author_id === incoming.author_id && m.body === incoming.body);
        if (waiting >= 0) return list.map((m, i) => (i === waiting ? incoming : m));
        return [...list, incoming];
      });
    });
    // "Say hi" fits a chat room, not a place for reports.
    const hideToast = setTimeout(() => setToast(false), suggestions ? 0 : 4500);
    return () => {
      alive = false;
      stop();
      clearTimeout(hideToast);
    };
  }, [id, mine, suggestions]);

  const loadOlder = () => {
    const first = messages.find((m) => !m.pending);
    if (!first || !hasOlder || status !== 'ready') return;
    setStatus('older');
    loadMessages(id, first.created_at)
      .then((result) => {
        remember(result.messages);
        setMessages((list) => [...result.messages.filter((m) => !list.some((x) => x.id === m.id)), ...list]);
        setHasOlder(result.messages.length === MESSAGE_PAGE);
      })
      .catch((e: unknown) => setError(toSocialError(e).message))
      .finally(() => setStatus('ready'));
  };

  const typedLink = link.trim();
  const linkUrl = typedLink ? normalizeLink(typedLink) : null;
  // A payment, checkout or shortened link, in the text or the link box: said as it's typed.
  const linkRule = contentLinkRule(linkUrl, text);

  const send = () => {
    const body = text.trim();
    if (!social.online || !body || linkRule) return;
    if (typedLink && !linkUrl) {
      setError('Links must be web addresses starting with http:// or https://.');
      return;
    }
    const tempId = `pending-${Date.now()}`;
    const sentTag = suggestions ? tag : null;
    const sentArea = sentTag ? area : null;
    const pending: ChatMessage = {
      id: tempId,
      room_id: id,
      author_id: me,
      body,
      link_url: linkUrl,
      hidden: false,
      created_at: new Date().toISOString(),
      author: myAuthor,
      pending: true,
      tag: sentTag,
      area: sentArea,
    };
    setMessages((list) => [...list, pending]);
    setText('');
    setLink('');
    setShowLink(false);
    setError(null);
    setToast(false);
    setExpanded(false);
    setTag(null);
    setArea(null);
    sendMessage(id, body, linkUrl ?? undefined, sentTag, sentArea)
      .then((saved) => {
        haptic.tap();
        setMessages((list) => {
          const without = list.filter((m) => m.id !== tempId);
          return without.some((m) => m.id === saved.id) ? without : [...without, saved];
        });
      })
      .catch((e: unknown) => {
        haptic.error();
        setMessages((list) => list.filter((m) => m.id !== tempId));
        setText(body);
        setTag(sentTag);
        setArea(sentArea);
        setError(toSocialError(e).message);
      });
  };

  const messageMenu = (item: ThreadMessage) => {
    const message = messages.find((m) => m.id === item.id);
    if (!message || message.pending) return;
    const username = message.author?.username ?? 'student';
    const items: MenuItem[] =
      message.author_id === me
        ? [
            {
              label: 'Delete message',
              icon: 'trash',
              tone: 'danger',
              onPress: async () => {
                try {
                  await deleteMessage(message.id);
                  setMessages((list) => list.filter((m) => m.id !== message.id));
                } catch (e) {
                  setError(toSocialError(e).message);
                }
              },
            },
          ]
        : [
            { label: `Open @${username}'s profile`, icon: 'person', onPress: () => openProfile(message.author_id) },
            { label: 'Report message', icon: 'flag', onPress: () => setReporting({ kind: 'message', id: message.id, label: 'message' }) },
            {
              label: `Block @${username}`,
              icon: 'lock',
              tone: 'danger',
              onPress: async () => {
                if (!(await confirmAction(`Block @${username}?`, "You won't see each other's messages, posts or comments. They aren't told.", 'Block'))) return;
                try {
                  await block(message.author_id);
                  setMessages((list) => list.filter((m) => m.author_id !== message.author_id));
                } catch (e) {
                  setError(toSocialError(e).message);
                }
              },
            },
          ];
    setMenu({ title: 'Message', items });
  };

  const ofType = useMemo(() => (filter === 'all' ? messages : messages.filter((m) => m.tag === filter)), [messages, filter]);
  const thread: ThreadMessage[] = useMemo(
    () =>
      (areaFilter === 'all' ? ofType : ofType.filter((m) => m.area === areaFilter)).map((m) => ({
        id: m.id,
        body: m.body,
        link_url: m.link_url,
        created_at: m.created_at,
        mine: m.author_id === me,
        authorId: m.author_id,
        authorName: m.author ? friendName(m.author) : 'Student',
        authorAvatar: m.author?.avatar_url,
        pending: m.pending,
        share: shareOfRow(m),
        card: m.map_report_id ? <MapRequestLink requestId={m.map_report_id} /> : undefined,
        badges: [
          ...(isSuggestionTag(m.tag) ? [TAG_INFO[m.tag]] : []),
          ...(isReportArea(m.area) ? [{ ...AREA_INFO[m.area], accent: moduleAccent.suggestions }] : []),
        ],
      })),
    [ofType, me, areaFilter],
  );
  const tagCounts = useMemo(() => {
    const counts: Partial<Record<SuggestionTag, number>> = {};
    for (const m of messages) if (isSuggestionTag(m.tag)) counts[m.tag] = (counts[m.tag] ?? 0) + 1;
    return counts;
  }, [messages]);
  // Areas among the messages of the chosen type, for the second row of filters.
  const areaCounts = useMemo(() => {
    const counts = new Map<ReportArea, number>();
    for (const m of ofType) if (isReportArea(m.area)) counts.set(m.area, (counts.get(m.area) ?? 0) + 1);
    return REPORT_AREAS.filter((a) => counts.has(a)).map((a) => ({ value: a, label: AREA_INFO[a].label, icon: AREA_INFO[a].icon, count: counts.get(a) }));
  }, [ofType]);
  const shown = withOutbox(thread, waiting);

  // Who's been talking, most recent first; those who wrote in the last few minutes get a ring.
  const people = useMemo(() => {
    const seen = new Map<string, { author: AuthorSummary; at: number }>();
    for (let i = messages.length - 1; i >= 0 && seen.size < 8; i--) {
      const m = messages[i]!;
      if (m.author && !seen.has(m.author_id)) seen.set(m.author_id, { author: m.author, at: Date.parse(m.created_at) });
    }
    return [...seen.values()];
  }, [messages]);

  return (
    <Backdrop>
      {/* Padded by exactly as much as the keyboard covers, so the composer sits right on top of it. */}
      <View style={[styles.flex, { paddingBottom: keyboard.inset }]}>
        <View style={[styles.flex, { paddingTop: insets.top }]}>
          <View style={styles.top}>
            <IconButton
              icon={expanded ? 'chevronUp' : 'chevronDown'}
              label={expanded ? 'Hide the room details' : 'Show the room details'}
              variant="ghost"
              onPress={() => setExpanded((v) => !v)}
            />
            <View style={styles.flex} />
            <PressableScale
              scaleTo={0.95}
              onPress={() => (router.canGoBack() ? router.back() : router.replace('/social/rooms'))}
              accessibilityLabel="Leave the room"
              style={styles.leave}>
              <Icon name="logoutDoor" size={16} color={color.warning} />
              <AppText variant="label" color={color.warning}>
                Leave
              </AppText>
            </PressableScale>
          </View>

          {/* The title, details, filters and notes scroll inside a box that gives way first when the
              keyboard leaves little room, so they never push the message box under it. */}
          <ScrollView
            style={styles.head}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            accessibilityLabel="Room details">
            <View style={styles.titleBlock}>
              <View style={styles.kicker}>
                <Icon name={mine ? 'school' : 'globe'} size={13} color={color.textMuted} />
                <AppText variant="caption" color={color.textMuted}>
                  {mine ? 'Your school' : 'Every school'} · {offline ? 'Offline, saved messages' : 'Live chat'}
                </AppText>
              </View>
              <AppText variant="title">
                {name}
              </AppText>
            </View>

            {expanded ? (
              <Animated.View entering={fadeIn(motion)} exiting={fadeOut(motion)} style={styles.details}>
                {suggestions ? (
                  <View style={styles.guidelines}>
                    <View style={styles.pills}>
                      <StatusPill label="Official" icon="verified" accent={moduleAccent.suggestions} />
                      <StatusPill label="Pinned" icon="pin" accent={moduleAccent.suggestions} />
                    </View>
                    <AppText variant="caption" color={color.text}>
                      {topic ?? SUGGESTIONS_ROOM_DESCRIPTION}
                    </AppText>
                    <AppText variant="smallStrong">Community guidelines</AppText>
                    {SUGGESTION_GUIDELINES.map((line) => (
                      <View key={line} style={styles.guideline}>
                        <View style={[styles.dot, { backgroundColor: accents[moduleAccent.suggestions].fg }]} />
                        <AppText variant="caption" style={styles.flex}>
                          {line}
                        </AppText>
                      </View>
                    ))}
                    <PressableScale
                      scaleTo={0.97}
                      onPress={() => void emailSupport()}
                      accessibilityLabel="Email School Vault support"
                      style={styles.supportLink}>
                      <Icon name="mail" size={14} color={accents[moduleAccent.suggestions].fg} />
                      <AppText variant="label" color={accents[moduleAccent.suggestions].fg}>
                        Email support instead
                      </AppText>
                    </PressableScale>
                  </View>
                ) : topic ? (
                  <View style={styles.pinned}>
                    <Icon name="megaphone" size={18} color={CHAT.fg} />
                    <AppText variant="caption" color={color.text} style={styles.flex}>
                      {topic}
                    </AppText>
                  </View>
                ) : null}
                {people.length ? (
                  <View style={styles.people}>
                    {people.map(({ author, at }) => {
                      const who = friendName(author);
                      const active = now - at < ACTIVE_MS;
                      return (
                        <PressableScale
                          key={author.id}
                          scaleTo={0.95}
                          onPress={() => openProfile(author.id)}
                          accessibilityLabel={`${who}${active ? ', active now' : ''}`}
                          style={styles.person}>
                          <Avatar name={who} url={author.avatar_url} size={44} ring={active} />
                          <AppText variant="caption" color={author.id === me ? CHAT.fg : color.textMuted} style={styles.personName}>
                            {author.id === me ? 'You' : who.replace(/^@/, '').split(/\s+/)[0]}
                          </AppText>
                        </PressableScale>
                      );
                    })}
                  </View>
                ) : null}
              </Animated.View>
            ) : null}

            {suggestions ? (
              <ChipBar
                items={[
                  { value: 'all' as const, label: 'All' },
                  // Suggestions and Bug reports always; the older Portal and Study tags only when used.
                  ...SUGGESTION_TAGS.filter((t) => (REPORT_KINDS as readonly SuggestionTag[]).includes(t) || tagCounts[t]).map((t) => ({
                    value: t,
                    label: TAG_INFO[t].plural,
                    icon: TAG_INFO[t].icon,
                    count: tagCounts[t],
                  })),
                ]}
                value={filter}
                onChange={(next) => {
                  setFilter(next);
                  setAreaFilter('all');
                }}
                accent={moduleAccent.suggestions}
                accessibilityLabel="Show messages by type"
                style={styles.filters}
              />
            ) : null}
            {suggestions && areaCounts.length ? (
              <ChipBar
                items={[{ value: 'all' as const, label: 'Every part of the app' }, ...areaCounts]}
                value={areaFilter}
                onChange={setAreaFilter}
                accent={moduleAccent.suggestions}
                accessibilityLabel="Show messages by part of the app"
                style={styles.filters}
              />
            ) : null}

            {offline ? (
              <View style={styles.banner}>
                <OfflineNote text="You're offline. New messages appear when you're back online." />
              </View>
            ) : null}
            {roomMissing ? (
              <View style={styles.banner}>
                <ErrorNote message="The Suggestions & App Reports room isn't on the server yet. It arrives with the latest database update (see docs/social-setup.md)." />
              </View>
            ) : null}
          </ScrollView>

          <ChatThread
            messages={shown}
            loading={status === 'loading'}
            loadingOlder={status === 'older'}
            hasOlder={hasOlder}
            onLoadOlder={loadOlder}
            onMessageMenu={messageMenu}
            onOpenProfile={openProfile}
            showNames
          />

          <View style={[styles.dock, { paddingBottom: keyboard.open ? space.sm : Math.max(insets.bottom, space.sm) }]}>
            {toast && status !== 'loading' ? (
              <Animated.View entering={fadeIn(motion)} exiting={fadeOut(motion)} style={styles.toast}>
                <Avatar name={friendName(social.profile)} url={social.profile?.avatar_url} size={24} />
                <AppText variant="caption" color={color.text} style={styles.flex}>
                  You joined {name}
                </AppText>
                <PressableScale
                  scaleTo={0.95}
                  onPress={() => {
                    setText('Hi everyone! 👋');
                    setToast(false);
                  }}
                  accessibilityLabel="Say hi"
                  style={styles.sayHi}>
                  <AppText variant="label" color={color.white}>
                    Say hi
                  </AppText>
                </PressableScale>
              </Animated.View>
            ) : null}
            {error ? <ErrorNote message={error} /> : null}
            <LinkRuleNote rule={linkRule} place="posts" />
            {showLink ? (
              <View style={styles.linkRow}>
                <TextField
                  icon="link"
                  value={link}
                  onChangeText={setLink}
                  placeholder="Paste a link (YouTube, Drive, a website)"
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                />
                {typedLink && !linkUrl ? (
                  <AppText variant="caption" color={color.danger}>
                    Not a web link
                  </AppText>
                ) : null}
              </View>
            ) : null}
            {suggestions && !roomMissing ? (
              <View style={styles.tagPicker} accessibilityRole="radiogroup" accessibilityLabel="What is your message? Optional">
                <AppText variant="caption" color={color.textMuted}>
                  Type
                </AppText>
                {REPORT_KINDS.map((t) => (
                  <Chip
                    key={t}
                    label={TAG_INFO[t].label}
                    icon={TAG_INFO[t].icon}
                    accent={TAG_INFO[t].accent}
                    selected={tag === t}
                    onPress={() => {
                      haptic.select();
                      setTag((current) => (current === t ? null : t));
                    }}
                  />
                ))}
              </View>
            ) : null}
            {suggestions && !roomMissing && tag ? (
              <ChipBar
                items={[{ value: 'none' as const, label: 'Any part' }, ...REPORT_AREAS.map((a) => ({ value: a, label: AREA_INFO[a].label, icon: AREA_INFO[a].icon }))]}
                value={area ?? 'none'}
                onChange={(next) => setArea(next === 'none' ? null : next)}
                accent={moduleAccent.suggestions}
                inset={0}
                accessibilityLabel="Which part of the app is it about? Optional"
              />
            ) : null}
            <Composer
              // The details fold away while typing, so the newest messages show above the box.
              onFocus={() => setExpanded(false)}
              value={text}
              onChangeText={(next) => {
                setText(next);
                // The guidelines make way for the conversation once the student starts writing.
                if (suggestions && next && expanded) setExpanded(false);
              }}
              onSend={send}
              onLink={() => {
                // Hiding the link box takes the link away, as its button says.
                if (showLink) setLink('');
                setShowLink(!showLink);
              }}
              linkActive={showLink}
              onAttach={() => setAttaching(true)}
              sendDisabled={!!linkRule}
              placeholder={suggestions ? (tag ? `${TAG_INFO[tag].hint}…` : 'Suggest a feature or report a bug') : `Message ${name}`}
              disabled={!social.online || roomMissing}
              // Shares made offline wait in the outbox and send when the phone is back online.
              attachDisabled={false}
              maxLength={1000}
            />
          </View>
        </View>
      </View>
      <MenuSheet visible={!!menu} title={menu?.title ?? ''} items={menu?.items ?? []} onClose={() => setMenu(null)} accent={moduleAccent.chat} />
      <ReportSheet target={reporting} onClose={() => setReporting(null)} />
      <AttachSheet visible={attaching} onClose={() => setAttaching(false)} to={target} />
    </Backdrop>
  );
}

const useStyles = createStyles((_c, scheme, { color }) => ({
  flex: { flex: 1 },
  top: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: space.sm, paddingTop: space.xs },
  leave: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    minHeight: size.touch - 8,
    paddingHorizontal: space.lg,
    marginRight: space.sm,
    borderRadius: radius.pill,
    backgroundColor: alpha(color.warning, 0.14),
  },
  // A scroll view, so it can shrink: a plain one grows to fill the screen.
  head: { flexGrow: 0, flexShrink: 1 },
  titleBlock: { paddingHorizontal: space.gutter, gap: space.xxs, paddingBottom: space.sm },
  kicker: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  details: { paddingHorizontal: space.gutter, gap: space.md, paddingBottom: space.md },
  pinned: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    padding: space.md,
    borderRadius: radius.card,
    backgroundColor: color.card,
    ...softShadow(scheme),
  },
  people: { flexDirection: 'row', flexWrap: 'wrap', gap: space.md },
  person: { width: 56, alignItems: 'center', gap: space.xs },
  // A first name longer than the cell wraps, centred, under the photo.
  personName: { maxWidth: 56, textAlign: 'center' },
  banner: { paddingHorizontal: space.gutter, paddingBottom: space.sm },
  dock: {
    gap: space.sm,
    paddingHorizontal: space.gutter,
    paddingTop: space.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: color.border,
    backgroundColor: color.surface,
  },
  toast: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingVertical: space.xs,
    paddingLeft: space.sm,
    paddingRight: space.xs,
    borderRadius: radius.pill,
    backgroundColor: color.card,
    ...softShadow(scheme),
  },
  sayHi: { paddingHorizontal: space.md, minHeight: 32, justifyContent: 'center', borderRadius: radius.pill, backgroundColor: color.primary },
  linkRow: { gap: space.xs },
  filters: { paddingBottom: space.xs },
  guidelines: {
    gap: space.sm,
    padding: space.md,
    borderRadius: radius.card,
    backgroundColor: color.card,
    ...softShadow(scheme),
  },
  pills: { flexDirection: 'row', gap: space.xs },
  guideline: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  dot: { width: 5, height: 5, borderRadius: 3, marginTop: 7 },
  supportLink: { flexDirection: 'row', alignItems: 'center', gap: space.xs, alignSelf: 'flex-start', paddingVertical: space.xxs },
  tagPicker: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
}));

export default withStudyMode(RoomScreen, 'rooms');
