import { router } from 'expo-router';
import type { ReactNode } from 'react';
import { View } from 'react-native';

import { Icon } from '@/components/icon';
import { Reveal } from '@/components/motion';
import { openProfilePanel } from '@/components/profile-panel';
import { AppHeader, Screen, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { ListRow, SectionHeader } from '@/components/ui';
import type { Institution } from '@/data/institutions';
import { WORKSPACE_INFO, WORKSPACE_SHORTCUTS, type Shortcut } from '@/services/roles';
import type { Workspace } from '@/store/types';
import { createStyles, useTokens } from '@/theme';
import { space } from '@/theme/tokens';
import { Card } from '@/ui/card';
import { Emblem } from '@/ui/emblems';
import { PressableScale } from '@/ui/pressable-scale';
import { ACTION_INFO, openSchoolAction } from '@/utils/portalResolver';

/**
 * A workspace hub's frame. As the second tab it has the app header and leaves room for the tab
 * bar; opened from a link it's a normal screen with a back button.
 */
export function HubScreen({ workspace, tab, subtitle, children }: { workspace: Workspace; tab?: boolean; subtitle?: string; children: ReactNode }) {
  const info = WORKSPACE_INFO[workspace];
  return (
    <Screen tab={tab} header={tab ? <AppHeader /> : <StackHeader title={info.hub} subtitle={subtitle ?? info.label} />}>
      {children}
    </Screen>
  );
}

/** The hub's hero: what the workspace is for, with a way to switch to another. */
export function HubHero({ workspace, title, body, children }: { workspace: Workspace; title?: string; body?: string; children?: ReactNode }) {
  const { accents, color } = useTokens();
  const styles = useStyles();
  const info = WORKSPACE_INFO[workspace];
  const hue = accents[info.accent];
  return (
    <Reveal>
      <Card variant="hero" accent={info.accent} style={styles.hero}>
        <View style={styles.heroTop}>
          <View style={styles.flex}>
            <PressableScale
              onPress={openProfilePanel}
              accessibilityRole="button"
              accessibilityLabel={`${info.label} workspace. Switch workspace`}
              hitSlop={8}
              style={styles.switcher}>
              <AppText variant="eyebrow" color={hue.fg}>
                {info.label} workspace
              </AppText>
              <Icon name="chevronDown" size={14} color={hue.fg} />
            </PressableScale>
            <AppText variant="title">{title ?? info.hub}</AppText>
            <AppText variant="small" color={color.textMuted}>
              {body ?? info.blurb}
            </AppText>
          </View>
          <Emblem name={info.emblem} accent={info.accent} size={72} float />
        </View>
        {children}
      </Card>
    </Reveal>
  );
}

/** Opens a shortcut: its screen, or the school's portal page (School Hub when no school is picked). */
export function openShortcut(shortcut: Shortcut, school: Institution | undefined) {
  if (shortcut.href) router.push(shortcut.href);
  else if (shortcut.portal && school) openSchoolAction(school, shortcut.portal);
  else router.navigate('/school-hub');
}

/** The workspace's main tools as rows. */
export function ShortcutRows({ workspace, school, title = 'Your tools', skip = [] }: { workspace: Workspace; school: Institution | undefined; title?: string; skip?: string[] }) {
  const info = WORKSPACE_INFO[workspace];
  const list = WORKSPACE_SHORTCUTS[workspace].filter((s) => !skip.includes(s.label));
  return (
    <>
      <Reveal index={1}>
        <SectionHeader title={title} />
      </Reveal>
      {list.map((shortcut, i) => (
        <Reveal key={shortcut.label} index={Math.min(2 + i, 6)}>
          <ListRow
            icon={shortcut.icon}
            accent={info.accent}
            title={shortcut.portal && school ? `${school.acronym || school.name} ${ACTION_INFO[shortcut.portal].label.toLowerCase()}` : shortcut.label}
            subtitle={shortcut.portal && !school ? 'Pick your school first, in School Hub' : shortcut.detail}
            onPress={() => openShortcut(shortcut, school)}
          />
        </Reveal>
      ))}
    </>
  );
}

/** A short numbered list of steps. */
export function Steps({ steps, accent }: { steps: string[]; accent: Parameters<typeof Emblem>[0]['accent'] }) {
  const { accents } = useTokens();
  const styles = useStyles();
  const hue = accents[accent];
  return (
    <View style={styles.steps}>
      {steps.map((step, i) => (
        <View key={step} style={styles.step}>
          <View style={[styles.stepNumber, { borderColor: hue.fg }]}>
            <AppText variant="caption" color={hue.fg} tabular>
              {i + 1}
            </AppText>
          </View>
          <AppText variant="small" style={styles.flex}>
            {step}
          </AppText>
        </View>
      ))}
    </View>
  );
}

const useStyles = createStyles(() => ({
  flex: { flex: 1 },
  hero: { gap: space.md },
  heroTop: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  switcher: { flexDirection: 'row', alignItems: 'center', gap: space.xxs, alignSelf: 'flex-start', marginBottom: space.xxs },
  steps: { gap: space.sm },
  step: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm },
  stepNumber: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
}));
