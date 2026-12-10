import { LinearGradient } from 'expo-linear-gradient';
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
import { PressableScale } from '@/components/pressable-scale';
import { AppText } from '@/components/text';
import { IconButton } from '@/components/ui';
import { MaxContentWidth, Spacing, TAB_BAR_HEIGHT } from '@/constants/theme';
import type { AiFocus } from '@/services/ai/types';
import { useSocial } from '@/store/social-store';
import { createStyles, useGradients } from '@/theme';

/** Navy gradient backdrop used behind every screen. */
export function Backdrop({ children }: { children: ReactNode }) {
  const gradients = useGradients();
  const styles = useStyles();
  return (
    <LinearGradient colors={gradients.screen} style={styles.flex}>
      {children}
    </LinearGradient>
  );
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
  const bottom = (tab ? TAB_BAR_HEIGHT + Spacing.xl : Spacing.xl) + insets.bottom;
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
        <Wordmark size={width < 350 ? 17 : 20} />
        <View style={styles.wordmarkAccent} />
      </View>
      <PressableScale
        scaleTo={0.9}
        onPress={() => router.push('/settings')}
        accessibilityLabel="Profile and settings"
        hitSlop={8}>
        <BrandBadge size={34} dot={unread} />
      </PressableScale>
      <View style={styles.actions}>
        <AskAiButton />
        <View>
          <IconButton
            icon="bell"
            label={notifications ? `Notifications, ${notifications} unread` : 'Notifications'}
            onPress={onBell ?? (() => router.push('/social/notifications'))}
            size={38}
          />
          {notifications > 0 ? (
            <View style={styles.bellBadge} pointerEvents="none">
              <AppText variant="caption" color="#FFFFFF" style={styles.bellBadgeText}>
                {notifications > 99 ? '99+' : notifications}
              </AppText>
            </View>
          ) : null}
        </View>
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
        size={38}
      />
      <View style={styles.stackTitle}>
        {title ? (
          <AppText variant="heading" numberOfLines={1} style={styles.centerText}>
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

const useStyles = createStyles((c) => ({
  flex: { flex: 1 },
  content: {
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.sm,
    gap: Spacing.lg,
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
  },
  contentNoScroll: { paddingHorizontal: Spacing.lg, width: '100%', maxWidth: MaxContentWidth, alignSelf: 'center' },
  appHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.sm,
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
  },
  wordmarkWrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center', gap: 6 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  bellBadge: {
    position: 'absolute',
    top: -2,
    right: -4,
    minWidth: 18,
    height: 18,
    paddingHorizontal: 4,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: c.notification,
    borderWidth: 2,
    borderColor: c.background,
  },
  bellBadgeText: { fontSize: 10, lineHeight: 12, letterSpacing: 0 },
  wordmarkAccent: { width: 26, height: 3, borderRadius: 2, backgroundColor: c.accentFill },
  stackHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.sm,
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
  },
  stackTitle: { flex: 1, alignItems: 'center', gap: 2 },
  stackRight: { minWidth: 38, alignItems: 'flex-end' },
  centerText: { textAlign: 'center' },
}));
