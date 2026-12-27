import { router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, BackHandler, Linking, Platform, ScrollView, StyleSheet, View, type ScrollViewInstance } from 'react-native';
import Animated, { FadeIn, FadeOut, useAnimatedStyle, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Icon } from '@/components/icon';
import { revealEntering } from '@/components/motion';
import { ActivityBar, FindBar, PdfOnPageBanner, PdfReadySheet, PopupBlockedBanner } from '@/components/portal-browser/browser-bars';
import { BrowserMenu } from '@/components/portal-browser/browser-menu';
import { ReaderSheet, TabsSheet, type BrowserTab } from '@/components/portal-browser/browser-sheets';
import { PortalView, type PortalNavState, type PortalViewHandle } from '@/components/portal-view';
import { PressableScale } from '@/components/pressable-scale';
import { ShareSheetProvider, useShareSheet } from '@/components/share/share-sheet';
import { AppText } from '@/components/text';
import { Chip, GhostButton, PrimaryButton, IconButton } from '@/components/ui';
import { Motion, Radius, Spacing } from '@/constants/theme';
import { getInstitution, schoolForUrl, type Institution } from '@/data/institutions';
import { usePortalBrowser, type ReadyPdf } from '@/hooks/use-portal-browser';
import { allowedHostsFor, buildFillScript, describeAutofill, isAllowedUrl, LOGIN_FIELDS_JS, parseAutofillMessage, parseLoginFieldsMessage } from '@/services/autofill';
import { buildSyncScript, describeSync, hasSyncData, mergeSnapshot, parseSyncMessage } from '@/services/portalSync';
import { clearPortalCookies } from '@/services/portalBrowser';
import { portalPagesFor, workspaceOf } from '@/services/roles';
import { linkDraft } from '@/services/share/drafts';
import { SUGGESTIONS_ROOM_HREF } from '@/services/social/suggestions';
import { linkRuleMessage, linkRuleOf } from '@/services/social/validate';
import { getLogin, type PortalLogin } from '@/services/vault';
import { useStore } from '@/store/app-store';
import { haptic } from '@/utils/haptics';
import { describeLoadError, hostOf, isOfflineError } from '@/utils/portal';
import { siteRulesScript } from '@/utils/portalBridge';
import {
  ACTION_INFO,
  isPortalAction,
  isSearchPage,
  PORTAL_ACTIONS,
  resolvePortal,
  sameUrl,
  savedLinkKey,
  type PortalAction,
  type PortalCandidate,
  type SavedLinks,
} from '@/utils/portalResolver';
import { BROWSER_HOME, isWebsiteUrl, SHOW_PARTNER_WEBSITE, WEBSITE_SECTIONS, websiteSectionOf } from '@/utils/website';
import { createStyles, useColors, useMotion } from '@/theme';
import { type as t, softShadow, space } from '@/theme/tokens';
import { PageSkeleton } from '@/ui/skeleton';

/** How long the opening screen waits before saying the site is slow and offering a way out. */
const SLOW_AFTER_MS = 12_000;
/** Load progress at which a page has something to show, in case the page-ready signal never comes. */
const SHOW_AT_PROGRESS = 0.5;
/** How long a short note like "Saved" stays up. */
const TOAST_MS = 2600;
/** How long after the student taps Sync a page's answer is accepted. */
const SYNC_WINDOW_MS = 15_000;
/** Pages that look like a sign-in page get the saved login even outside Login, Course reg and Results. */
const SIGN_IN_PAGE = /log-?in|sign-?in|auth|account/i;
/** The most tabs open at once: one web view runs at a time, so each is light. */
const MAX_TABS = 5;

/**
 * One go at showing a page: the links to try in order and which one is open. A school
 * action (Login, Course reg, …) gets the list from the portal resolver; any other page is
 * a single link. Changing `attempt` starts over with a fresh web view.
 */
type Run = { action?: PortalAction; candidates: PortalCandidate[]; index: number; attempt: number };

const schoolRun = (school: Institution, action: PortalAction, saved: SavedLinks, attempt: number): Run => ({
  action,
  candidates: resolvePortal(school, action, saved),
  index: 0,
  attempt,
});

const urlRun = (url: string, attempt: number): Run => ({ candidates: [{ url, kind: 'official' }], index: 0, attempt });

/** What to say when a page's app link opened nothing: the kind of app it wanted, if it's plain. */
function appLinkProblem(url: string) {
  const scheme = url.slice(0, url.indexOf(':')).toLowerCase();
  if (scheme === 'tel' || scheme === 'sms') return "This phone couldn't start that call or text.";
  if (scheme === 'mailto') return 'No email app opened. Copy the address from the page instead.';
  if (scheme === 'whatsapp') return "WhatsApp didn't open. Is it installed on this phone?";
  return 'No app on this phone opens that link.';
}

function titleOf(run: Run, school: Institution | undefined, fallback?: string) {
  if (school && run.action) return `${school.acronym} · ${ACTION_INFO[run.action].label}`;
  return fallback || hostOf(run.candidates[run.index].url);
}

/**
 * A tab: the page it shows and how it was opened. Only the tab on screen has a web view; the
 * others reopen their page when switched to (a portal may ask to sign in again if its session
 * ended). A private tab keeps no history or cache, and auto-fill and Sync wait for a tap.
 */
type Tab = BrowserTab & { run: Run };

let tabSeq = 0;
const newTabId = () => {
  tabSeq += 1;
  return `tab-${Date.now().toString(36)}-${tabSeq}`;
};

/** The share sheet opens from this screen, so on iPhone it shows over the browser. */
export default function PortalRoute() {
  return (
    <ShareSheetProvider>
      <PortalScreen />
    </ShareSheetProvider>
  );
}

/**
 * In-app browser for school portals and SchoolVault pages.
 *
 * For a school it opens the page the student asked for (login, course registration,
 * results, news, website) and a bar at the top switches between them with one tap. When a
 * guessed address doesn't exist it moves on to the next one by itself, ending at a search
 * of the school's site, and the student can save the right page so it opens directly
 * next time. SchoolVault pages get the same bar for the website's main sections.
 *
 * The ⋮ menu has Chrome's tools: Back, Forward, Bookmark, Download, Page info and Reload across
 * the top, then tabs and a private tab, History, Downloads, Bookmarks, Share, Find in page,
 * Translate, Reading mode, Desktop site, Print, Add to School Hub, Site settings, Open in
 * browser, Clear browsing data and Help & feedback. A page's own Print button and file links
 * (course forms, receipts, result slips) work too.
 */
function PortalScreen() {
  const colors = useColors();
  const styles = useStyles();
  const motion = useMotion();
  const params = useLocalSearchParams<{ url?: string; title?: string; school?: string; action?: string; sync?: string }>();
  const { data, dispatch } = useStore();
  // The workspace's own pages come first; the school's other pages follow, so none is out of reach.
  const firstPages = portalPagesFor(workspaceOf(data.profile));
  const chipActions = [...firstPages, ...PORTAL_ACTIONS.filter((a) => !firstPages.includes(a))];
  const insets = useSafeAreaInsets();
  const view = useRef<PortalViewHandle>(null);
  const bar = useRef<ScrollViewInstance>(null);

  // The school these pages belong to: named by the link, or worked out from the address.
  const [school] = useState(() => getInstitution(params.school) ?? (params.url ? schoolForUrl(params.url) : undefined));
  const [run, setRun] = useState<Run>(() =>
    school && isPortalAction(params.action) ? schoolRun(school, params.action, data.portalLinks, 0) : urlRun(params.url || BROWSER_HOME, 0),
  );
  const candidate = run.candidates[run.index];
  const [nav, setNav] = useState<PortalNavState>(() => ({
    url: candidate.url,
    title: titleOf(run, school, params.title),
    canGoBack: false,
    canGoForward: false,
    loading: true,
  }));
  const [progress, setProgress] = useState(0.05);
  // The opening screen covers the page until it has something to show. Slow school
  // sites can take minutes to finish loading every file, so this doesn't wait for that.
  const [opening, setOpening] = useState(true);
  const [slow, setSlow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hint, setHint] = useState(true);
  const [toast, setToast] = useState<string | null>(null);
  const [trackWidth, setTrackWidth] = useState(0);
  const [menu, setMenu] = useState(false);
  const [tabsOpen, setTabsOpen] = useState(false);
  const [tabs, setTabs] = useState<Tab[]>(() => [{ id: newTabId(), url: candidate.url, title: titleOf(run, school, params.title), private: false, run }]);
  const [tabId, setTabId] = useState(() => tabs[0].id);
  const isPrivate = tabs.find((tab) => tab.id === tabId)?.private ?? false;
  const shareSheet = useShareSheet();
  /** The run on screen. Events from a web view that has just been replaced are ignored. */
  const live = useRef(run);
  /** Pages shown so far in this run: only the very first can be skipped as "not found". */
  const pages = useRef(0);
  /** The address on screen, kept current for page scripts that answer later. */
  const navUrl = useRef(nav.url);

  // Saved portal login (from the phone's secure storage), only for this school.
  const [loaded, setLoaded] = useState<{ schoolId: string; login: PortalLogin | null } | null>(null);
  const hasLogin = !!school && data.savedLogins.includes(school.id);
  useEffect(() => {
    if (!school || !hasLogin) return;
    let current = true;
    getLogin(school.id).then((value) => {
      if (current) setLoaded({ schoolId: school.id, login: value });
    });
    return () => {
      current = false;
    };
  }, [school, hasLogin]);
  const login = school && hasLogin && loaded?.schoolId === school.id ? loaded.login : null;
  const hosts = useMemo(() => (school ? allowedHostsFor(school, login?.extraHost) : []), [school, login?.extraHost]);
  /** Hosts where Sign in was already pressed for the student: never twice, so a wrong password can't loop. */
  const submittedOn = useRef(new Set<string>());
  /** Whether the last auto-fill was the student's tap (they hear every result) or automatic (only successes). */
  const fillByTap = useRef(false);
  /**
   * The page on screen has sign-in boxes that are showing and still empty (its watcher says so).
   * Auto-Fill shows only then, and hides as soon as it's used or the boxes are filled.
   */
  const [loginOpen, setLoginOpen] = useState(false);
  const [fieldsUrl, setFieldsUrl] = useState(nav.url);
  if (fieldsUrl !== nav.url) {
    // A new address: its boxes are unknown until its watcher answers.
    setFieldsUrl(nav.url);
    setLoginOpen(false);
  }
  const syncMode = params.sync === '1' && !!school;
  /** Set while a sync the student asked for is waiting for the page's answer. */
  const syncArmed = useRef(false);
  const syncTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSync = useRef('');

  const progressStyle = useAnimatedStyle(() => ({
    width: withTiming(Math.max(progress, 0.05) * trackWidth, { duration: Motion.base }),
    opacity: withTiming(progress >= 1 && !nav.loading ? 0 : 1, { duration: Motion.slow }),
  }));

  useEffect(() => {
    if (!opening || error) return;
    const timer = setTimeout(() => setSlow(true), SLOW_AFTER_MS);
    return () => clearTimeout(timer);
  }, [opening, error, run]);

  // Android's back button goes back a page inside the site first, like a browser, then closes.
  useEffect(() => {
    if (!nav.canGoBack || error !== null) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      view.current?.goBack();
      return true;
    });
    return () => subscription.remove();
  }, [nav.canGoBack, error]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), TOAST_MS);
    return () => clearTimeout(timer);
  }, [toast]);

  const begin = (next: Run, title?: string) => {
    live.current = next;
    pages.current = 0;
    setRun(next);
    setError(null);
    setOpening(true);
    setSlow(false);
    setHint(true);
    setProgress(0.05);
    setNav({ url: next.candidates[next.index].url, title: titleOf(next, school, title), canGoBack: false, canGoForward: false, loading: true });
  };

  const hasNext = run.index < run.candidates.length - 1;
  // Saved and guessed links may have moved or never existed; the school's own links are shown as they are.
  const skippable = candidate.kind === 'guess' || candidate.kind === 'saved';
  const tryNext = () => {
    if (hasNext) begin({ ...run, index: run.index + 1 });
  };
  const searchInstead = () => begin({ ...run, index: run.candidates.length - 1 });
  /** Loads the page that failed again, in a fresh web view. */
  const tryAgain = () => {
    const url = /^https?:/i.test(nav.url) ? nav.url : candidate.url;
    begin({ ...run, candidates: run.candidates.map((c, i) => (i === run.index ? { ...c, url } : c)), attempt: run.attempt + 1 });
  };
  const switchAction = (action: PortalAction) => {
    if (!school) return;
    haptic.select();
    begin(schoolRun(school, action, data.portalLinks, run.attempt + 1));
  };
  const openSection = (url: string, label: string) => {
    haptic.select();
    begin(urlRun(url, run.attempt + 1), label);
  };
  const openInBrowser = () => Linking.openURL(nav.url).catch(() => {});
  /** A bookmark or a page from History, in a fresh web view. */
  const openUrl = (url: string, title: string) => begin(urlRun(url, run.attempt + 1), title);
  const sharePdf = useCallback(
    (file: ReadyPdf) => shareSheet.open({ pdf: { uri: file.uri, name: file.name, bytes: file.size }, title: file.name.replace(/\.pdf$/i, ''), pages: file.pages }),
    [shareSheet],
  );
  /** This page's address as a link card, unless it's a link that can't be sent (payment or shortened). */
  const sendLink = (url: string, title: string) => {
    const rule = linkRuleOf(url);
    if (rule) {
      setToast(linkRuleMessage(rule, 'posts'));
      return;
    }
    shareSheet.open({ draft: linkDraft({ url, title }) });
  };
  const browser = usePortalBrowser({ view, nav, reloadFresh: tryAgain, toast: setToast, isPrivate, onSharePdf: sharePdf });

  /* Tabs: up to five, one web view at a time. */
  const tabStart = (): Run => (school ? schoolRun(school, 'website', data.portalLinks, run.attempt + 1) : urlRun(params.url || BROWSER_HOME, run.attempt + 1));
  /** The tab on screen, as it is now, to come back to. */
  const snapshot = (list: Tab[]) =>
    list.map((tab) =>
      tab.id === tabId
        ? {
            ...tab,
            url: /^https?:/i.test(nav.url) ? nav.url : tab.url,
            title: nav.title || tab.title,
            run: { ...run, candidates: run.candidates.map((c, i) => (i === run.index && /^https?:/i.test(nav.url) ? { ...c, url: nav.url } : c)) },
          }
        : tab,
    );
  const showTab = (tab: Tab) => {
    setTabId(tab.id);
    begin({ ...tab.run, attempt: run.attempt + 1 }, tab.title);
  };
  const openTab = (privateTab: boolean) => {
    if (tabs.length >= MAX_TABS) {
      setToast(`${MAX_TABS} tabs is the most. Close one first.`);
      return;
    }
    haptic.select();
    const start = tabStart();
    const tab: Tab = { id: newTabId(), url: start.candidates[0].url, title: titleOf(start, school), private: privateTab, run: start };
    setTabs((list) => [...snapshot(list), tab]);
    setTabsOpen(false);
    showTab(tab);
    if (privateTab) setToast('Private tab: nothing is kept in History or the cache.');
  };
  const pickTab = (id: string) => {
    setTabsOpen(false);
    if (id === tabId) return;
    const target = tabs.find((tab) => tab.id === id);
    if (!target) return;
    haptic.select();
    setTabs((list) => snapshot(list));
    showTab(target);
  };
  const closeTab = (id: string) => {
    if (tabs.length <= 1) return;
    haptic.tap();
    const closing = tabs.find((tab) => tab.id === id);
    const rest = snapshot(tabs).filter((tab) => tab.id !== id);
    setTabs(rest);
    if (id === tabId) {
      const at = Math.max(0, tabs.findIndex((tab) => tab.id === id) - 1);
      showTab(rest[Math.min(at, rest.length - 1)]);
    }
    const lastPrivate = !!closing?.private && !rest.some((tab) => tab.private);
    if (lastPrivate) browser.endPrivateSession();
    // Android keeps one set of sign-ins for every tab: when the last private tab closes, offer to sign out.
    if (lastPrivate && Platform.OS === 'android') {
      Alert.alert(
        'Sign out of sites?',
        "On Android, sites you signed in to in a private tab stay signed in for SchoolVault's browser. Sign out now to remove those sign-ins (this signs you out of every site in the browser).",
        [
          { text: 'Stay signed in', style: 'cancel' },
          {
            text: 'Sign out',
            style: 'destructive',
            onPress: () =>
              void clearPortalCookies().then(() => {
                view.current?.clearWebData({ siteData: false, cache: true, history: false });
                setToast("Signed out of every site in SchoolVault's browser.");
              }),
          },
        ],
      );
    }
  };
  const tabsMenu = {
    count: tabs.length,
    max: MAX_TABS,
    onNewTab: () => openTab(false),
    onNewPrivateTab: () => openTab(true),
    onShowTabs: () => setTabsOpen(true),
  };
  const shownTabs: BrowserTab[] = snapshot(tabs).map(({ id, url, title, private: p }) => ({ id, url, title, private: p }));
  const siteScript = useMemo(() => siteRulesScript(browser.data.sites), [browser.data.sites]);
  const rules = browser.rules;

  const onNavState = useCallback(
    (state: PortalNavState) => {
      if (live.current !== run) return;
      navUrl.current = state.url;
      setNav((old) => ({ ...state, title: state.title && !/^https?:/.test(state.title) ? state.title : old.title }));
    },
    [run],
  );
  const onLoadEnd = useCallback(() => {
    if (live.current !== run) return;
    setOpening(false);
    setProgress(1);
  }, [run]);
  const onReady = () => {
    if (live.current !== run) return;
    pages.current += 1;
    setOpening(false);
    browser.onPageReady();
    const portalPage = run.action === 'login' || run.action === 'courseReg' || run.action === 'results' || SIGN_IN_PAGE.test(navUrl.current);
    if (!isPrivate && data.autofill.enabled && login && portalPage) runAutofill(false);
    // After any automatic fill, so boxes it just filled don't flash the button.
    if (login && isAllowedUrl(navUrl.current, hosts)) view.current?.inject(LOGIN_FIELDS_JS);
    if (syncMode && !isPrivate) runSync(false);
  };

  /** Types the saved login into the page. Automatic runs may press Sign in once, if the student allows it. */
  const runAutofill = (byTap: boolean) => {
    if (!school || !login) return;
    const url = navUrl.current;
    if (!isAllowedUrl(url, hosts)) {
      if (byTap) setToast(`Auto-fill only works on ${school.acronym}'s own website.`);
      return;
    }
    fillByTap.current = byTap;
    const submit = !byTap && data.autofill.autoSubmit && !submittedOn.current.has(hostOf(url));
    view.current?.inject(buildFillScript({ username: login.username, password: login.password, hosts, submit, wait: !byTap }));
  };

  /** Reads profile details and registered courses from the page on screen. */
  const runSync = (byTap: boolean) => {
    if (!school) return;
    if (!isAllowedUrl(navUrl.current, hosts)) {
      if (byTap) setToast(`Sync reads ${school.acronym}'s own portal pages. Open the portal first.`);
      return;
    }
    syncArmed.current = true;
    if (syncTimer.current) clearTimeout(syncTimer.current);
    syncTimer.current = setTimeout(() => {
      syncArmed.current = false;
    }, SYNC_WINDOW_MS);
    lastSync.current = byTap ? '' : lastSync.current;
    view.current?.inject(buildSyncScript());
  };

  const onPageMessage = (message: string) => {
    if (live.current !== run) return;
    // Print, downloads and find in page work on every site, not only a school's own.
    if (browser.onMessage(message)) return;
    if (!school) return;
    const fields = parseLoginFieldsMessage(message);
    if (fields !== null) {
      setLoginOpen(fields && isAllowedUrl(navUrl.current, hosts));
      return;
    }
    const fill = parseAutofillMessage(message);
    if (fill) {
      if (fill.status === 'filled' || fill.status === 'submitted') setLoginOpen(false);
      if (fill.status === 'submitted') submittedOn.current.add(hostOf(navUrl.current));
      const note = describeAutofill(fill, school.acronym);
      if (note && (fillByTap.current || fill.status === 'submitted' || fill.status === 'filled')) setToast(note);
      if (fill.status === 'submitted' || fill.status === 'filled') haptic.success();
      return;
    }
    const synced = parseSyncMessage(message);
    if (!synced) return;
    // Only an answer the student asked for, from a page on the school's own site, is kept.
    if (!syncArmed.current || !isAllowedUrl(navUrl.current, hosts)) return;
    if (synced.host && !isAllowedUrl(`https://${synced.host}/`, hosts)) return;
    if (!hasSyncData(synced)) {
      if (!syncMode) setToast('Nothing to sync on this page. Open your registered courses or profile page, then tap Sync.');
      return;
    }
    const found = describeSync(synced);
    const signature = `${navUrl.current}|${found}`;
    if (syncMode && signature === lastSync.current) return;
    lastSync.current = signature;
    dispatch({ type: 'portalSnapshot', snapshot: mergeSnapshot(school.id, data.portal[school.id], synced) });
    haptic.success();
    setToast(`Synced ${found}. Courses, CGPA and SchoolVault AI now use it.`);
  };
  const onNotFound = () => {
    if (live.current !== run) return;
    if (skippable && hasNext && pages.current === 0) tryNext();
    else onReady();
  };
  const onProgress = (value: number) => {
    if (live.current !== run) return;
    setProgress(value);
    // A guessed address stays covered until it shows it exists, so "not found" pages never flash up.
    if (value >= SHOW_AT_PROGRESS && candidate.kind !== 'guess') setOpening(false);
  };
  const onError = (description: string) => {
    if (live.current !== run) return;
    if (skippable && hasNext && !isOfflineError(description)) tryNext();
    else setError(description);
  };
  const onHttpError = (status: number) => {
    if (live.current !== run) return;
    if ((status === 404 || status === 410) && skippable && hasNext && pages.current === 0) tryNext();
  };

  // Saving: the page on screen becomes this school's link for the chosen action.
  const savedKey = school && run.action ? savedLinkKey(school.id, run.action) : undefined;
  const savedUrl = savedKey ? data.portalLinks[savedKey] : undefined;
  const isSaved = !!savedUrl && sameUrl(savedUrl, nav.url);
  const canSave = !!savedKey && /^https?:/i.test(nav.url) && !isSearchPage(nav.url) && error === null;
  const toggleSave = () => {
    if (!savedKey || !school || !run.action) return;
    const name = `${school.acronym} ${ACTION_INFO[run.action].short}`;
    if (isSaved) {
      dispatch({ type: 'forgetPortalLink', key: savedKey });
      setToast(`Removed. ${name} opens the usual way again.`);
    } else {
      dispatch({ type: 'savePortalLink', key: savedKey, url: nav.url });
      haptic.success();
      setToast(`Saved. ${name} opens this page next time.`);
    }
  };
  const toggleDataSaver = () => {
    const value = !data.dataSaver;
    dispatch({ type: 'dataSaver', value });
    setToast(value ? 'Data saver on: pictures and videos are hidden.' : 'Data saver off: pictures show again.');
    view.current?.reload();
  };

  const secure = nav.url.startsWith('https://');
  const onSchoolSite = !!school && isAllowedUrl(nav.url, hosts);
  // Pages that change without loading (and the end of each load) get the sign-in box watcher too.
  useEffect(() => {
    if (!login || !onSchoolSite || nav.loading) return;
    view.current?.inject(LOGIN_FIELDS_JS);
  }, [login, onSchoolSite, nav.url, nav.loading]);
  const host = hostOf(nav.url);
  const tryingHost = hostOf(candidate.url);
  const onWebsite = SHOW_PARTNER_WEBSITE && !school && (isWebsiteUrl(candidate.url) || isWebsiteUrl(nav.url));
  const section = onWebsite ? websiteSectionOf(nav.url) : undefined;
  const loaderLabel =
    candidate.kind === 'search'
      ? `Searching ${school?.baseDomain || 'the web'}…`
      : `${slow ? 'Still opening' : candidate.kind === 'guess' ? 'Trying' : 'Opening'} ${tryingHost}…`;
  const showHint =
    hint && !opening && error === null && !browser.activity && !!school && !!run.action && (candidate.kind === 'guess' || candidate.kind === 'search');

  /** Keeps the chip that is on at the start in view when the bar opens. */
  const revealChip = (selected: boolean) => (x: number) => {
    if (selected && x > 200) bar.current?.scrollTo({ x: x - Spacing.lg, animated: false });
  };

  return (
    <View style={[styles.flex, { paddingTop: insets.top }]}>
      <View style={styles.top}>
        <PressableScale
          onPress={() => {
            haptic.tap();
            router.back();
          }}
          accessibilityLabel="Close portal and return to SchoolVault"
          style={styles.close}>
          <Icon name="close" size={14} color={colors.onAccent} />
          <AppText variant="smallStrong" color={colors.onAccent}>
            Close Portal
          </AppText>
        </PressableScale>
        <View style={styles.address}>
          <AppText variant="smallStrong" numberOfLines={1}>
            {nav.title}
          </AppText>
          <View style={styles.host}>
            {isPrivate ? <Icon name="incognito" size={12} color={colors.textMuted} /> : null}
            <Icon name={secure ? 'lock' : 'info'} size={10} color={secure ? colors.success : colors.textMuted} />
            <AppText variant="small" numberOfLines={1} style={styles.hostText}>
              {isPrivate ? `Private · ${host}` : host}
            </AppText>
          </View>
        </View>
        <IconButton
          icon="moreVertical"
          label="Browser menu: tabs, bookmarks, downloads, page info, translate and more"
          size={36}
          onPress={() => {
            haptic.tap();
            setMenu(true);
          }}
        />
      </View>

      {browser.find.open ? (
        <FindBar find={browser.find} onChange={browser.setFindQuery} onNext={browser.findNext} onPrev={browser.findPrev} onClose={browser.closeFind} />
      ) : school || onWebsite ? (
        <ScrollView
          ref={bar}
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.switchBar}
          contentContainerStyle={styles.switchContent}
          accessibilityLabel={school ? `${school.acronym} pages` : 'SchoolVault pages'}>
          {school ? (
            <>
              <View style={styles.switchLabel}>
                <AppText variant="caption">
                  {school.acronym}
                </AppText>
              </View>
              {chipActions.map((action) => {
                const selected = run.action === action;
                return (
                  <View key={action} onLayout={(e) => revealChip(selected)(e.nativeEvent.layout.x)}>
                    <Chip label={ACTION_INFO[action].short} icon={ACTION_INFO[action].icon} selected={selected} onPress={() => switchAction(action)} />
                  </View>
                );
              })}
            </>
          ) : (
            WEBSITE_SECTIONS.map((item) => {
              const selected = section?.key === item.key;
              return (
                <View key={item.key} onLayout={(e) => revealChip(selected)(e.nativeEvent.layout.x)}>
                  <Chip label={item.label} selected={selected} onPress={() => openSection(item.url, item.label)} />
                </View>
              );
            })
          )}
        </ScrollView>
      ) : null}

      <View style={styles.progressTrack} onLayout={(e) => setTrackWidth(e.nativeEvent.layout.width)}>
        <Animated.View style={[styles.progress, progressStyle]} />
      </View>

      <View style={styles.flex}>
        {error !== null ? (
          <View style={styles.message}>
            <Icon name="info" size={36} color={colors.accent} />
            <AppText variant="heading">This page didn&apos;t load</AppText>
            <AppText variant="small" style={styles.center}>
              {describeLoadError(error, nav.url)}{' '}
              {isOfflineError(error) ? 'Check your data or Wi-Fi, then try again.' : 'You can try again, or open it in your browser.'}
            </AppText>
            <View style={styles.actions}>
              <PrimaryButton label="Try again" icon="refresh" onPress={tryAgain} />
              {hasNext && !isOfflineError(error) ? <GhostButton label="Try another way" icon="arrowRight" onPress={tryNext} /> : null}
              <GhostButton label="Open in browser" icon="openExternal" onPress={openInBrowser} />
            </View>
          </View>
        ) : (
          <PortalView
            key={`${run.attempt}:${run.index}`}
            ref={view}
            url={candidate.url}
            dataSaver={data.dataSaver}
            onProgress={onProgress}
            onNavState={onNavState}
            onReady={onReady}
            onNotFound={onNotFound}
            onLoadEnd={onLoadEnd}
            onError={onError}
            onHttpError={onHttpError}
            onPageMessage={onPageMessage}
            desktop={browser.desktop}
            onFileRequest={browser.onFileRequest}
            privateMode={isPrivate}
            siteScript={siteScript}
            geolocation={rules.location === 'allow'}
            mediaCapture={rules.camera === 'allow' ? 'grantIfSameHostElsePrompt' : rules.camera === 'block' ? 'deny' : 'prompt'}
            popups={rules.popups === 'allow'}
            onAppLinkFailed={(url) => setToast(appLinkProblem(url))}
          />
        )}

        {opening && error === null ? (
          // Covers the page while it opens, so taps can't reach a page the user can't see yet.
          <Animated.View entering={FadeIn.duration(Motion.fast)} exiting={FadeOut.duration(Motion.base)} style={styles.loader}>
            <PageSkeleton shape="article" label={loaderLabel} />
            {slow ? (
              <Animated.View entering={revealEntering(motion)} style={styles.slow}>
                <AppText variant="small" style={styles.center}>
                  {hasNext
                    ? `${tryingHost} is slow to answer. Keep waiting here, or try the next way in.`
                    : 'School sites are often slow or busy. Keep waiting here, or open it in your browser.'}
                </AppText>
                <View style={styles.actions}>
                  {hasNext ? (
                    <>
                      <PrimaryButton label="Try another way" icon="arrowRight" onPress={tryNext} />
                      <GhostButton label="Open in browser" icon="openExternal" onPress={openInBrowser} />
                    </>
                  ) : (
                    <>
                      <PrimaryButton label="Open in browser" icon="openExternal" onPress={openInBrowser} />
                      <GhostButton label="Try again" icon="refresh" onPress={tryAgain} />
                    </>
                  )}
                </View>
              </Animated.View>
            ) : null}
          </Animated.View>
        ) : null}

        {showHint && school && run.action ? (
          <Animated.View entering={FadeIn.duration(Motion.base)} exiting={FadeOut.duration(Motion.fast)} style={styles.hint}>
            <Icon name={candidate.kind === 'search' ? 'search' : 'lightbulb'} size={16} color={colors.accent} />
            <AppText variant="small" color={colors.text} style={styles.flexText}>
              {candidate.kind === 'search'
                ? `Pick ${school.acronym}'s ${ACTION_INFO[run.action].short.toLowerCase()} page, then tap the bookmark below so it opens straight away next time.`
                : `Our best guess for ${school.acronym} ${ACTION_INFO[run.action].short.toLowerCase()}. Not the right page?`}
            </AppText>
            {candidate.kind === 'guess' && run.candidates[run.candidates.length - 1].kind === 'search' ? (
              <PressableScale onPress={searchInstead} accessibilityLabel="Search the school's site instead" hitSlop={6} style={styles.hintAction}>
                <AppText variant="smallStrong" color={colors.onAccent}>
                  Search
                </AppText>
              </PressableScale>
            ) : null}
            <PressableScale onPress={() => setHint(false)} accessibilityLabel="Hide this tip" hitSlop={10}>
              <Icon name="close" size={14} color={colors.textMuted} />
            </PressableScale>
          </Animated.View>
        ) : null}

        {login && onSchoolSite && loginOpen && error === null && !opening ? (
          <Animated.View
            entering={FadeIn.duration(Motion.base)}
            exiting={FadeOut.duration(Motion.fast)}
            style={[styles.fillPill, (showHint || !!browser.activity) && styles.fillPillRaised]}>
            <PressableScale
              onPress={() => {
                haptic.tap();
                // Used: it goes at once, and comes back only for boxes that are still or newly empty (FUL's password step).
                setLoginOpen(false);
                runAutofill(true);
              }}
              accessibilityLabel={`Auto-fill your saved ${school?.acronym ?? ''} login on this page`}
              style={styles.fillPillInner}>
              <Icon name="autofill" size={16} color={colors.onAccent} />
              <AppText variant="smallStrong" color={colors.onAccent}>
                Auto-Fill
              </AppText>
            </PressableScale>
          </Animated.View>
        ) : null}

        {syncMode && error === null && !opening ? (
          <View style={styles.syncBanner}>
            <Icon name="sync" size={16} color={colors.accent} />
            <AppText variant="small" color={colors.text} style={styles.flexText}>
              Sign in, then open your registered courses or profile page. SchoolVault copies them when they appear.
            </AppText>
            <PressableScale onPress={() => router.back()} accessibilityLabel="Finish syncing" hitSlop={6} style={styles.hintAction}>
              <AppText variant="smallStrong" color={colors.onAccent}>
                Done
              </AppText>
            </PressableScale>
          </View>
        ) : null}

        {browser.pdfOnPage && !syncMode && error === null && !opening ? (
          <PdfOnPageBanner onSave={browser.savePdfOnPage} onBrowser={openInBrowser} onDismiss={browser.dismissPdfOnPage} />
        ) : browser.blockedPopup && !syncMode && error === null && !opening ? (
          <PopupBlockedBanner
            canOpen={!!browser.blockedPopup.url}
            onOpen={browser.openBlockedPopup}
            onAllow={() => void browser.allowPopups()}
            onDismiss={browser.dismissBlockedPopup}
          />
        ) : null}

        {browser.activity ? (
          <ActivityBar activity={browser.activity} onDismiss={browser.dismissActivity} onBrowser={browser.openExternal} toast={setToast} />
        ) : null}

        {toast ? (
          <Animated.View
            entering={FadeIn.duration(Motion.fast)}
            exiting={FadeOut.duration(Motion.base)}
            style={[styles.toast, !!browser.activity && styles.toastRaised]}
            pointerEvents="none">
            <AppText variant="smallStrong" color={colors.text} style={styles.center}>
              {toast}
            </AppText>
          </Animated.View>
        ) : null}
      </View>

      <View style={[styles.toolbar, { paddingBottom: Math.max(insets.bottom, Spacing.sm) }]}>
        <IconButton icon="back" label="Back" disabled={!nav.canGoBack} onPress={() => view.current?.goBack()} />
        <IconButton icon="forward" label="Forward" disabled={!nav.canGoForward} onPress={() => view.current?.goForward()} />
        <IconButton
          icon="refresh"
          label="Reload"
          onPress={() => {
            if (error !== null) {
              tryAgain();
              return;
            }
            setProgress(0.05);
            view.current?.reload();
          }}
        />
        {savedKey ? (
          <IconButton
            icon={isSaved ? 'bookmarkFill' : 'bookmark'}
            label={isSaved ? 'Remove saved page' : 'Save this page for next time'}
            color={isSaved ? colors.accent : undefined}
            disabled={(!canSave && !isSaved) || isPrivate}
            onPress={toggleSave}
          />
        ) : null}
        {school ? (
          <IconButton
            icon="sync"
            label={`Sync your ${school.acronym} portal data from this page`}
            disabled={!onSchoolSite || error !== null || isPrivate}
            onPress={() => runSync(true)}
          />
        ) : null}
        <IconButton
          icon="dataSaver"
          label={data.dataSaver ? 'Data saver is on. Turn it off' : 'Data saver is off. Turn it on'}
          color={data.dataSaver ? colors.success : colors.textMuted}
          onPress={toggleDataSaver}
        />
        {Platform.OS !== 'web' ? (
          <PressableScale
            onPress={() => {
              haptic.tap();
              setTabsOpen(true);
            }}
            accessibilityRole="button"
            accessibilityLabel={`${tabs.length} ${tabs.length === 1 ? 'tab' : 'tabs'} open${isPrivate ? ', this one private' : ''}. Show tabs`}
            hitSlop={6}
            style={styles.tabsButton}>
            <View style={[styles.tabsCount, isPrivate && styles.tabsCountPrivate]}>
              <AppText variant="smallStrong" color={isPrivate ? colors.white : colors.text} style={styles.tabsNumber}>
                {tabs.length}
              </AppText>
            </View>
          </PressableScale>
        ) : (
          <IconButton icon="openExternal" label="Open in browser" onPress={openInBrowser} />
        )}
      </View>

      <BrowserMenu
        visible={menu}
        onClose={() => setMenu(false)}
        browser={browser}
        nav={nav}
        school={school ?? null}
        onOpenUrl={openUrl}
        toast={setToast}
        tabs={tabsMenu}
        onBack={() => view.current?.goBack()}
        onForward={() => view.current?.goForward()}
        onReload={() => {
          if (error !== null) {
            tryAgain();
            return;
          }
          setProgress(0.05);
          view.current?.reload();
        }}
        dataSaver={data.dataSaver}
        onToggleDataSaver={toggleDataSaver}
        onHelp={() => router.push(SUGGESTIONS_ROOM_HREF)}
        onSharePdf={sharePdf}
        onSendLink={sendLink}
      />
      <TabsSheet
        visible={tabsOpen}
        tabs={shownTabs}
        currentId={tabId}
        max={MAX_TABS}
        onClose={() => setTabsOpen(false)}
        onPick={pickTab}
        onCloseTab={closeTab}
        onNewTab={() => openTab(false)}
        onNewPrivateTab={() => openTab(true)}
      />
      <ReaderSheet reader={browser.reader} school={school ?? null} onClose={browser.closeReader} toast={setToast} />
      <PdfReadySheet file={browser.ready} onClose={browser.closeReady} toast={setToast} />
    </View>
  );
}

const useStyles = createStyles((c, scheme, { accents }) => ({
  flex: { flex: 1, backgroundColor: c.background },
  flexText: { flex: 1 },
  top: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
  },
  close: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.md,
    height: 34,
    borderRadius: Radius.pill,
    backgroundColor: c.accentFill,
  },
  address: { flex: 1, gap: space.xxs },
  host: { flexDirection: 'row', alignItems: 'center', gap: space.xs },
  hostText: { flexShrink: 1, fontSize: t.caption.fontSize, lineHeight: t.caption.lineHeight },
  switchBar: { flexGrow: 0 },
  switchContent: { gap: Spacing.sm, paddingHorizontal: Spacing.md, paddingBottom: Spacing.sm, alignItems: 'center' },
  switchLabel: {
    paddingHorizontal: space.md,
    minHeight: 30,
    justifyContent: 'center',
    borderRadius: Radius.sm,
    backgroundColor: c.accentSoft,
  },
  progressTrack: { height: 2.5, backgroundColor: c.surface },
  progress: { height: '100%', backgroundColor: c.accentFill, borderTopRightRadius: 2, borderBottomRightRadius: 2 },
  loader: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: c.background,
    alignItems: 'center',
    justifyContent: 'center',
    padding: Spacing.xl,
    gap: Spacing.lg,
  },
  slow: { alignItems: 'center', gap: Spacing.md, maxWidth: 360 },
  message: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: Spacing.md, padding: Spacing.xl },
  actions: { alignSelf: 'stretch', gap: Spacing.sm },
  center: { textAlign: 'center' },
  hint: {
    position: 'absolute',
    left: Spacing.md,
    right: Spacing.md,
    bottom: Spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    padding: Spacing.md,
    borderRadius: Radius.md,
    backgroundColor: c.surfaceRaised,
    ...softShadow(scheme),
  },
  hintAction: { paddingHorizontal: space.md, height: 30, justifyContent: 'center', borderRadius: Radius.pill, backgroundColor: c.accentFill },
  toast: {
    position: 'absolute',
    alignSelf: 'center',
    bottom: Spacing.xl * 3,
    maxWidth: 340,
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.sm,
    borderRadius: Radius.pill,
    backgroundColor: c.surfaceRaised,
    ...softShadow(scheme),
  },
  toastRaised: { bottom: Spacing.xl * 3 + 72 },
  fillPill: { position: 'absolute', right: Spacing.md, bottom: Spacing.md },
  fillPillRaised: { bottom: Spacing.md + 76 },
  fillPillInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: space.md,
    height: 40,
    borderRadius: Radius.pill,
    backgroundColor: c.accentFill,
  },
  syncBanner: {
    position: 'absolute',
    top: Spacing.sm,
    left: Spacing.md,
    right: Spacing.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    padding: Spacing.md,
    borderRadius: Radius.md,
    backgroundColor: c.surfaceRaised,
    ...softShadow(scheme),
  },
  tabsButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  tabsCount: { minWidth: 24, height: 24, paddingHorizontal: space.xs, alignItems: 'center', justifyContent: 'center', borderRadius: 7, backgroundColor: c.surfaceRaised },
  tabsCountPrivate: { backgroundColor: accents.violet.solid },
  tabsNumber: { fontSize: t.caption.fontSize, lineHeight: t.caption.lineHeight },
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    paddingTop: Spacing.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: c.border,
    backgroundColor: c.background,
  },
}));
