/**
 * The portal browser's ⋮ menu, like Chrome's: Bookmark, Find, Print and Share up top, then
 * Desktop site, Downloads, Bookmarks, History, Copy link, Open in browser and Clear browsing
 * data. Lists and forms open inside the same sheet, with a back arrow to the menu.
 */
import { useState, type ReactNode } from 'react';
import { Alert, Platform, ScrollView, View } from 'react-native';

import { Icon, type IconName } from '@/components/icon';
import type { PortalNavState } from '@/components/portal-view';
import { AppText } from '@/components/text';
import { TextField } from '@/components/ui';
import type { ClearChoice, PortalBrowser } from '@/hooks/use-portal-browser';
import {
  deleteSavedFile,
  formatFileSize,
  openSavedFile,
  printSavedFile,
  PortalFileError,
  QUICK_BOOKMARK_NAMES,
  removeBookmark,
  saveBookmark,
  shareSavedFile,
  type SavedFile,
} from '@/services/portalBrowser';
import { createStyles, useTokens } from '@/theme';
import { radius, space, type AccentName } from '@/theme/tokens';
import { BottomSheet } from '@/ui/bottom-sheet';
import { Button, IconButton } from '@/ui/button';
import { Chip } from '@/ui/chip';
import { IconTile } from '@/ui/icon-tile';
import { PressableScale } from '@/ui/pressable-scale';
import { haptic } from '@/utils/haptics';
import { hostOf } from '@/utils/portal';
import { cleanBrowsingUrl } from '@/utils/portalBridge';
import { timeAgo } from '@/utils/time';

type Step = 'menu' | 'bookmark' | 'bookmarks' | 'history' | 'downloads' | 'clear';

const STEP_TITLE: Record<Exclude<Step, 'menu'>, string> = {
  bookmark: 'Bookmark',
  bookmarks: 'Bookmarks',
  history: 'History',
  downloads: 'Downloads',
  clear: 'Clear browsing data',
};

/** Find, Print, Desktop site, Downloads and clearing need the phone's web view; the web build opens portals in a tab. */
const NATIVE = Platform.OS !== 'web';

export function BrowserMenu({
  visible,
  onClose,
  browser,
  nav,
  onOpenUrl,
  toast,
}: {
  visible: boolean;
  onClose: () => void;
  browser: PortalBrowser;
  nav: PortalNavState;
  /** Opens a bookmark or a page from History in the portal. */
  onOpenUrl: (url: string, title: string) => void;
  toast: (message: string) => void;
}) {
  const { color } = useTokens();
  const styles = useStyles();
  const [step, setStep] = useState<Step>('menu');
  // What the Clear page starts with ticked: everything but History from the menu, only History from History.
  const [clearFrom, setClearFrom] = useState<'menu' | 'history'>('menu');
  // Each time it opens, it starts at the menu.
  const [shown, setShown] = useState(visible);
  if (visible !== shown) {
    setShown(visible);
    if (visible) setStep('menu');
  }

  const web = /^https?:/i.test(nav.url);
  const { bookmarks, history, files } = browser.data;
  const close = (then?: () => void) => {
    onClose();
    then?.();
  };

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={step === 'menu' ? nav.title || hostOf(nav.url) : STEP_TITLE[step]}
      subtitle={step === 'menu' ? hostOf(nav.url) : step === 'downloads' ? 'Saved on this phone' : undefined}
      snapPoints={step === 'bookmarks' || step === 'history' || step === 'downloads' ? [0.85] : undefined}
      headerRight={
        step !== 'menu' ? (
          <PressableScale onPress={() => setStep('menu')} accessibilityRole="button" accessibilityLabel="Back to the menu" style={styles.back}>
            <Icon name="back" size={18} color={color.textMuted} />
          </PressableScale>
        ) : null
      }>
      {step === 'menu' ? (
        <View style={styles.menu}>
          <View style={styles.quick}>
            <QuickAction
              icon={browser.bookmark ? 'starFill' : 'star'}
              label={browser.bookmark ? 'Bookmarked' : 'Bookmark'}
              accent="amber"
              disabled={!web}
              onPress={() => setStep('bookmark')}
            />
            {NATIVE ? <QuickAction icon="search" label="Find" accent="sky" disabled={!web} onPress={() => close(browser.openFind)} /> : null}
            {NATIVE ? <QuickAction icon="print" label="Print" accent="violet" disabled={!web} onPress={() => close(browser.printPage)} /> : null}
            <QuickAction icon="share" label="Share" accent="teal" disabled={!web} onPress={browser.shareLink} />
          </View>
          {NATIVE ? (
            <MenuRow
              icon="computer"
              accent="indigo"
              title="Desktop site"
              detail="Full computer version. Pinch to zoom."
              disabled={!web}
              right={<Icon name={browser.desktop ? 'boxChecked' : 'box'} size={22} color={browser.desktop ? color.accent : color.textMuted} />}
              accessibilityState={{ checked: browser.desktop }}
              onPress={() => close(() => void browser.toggleDesktop())}
            />
          ) : null}
          {NATIVE ? (
            <MenuRow
              icon="fileDown"
              accent="green"
              title="Downloads"
              detail={files.length ? `${files.length} saved: course forms, receipts and files` : 'Course forms, receipts and files you save'}
              onPress={() => setStep('downloads')}
              chevron
            />
          ) : null}
          <MenuRow
            icon="star"
            accent="amber"
            title="Bookmarks"
            detail={bookmarks.length ? bookmarks.slice(0, 3).map((b) => b.title).join(', ') : 'Pages you open often'}
            onPress={() => setStep('bookmarks')}
            chevron
          />
          <MenuRow icon="history" accent="blue" title="History" detail="Pages you opened recently" onPress={() => setStep('history')} chevron />
          <MenuRow icon="copy" accent="sky" title="Copy link" disabled={!web} onPress={() => close(browser.copyLink)} />
          <MenuRow icon="openExternal" accent="teal" title="Open in browser" detail="Chrome or Safari" disabled={!web} onPress={() => close(() => browser.openExternal())} />
          {NATIVE ? (
            <MenuRow
              icon="eraser"
              accent="coral"
              title="Clear browsing data"
              detail="Cookies, site data and cached files"
              onPress={() => {
                setClearFrom('menu');
                setStep('clear');
              }}
              chevron
            />
          ) : null}
        </View>
      ) : step === 'bookmark' ? (
        <BookmarkForm nav={nav} existing={browser.bookmark} onDone={(note) => close(() => toast(note))} />
      ) : step === 'bookmarks' ? (
        <ScrollView contentContainerStyle={styles.items}>
          {bookmarks.length ? (
            bookmarks.map((b) => (
              <ItemRow
                key={b.id}
                icon="star"
                accent="amber"
                title={b.title}
                detail={hostOf(b.url)}
                onPress={() => close(() => onOpenUrl(b.url, b.title))}
                actions={<IconButton icon="trash" label={`Remove the bookmark ${b.title}`} size={36} variant="ghost" onPress={() => void removeBookmark(b.id)} />}
              />
            ))
          ) : (
            <Empty text="No bookmarks yet. Open a page you use often, like course registration or results, then tap Bookmark in this menu." />
          )}
        </ScrollView>
      ) : step === 'history' ? (
        <ScrollView contentContainerStyle={styles.items}>
          {history.length ? (
            <>
              {history.slice(0, 100).map((v) => (
                <ItemRow
                  key={v.id}
                  icon="globe"
                  accent="blue"
                  title={v.title}
                  detail={`${hostOf(v.url)} · ${timeAgo(v.at)}`}
                  onPress={() => close(() => onOpenUrl(v.url, v.title))}
                />
              ))}
              <View style={styles.footer}>
                <Button
                  label="Clear history"
                  icon="trash"
                  variant="ghost"
                  compact
                  onPress={() => {
                    setClearFrom('history');
                    setStep('clear');
                  }}
                />
              </View>
            </>
          ) : (
            <Empty text="No pages yet. Pages you open in SchoolVault's browser show up here, newest first." />
          )}
        </ScrollView>
      ) : step === 'downloads' ? (
        <Downloads files={files} toast={toast} />
      ) : (
        <ClearForm historyCount={history.length} historyOnly={clearFrom === 'history'} onClear={(what) => close(() => void browser.clearData(what))} />
      )}
    </BottomSheet>
  );
}

function QuickAction({ icon, label, accent, disabled, onPress }: { icon: IconName; label: string; accent: AccentName; disabled?: boolean; onPress: () => void }) {
  const styles = useStyles();
  return (
    <PressableScale
      onPress={() => {
        haptic.tap();
        onPress();
      }}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      style={[styles.quickItem, disabled && styles.off]}>
      <IconTile icon={icon} accent={accent} size={44} />
      <AppText variant="caption" numberOfLines={1}>
        {label}
      </AppText>
    </PressableScale>
  );
}

function MenuRow({
  icon,
  accent,
  title,
  detail,
  right,
  chevron,
  disabled,
  accessibilityState,
  onPress,
}: {
  icon: IconName;
  accent: AccentName;
  title: string;
  detail?: string;
  right?: ReactNode;
  chevron?: boolean;
  disabled?: boolean;
  accessibilityState?: { checked?: boolean };
  onPress: () => void;
}) {
  const { color } = useTokens();
  const styles = useStyles();
  return (
    <PressableScale
      onPress={onPress}
      disabled={disabled}
      highlight
      accessibilityRole={accessibilityState?.checked !== undefined ? 'checkbox' : 'button'}
      accessibilityLabel={detail ? `${title}. ${detail}` : title}
      accessibilityState={{ disabled: !!disabled, ...accessibilityState }}
      style={[styles.row, disabled && styles.off]}>
      <IconTile icon={icon} accent={accent} size={36} />
      <View style={styles.flex}>
        <AppText variant="bodyStrong" numberOfLines={1}>
          {title}
        </AppText>
        {detail ? (
          <AppText variant="caption" color={color.textMuted} numberOfLines={1}>
            {detail}
          </AppText>
        ) : null}
      </View>
      {right ?? (chevron ? <Icon name="forward" size={18} color={color.textMuted} /> : null)}
    </PressableScale>
  );
}

function ItemRow({
  icon,
  accent,
  title,
  detail,
  onPress,
  actions,
}: {
  icon: IconName;
  accent: AccentName;
  title: string;
  detail: string;
  onPress: () => void;
  actions?: ReactNode;
}) {
  const { color } = useTokens();
  const styles = useStyles();
  return (
    <View style={styles.itemRow}>
      <PressableScale onPress={onPress} highlight accessibilityRole="button" accessibilityLabel={`${title}. ${detail}`} style={[styles.row, styles.flex]}>
        <IconTile icon={icon} accent={accent} size={36} />
        <View style={styles.flex}>
          <AppText variant="bodyStrong" numberOfLines={1}>
            {title}
          </AppText>
          <AppText variant="caption" color={color.textMuted} numberOfLines={1}>
            {detail}
          </AppText>
        </View>
      </PressableScale>
      {actions}
    </View>
  );
}

function Empty({ text }: { text: string }) {
  const { color } = useTokens();
  const styles = useStyles();
  return (
    <View style={styles.empty}>
      <AppText variant="small" color={color.textMuted}>
        {text}
      </AppText>
    </View>
  );
}

/** Name a bookmark (the page title, or one tap on Course reg, Results, Hostel…), rename or remove it. */
function BookmarkForm({ nav, existing, onDone }: { nav: PortalNavState; existing: PortalBrowser['bookmark']; onDone: (note: string) => void }) {
  const { color } = useTokens();
  const styles = useStyles();
  const [name, setName] = useState(existing?.title ?? (nav.title && !/^https?:/i.test(nav.title) ? nav.title.slice(0, 80) : ''));
  const address = cleanBrowsingUrl(nav.url) ?? nav.url;
  const save = async () => {
    const saved = await saveBookmark(nav.url, name);
    if (!saved) return;
    haptic.success();
    onDone(existing ? `Renamed to ${saved.title}.` : `Bookmarked as ${saved.title}. Find it in ⋮ → Bookmarks.`);
  };
  return (
    <View style={styles.form}>
      <TextField icon="star" value={name} onChangeText={setName} placeholder="Name, like Course reg" maxLength={80} returnKeyType="done" onSubmitEditing={() => void save()} />
      <View style={styles.chips}>
        {QUICK_BOOKMARK_NAMES.map((quick) => (
          <Chip key={quick} label={quick} accent="amber" selected={name === quick} onPress={() => setName(quick)} />
        ))}
      </View>
      <AppText variant="caption" color={color.textMuted} numberOfLines={2}>
        {address}
      </AppText>
      <Button label={existing ? 'Save name' : 'Save bookmark'} icon="check" onPress={() => void save()} />
      {existing ? (
        <Button
          label="Remove bookmark"
          icon="trash"
          variant="ghost"
          onPress={() => {
            void removeBookmark(existing.id);
            onDone('Bookmark removed.');
          }}
        />
      ) : null}
    </View>
  );
}

const fileIcon = (mime: string): IconName => (mime.startsWith('image/') ? 'image' : mime === 'application/pdf' ? 'doc' : 'docs');

/** Saved files: tap to open; Share (WhatsApp, Drive, Files), Print for PDFs, Delete. */
function Downloads({ files, toast }: { files: SavedFile[]; toast: (message: string) => void }) {
  const { color } = useTokens();
  const styles = useStyles();
  const problem = (e: unknown) => toast(e instanceof PortalFileError ? e.message : "That didn't work. Try again.");
  const remove = (file: SavedFile) =>
    Alert.alert(`Delete ${file.name}?`, 'It is removed from this phone. A copy you shared stays where you sent it.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => void deleteSavedFile(file.id) },
    ]);
  return (
    <ScrollView contentContainerStyle={styles.items}>
      <AppText variant="caption" color={color.textMuted} style={styles.lead}>
        {Platform.OS === 'android'
          ? "Kept inside SchoolVault. Tap Share to save a copy to Files or Drive, or send it on WhatsApp. Files a site sends straight to the phone go to its Downloads folder instead."
          : 'Kept inside SchoolVault. Tap Share to save a copy to Files or iCloud Drive, or send it on WhatsApp.'}
      </AppText>
      {files.length ? (
        files.map((file) => (
          <ItemRow
            key={file.id}
            icon={fileIcon(file.mime)}
            accent={file.mime === 'application/pdf' ? 'coral' : 'green'}
            title={file.name}
            detail={[formatFileSize(file.size), timeAgo(file.savedAt), file.from ? hostOf(file.from) : ''].filter(Boolean).join(' · ')}
            onPress={() => void openSavedFile(file).catch(problem)}
            actions={
              <View style={styles.actions}>
                <IconButton icon="share" label={`Share ${file.name}`} size={36} variant="ghost" onPress={() => void shareSavedFile(file).catch(problem)} />
                {file.mime === 'application/pdf' ? (
                  <IconButton icon="print" label={`Print ${file.name}`} size={36} variant="ghost" onPress={() => void printSavedFile(file).catch(problem)} />
                ) : null}
                <IconButton icon="trash" label={`Delete ${file.name}`} size={36} variant="ghost" onPress={() => remove(file)} />
              </View>
            }
          />
        ))
      ) : (
        <Empty text="Nothing saved yet. Tap a course form, receipt or result slip link, or use Print in this menu, and the file appears here." />
      )}
    </ScrollView>
  );
}

/**
 * What to clear. Only the in-app browser's website data: never the account, saved logins, bookmarks
 * or downloads. From History it starts with only History ticked; the web build has only History.
 */
function ClearForm({ historyCount, historyOnly, onClear }: { historyCount: number; historyOnly: boolean; onClear: (what: ClearChoice) => void }) {
  const { color } = useTokens();
  const styles = useStyles();
  const [what, setWhat] = useState<ClearChoice>(
    historyOnly || !NATIVE ? { siteData: false, cache: false, history: true } : { siteData: true, cache: true, history: false },
  );
  const toggle = (key: keyof ClearChoice) => {
    haptic.select();
    setWhat((w) => ({ ...w, [key]: !w[key] }));
  };
  const any = what.siteData || what.cache || what.history;
  return (
    <View style={styles.form}>
      {NATIVE ? (
        <>
          <CheckRow on={what.siteData} title="Cookies and site data" detail="Signs you out of school portals." onPress={() => toggle('siteData')} />
          <CheckRow on={what.cache} title="Cached images and files" detail="Frees space. Pages may load a little slower next time." onPress={() => toggle('cache')} />
        </>
      ) : null}
      <CheckRow
        on={what.history}
        title="Browsing history"
        detail={historyCount ? `The ${historyCount} ${historyCount === 1 ? 'page' : 'pages'} in History.` : 'History is empty.'}
        onPress={() => toggle('history')}
      />
      <View style={styles.note}>
        <Icon name="shieldCheck" size={16} color={color.success} />
        <AppText variant="caption" color={color.textMuted} style={styles.flex}>
          {`Your SchoolVault account, saved portal logins (Auto-Fill), bookmarks and downloads stay.${
            Platform.OS === 'ios' ? ' On iPhone a portal may keep you signed in until you use its own Log out.' : ''
          }`}
        </AppText>
      </View>
      <Button label="Clear data" icon="eraser" variant="danger" disabled={!any} onPress={() => onClear(what)} />
    </View>
  );
}

function CheckRow({ on, title, detail, onPress }: { on: boolean; title: string; detail: string; onPress: () => void }) {
  const { color } = useTokens();
  const styles = useStyles();
  return (
    <PressableScale
      onPress={onPress}
      highlight
      accessibilityRole="checkbox"
      accessibilityLabel={`${title}. ${detail}`}
      accessibilityState={{ checked: on }}
      style={styles.row}>
      <Icon name={on ? 'boxChecked' : 'box'} size={24} color={on ? color.accent : color.textMuted} />
      <View style={styles.flex}>
        <AppText variant="bodyStrong">{title}</AppText>
        <AppText variant="caption" color={color.textMuted}>
          {detail}
        </AppText>
      </View>
    </PressableScale>
  );
}

const useStyles = createStyles((_c, _scheme, { color }) => ({
  flex: { flex: 1, minWidth: 0 },
  menu: { gap: space.xxs, paddingBottom: space.sm },
  quick: { flexDirection: 'row', justifyContent: 'space-around', paddingBottom: space.sm },
  quickItem: { alignItems: 'center', gap: space.xs, minWidth: 68, paddingVertical: space.xs, borderRadius: radius.button },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.sm, paddingHorizontal: space.xs, borderRadius: radius.button },
  itemRow: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  actions: { flexDirection: 'row', alignItems: 'center' },
  off: { opacity: 0.45 },
  back: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center', borderRadius: radius.pill, backgroundColor: color.card },
  items: { gap: space.xxs, paddingBottom: space.xl },
  lead: { paddingHorizontal: space.xs, paddingBottom: space.sm },
  footer: { alignItems: 'flex-start', paddingTop: space.sm, paddingHorizontal: space.xs },
  empty: { paddingVertical: space.lg, paddingHorizontal: space.xs },
  form: { gap: space.md, paddingBottom: space.sm },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  note: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm, paddingHorizontal: space.xs },
}));
