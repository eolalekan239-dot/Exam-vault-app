import type { BottomTabBarProps } from 'expo-router/tabs';
import { usePathname } from 'expo-router';
import { useState } from 'react';
import {  } from 'react-native';

import { openAssistant } from '@/components/ai';
import type { IconName } from '@/components/icon';
import { AppText } from '@/components/text';
import { screenLabel } from '@/services/ai/context';
import { WORKSPACE_INFO, workspaceOf } from '@/services/roles';
import { useStudyMode } from '@/services/studyMode';
import { makeId, useStore } from '@/store/app-store';
import { useSocial } from '@/store/social-store';
import { createStyles, useTokens } from '@/theme';
import { moduleAccent, size, type AccentName } from '@/theme/tokens';
import { Icon } from '@/components/icon';
import { dateKey } from '@/ui/calendar';
import { FloatingComposer, type ComposerKind } from '@/ui/floating-composer';
import { FloatingTabBar, type FloatingTab } from '@/ui/floating-tab-bar';
import { PressableScale } from '@/ui/pressable-scale';
import { haptic } from '@/utils/haptics';

/** Each tab lights up in its section's accent (see `moduleAccent` in the tokens). */
const TABS: Record<string, { label: string; icon: IconName; accent: AccentName }> = {
  index: { label: 'Home', icon: 'home', accent: moduleAccent.home },
  questions: { label: 'Questions', icon: 'questions', accent: moduleAccent.exams },
  vault: { label: 'Vault', icon: 'vault', accent: moduleAccent.study },
  'school-hub': { label: 'Schools', icon: 'school', accent: moduleAccent.directory },
  feed: { label: 'Feed', icon: 'feed', accent: moduleAccent.feed },
};

type CaptureKind = 'note' | 'task' | 'ask';

const KINDS: ComposerKind<CaptureKind>[] = [
  { value: 'note', icon: 'note', label: 'Note' },
  { value: 'task', icon: 'checkCircle', label: 'Task for today' },
  { value: 'ask', icon: 'sparkles', label: 'Ask AI' },
];

const PLACEHOLDER: Record<CaptureKind, string> = {
  note: 'Write a note…',
  task: 'What do you need to do today?',
  ask: 'Ask SchoolVault AI anything…',
};

/**
 * The floating tab bar with a round "+" beside it. The "+" opens quick capture: one line that
 * becomes a note, a task on today's calendar, or a question for SchoolVault AI.
 */
export function TabBar({ state, emitter, navigateToTab, insets }: BottomTabBarProps) {
  const { color } = useTokens();
  const styles = useStyles();
  const { data, dispatch } = useStore();
  // The second tab is the workspace's hub: Admission, Questions, Research or Faculty.
  const workspace = workspaceOf(data.profile);
  const hub = workspace && workspace !== 'undergraduate' ? WORKSPACE_INFO[workspace] : null;
  const { unread } = useSocial();
  // In Study Mode the Feed's count waits: it's about likes, comments and messages.
  const { locked } = useStudyMode();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [kind, setKind] = useState<CaptureKind>('note');
  const [saved, setSaved] = useState<string | null>(null);

  const tabs: FloatingTab[] = state.routes.map((route) => {
    const tab = route.name === 'questions' && hub ? { ...hub.tab, accent: hub.accent } : TABS[route.name];
    return {
      key: route.key,
      label: tab?.label ?? route.name,
      icon: tab?.icon ?? 'home',
      accent: tab?.accent,
      badge: route.name === 'feed' && unread > 0 && !locked ? unread : undefined,
    };
  });

  const create = () => {
    const value = text.trim();
    if (!value) return;
    if (kind === 'ask') {
      setOpen(false);
      setText('');
      openAssistant({ screen: screenLabel(pathname), prompt: value });
      return;
    }
    if (kind === 'note') {
      const now = Date.now();
      const firstLine = value.split('\n')[0].slice(0, 60);
      dispatch({ type: 'saveNote', note: { id: makeId(), title: firstLine, body: value, createdAt: now, updatedAt: now } });
      setSaved('Saved to Notes');
    } else {
      dispatch({ type: 'saveEvent', event: { id: makeId(), title: value.slice(0, 120), date: dateKey(new Date()), kind: 'other' } });
      setSaved('Added to today in your calendar');
    }
    setText('');
  };

  return (
    <>
      <FloatingTabBar
        tabs={tabs}
        activeIndex={state.index}
        bottomInset={insets.bottom}
        onSelect={(index) => {
          const route = state.routes[index];
          const focused = index === state.index;
          const event = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
          if (!focused && !event.defaultPrevented) navigateToTab(route.key);
        }}
        onLongPress={(index) => emitter.emit({ type: 'tabLongPress', target: state.routes[index].key })}
        action={
          <PressableScale
            scaleTo={0.9}
            onPress={() => {
              haptic.tap();
              setSaved(null);
              setOpen(true);
            }}
            accessibilityLabel="Quick capture: a note, a task or a question for the AI"
            style={styles.fab}>
            <Icon name="plus" size={24} color={color.white} />
          </PressableScale>
        }
      />
      <FloatingComposer
        visible={open}
        onClose={() => setOpen(false)}
        value={text}
        onChangeText={(t) => {
          setText(t);
          if (saved) setSaved(null);
        }}
        onSubmit={create}
        placeholder={PLACEHOLDER[kind]}
        submitLabel={kind === 'ask' ? 'Ask' : 'Create'}
        kinds={KINDS}
        kind={kind}
        onKindChange={setKind}
        hint={
          saved ? (
            <AppText variant="caption" color={color.success}>
              {saved}
            </AppText>
          ) : null
        }
      />
    </>
  );
}

const useStyles = createStyles((_c, _scheme, { color }) => ({
  fab: {
    width: size.tabBar,
    height: size.tabBar,
    borderRadius: size.tabBar / 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: color.primary,
  },
}));
