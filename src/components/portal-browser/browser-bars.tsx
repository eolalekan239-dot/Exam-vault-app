/**
 * The portal browser's bars: Find in page (under the address), the download and PDF bar (at the
 * bottom of the page), the "This page shows a PDF" banner on Android, and the sheet that offers
 * Print, Share and Open once a PDF is made.
 */
import { useEffect, useRef } from 'react';
import { TextInput, View, type TextInputInstance } from 'react-native';
import Animated from 'react-native-reanimated';

import { Icon } from '@/components/icon';
import { AppText } from '@/components/text';
import type { BrowserActivity, FindState, ReadyPdf } from '@/hooks/use-portal-browser';
import { formatFileSize, openSavedFile, PortalFileError, printSavedFile, shareSavedFile, type SavedFile } from '@/services/portalBrowser';
import { createStyles, useMotion, useTokens } from '@/theme';
import { fadeIn, fadeOut } from '@/theme/motion';
import { radius, softShadow, space, type as t } from '@/theme/tokens';
import { BottomSheet } from '@/ui/bottom-sheet';
import { Button, IconButton } from '@/ui/button';
import { IconTile } from '@/ui/icon-tile';
import { PressableScale } from '@/ui/pressable-scale';
import { Skeleton } from '@/ui/skeleton';

/** Find in page: type to highlight every match; the arrows step through them. */
export function FindBar({
  find,
  onChange,
  onNext,
  onPrev,
  onClose,
}: {
  find: FindState;
  onChange: (query: string) => void;
  onNext: () => void;
  onPrev: () => void;
  onClose: () => void;
}) {
  const { color } = useTokens();
  const styles = useStyles();
  const level = useMotion();
  const input = useRef<TextInputInstance>(null);
  useEffect(() => {
    const timer = setTimeout(() => input.current?.focus(), 120);
    return () => clearTimeout(timer);
  }, []);
  const none = !!find.query && find.count === 0;
  return (
    <Animated.View entering={fadeIn(level)} exiting={fadeOut(level)} style={styles.find}>
      <View style={styles.findField}>
        <Icon name="search" size={16} color={color.textMuted} />
        <TextInput
          ref={input}
          value={find.query}
          onChangeText={onChange}
          placeholder="Find in page"
          placeholderTextColor={color.textFaint}
          returnKeyType="search"
          onSubmitEditing={onNext}
          submitBehavior="submit"
          autoCorrect={false}
          autoCapitalize="none"
          accessibilityLabel="Find in page"
          style={styles.findInput}
        />
        {find.query ? (
          <AppText variant="caption" color={none ? color.danger : color.textMuted} accessibilityLiveRegion="polite" style={styles.count}>
            {find.count ? `${find.index + 1}/${find.count}${find.count >= 500 ? '+' : ''}` : '0/0'}
          </AppText>
        ) : null}
      </View>
      <IconButton icon="chevronUp" label="Previous match" size={36} variant="ghost" disabled={!find.count} onPress={onPrev} />
      <IconButton icon="chevronDown" label="Next match" size={36} variant="ghost" disabled={!find.count} onPress={onNext} />
      <IconButton icon="close" label="Close find in page" size={36} variant="ghost" onPress={onClose} />
    </Animated.View>
  );
}

/** Downloading, saved (Open, Share), a note, or a problem (with the phone's browser as the way out and the phone's own reason). */
export function ActivityBar({
  activity,
  onDismiss,
  onBrowser,
  toast,
}: {
  activity: BrowserActivity;
  onDismiss: () => void;
  onBrowser: (url: string) => void;
  toast: (message: string) => void;
}) {
  const { color } = useTokens();
  const styles = useStyles();
  const level = useMotion();
  const problem = (e: unknown) => toast(e instanceof PortalFileError ? e.message : "That didn't work. Try again.");
  return (
    <Animated.View entering={fadeIn(level)} exiting={fadeOut(level)} style={styles.bar}>
      {activity.kind === 'working' ? (
        <>
          <IconTile icon="download" accent="blue" size={36} />
          <View style={styles.flex} accessibilityLiveRegion="polite">
            <AppText variant="smallStrong" numberOfLines={1}>
              {activity.label}
            </AppText>
            {activity.progress !== undefined ? (
              <View style={styles.track}>
                <View style={[styles.fill, { width: `${Math.round(activity.progress * 100)}%` }]} />
              </View>
            ) : (
              <Skeleton height={4} style={styles.trackSpace} />
            )}
          </View>
        </>
      ) : activity.kind === 'saved' ? (
        <>
          <IconTile icon="checkCircle" accent="green" size={36} />
          <View style={styles.flex} accessibilityLiveRegion="polite">
            <AppText variant="smallStrong" numberOfLines={1}>
              {`Saved ${activity.file.name}`}
            </AppText>
            <AppText variant="caption" color={color.textMuted} numberOfLines={1}>
              {`${formatFileSize(activity.file.size)} · in ⋮ → Downloads`}
            </AppText>
          </View>
          <Button label="Open" compact variant="secondary" onPress={() => void openSavedFile(activity.file).catch(problem)} />
          <IconButton icon="share" label={`Share ${activity.file.name}`} size={36} variant="ghost" onPress={() => void shareSavedFile(activity.file).catch(problem)} />
        </>
      ) : (
        <>
          <IconTile icon="info" accent={activity.kind === 'note' ? 'blue' : 'coral'} size={36} />
          <View style={styles.flex} accessibilityLiveRegion="polite">
            <AppText variant="small" color={color.text}>
              {activity.message}
            </AppText>
            {activity.detail ? (
              <AppText variant="caption" color={color.textMuted}>
                {`Reason: ${activity.detail}`}
              </AppText>
            ) : null}
          </View>
          {activity.kind === 'failed' && activity.browserUrl ? (
            <Button label="Browser" icon="openExternal" compact variant="secondary" onPress={() => onBrowser(activity.browserUrl as string)} />
          ) : null}
        </>
      )}
      {activity.kind !== 'working' ? (
        <PressableScale onPress={onDismiss} accessibilityRole="button" accessibilityLabel="Close" hitSlop={10}>
          <Icon name="close" size={14} color={color.textMuted} />
        </PressableScale>
      ) : null}
    </Animated.View>
  );
}

/** Android's web view can't show a PDF inside a page: this offers to save it, or the phone's browser. */
export function PdfOnPageBanner({ onSave, onBrowser, onDismiss }: { onSave: () => void; onBrowser: () => void; onDismiss: () => void }) {
  const { color } = useTokens();
  const styles = useStyles();
  const level = useMotion();
  return (
    <Animated.View entering={fadeIn(level)} exiting={fadeOut(level)} style={styles.banner}>
      <IconTile icon="doc" accent="coral" size={36} />
      <AppText variant="small" color={color.text} style={styles.flex}>
        This page shows a PDF that can&apos;t be displayed here.
      </AppText>
      <Button label="Save PDF" icon="download" compact onPress={onSave} />
      <IconButton icon="openExternal" label="Open the page in your browser" size={36} variant="ghost" onPress={onBrowser} />
      <PressableScale onPress={onDismiss} accessibilityRole="button" accessibilityLabel="Hide this" hitSlop={10}>
        <Icon name="close" size={14} color={color.textMuted} />
      </PressableScale>
    </Animated.View>
  );
}

/** A pop-up the page tried to open by itself was blocked: open it once, or always allow this site's pop-ups. */
export function PopupBlockedBanner({ canOpen, onOpen, onAllow, onDismiss }: { canOpen: boolean; onOpen: () => void; onAllow: () => void; onDismiss: () => void }) {
  const { color } = useTokens();
  const styles = useStyles();
  const level = useMotion();
  return (
    <Animated.View entering={fadeIn(level)} exiting={fadeOut(level)} style={styles.banner}>
      <IconTile icon="layers" accent="amber" size={36} />
      <AppText variant="small" color={color.text} style={styles.flex}>
        Pop-up blocked
      </AppText>
      {canOpen ? <Button label="Open" variant="secondary" compact onPress={onOpen} /> : null}
      <Button label="Always allow" compact onPress={onAllow} />
      <PressableScale onPress={onDismiss} accessibilityRole="button" accessibilityLabel="Hide this" hitSlop={10}>
        <Icon name="close" size={14} color={color.textMuted} />
      </PressableScale>
    </Animated.View>
  );
}

/** After Print: the PDF is saved; print it, share or save a copy, or open it. */
export function PdfReadySheet({ file, onClose, toast }: { file: ReadyPdf | null; onClose: () => void; toast: (message: string) => void }) {
  const { color } = useTokens();
  const styles = useStyles();
  const problem = (e: unknown) => toast(e instanceof PortalFileError ? e.message : "That didn't work. Try again.");
  const act = (run: (f: SavedFile) => Promise<unknown>) => {
    if (!file) return;
    const target = file;
    onClose();
    // The sheet closes first, so the phone's print or share screen opens over the page.
    setTimeout(() => void run(target).catch(problem), 350);
  };
  const pages = file?.pages ? `${file.pages} ${file.pages === 1 ? 'page' : 'pages'} · ` : '';
  return (
    <BottomSheet visible={!!file} onClose={onClose} title="Your PDF is ready" subtitle={file ? `${pages}${formatFileSize(file.size)}` : undefined}>
      {file ? (
        <View style={styles.ready}>
          <View style={styles.fileRow}>
            <IconTile icon="doc" accent="coral" size={44} />
            <AppText variant="bodyStrong" numberOfLines={2} style={styles.flex}>
              {file.name}
            </AppText>
          </View>
          <Option icon="print" title="Print" detail="A printer near you, or Save as PDF" onPress={() => act(printSavedFile)} />
          <Option icon="share" title="Share or save a copy" detail="WhatsApp, Drive, Files or email" onPress={() => act(shareSavedFile)} />
          <Option icon="eye" title="Open" detail="View it on this phone" onPress={() => act(openSavedFile)} />
          <AppText variant="caption" color={color.textMuted}>
            It&apos;s also kept in ⋮ → Downloads.
          </AppText>
        </View>
      ) : null}
    </BottomSheet>
  );
}

function Option({ icon, title, detail, onPress }: { icon: 'print' | 'share' | 'eye'; title: string; detail: string; onPress: () => void }) {
  const { color } = useTokens();
  const styles = useStyles();
  return (
    <PressableScale onPress={onPress} highlight accessibilityRole="button" accessibilityLabel={`${title}. ${detail}`} style={styles.option}>
      <IconTile icon={icon} accent={icon === 'print' ? 'violet' : icon === 'share' ? 'teal' : 'blue'} size={40} />
      <View style={styles.flex}>
        <AppText variant="bodyStrong">{title}</AppText>
        <AppText variant="caption" color={color.textMuted}>
          {detail}
        </AppText>
      </View>
      <Icon name="forward" size={18} color={color.textMuted} />
    </PressableScale>
  );
}

const useStyles = createStyles((_c, scheme, { color }) => ({
  flex: { flex: 1, minWidth: 0 },
  find: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xs,
    paddingHorizontal: space.md,
    paddingBottom: space.sm,
  },
  findField: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    height: 40,
    paddingHorizontal: space.md,
    borderRadius: radius.pill,
    backgroundColor: color.card,
  },
  findInput: { flex: 1, minWidth: 0, color: color.text, fontSize: t.body.fontSize, paddingVertical: 0 },
  count: { flexShrink: 0 },
  bar: {
    position: 'absolute',
    left: space.md,
    right: space.md,
    bottom: space.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    padding: space.sm,
    paddingRight: space.md,
    borderRadius: radius.card,
    backgroundColor: color.cardHigh,
    ...softShadow(scheme),
  },
  track: { height: 4, marginTop: space.xs, borderRadius: 2, overflow: 'hidden', backgroundColor: color.fill },
  trackSpace: { marginTop: space.xs },
  fill: { height: '100%', borderRadius: 2, backgroundColor: color.primary },
  banner: {
    position: 'absolute',
    top: space.sm,
    left: space.md,
    right: space.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    padding: space.sm,
    paddingRight: space.md,
    borderRadius: radius.card,
    backgroundColor: color.cardHigh,
    ...softShadow(scheme),
  },
  ready: { gap: space.sm, paddingBottom: space.sm },
  fileRow: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingBottom: space.xs },
  option: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.sm, paddingHorizontal: space.xs, borderRadius: radius.button },
}));
