import { router } from 'expo-router';
import type { ReactNode, Ref } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  useWindowDimensions,
  View,
  type ScrollViewInstance,
  type ScrollViewProps,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AskAiButton } from '@/components/ai';
import { BrandBadge, Wordmark } from '@/components/brand';
import { openProfilePanel } from '@/components/profile-panel';
import { PressableScale } from '@/components/pressable-scale';
import { AppText } from '@/components/text';
import { IconButton } from '@/components/ui';
import { MaxContentWidth } from '@/constants/theme';
import type { AiFocus } from '@/services/ai/types';
import { useSocial } from '@/store/social-store';
import { createStyles } from '@/theme';
import { space } from '@/theme/tokens';
import { IconButton as KitIconButton } from '@/ui/button';
import { FLOATING_TAB_BAR_SPACE } from '@/ui/floating-tab-bar';

/** The flat near-black canvas behind every screen. */
export function Backdrop({ children }: { children: ReactNode }) {
  const styles = useStyles();
  return <View style={styles.backdrop}>{children}</View>;
}

/**
 * Scrollable screen. Tab screens leave room for the floating tab bar;
 * stack screens get a back button header.
 */
export function Screen({
  children,
  header,
  tab,
  scroll = true,
  contentStyle,
  ref,
  ...scrollProps
}: {
  children: ReactNode;
  header?: ReactNode;
  tab?: boolean;
  scroll?: boolean;
  contentStyle?: ScrollViewProps['contentContainerStyle'];
  /** The scroll view, to scroll it from code. */
  ref?: Ref<ScrollViewInstance>;
} & Omit<ScrollViewProps, 'children' | 'contentContainerStyle'>) {
  const styles = useStyles();
  const insets = useSafeAreaInsets();
  // Tab screens end above the floating tab bar, which sits over the content.
  const bottom = (tab ? FLOATING_TAB_BAR_SPACE + space.xl : space.xl) + insets.bottom;
  return (
    <Backdrop>
      <View style={[styles.flex, { paddingTop: insets.top }]}>
        {header}
        {scroll ? (
          // Keeps the field being typed in above the keyboard: iOS moves the scroll view's insets,
          // and on Android (edge-to-edge, so the window doesn't resize) the view makes room itself.
          <KeyboardAvoidingView behavior="padding" enabled={Platform.OS === 'android'} style={styles.flex}>
            <ScrollView
              ref={ref}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              automaticallyAdjustKeyboardInsets
              showsVerticalScrollIndicator={false}
              {...scrollProps}
              contentContainerStyle={[styles.content, { paddingBottom: bottom }, contentStyle]}>
              {children}
            </ScrollView>
          </KeyboardAvoidingView>
        ) : (
          <View style={[styles.flex, styles.contentNoScroll, { paddingBottom: tab ? bottom : insets.bottom }]}>
            {children}
          </View>
        )}
      </View>
    </Backdrop>
  );
}

/** Tab header from the mockup: shield with update dot, silver wordmark, SchoolVault AI and the bell. */
export function AppHeader({ unread, onBell }: { unread?: boolean; onBell?: () => void }) {
  const styles = useStyles();
  const { unread: notifications } = useSocial();
  // "SchoolVault" is centred between the shield and the two buttons: smaller on the narrowest
  // phones, so it never runs into them.
  const { width } = useWindowDimensions();
  return (
    <View style={styles.appHeader}>
      <View style={styles.wordmarkWrap} pointerEvents="none">
        <Wordmark compact={width < 350} />
        <View style={styles.wordmarkAccent} />
      </View>
      <PressableScale
        scaleTo={0.9}
        onPress={openProfilePanel}
        accessibilityLabel="Profile, workspace and school"
        accessibilityHint="Opens the side panel: switch between applicant, undergraduate, postgraduate and lecturer"
        hitSlop={8}>
        <BrandBadge size={34} dot={unread} />
      </PressableScale>
      <View style={styles.actions}>
        <AskAiButton />
        <KitIconButton
          icon="bell"
          label="Notifications"
          onPress={onBell ?? (() => router.push('/social/notifications'))}
          size={40}
          badge={notifications}
        />
      </View>
    </View>
  );
}

/**
 * Header for pushed screens: back button, title, optional right action, and the SchoolVault AI
 * button. `ai` tells the assistant what's on screen; false hides it (timed exams, the assistant itself).
 */
export function StackHeader({
  title,
  subtitle,
  right,
  onBack,
  backIcon = 'back',
  ai,
}: {
  title?: string;
  subtitle?: string;
  right?: ReactNode;
  onBack?: () => void;
  backIcon?: 'back' | 'close';
  ai?: AiFocus | false;
}) {
  const styles = useStyles();
  return (
    <View style={styles.stackHeader}>
      <IconButton
        icon={backIcon}
        label={backIcon === 'close' ? 'Close' : 'Back'}
        onPress={onBack ?? (() => (router.canGoBack() ? router.back() : router.replace('/')))}
        size={40}
      />
      <View style={styles.stackTitle}>
        {title ? (
          <AppText variant="headline" numberOfLines={1} style={styles.centerText}>
            {title}
          </AppText>
        ) : null}
        {subtitle ? (
          <AppText variant="caption" numberOfLines={1} style={styles.centerText}>
            {subtitle}
          </AppText>
        ) : null}
      </View>
      <View style={styles.stackRight}>
        {ai === false ? (
          right
        ) : (
          <View style={styles.actions}>
            <AskAiButton focus={ai} size={36} />
            {right}
          </View>
        )}
      </View>
    </View>
  );
}

const useStyles = createStyles((c, _scheme, { color }) => ({
  flex: { flex: 1 },
  backdrop: { flex: 1, backgroundColor: color.bg },
  content: {
    paddingHorizontal: space.gutter,
    paddingTop: space.sm,
    gap: space.lg,
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
  },
  contentNoScroll: { paddingHorizontal: space.gutter, width: '100%', maxWidth: MaxContentWidth, alignSelf: 'center' },
  appHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: space.gutter,
    paddingVertical: space.sm,
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
  },
  wordmarkWrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center', gap: space.sm },
  actions: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  wordmarkAccent: { width: 26, height: 3, borderRadius: 2, backgroundColor: c.accentFill },
  stackHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingHorizontal: space.gutter,
    paddingVertical: space.sm,
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
  },
  stackTitle: { flex: 1, alignItems: 'center', gap: space.xxs },
  stackRight: { minWidth: 40, alignItems: 'flex-end' },
  centerText: { textAlign: 'center' },
}));
