/**
 * The profile side panel, opened from the shield at the top left of every tab: who you are,
 * the workspace switcher (Applicant, Undergraduate, Postgraduate, Lecturer), your school and
 * its portal, your workspace's tools, and the features everyone keeps whatever the workspace.
 */
import { router, type Href } from 'expo-router';
import { useSyncExternalStore } from 'react';
import { AccessibilityInfo, ScrollView, StyleSheet, View } from 'react-native';

import { openAssistant } from '@/components/ai';
import { AppearancePicker } from '@/components/appearance-picker';
import { Icon, type IconName } from '@/components/icon';
import { StudyModeCard } from '@/components/study-mode';
import { AppText } from '@/components/text';
import { getInstitution } from '@/data/institutions';
import { activeSchoolIdOf } from '@/hooks/use-active-school';
import {
  schoolWord,
  switchWorkspacePatch,
  workspaceOf,
  WORKSPACE_INFO,
  WORKSPACE_SHORTCUTS,
  WORKSPACES,
  type Shortcut,
} from '@/services/roles';
import { SUGGESTIONS_ROOM_HREF } from '@/services/social/suggestions';
import { useStore } from '@/store/app-store';
import { useSocial } from '@/store/social-store';
import type { Workspace } from '@/store/types';
import { createStyles, useTokens } from '@/theme';
import { moduleAccent, radius, space, tint, type AccentName } from '@/theme/tokens';
import { Avatar } from '@/ui/avatar';
import { IconButton } from '@/ui/button';
import { Monogram } from '@/ui/emblems';
import { IconTile } from '@/ui/icon-tile';
import { PressableScale } from '@/ui/pressable-scale';
import { SidePanel } from '@/ui/side-panel';
import { haptic } from '@/utils/haptics';
import { levelText } from '@/utils/profile';
import { ACTION_INFO, openSchoolAction } from '@/utils/portalResolver';
import { STORE_BUILD } from '@/utils/storeBuild';

let open = false;
const listeners = new Set<() => void>();

function setOpen(value: boolean) {
  if (open === value) return;
  open = value;
  for (const listener of listeners) listener();
}

/** Opens the profile panel over the current screen. */
export function openProfilePanel() {
  setOpen(true);
}

export function closeProfilePanel() {
  setOpen(false);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const isOpen = () => open;

/** Mounted once, in the root layout. */
export function ProfilePanelHost() {
  const visible = useSyncExternalStore(subscribe, isOpen, isOpen);
  return (
    <SidePanel visible={visible} onClose={closeProfilePanel} label="Profile, workspace and school">
      <ProfilePanel />
    </SidePanel>
  );
}

/** Universal features: everyone has these, whichever workspace is in front. */
const EVERYONE: { label: string; detail: string; icon: IconName; accent: AccentName; go: () => void }[] = [
  { label: 'Campus Social', detail: 'Feed, posts and school news', icon: 'feed', accent: moduleAccent.feed, go: () => router.navigate('/feed') },
  { label: 'Chat and study rooms', detail: 'Your school room, Lounge, Study Help and more', icon: 'chat', accent: moduleAccent.rooms, go: () => router.push('/social/rooms') },
  {
    label: 'Suggestions & App Reports',
    detail: 'Suggest a feature or report a bug',
    icon: 'lightbulb',
    accent: moduleAccent.suggestions,
    go: () => router.push(SUGGESTIONS_ROOM_HREF),
  },
  { label: 'Help Center', detail: 'Step-by-step guides for every feature', icon: 'info', accent: moduleAccent.help, go: () => router.push('/help') },
  { label: 'Friends and private chats', detail: 'Requests, friends and messages', icon: 'people', accent: moduleAccent.chat, go: () => router.push('/social/friends') },
  { label: 'Study Notebook', detail: 'Files, photos and links, studied with AI', icon: 'notebook', accent: moduleAccent.notebook, go: () => router.push('/notebook') },
  { label: 'SchoolVault AI', detail: 'Ask anything, or have it open a tool', icon: 'sparkles', accent: moduleAccent.ai, go: () => openAssistant({ screen: 'Profile panel' }) },
  { label: 'Timetable and planner', detail: 'Classes, reminders and calendar blocks', icon: 'calendar', accent: moduleAccent.timetable, go: () => router.push('/timetable') },
  { label: 'Reading timer', detail: 'Focus sessions and your daily goal', icon: 'timer', accent: moduleAccent.study, go: () => router.push('/reading') },
  { label: 'Campus map', detail: 'Buildings, landmarks and walking routes', icon: 'map', accent: moduleAccent.map, go: () => router.push('/campus') },
];

function ProfilePanel() {
  const { accents, color } = useTokens();
  const styles = useStyles();
  const { data, dispatch } = useStore();
  const social = useSocial();
  const workspace = workspaceOf(data.profile);
  const school = getInstitution(data.profile.schoolId);
  const browsing = getInstitution(activeSchoolIdOf(data));
  const name = social.profile?.display_name || data.profile.name || 'Your profile';
  const line = [levelText(data.profile.level), school?.acronym].filter(Boolean).join(' · ');

  /** Closes the panel, then goes: the screen opens under it as it slides away. */
  const go = (action: () => void) => {
    haptic.tap();
    closeProfilePanel();
    action();
  };
  const openHref = (href: Href) => go(() => router.push(href));

  const pick = (next: Workspace) => {
    if (next === workspace) return;
    haptic.select();
    dispatch({ type: 'profile', patch: switchWorkspacePatch(data.profile, next) });
    AccessibilityInfo.announceForAccessibility(`${WORKSPACE_INFO[next].label} workspace. ${WORKSPACE_INFO[next].hub} is in front.`);
  };

  const runShortcut = (shortcut: Shortcut) => {
    if (shortcut.portal) {
      const target = browsing ?? school;
      if (target) go(() => openSchoolAction(target, shortcut.portal!));
      else openHref('/school-hub');
      return;
    }
    if (shortcut.href) openHref(shortcut.href);
  };

  const info = workspace ? WORKSPACE_INFO[workspace] : null;

  return (
    <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
      <View style={styles.head}>
        <PressableScale onPress={() => openHref('/settings')} accessibilityLabel={`${name}. Edit your profile`} style={styles.me}>
          <Avatar name={name} url={social.profile?.avatar_url} size={52} ring={!!info} />
          <View style={styles.flex}>
            <AppText variant="heading">
              {name}
            </AppText>
            <AppText variant="small">
              {social.profile?.username ? `@${social.profile.username}` : line || 'Tap to set up your profile'}
              {social.profile?.username && line ? ` · ${line}` : ''}
            </AppText>
          </View>
        </PressableScale>
        <IconButton icon="close" label="Close" variant="surface" size={36} onPress={closeProfilePanel} />
      </View>

      <StudyModeCard onOpen={() => openHref('/study-mode')} />

      <View style={styles.section}>
        <AppText variant="eyebrow" accessibilityRole="header">
          I&apos;m using School Vault as
        </AppText>
        <View style={styles.roles} accessibilityRole="radiogroup">
          {WORKSPACES.map((w) => {
            const item = WORKSPACE_INFO[w];
            const selected = w === workspace;
            const hue = accents[item.accent];
            return (
              <PressableScale
                key={w}
                scaleTo={0.96}
                onPress={() => pick(w)}
                accessibilityRole="radio"
                accessibilityState={{ selected }}
                accessibilityLabel={`${item.label}: ${item.who}`}
                style={[styles.role, selected && { backgroundColor: tint(item.accent, 0.2) }]}>
                <View style={styles.roleTop}>
                  <IconTile icon={item.icon} accent={item.accent} size={34} />
                  {selected ? <Icon name="checkCircle" size={18} color={hue.fg} /> : null}
                </View>
                <AppText variant="bodyStrong">
                  {item.label}
                </AppText>
                <AppText variant="caption">
                  {item.who}
                </AppText>
              </PressableScale>
            );
          })}
        </View>
        {!info ? (
          <AppText variant="small" color={color.textMuted}>
            Pick one and the app shows what you need: everything stays one tap away.
          </AppText>
        ) : null}
      </View>

      {info && workspace ? (
        <View style={styles.section}>
          <PressableScale
            scaleTo={0.98}
            onPress={() => openHref(info.href)}
            accessibilityLabel={`Open ${info.hub}. ${info.blurb}`}
            style={[styles.hub, { backgroundColor: tint(info.accent, 0.2) }]}>
            <View style={styles.flex}>
              <AppText variant="eyebrow" color={accents[info.accent].fg}>
                Your workspace
              </AppText>
              <AppText variant="heading">{info.hub}</AppText>
              <AppText variant="small">
                {info.blurb}
              </AppText>
            </View>
            <Icon name="arrowRight" size={20} color={accents[info.accent].fg} />
          </PressableScale>
          <View style={styles.group}>
            {WORKSPACE_SHORTCUTS[workspace].map((shortcut, i) => (
              <Row
                key={shortcut.label}
                first={i === 0}
                icon={shortcut.icon}
                accent={info.accent}
                label={shortcut.portal && (browsing ?? school) ? `${(browsing ?? school)!.acronym} ${ACTION_INFO[shortcut.portal].label.toLowerCase()}` : shortcut.label}
                detail={shortcut.detail}
                onPress={() => runShortcut(shortcut)}
              />
            ))}
            {workspace === 'applicant' ? (
              <Row
                first={false}
                icon="ticket"
                accent={info.accent}
                label={STORE_BUILD ? 'My packages' : 'Packages & access codes'}
                detail={STORE_BUILD ? 'What your packages cover' : 'Your packages, redeem a code, codes for your students'}
                onPress={() => openHref('/billing')}
              />
            ) : null}
          </View>
        </View>
      ) : null}

      <View style={styles.section}>
        <AppText variant="eyebrow" accessibilityRole="header">
          {schoolWord(workspace)}
        </AppText>
        <PressableScale
          scaleTo={0.98}
          onPress={() => openHref(school ? { pathname: '/school/[id]', params: { id: school.id } } : '/school-hub')}
          accessibilityLabel={school ? `${school.name}. Its four portals and pages` : 'Choose your school'}
          style={styles.school}>
          {school ? <Monogram text={school.acronym || school.name} size={40} accent={moduleAccent.directory} /> : <IconTile icon="school" accent={moduleAccent.directory} size={40} />}
          <View style={styles.flex}>
            <AppText variant="bodyStrong">
              {school ? school.name : 'Choose your school'}
            </AppText>
            <AppText variant="small">
              {browsing && school && browsing.id !== school.id ? `Browsing ${browsing.acronym}` : school ? 'Portals, news and campus map' : 'Over 800 universities, polytechnics and colleges'}
            </AppText>
          </View>
          <Icon name="chevronRight" size={14} color={color.textMuted} />
        </PressableScale>
        <PressableScale onPress={() => openHref('/school-hub')} accessibilityLabel="Switch school" hitSlop={8} style={styles.link}>
          <Icon name="layers" size={14} color={accents[moduleAccent.directory].fg} />
          <AppText variant="smallStrong" color={accents[moduleAccent.directory].fg}>
            {school ? 'Switch school' : 'Find your school'}
          </AppText>
        </PressableScale>
      </View>

      <View style={styles.section}>
        <AppText variant="eyebrow" accessibilityRole="header">
          For everyone
        </AppText>
        <View style={styles.group}>
          {EVERYONE.map((item, i) => (
            <Row key={item.label} first={i === 0} icon={item.icon} accent={item.accent} label={item.label} detail={item.detail} onPress={() => go(item.go)} />
          ))}
        </View>
      </View>

      <View style={styles.section}>
        <AppText variant="eyebrow" accessibilityRole="header">
          Appearance
        </AppText>
        <AppearancePicker compact />
      </View>

      <View style={styles.footer}>
        <PressableScale onPress={() => go(() => router.navigate('/vault'))} accessibilityLabel="My Vault" style={styles.footerButton}>
          <Icon name="vault" size={18} color={color.text} />
          <AppText variant="label">My Vault</AppText>
        </PressableScale>
        <PressableScale onPress={() => openHref('/settings')} accessibilityLabel="Settings" style={styles.footerButton}>
          <Icon name="settings" size={18} color={color.text} />
          <AppText variant="label">Settings</AppText>
        </PressableScale>
      </View>
    </ScrollView>
  );
}

function Row({
  icon,
  accent,
  label,
  detail,
  first,
  onPress,
}: {
  icon: IconName;
  accent: AccentName;
  label: string;
  detail: string;
  first: boolean;
  onPress: () => void;
}) {
  const { color } = useTokens();
  const styles = useStyles();
  return (
    <PressableScale highlight scaleTo={0.98} onPress={onPress} accessibilityLabel={`${label}. ${detail}`} style={[styles.row, !first && styles.rowDivider]}>
      <IconTile icon={icon} accent={accent} size={34} />
      <View style={styles.flex}>
        <AppText variant="bodyStrong">
          {label}
        </AppText>
        <AppText variant="caption">
          {detail}
        </AppText>
      </View>
      <Icon name="chevronRight" size={14} color={color.textMuted} />
    </PressableScale>
  );
}

const useStyles = createStyles((_c, _scheme, { color }) => ({
  flex: { flex: 1 },
  content: { padding: space.lg, gap: space.xl, paddingBottom: space.xxl },
  head: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  me: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.md },
  section: { gap: space.sm },
  roles: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  role: {
    flexBasis: '47%',
    flexGrow: 1,
    gap: space.xxs,
    padding: space.md,
    borderRadius: radius.card,
    backgroundColor: color.fill,
  },
  roleTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: space.xs },
  hub: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.lg, borderRadius: radius.card },
  group: { borderRadius: radius.card, backgroundColor: color.fill, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.md, paddingVertical: space.sm, minHeight: 56 },
  rowDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: color.border },
  school: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    padding: space.md,
    borderRadius: radius.card,
    backgroundColor: color.fill,
  },
  link: { flexDirection: 'row', alignItems: 'center', gap: space.xs, alignSelf: 'flex-start', paddingVertical: space.xs },
  footer: { flexDirection: 'row', gap: space.sm },
  footerButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space.sm,
    minHeight: 48,
    borderRadius: radius.button,
    backgroundColor: color.fill,
  },
}));
