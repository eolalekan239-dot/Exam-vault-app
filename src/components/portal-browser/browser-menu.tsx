/**
 * The portal browser's ⋮ menu, like Chrome's. The top row has Back, Forward, Bookmark, Download,
 * Page info and Reload. Below it: New tab, New private tab, Tabs, History, Downloads, Bookmarks,
 * Share, Find in page, Translate, Reading mode, Desktop site, Print, Add to School Hub, Site
 * settings, Open in browser, Clear browsing data and Help & feedback. Lists and forms open
 * inside the same sheet, with a back arrow.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { Alert, Platform, ScrollView, View } from 'react-native';

import { Icon, type IconName } from '@/components/icon';
import { SaveToNotebook } from '@/components/portal-browser/save-to-notebook';
import type { PortalNavState } from '@/components/portal-view';
import { AppText } from '@/components/text';
import { TextField } from '@/components/ui';
import { schoolForUrl, type Institution } from '@/data/institutions';
import type { ClearChoice, PortalBrowser } from '@/hooks/use-portal-browser';
import {
  addToSchoolHub,
  deleteSavedFile,
  editBookmark,
  fileProblemText,
  formatFileSize,
  openSavedFile,
  printSavedFile,
  QUICK_BOOKMARK_NAMES,
  removeBookmark,
  saveBookmark,
  shareSavedFile,
  type Bookmark,
  type SavedFile,
} from '@/services/portalBrowser';
import { createStyles, useTokens } from '@/theme';
import { radius, space, type AccentName } from '@/theme/tokens';
import { BottomSheet } from '@/ui/bottom-sheet';
import { Button, IconButton } from '@/ui/button';
import { Chip } from '@/ui/chip';
import { IconTile } from '@/ui/icon-tile';
import { PressableScale } from '@/ui/pressable-scale';
import { SegmentedPills } from '@/ui/segmented-pills';
import { haptic } from '@/utils/haptics';
import { hostOf } from '@/utils/portal';
import { cleanBrowsingUrl, siteOf, type SiteRule } from '@/utils/portalBridge';
import { looksPublic, pageInfo, TRANSLATE_LANGUAGES, translateUrl } from '@/utils/publicPage';
import { timeAgo } from '@/utils/time';

type Step = 'menu' | 'bookmark' | 'bookmarks' | 'history' | 'downloads' | 'file' | 'notebook' | 'clear' | 'info' | 'site' | 'share' | 'translate';

const STEP_TITLE: Record<Exclude<Step, 'menu' | 'file'>, string> = {
  bookmark: 'Bookmark',
  bookmarks: 'Bookmarks',
  history: 'History',
  downloads: 'Downloads',
  notebook: 'Save to Notebook',
  clear: 'Clear browsing data',
  info: 'Page info',
  site: 'Site settings',
  share: 'Share',
  translate: 'Translate',
};

/** Steps with lists that can grow long get a tall sheet. */
const TALL = new Set<Step>(['menu', 'bookmarks', 'history', 'downloads', 'notebook', 'site', 'info', 'translate']);

/** Find, Print, Desktop site, Downloads, tabs and clearing need the phone's web view; the web build opens portals in a tab. */
const NATIVE = Platform.OS !== 'web';

export type BrowserMenuTabs = {
  count: number;
  max: number;
  onNewTab: () => void;
  onNewPrivateTab: () => void;
  onShowTabs: () => void;
};

export function BrowserMenu({
  visible,
  onClose,
  browser,
  nav,
  school,
  onOpenUrl,
  toast,
  tabs,
  onBack,
  onForward,
  onReload,
  dataSaver,
  onToggleDataSaver,
  onHelp,
  onSharePdf,
  onSendLink,
}: {
  visible: boolean;
  onClose: () => void;
  browser: PortalBrowser;
  nav: PortalNavState;
  /** The school this browser opened for (Page info, bookmarks, Translate). */
  school: Institution | null;
  /** Opens a page in this tab: a bookmark, a page from History, a translation. */
  onOpenUrl: (url: string, title: string) => void;
  toast: (message: string) => void;
  tabs: BrowserMenuTabs;
  onBack: () => void;
  onForward: () => void;
  onReload: () => void;
  dataSaver: boolean;
  onToggleDataSaver: () => void;
  /** Help & feedback: the Suggestions & App Reports room. */
  onHelp: () => void;
  /** Sends a saved PDF to chats or the Feed. */
  onSharePdf: (file: SavedFile) => void;
  /** Sends this page's address to chats or the Feed, as a link card. */
  onSendLink: (url: string, title: string) => void;
}) {
  const { color } = useTokens();
  const styles = useStyles();
  const [trail, setTrail] = useState<Step[]>(['menu']);
  const step = trail[trail.length - 1];
  // What the Clear page starts with ticked: everything but History from the menu, only History from History.
  const [clearFrom, setClearFrom] = useState<'menu' | 'history'>('menu');
  const [editing, setEditing] = useState<{ id: string; justAdded: boolean } | null>(null);
  const [fileId, setFileId] = useState<string | null>(null);
  // Each time it opens, it starts at the menu.
  const [shown, setShown] = useState(visible);
  if (visible !== shown) {
    setShown(visible);
    if (visible) setTrail(['menu']);
  }

  const web = /^https?:/i.test(nav.url);
  const { bookmarks, history, files } = browser.data;
  const go = (next: Step) => setTrail((t) => [...t, next]);
  const back = () => setTrail((t) => (t.length > 1 ? t.slice(0, -1) : t));
  const close = (then?: () => void) => {
    onClose();
    then?.();
  };
  const file = files.find((f) => f.id === fileId) ?? null;
  const editingBookmark = editing ? (bookmarks.find((b) => b.id === editing.id) ?? null) : null;
  const pageTitle = nav.title && !/^https?:/i.test(nav.title) ? nav.title : hostOf(nav.url);

  const star = async () => {
    if (browser.bookmark) {
      setEditing({ id: browser.bookmark.id, justAdded: false });
      go('bookmark');
      return;
    }
    const saved = await saveBookmark(nav.url, pageTitle.slice(0, 80));
    if (!saved) return;
    haptic.success();
    setEditing({ id: saved.id, justAdded: true });
    go('bookmark');
  };

  const title =
    step === 'menu'
      ? pageTitle
      : step === 'file'
        ? (file?.name ?? 'Download')
        : step === 'bookmark' && editing?.justAdded
          ? 'Bookmarked'
          : STEP_TITLE[step];
  const subtitle =
    step === 'menu'
      ? `${hostOf(nav.url)}${browser.isPrivate ? ' · Private tab' : ''}`
      : step === 'downloads'
        ? 'Saved on this phone'
        : step === 'site'
          ? siteOf(nav.url) || hostOf(nav.url)
          : step === 'info' || step === 'share' || step === 'translate'
            ? hostOf(nav.url)
            : undefined;

  const onHub = !!browser.bookmark?.hub;

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title={title}
      subtitle={subtitle}
      snapPoints={TALL.has(step) ? [0.85] : undefined}
      headerRight={
        step !== 'menu' ? (
          <PressableScale onPress={back} accessibilityRole="button" accessibilityLabel="Back" style={styles.back}>
            <Icon name="back" size={18} color={color.textMuted} />
          </PressableScale>
        ) : null
      }>
      {step === 'menu' ? (
        <ScrollView contentContainerStyle={styles.menu}>
          <View style={styles.top}>
            <TopButton icon="back" label="Back" disabled={!nav.canGoBack} onPress={() => close(onBack)} />
            <TopButton icon="forward" label="Forward" disabled={!nav.canGoForward} onPress={() => close(onForward)} />
            <TopButton
              icon={browser.bookmark ? 'starFill' : 'star'}
              label={browser.bookmark ? 'Edit bookmark' : 'Bookmark this page'}
              disabled={!web}
              active={!!browser.bookmark}
              onPress={() => void star()}
            />
            {NATIVE ? <TopButton icon="download" label="Download this page as a PDF" disabled={!web} onPress={() => close(() => browser.printPage('save'))} /> : null}
            <TopButton icon="info" label="Page info" disabled={!web} onPress={() => go('info')} />
            <TopButton icon="refresh" label="Reload" onPress={() => close(onReload)} />
          </View>
          {NATIVE ? (
            <>
              <MenuRow
                icon="newTab"
                accent="blue"
                title="New tab"
                detail={tabs.count >= tabs.max ? `${tabs.max} tabs open. Close one in Tabs first.` : `Your school's page in a new tab · ${tabs.count} of ${tabs.max} open`}
                disabled={tabs.count >= tabs.max}
                onPress={() => close(tabs.onNewTab)}
              />
              <MenuRow
                icon="incognito"
                accent="violet"
                title="New private tab"
                detail="Keeps no history or cache"
                disabled={tabs.count >= tabs.max}
                onPress={() => close(tabs.onNewPrivateTab)}
              />
              <MenuRow icon="tabs" accent="indigo" title={`Tabs (${tabs.count})`} detail="See, switch and close your tabs" onPress={() => close(tabs.onShowTabs)} chevron />
            </>
          ) : null}
          <MenuRow
            icon="history"
            accent="blue"
            title="History"
            detail={browser.isPrivate ? 'This private tab adds nothing to it' : 'Pages you opened recently'}
            onPress={() => go('history')}
            chevron
          />
          {NATIVE ? (
            <MenuRow
              icon="fileDown"
              accent="green"
              title="Downloads"
              detail={files.length ? `${files.length} saved: course forms, receipts and files` : 'Course forms, receipts and files you save'}
              onPress={() => go('downloads')}
              chevron
            />
          ) : null}
          <MenuRow
            icon="star"
            accent="amber"
            title="Bookmarks"
            detail={bookmarks.length ? bookmarks.slice(0, 3).map((b) => b.title).join(', ') : 'Pages you open often'}
            onPress={() => go('bookmarks')}
            chevron
          />
          <MenuRow icon="share" accent="teal" title="Share" detail="Chats, the Feed and other apps" disabled={!web} onPress={() => go('share')} chevron />
          {NATIVE ? <MenuRow icon="search" accent="sky" title="Find in page" disabled={!web} onPress={() => close(browser.openFind)} /> : null}
          <MenuRow icon="translate" accent="pink" title="Translate" detail="Hausa, Yoruba, Igbo and more, for public pages" disabled={!web} onPress={() => go('translate')} chevron />
          {NATIVE ? <MenuRow icon="reader" accent="teal" title="Reading mode" detail="The page's text, easy to read" disabled={!web} onPress={() => close(browser.openReader)} /> : null}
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
            <MenuRow icon="print" accent="violet" title="Print or save as PDF" detail="Course forms, receipts, result slips" disabled={!web} onPress={() => close(() => browser.printPage('print'))} />
          ) : null}
          <MenuRow
            icon="hubAdd"
            accent="amber"
            title={onHub ? 'On School Hub' : 'Add to School Hub'}
            detail={onHub ? 'Tap to remove the shortcut' : 'A shortcut to this page on School Hub'}
            disabled={!web}
            right={onHub ? <Icon name="boxChecked" size={22} color={color.accent} /> : undefined}
            onPress={() =>
              close(async () => {
                if (onHub && browser.bookmark) {
                  await editBookmark(browser.bookmark.id, { hub: false });
                  toast('Removed from School Hub. It stays in Bookmarks.');
                  return;
                }
                const added = await addToSchoolHub(nav.url, pageTitle);
                if (!added) return;
                haptic.success();
                toast(`Added to School Hub as ${added.title}. Find it under Shortcuts.`);
              })
            }
          />
          {NATIVE ? <MenuRow icon="siteSettings" accent="sky" title="Site settings" detail="Camera, location, file uploads, pop-ups" disabled={!web} onPress={() => go('site')} chevron /> : null}
          <MenuRow icon="openExternal" accent="teal" title="Open in browser" detail="Chrome or Safari" disabled={!web} onPress={() => close(() => browser.openExternal())} />
          {NATIVE ? (
            <MenuRow
              icon="eraser"
              accent="coral"
              title="Clear browsing data"
              detail="Cookies, site data and cached files"
              onPress={() => {
                setClearFrom('menu');
                go('clear');
              }}
              chevron
            />
          ) : null}
          <MenuRow icon="help" accent="green" title="Help & feedback" detail="Ask or report a problem in Suggestions & App Reports" onPress={() => close(onHelp)} />
        </ScrollView>
      ) : step === 'bookmark' ? (
        editingBookmark ? (
          <BookmarkForm
            bookmark={editingBookmark}
            justAdded={!!editing?.justAdded}
            onDone={(note) => close(() => toast(note))}
            onRemoved={() => {
              toast('Bookmark removed.');
              back();
            }}
          />
        ) : (
          <Empty text="That bookmark was removed." />
        )
      ) : step === 'bookmarks' ? (
        <Bookmarks
          bookmarks={bookmarks}
          school={school}
          onOpen={(b) => close(() => onOpenUrl(b.url, b.title))}
          onEdit={(b) => {
            setEditing({ id: b.id, justAdded: false });
            go('bookmark');
          }}
        />
      ) : step === 'history' ? (
        <History
          history={history}
          onOpen={(url, name) => close(() => onOpenUrl(url, name))}
          onClear={() => {
            setClearFrom('history');
            go('clear');
          }}
        />
      ) : step === 'downloads' ? (
        <Downloads
          files={files}
          toast={toast}
          onMore={(f) => {
            setFileId(f.id);
            go('file');
          }}
        />
      ) : step === 'file' ? (
        file ? (
          <FileActions
            file={file}
            toast={toast}
            onSend={() => close(() => onSharePdf(file))}
            onNotebook={() => go('notebook')}
            onDeleted={back}
          />
        ) : (
          <Empty text="That file was deleted." />
        )
      ) : step === 'notebook' ? (
        file ? <SaveToNotebook item={{ kind: 'file', file }} onDone={(note) => close(() => toast(note))} /> : <Empty text="That file was deleted." />
      ) : step === 'info' ? (
        <PageInfo
          browser={browser}
          url={nav.url}
          school={school}
          onCopy={() => close(browser.copyLink)}
          onSite={() => go('site')}
          onClear={() => {
            setClearFrom('menu');
            go('clear');
          }}
          onOriginal={(url) => close(() => onOpenUrl(url, pageTitle))}
        />
      ) : step === 'site' ? (
        <SiteSettings browser={browser} url={nav.url} dataSaver={dataSaver} onToggleDataSaver={onToggleDataSaver} />
      ) : step === 'share' ? (
        <View style={styles.form}>
          {NATIVE ? (
            <MenuRow
              icon="chat"
              accent="blue"
              title="Send to chats or the Feed"
              detail="This page as a PDF. Friends and rooms get a card to open."
              onPress={() => close(() => browser.printPage('share'))}
            />
          ) : null}
          <MenuRow
            icon="link"
            accent="sky"
            title="Send the link to chats or the Feed"
            detail="A link card with the page’s title"
            onPress={() => close(() => onSendLink(nav.url, pageTitle))}
          />
          <MenuRow icon="share" accent="teal" title="Share link" detail="WhatsApp, email and other apps" onPress={() => close(browser.shareLink)} />
          <MenuRow icon="copy" accent="sky" title="Copy link" onPress={() => close(browser.copyLink)} />
          <AppText variant="caption" color={color.textMuted} style={styles.lead}>
            A link opens the school&apos;s own page: anyone who opens it signs in with their own account. To send what you see, like a course form, send it as a PDF.
          </AppText>
        </View>
      ) : step === 'translate' ? (
        <Translate url={nav.url} school={school} onOpen={(url) => close(() => onOpenUrl(url, pageTitle))} />
      ) : (
        <ClearForm historyCount={history.length} historyOnly={clearFrom === 'history'} onClear={(what) => close(() => void browser.clearData(what))} />
      )}
    </BottomSheet>
  );
}

/* ------------------------------------------------------------------ rows */

/** One of the six icons across the top of the menu, like Chrome's. */
function TopButton({ icon, label, disabled, active, onPress }: { icon: IconName; label: string; disabled?: boolean; active?: boolean; onPress: () => void }) {
  const { color } = useTokens();
  return (
    <IconButton
      icon={icon}
      label={label}
      size={44}
      variant="ghost"
      color={active ? color.accent : undefined}
      disabled={disabled}
      onPress={() => {
        haptic.tap();
        onPress();
      }}
    />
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
        <AppText variant="bodyStrong">{title}</AppText>
        {detail ? (
          <AppText variant="caption" color={color.textMuted}>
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
          <AppText variant="bodyStrong" numberOfLines={2}>
            {title}
          </AppText>
          <AppText variant="caption" color={color.textMuted} numberOfLines={2}>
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

/** A line of Page info: an icon, what it means, and a word more. */
function InfoRow({ icon, tone, title, detail, children }: { icon: IconName; tone: string; title: string; detail: string; children?: ReactNode }) {
  const { color } = useTokens();
  const styles = useStyles();
  return (
    <View style={styles.infoRow}>
      <Icon name={icon} size={20} color={tone} />
      <View style={styles.flex}>
        <AppText variant="bodyStrong">{title}</AppText>
        <AppText variant="caption" color={color.textMuted}>
          {detail}
        </AppText>
        {children}
      </View>
    </View>
  );
}

/* ------------------------------------------------------------------ bookmarks */

/** Name a bookmark (the page title, or one tap on Course reg, Results, Hostel…), show it on School Hub, or remove it. */
function BookmarkForm({ bookmark, justAdded, onDone, onRemoved }: { bookmark: Bookmark; justAdded: boolean; onDone: (note: string) => void; onRemoved: () => void }) {
  const { color } = useTokens();
  const styles = useStyles();
  const [name, setName] = useState(bookmark.title);
  const [hub, setHub] = useState(!!bookmark.hub);
  const save = async () => {
    await editBookmark(bookmark.id, { title: name, hub });
    haptic.success();
    const label = name.trim() || bookmark.title;
    onDone(justAdded ? `Bookmarked as ${label}. Find it in ⋮ → Bookmarks.` : `Saved ${label}.`);
  };
  return (
    <ScrollView contentContainerStyle={styles.form} keyboardShouldPersistTaps="handled">
      <TextField icon="star" value={name} onChangeText={setName} placeholder="Name, like Course reg" maxLength={80} returnKeyType="done" onSubmitEditing={() => void save()} />
      <View style={styles.chips}>
        {QUICK_BOOKMARK_NAMES.map((quick) => (
          <Chip key={quick} label={quick} accent="amber" selected={name === quick} onPress={() => setName(quick)} />
        ))}
      </View>
      <AppText variant="caption" color={color.textMuted}>
        {cleanBrowsingUrl(bookmark.url) ?? bookmark.url}
      </AppText>
      <CheckRow
        on={hub}
        title="Show on School Hub"
        detail="A shortcut card under Shortcuts, one tap from School Hub."
        onPress={() => {
          haptic.select();
          setHub((h) => !h);
        }}
      />
      <Button label={justAdded ? 'Done' : 'Save'} icon="check" onPress={() => void save()} />
      <Button
        label="Remove bookmark"
        icon="trash"
        variant="ghost"
        onPress={() => {
          void removeBookmark(bookmark.id);
          onRemoved();
        }}
      />
    </ScrollView>
  );
}

/** Bookmarks grouped by school: the school open now first, then the others, then other sites. */
function Bookmarks({ bookmarks, school, onOpen, onEdit }: { bookmarks: Bookmark[]; school: Institution | null; onOpen: (b: Bookmark) => void; onEdit: (b: Bookmark) => void }) {
  const styles = useStyles();
  const groups = useMemo(() => {
    const map = new Map<string, { key: string; title: string; rank: number; items: Bookmark[] }>();
    for (const b of bookmarks) {
      const of = schoolForUrl(b.url);
      const key = of?.id ?? 'other';
      let group = map.get(key);
      if (!group) {
        const title = of ? (of.acronym ? `${of.acronym} · ${of.name}` : of.name) : 'Other sites';
        group = { key, title, rank: of ? (of.id === school?.id ? 0 : 1) : 2, items: [] };
        map.set(key, group);
      }
      group.items.push(b);
    }
    return [...map.values()].sort((a, b) => a.rank - b.rank || a.title.localeCompare(b.title));
  }, [bookmarks, school]);

  if (!bookmarks.length) {
    return <Empty text="No bookmarks yet. Open a page you use often, like course registration or results, then tap the star at the top of this menu." />;
  }
  return (
    <ScrollView contentContainerStyle={styles.items}>
      {groups.map((group) => (
        <View key={group.key} style={styles.group}>
          <AppText variant="eyebrow" style={styles.groupTitle}>
            {group.title}
          </AppText>
          {group.items.map((b) => (
            <ItemRow
              key={b.id}
              icon={b.hub ? 'hubAdd' : 'star'}
              accent="amber"
              title={b.title}
              detail={b.hub ? `${hostOf(b.url)} · On School Hub` : hostOf(b.url)}
              onPress={() => onOpen(b)}
              actions={
                <View style={styles.actions}>
                  <IconButton icon="pencil" label={`Edit the bookmark ${b.title}`} size={36} variant="ghost" onPress={() => onEdit(b)} />
                  <IconButton icon="trash" label={`Remove the bookmark ${b.title}`} size={36} variant="ghost" onPress={() => void removeBookmark(b.id)} />
                </View>
              }
            />
          ))}
        </View>
      ))}
    </ScrollView>
  );
}

/* ------------------------------------------------------------------ history */

function History({ history, onOpen, onClear }: { history: PortalBrowser['data']['history']; onOpen: (url: string, title: string) => void; onClear: () => void }) {
  const styles = useStyles();
  const [query, setQuery] = useState('');
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q ? history.filter((v) => v.title.toLowerCase().includes(q) || v.url.toLowerCase().includes(q)) : history;
    return list.slice(0, 100);
  }, [history, query]);
  if (!history.length) return <Empty text="No pages yet. Pages you open in SchoolVault's browser show up here, newest first. Private tabs add nothing." />;
  return (
    <ScrollView contentContainerStyle={styles.items} keyboardShouldPersistTaps="handled">
      <TextField icon="search" value={query} onChangeText={setQuery} placeholder="Search history" returnKeyType="search" autoCapitalize="none" autoCorrect={false} />
      {shown.length ? (
        shown.map((v) => <ItemRow key={v.id} icon="globe" accent="blue" title={v.title} detail={`${hostOf(v.url)} · ${timeAgo(v.at)}`} onPress={() => onOpen(v.url, v.title)} />)
      ) : (
        <Empty text={`No pages match "${query.trim()}".`} />
      )}
      <View style={styles.footer}>
        <Button label="Clear history" icon="trash" variant="ghost" compact onPress={onClear} />
      </View>
    </ScrollView>
  );
}

/* ------------------------------------------------------------------ downloads */

const fileIcon = (mime: string): IconName => (mime.startsWith('image/') ? 'image' : mime === 'application/pdf' ? 'doc' : 'docs');

/** Saved files: tap to open; Share beside each, and ⋮ for the rest (chats, Notebook, Print, Delete). */
function Downloads({ files, toast, onMore }: { files: SavedFile[]; toast: (message: string) => void; onMore: (file: SavedFile) => void }) {
  const { color } = useTokens();
  const styles = useStyles();
  const problem = (e: unknown) => toast(fileProblemText(e));
  return (
    <ScrollView contentContainerStyle={styles.items}>
      <AppText variant="caption" color={color.textMuted} style={styles.lead}>
        {Platform.OS === 'android'
          ? 'Kept inside SchoolVault. Tap ⋮ beside a file to send it to chats or the Feed, or save it to a notebook. Files a site sends straight to the phone go to its Downloads folder instead.'
          : 'Kept inside SchoolVault. Tap ⋮ beside a file to send it to chats or the Feed, or save it to a notebook.'}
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
                <IconButton icon="moreVertical" label={`More for ${file.name}`} size={36} variant="ghost" onPress={() => onMore(file)} />
              </View>
            }
          />
        ))
      ) : (
        <Empty text="Nothing saved yet. Tap a course form, receipt or result slip link, or the download arrow at the top of this menu, and the file appears here." />
      )}
    </ScrollView>
  );
}

/** One saved file: Open, Share, Send to chats or the Feed, Save to Notebook, Print, Delete. */
function FileActions({ file, toast, onSend, onNotebook, onDeleted }: { file: SavedFile; toast: (message: string) => void; onSend: () => void; onNotebook: () => void; onDeleted: () => void }) {
  const { color } = useTokens();
  const styles = useStyles();
  const pdf = file.mime === 'application/pdf';
  const problem = (e: unknown) => toast(fileProblemText(e));
  const remove = () =>
    Alert.alert(`Delete ${file.name}?`, 'It is removed from this phone. A copy you shared stays where you sent it.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          void deleteSavedFile(file.id);
          onDeleted();
        },
      },
    ]);
  return (
    <View style={styles.form}>
      <AppText variant="caption" color={color.textMuted} style={styles.lead}>
        {[formatFileSize(file.size), `Saved ${timeAgo(file.savedAt)}`, file.from ? `from ${hostOf(file.from)}` : ''].filter(Boolean).join(' · ')}
      </AppText>
      <MenuRow icon="openExternal" accent="teal" title="Open" onPress={() => void openSavedFile(file).catch(problem)} />
      <MenuRow icon="share" accent="teal" title="Share" detail="WhatsApp, Drive, Files, email" onPress={() => void shareSavedFile(file).catch(problem)} />
      {pdf ? <MenuRow icon="chat" accent="blue" title="Send to chats or the Feed" detail="Friends and rooms get a PDF card" onPress={onSend} /> : null}
      <MenuRow icon="notebook" accent="teal" title="Save to Notebook" detail="Read, summarise or quiz yourself on it" onPress={onNotebook} chevron />
      {pdf ? <MenuRow icon="print" accent="violet" title="Print" onPress={() => void printSavedFile(file).catch(problem)} /> : null}
      <MenuRow icon="trash" accent="coral" title="Delete" onPress={remove} />
    </View>
  );
}

/* ------------------------------------------------------------------ page info */

/** The address, whether the connection is secure, and whether this is the school's own website. */
function PageInfo({
  browser,
  url,
  school,
  onCopy,
  onSite,
  onClear,
  onOriginal,
}: {
  browser: PortalBrowser;
  url: string;
  school: Institution | null;
  onCopy: () => void;
  onSite: () => void;
  onClear: () => void;
  onOriginal: (url: string) => void;
}) {
  const { color } = useTokens();
  const styles = useStyles();
  const info = pageInfo(url, school);
  const name = school ? school.acronym || school.name : '';
  const translatedHost = info.translatedFrom ? hostOf(info.translatedFrom) : '';
  return (
    <ScrollView contentContainerStyle={styles.form}>
      <View style={styles.address}>
        <AppText variant="small" selectable>
          {url}
        </AppText>
      </View>
      {info.secure ? (
        <InfoRow icon="lock" tone={color.success} title="Connection is secure" detail="What you send to this site, like your password, is encrypted on the way." />
      ) : (
        <InfoRow icon="lockOpen" tone={color.danger} title="Connection isn't secure" detail="Don't enter passwords or card details on this page. Others on the same network could see them." />
      )}
      {info.translatedFrom ? (
        <InfoRow icon="translate" tone={color.info} title="Translated by Google" detail={`A copy of ${translatedHost} shown through Google. Sign in and pay on the original page, not on this copy.`}>
          <View style={styles.inline}>
            <Button label="Show original" icon="globe" variant="secondary" compact onPress={() => onOriginal(info.translatedFrom ?? url)} />
          </View>
        </InfoRow>
      ) : info.official === true ? (
        <InfoRow icon="shieldCheck" tone={color.success} title={`${name}'s official website`} detail={`${info.host} belongs to ${school?.name ?? name}${school?.baseDomain ? ` (${school.baseDomain})` : ''}.`} />
      ) : info.official === false ? (
        <InfoRow
          icon="warning"
          tone={color.warning}
          title={`Not ${name}'s official website`}
          detail={`This page is on ${info.host}${school?.baseDomain ? `, not ${school.baseDomain}` : ''}. Check the address before you sign in or pay. A payment site the school sends you to, like Remita, can be right.`}
        />
      ) : null}
      {browser.isPrivate ? (
        <InfoRow
          icon="incognito"
          tone={color.textMuted}
          title="Private tab"
          detail={
            Platform.OS === 'ios'
              ? "Nothing is added to History or the cache, and this tab's sign-ins are gone when it closes."
              : 'Nothing is added to History or the cache. Android shares sign-ins with your other tabs: when you close the last private tab, you can sign out of every site.'
          }
        />
      ) : null}
      <View style={styles.buttons}>
        <Button label="Copy link" icon="copy" variant="secondary" compact onPress={onCopy} />
      </View>
      {NATIVE ? <MenuRow icon="siteSettings" accent="sky" title="Site settings" detail="Camera, location, file uploads, pop-ups" onPress={onSite} chevron /> : null}
      {NATIVE ? <MenuRow icon="eraser" accent="coral" title="Cookies and site data" detail="Clear browsing data" onPress={onClear} chevron /> : null}
    </ScrollView>
  );
}

/* ------------------------------------------------------------------ site settings */

const ASK_ALLOW_BLOCK = [
  { value: 'ask', label: 'Ask' },
  { value: 'allow', label: 'Allow' },
  { value: 'block', label: 'Block' },
] as const satisfies { value: SiteRule; label: string }[];
const ALLOW_BLOCK = [
  { value: 'allow', label: 'Allow' },
  { value: 'block', label: 'Block' },
] as const satisfies { value: 'allow' | 'block'; label: string }[];

function SiteSettings({ browser, url, dataSaver, onToggleDataSaver }: { browser: PortalBrowser; url: string; dataSaver: boolean; onToggleDataSaver: () => void }) {
  const { color } = useTokens();
  const styles = useStyles();
  const site = siteOf(url) || hostOf(url);
  const { rules } = browser;
  return (
    <ScrollView contentContainerStyle={styles.form}>
      <AppText variant="caption" color={color.textMuted} style={styles.lead}>
        {`What ${site} may do. Its other addresses, like the student portal, share these settings.${
          browser.isPrivate ? ' In this private tab, what you allow lasts until the tab closes.' : ''
        }`}
      </AppText>
      <Setting icon="camera" title="Camera and microphone" detail="For a passport photo or an online exam.">
        <SegmentedPills options={[...ASK_ALLOW_BLOCK]} value={rules.camera} onChange={(v) => void browser.setRule('camera', v)} stretch accessibilityLabel="Camera and microphone" />
      </Setting>
      <Setting icon="location" title="Location" detail="For attendance or a campus map.">
        <SegmentedPills options={[...ASK_ALLOW_BLOCK]} value={rules.location} onChange={(v) => void browser.setRule('location', v)} stretch accessibilityLabel="Location" />
      </Setting>
      <Setting icon="upload" title="File uploads" detail="Passport photos, documents and receipts you attach.">
        <SegmentedPills options={[...ALLOW_BLOCK]} value={rules.files} onChange={(v) => void browser.setRule('files', v)} stretch accessibilityLabel="File uploads" />
      </Setting>
      <Setting icon="layers" title="Pop-ups" detail="Windows a site opens by itself. A pop-up you open with a tap, like a receipt, always opens.">
        <SegmentedPills options={[...ALLOW_BLOCK]} value={rules.popups} onChange={(v) => void browser.setRule('popups', v)} stretch accessibilityLabel="Pop-ups" />
      </Setting>
      <CheckRow on={dataSaver} title="Data saver" detail="Hides pictures and videos on every site, to save data." onPress={onToggleDataSaver} />
      <AppText variant="caption" color={color.textMuted} style={styles.lead}>
        The first time a site uses the camera or location, your phone may also ask whether SchoolVault can use them.
      </AppText>
      {browser.ownRules ? (
        <View style={styles.footer}>
          <Button label="Reset site settings" icon="refresh" variant="ghost" compact onPress={() => void browser.resetRules()} />
        </View>
      ) : null}
    </ScrollView>
  );
}

function Setting({ icon, title, detail, children }: { icon: IconName; title: string; detail: string; children: ReactNode }) {
  const { color } = useTokens();
  const styles = useStyles();
  return (
    <View style={styles.setting}>
      <View style={styles.settingHead}>
        <Icon name={icon} size={20} color={color.textMuted} />
        <View style={styles.flex}>
          <AppText variant="bodyStrong">{title}</AppText>
          <AppText variant="caption" color={color.textMuted}>
            {detail}
          </AppText>
        </View>
      </View>
      {children}
    </View>
  );
}

/* ------------------------------------------------------------------ translate */

/**
 * Google Translate's free page translation, for public pages only: the page's address goes to
 * Google, so a portal page (which may hold a matric number or a session) never does.
 */
function Translate({ url, school, onOpen }: { url: string; school: Institution | null; onOpen: (url: string) => void }) {
  const { color } = useTokens();
  const styles = useStyles();
  const original = pageInfo(url, school).translatedFrom;
  if (original) {
    return (
      <View style={styles.form}>
        <AppText variant="caption" color={color.textMuted} style={styles.lead}>
          This page is Google&apos;s translated copy of {hostOf(original)}.
        </AppText>
        <MenuRow icon="globe" accent="blue" title="Show original" detail={hostOf(original)} onPress={() => onOpen(original)} />
      </View>
    );
  }
  if (!looksPublic(url, school)) {
    return (
      <View style={styles.form}>
        <InfoRow
          icon="lock"
          tone={color.textMuted}
          title="Not for this page"
          detail="Translate works on public pages, like news and notices. This page may be private (a portal page, or one with a sign-in or a code in its address), so SchoolVault doesn't send it to Google."
        />
      </View>
    );
  }
  return (
    <ScrollView contentContainerStyle={styles.items}>
      <AppText variant="caption" color={color.textMuted} style={styles.lead}>
        Google Translate shows this page in another language, for free. The page&apos;s address goes to Google, and the translation loads through Google.
      </AppText>
      {TRANSLATE_LANGUAGES.map((language) => (
        <MenuRow key={language.code} icon="translate" accent="pink" title={language.label} onPress={() => onOpen(translateUrl(url, language.code))} />
      ))}
    </ScrollView>
  );
}

/* ------------------------------------------------------------------ clear browsing data */

/**
 * What to clear. Only the in-app browser's website data: never the account, saved logins, bookmarks
 * or downloads. From History it starts with only History ticked; the web build has only History.
 * Clearing asks once more before it runs.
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
  const confirm = () => {
    const parts = [what.siteData ? 'cookies and site data' : '', what.cache ? 'cached files' : '', what.history ? 'your history' : ''].filter(Boolean);
    const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0];
    Alert.alert('Clear browsing data?', `This clears ${list}.${what.siteData ? " You'll be signed out of school portals." : ''}`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Clear', style: 'destructive', onPress: () => onClear(what) },
    ]);
  };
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
          {`Your SchoolVault account, saved portal logins (Auto-Fill), bookmarks, downloads and site settings stay.${
            Platform.OS === 'ios' ? ' On iPhone a portal may keep you signed in until you use its own Log out.' : ''
          }`}
        </AppText>
      </View>
      <Button label="Clear data" icon="eraser" variant="danger" disabled={!any} onPress={confirm} />
    </View>
  );
}

const useStyles = createStyles((_c, _scheme, { color }) => ({
  flex: { flex: 1, minWidth: 0 },
  menu: { gap: space.xxs, paddingBottom: space.xl },
  top: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingBottom: space.sm, paddingHorizontal: space.xxs },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.sm, paddingHorizontal: space.xs, borderRadius: radius.button },
  itemRow: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  actions: { flexDirection: 'row', alignItems: 'center' },
  off: { opacity: 0.45 },
  back: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center', borderRadius: radius.pill, backgroundColor: color.card },
  items: { gap: space.xxs, paddingBottom: space.xl },
  group: { gap: space.xxs, paddingBottom: space.sm },
  groupTitle: { paddingHorizontal: space.xs, paddingTop: space.xs },
  lead: { paddingHorizontal: space.xs, paddingBottom: space.xs },
  footer: { alignItems: 'flex-start', paddingTop: space.sm, paddingHorizontal: space.xs },
  empty: { paddingVertical: space.lg, paddingHorizontal: space.xs },
  form: { gap: space.md, paddingBottom: space.xl },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  note: { flexDirection: 'row', alignItems: 'flex-start', gap: space.sm, paddingHorizontal: space.xs },
  address: { padding: space.md, borderRadius: radius.button, backgroundColor: color.card },
  infoRow: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md, paddingHorizontal: space.xs },
  inline: { flexDirection: 'row', paddingTop: space.sm },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm, paddingHorizontal: space.xs },
  setting: { gap: space.sm, paddingHorizontal: space.xs },
  settingHead: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
}));
