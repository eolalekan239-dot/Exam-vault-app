/**
 * The portal browser's tools for the portal screen: Print and Save as PDF, file downloads,
 * Find in page, Desktop site, bookmarks, history, Clear browsing data, site settings (camera,
 * location, file uploads, pop-ups) and reading mode.
 *
 * The page's bridge (src/utils/portalBridge.ts) posts files and page copies here in pieces;
 * they are put back together and saved to Downloads (src/services/portalBrowser.ts). When the
 * page can't hand a file over, the app fetches it itself with the student's session, and when
 * that fails too, the student is offered the phone's browser.
 */
import * as Clipboard from 'expo-clipboard';
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { Alert, Linking, Platform, Share } from 'react-native';

import type { PortalNavState, PortalViewHandle } from '@/components/portal-view';
import {
  bookmarkFor,
  clearHistory,
  clearPortalCookies,
  downloadWithSession,
  isDesktopSite,
  PortalFileError,
  hasOwnSiteRules,
  recordVisit,
  resetSiteRules,
  savePrintedPage,
  saveFile,
  setDesktopSite,
  setSiteRule,
  siteRulesFor,
  usePortalBrowserData,
  type FileProblem,
  type SavedFile,
  type SiteRuleKind,
} from '@/services/portalBrowser';
import { A4_PAGE, errorDetail, PrintError, printOnPhone, PRINT_SCREEN_NOTE } from '@/services/pdf';
import { useTokens } from '@/theme';
import { tint } from '@/theme/tokens';
import { haptic } from '@/utils/haptics';
import { hostOf } from '@/utils/portal';
import {
  BROWSER_MESSAGE,
  CLEAR_SITE_DATA_JS,
  decodeDataUrl,
  goToScript,
  fileNameFromUrl,
  findScript,
  grabFileScript,
  grabFoundPdfScript,
  MAX_FILE_BYTES,
  MAX_PRINT_CHARS,
  nameWithExtension,
  parseBrowserMessage,
  permissionAnswerScript,
  PRINT_PAGE_JS,
  READER_JS,
  siteOf,
  siteRulesUpdateScript,
  type BrowserMessage,
  type FilePurpose,
  type FindStep,
  type ReaderBlock,
  type SiteRules,
} from '@/utils/portalBridge';

/** A file the app asked the page for should start within this, or the app fetches it itself. */
const PAGE_ANSWER_MS = 3000;
/** Print should start within this; a page that never answers is a PDF the phone itself shows. */
const PRINT_ANSWER_MS = 2500;
/** A download or PDF that hasn't moved in this long has stopped. */
const STALLED_MS = 90_000;
/** Pieces older than this belong to a page that went away. */
const PIECES_EXPIRE_MS = 60_000;
/** How long "Saved" stays up, and a problem. */
const SAVED_MS = 9000;
const PROBLEM_MS = 15_000;
/** Clearing waits this long at most for the page to clear its own storage. */
const CLEAR_WAIT_MS = 1500;
/** Reading mode waits this long for the page's text. */
const READER_WAIT_MS = 3000;
/** Android turns location on in the web view first, then the page asks again. */
const LOCATION_ON_MS = 400;

export type BrowserActivity =
  | { kind: 'working'; label: string; progress?: number }
  | { kind: 'saved'; file: SavedFile }
  /** `detail` is the phone's own reason, shown small under the message. */
  | { kind: 'failed'; message: string; browserUrl?: string; detail?: string }
  /** Something to know, not a problem: the phone's print screen opened instead of a PDF. */
  | { kind: 'note'; message: string; detail?: string };

/** A PDF made or saved for printing, shown with Print, Share and Open. */
export type ReadyPdf = SavedFile & { pages?: number };

export type FindState = { open: boolean; query: string; count: number; index: number };

export type ClearChoice = { siteData: boolean; cache: boolean; history: boolean };

/** Reading mode: the page's text, or that there's none to show. */
export type ReaderState =
  | { status: 'loading'; url: string }
  | { status: 'ready'; url: string; title: string; blocks: ReaderBlock[] }
  | { status: 'empty'; url: string; title: string };

/** Print a page: to the printer sheet, saved in Downloads, or sent to chats or the Feed. */
export type PagePurpose = 'print' | 'save' | 'share';

type FilePiece = Extract<BrowserMessage, { t: 'file' }>;
type PrintPiece = Extract<BrowserMessage, { t: 'print' }>;
type Transfer = {
  kind: 'file' | 'print';
  n: number;
  parts: (string | undefined)[];
  got: number;
  first: FilePiece | PrintPiece | null;
  touched: number;
};

const CLOSED_FIND: FindState = { open: false, query: '', count: 0, index: -1 };

function problemMessage(problem: FileProblem, purpose: FilePurpose) {
  if (purpose === 'print' && (problem === 'not-a-file' || problem === 'signed-out')) {
    return "This page can't be turned into a PDF here. Open it in your browser and print from there.";
  }
  switch (problem) {
    case 'signed-out':
      return 'The portal sent its sign-in page instead of the file. Sign in again, then tap the link once more.';
    case 'too-big':
      return 'This file is over 25 MB, too big to save here. Open it in your browser instead.';
    case 'offline':
      return "The file didn't download. Check your data or Wi-Fi, then try again.";
    case 'not-a-file':
      return 'That link opens a page, not a file.';
    default:
      return "The file didn't download here. Open it in your browser instead (it may ask you to sign in).";
  }
}

type Options = {
  view: RefObject<PortalViewHandle | null>;
  nav: PortalNavState;
  /** Loads the page on screen again in a fresh web view (after Desktop site or clearing data). */
  reloadFresh: () => void;
  /** A short note at the bottom of the screen. */
  toast: (message: string) => void;
  /** A private tab: no history, and site settings answered here aren't kept. */
  isPrivate?: boolean;
  /** Sends a PDF to chats or the Feed (the share sheet). */
  onSharePdf?: (file: ReadyPdf) => void;
};

const KINDS: Record<'camera' | 'location' | 'files', string> = { camera: 'The camera', location: 'Location', files: 'File uploads' };

export function usePortalBrowser({ view, nav, reloadFresh, toast, isPrivate = false, onSharePdf }: Options) {
  const data = usePortalBrowserData();
  const { accents, color } = useTokens();
  const [activity, setActivity] = useState<BrowserActivity | null>(null);
  const [ready, setReady] = useState<ReadyPdf | null>(null);
  const [pdfOnPage, setPdfOnPage] = useState<{ key: number; url: string } | null>(null);
  const [find, setFind] = useState<FindState>(CLOSED_FIND);
  const [reader, setReader] = useState<ReaderState | null>(null);
  const [blockedPopup, setBlockedPopup] = useState<{ url: string; pageUrl: string } | null>(null);
  /** In a private tab, the camera or location allowed for a site until the tab closes (never kept). */
  const [allowedHere, setAllowedHere] = useState<Record<string, true>>({});

  const navRef = useRef(nav);
  useEffect(() => {
    navRef.current = nav;
  }, [nav]);
  const shareRef = useRef(onSharePdf);
  useEffect(() => {
    shareRef.current = onSharePdf;
  }, [onSharePdf]);
  const privateRef = useRef(isPrivate);
  useEffect(() => {
    privateRef.current = isPrivate;
  }, [isPrivate]);
  /** What the next page PDF is for: ⋮ → Download saves it, Share sends it; the page's own Print button prints. */
  const printPurpose = useRef<{ purpose: PagePurpose; at: number }>({ purpose: 'print', at: 0 });
  const readerWait = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** One camera or location question at a time. */
  const asking = useRef(false);
  /** Blocked camera, location and upload notes already shown on this page. */
  const blockedNotes = useRef(new Set<string>());
  /** The web view's own user agent (from the page), sent with the app's own downloads. */
  const userAgent = useRef<string | undefined>(undefined);
  const transfers = useRef(new Map<string, Transfer>());
  /** Addresses the page is fetching right now. */
  const fetching = useRef(new Set<string>());
  /** Files the app asked the page for, by address, waiting for the page to start. */
  const waits = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const printWait = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearedWait = useRef<(() => void) | null>(null);

  useEffect(() => {
    const pending = waits.current;
    return () => {
      for (const timer of pending.values()) clearTimeout(timer);
      if (printWait.current) clearTimeout(printWait.current);
      if (readerWait.current) clearTimeout(readerWait.current);
    };
  }, []);

  // "Saved" and problems go away by themselves; a download that stops moving becomes a problem.
  useEffect(() => {
    if (!activity) return;
    const ms = activity.kind === 'saved' ? SAVED_MS : activity.kind === 'failed' || activity.kind === 'note' ? PROBLEM_MS : STALLED_MS;
    const timer = setTimeout(() => {
      if (activity.kind === 'working') {
        transfers.current.clear();
        setActivity({ kind: 'failed', message: 'The download stopped. Try again, or open the page in your browser.', browserUrl: navRef.current.url });
      } else setActivity(null);
    }, ms);
    return () => clearTimeout(timer);
  }, [activity]);

  // A new page: find results belong to the old one (its PDF banner is tied to its address).
  const [pageUrl, setPageUrl] = useState(nav.url);
  if (nav.url !== pageUrl) {
    setPageUrl(nav.url);
    if (find.open && find.count) setFind({ ...find, count: 0, index: -1 });
    if (blockedPopup && blockedPopup.pageUrl !== nav.url) setBlockedPopup(null);
  }
  useEffect(() => {
    blockedNotes.current.clear();
  }, [pageUrl]);

  // Recent pages, once each has loaded. A private tab keeps no history.
  useEffect(() => {
    if (!isPrivate && !nav.loading && /^https?:/i.test(nav.url)) void recordVisit(nav.url, nav.title);
  }, [isPrivate, nav.url, nav.loading, nav.title]);

  /* Site settings: what this site may do. */
  const site = siteOf(nav.url);
  const stored = siteRulesFor(nav.url, data.sites);
  // An Allow given in a private tab counts in private tabs only, until the last one closes.
  const rules: SiteRules = useMemo(
    () => ({
      ...stored,
      ...(isPrivate && allowedHere[`${site}:camera`] ? { camera: 'allow' as const } : null),
      ...(isPrivate && allowedHere[`${site}:location`] ? { location: 'allow' as const } : null),
    }),
    [stored, allowedHere, site, isPrivate],
  );
  const rulesKey = `${site}|${rules.camera}|${rules.location}|${rules.files}|${rules.popups}`;
  // The page on screen follows a change at once (pages opened later read them as they load).
  const lastRules = useRef(rulesKey);
  useEffect(() => {
    if (lastRules.current === rulesKey) return;
    lastRules.current = rulesKey;
    view.current?.inject(siteRulesUpdateScript(rules));
  }, [rules, rulesKey, view]);

  const fail = useCallback((message: string, browserUrl?: string, detail?: string) => {
    haptic.error();
    setActivity({ kind: 'failed', message, browserUrl: browserUrl && /^https?:/i.test(browserUrl) ? browserUrl : undefined, detail });
  }, []);

  const done = useCallback((file: ReadyPdf, purpose: FilePurpose) => {
    haptic.success();
    // A page PDF goes where ⋮ asked for it (Download, Share), or to Print (the page's own button).
    let use: FilePurpose = purpose;
    if (purpose === 'print') {
      const asked = printPurpose.current;
      use = Date.now() - asked.at < 120_000 ? asked.purpose : 'print';
      printPurpose.current = { purpose: 'print', at: 0 };
    }
    const pdf = file.mime === 'application/pdf';
    if (use === 'print' && pdf) {
      setActivity(null);
      setReady(file);
    } else if (use === 'share' && pdf && shareRef.current) {
      setActivity(null);
      shareRef.current(file);
    } else setActivity({ kind: 'saved', file });
  }, []);

  /** The app downloads the file itself, with the in-app browser's cookies. */
  const fetchItself = useCallback(
    (url: string, purpose: FilePurpose, name?: string) => {
      setActivity({ kind: 'working', label: name ? `Downloading ${name}…` : 'Downloading…' });
      downloadWithSession(url, { userAgent: userAgent.current, pageUrl: navRef.current.url, name, pdfOnly: purpose === 'print' })
        .then((file) => done(file, purpose))
        .catch((e: unknown) =>
          fail(
            problemMessage(e instanceof PortalFileError ? e.problem : 'failed', purpose),
            url,
            // Our own words already say why, except for a plain failure (the site's error number, say).
            e instanceof PortalFileError ? (e.problem === 'failed' ? e.message : undefined) : errorDetail(e),
          ),
        );
    },
    [done, fail],
  );

  /** A page asked for the camera or location on a site set to Ask: the student decides. */
  const askPermission = useCallback(
    (id: string, kind: 'camera' | 'location') => {
      const url = navRef.current.url;
      const answer = (allow: boolean) => view.current?.inject(permissionAnswerScript(id, allow));
      const key = `${siteOf(url)}:${kind}`;
      const now = privateRef.current && allowedHere[key] ? 'allow' : siteRulesFor(url)[kind];
      if (now !== 'ask' || asking.current) {
        answer(now === 'allow');
        return;
      }
      asking.current = true;
      const name = siteOf(url) || hostOf(url) || 'This site';
      const what = kind === 'camera' ? 'use your camera and microphone' : 'know where you are';
      const why = kind === 'camera' ? 'For a passport photo or an online exam, for example.' : 'For attendance or a campus map, for example.';
      const settle = () => {
        asking.current = false;
      };
      const allow = () => {
        settle();
        haptic.select();
        const go = () => setTimeout(() => answer(true), Platform.OS === 'android' && kind === 'location' ? LOCATION_ON_MS : 0);
        if (privateRef.current) {
          setAllowedHere((a) => ({ ...a, [key]: true }));
          go();
        } else void setSiteRule(url, kind, 'allow').then(go);
      };
      const buttons = privateRef.current
        ? [
            { text: 'Not now', style: 'cancel' as const, onPress: () => (settle(), answer(false)) },
            { text: 'Allow', onPress: allow },
          ]
        : [
            { text: 'Block', style: 'destructive' as const, onPress: () => (settle(), void setSiteRule(url, kind, 'block'), answer(false)) },
            { text: 'Not now', style: 'cancel' as const, onPress: () => (settle(), answer(false)) },
            { text: 'Allow', onPress: allow },
          ];
      Alert.alert(`${name} wants to ${what}`, why, buttons, { cancelable: true, onDismiss: () => (settle(), answer(false)) });
    },
    [allowedHere, view],
  );

  /**
   * Turns a page copy into a PDF. If that fails, the real reason is logged and shown, and the
   * phone's own print screen opens with the same copy (on Android it offers Save as PDF).
   */
  const makePagePdf = useCallback(
    (html: string, title: string, from: string) => {
      setActivity({ kind: 'working', label: 'Making your PDF…' });
      savePrintedPage({ html, title, from })
        .then((file) => done(file, 'print'))
        .catch((e: unknown) => {
          const first = e instanceof PrintError ? e : new PrintError('render', e);
          console.warn(`[SchoolVault] The page PDF failed (${first.stage}): ${first.detail}`);
          printPurpose.current = { purpose: 'print', at: 0 };
          setActivity({ kind: 'working', label: "Opening your phone's print screen…" });
          printOnPhone(html, A4_PAGE)
            .then((outcome) => setActivity(outcome === 'opened' ? { kind: 'note', message: PRINT_SCREEN_NOTE, detail: first.detail } : null))
            .catch((e2: unknown) => {
              const second = e2 instanceof PrintError ? e2 : new PrintError('print-screen', e2);
              console.warn(`[SchoolVault] The print screen didn't open: ${second.detail}`);
              fail(
                "The PDF wasn't made. Try again, or open the page in your browser and print from there.",
                navRef.current.url,
                second.detail === first.detail ? first.detail : `${first.detail} · ${second.detail}`,
              );
            });
        });
    },
    [done, fail],
  );

  const stopWaiting = (url: string) => {
    const timer = waits.current.get(url);
    if (timer) clearTimeout(timer);
    waits.current.delete(url);
  };
  const stopPrintWait = () => {
    if (printWait.current) clearTimeout(printWait.current);
    printWait.current = null;
  };

  const finish = useCallback(
    (transfer: Transfer) => {
      const all = transfer.parts.join('');
      const first = transfer.first;
      if (!first) return;
      if (first.t === 'print') {
        if (all.length > MAX_PRINT_CHARS) {
          fail('This page is too big to turn into a PDF here. Open it in your browser and print from there.', navRef.current.url);
          return;
        }
        makePagePdf(all, first.title || navRef.current.title, first.url || navRef.current.url);
        return;
      }
      const purpose = first.purpose ?? 'download';
      if (first.src) fetching.current.delete(first.src);
      saveFile({ base64: all, name: first.name || fileNameFromUrl(first.src ?? ''), mime: first.mime ?? '', from: first.src || navRef.current.url })
        .then((file) => done(file, purpose))
        .catch((e: unknown) => fail("The file didn't save on this phone. Check that it has free space, then try again.", undefined, errorDetail(e)));
    },
    [done, fail, makePagePdf],
  );

  const takePiece = useCallback(
    (piece: FilePiece | PrintPiece) => {
      const now = Date.now();
      const map = transfers.current;
      for (const [id, t] of map) if (now - t.touched > PIECES_EXPIRE_MS) map.delete(id);
      let transfer = map.get(piece.id);
      if (!transfer) {
        if (map.size >= 4) return;
        transfer = { kind: piece.t, n: piece.n, parts: new Array<string | undefined>(piece.n).fill(undefined), got: 0, first: null, touched: now };
        map.set(piece.id, transfer);
      }
      if (transfer.kind !== piece.t || transfer.n !== piece.n) return;
      if (transfer.parts[piece.i] === undefined) {
        transfer.parts[piece.i] = piece.data;
        transfer.got += 1;
      }
      if (piece.i === 0) transfer.first = piece;
      transfer.touched = now;
      if (transfer.got === transfer.n && transfer.first) {
        map.delete(piece.id);
        finish(transfer);
      } else if (transfer.n > 4 && transfer.got % 4 === 0) {
        const progress = transfer.got / transfer.n;
        setActivity((a) => (a?.kind === 'working' ? { ...a, progress } : a));
      }
    },
    [finish],
  );

  /** Every message from the bridge comes here first: true when it was one. */
  const onMessage = useCallback(
    (raw: string): boolean => {
      if (!raw.startsWith(BROWSER_MESSAGE)) return false;
      const m = parseBrowserMessage(raw);
      if (!m) return true;
      switch (m.t) {
        case 'hello':
          userAgent.current = m.ua || undefined;
          break;
        case 'file-start':
          if (m.src) {
            stopWaiting(m.src);
            fetching.current.add(m.src);
          }
          setActivity({ kind: 'working', label: `Downloading ${m.name || 'file'}…` });
          break;
        case 'file':
        case 'print':
          takePiece(m);
          break;
        case 'file-skip':
          if (m.src) stopWaiting(m.src);
          // Already saved a moment ago: nothing new is downloading.
          if (!m.src || !fetching.current.has(m.src)) setActivity((a) => (a?.kind === 'working' ? null : a));
          break;
        case 'file-fail':
          if (m.src) {
            stopWaiting(m.src);
            fetching.current.delete(m.src);
          }
          if (m.reason === 'too-big') fail(problemMessage('too-big', m.purpose), m.src || navRef.current.url);
          else if (m.reason === 'html') fail(problemMessage('signed-out', m.purpose), m.src || navRef.current.url);
          else if (m.src) fetchItself(m.src, m.purpose);
          else {
            fail(
              "This portal made the file inside the page, so it can't be saved here. Open the page in your browser and download it there.",
              navRef.current.url,
            );
          }
          break;
        case 'print-start':
          stopPrintWait();
          setActivity({ kind: 'working', label: 'Making your PDF…' });
          break;
        case 'print-fail':
          stopPrintWait();
          // The reason comes from the page, so it's logged, not shown (a page could word it to mislead).
          if (m.reason) console.warn(`[SchoolVault] The page couldn't be copied for printing: ${m.reason}`);
          fail(
            m.reason === 'too-big'
              ? 'This page is too big to turn into a PDF here. Open it in your browser and print from there.'
              : "This page can't be turned into a PDF here. Open it in your browser and print from there.",
            navRef.current.url,
          );
          break;
        case 'pdf-found':
          // iPhones show PDFs inside pages; Android's web view shows nothing, so it gets a banner.
          if (Platform.OS === 'android') setPdfOnPage({ key: m.key, url: navRef.current.url });
          break;
        case 'find':
          setFind((f) => (f.open ? { ...f, count: m.count, index: m.index } : f));
          break;
        case 'cleared':
          clearedWait.current?.();
          break;
        case 'perm':
          askPermission(m.id, m.kind);
          break;
        case 'perm-blocked': {
          const note = `${m.kind}`;
          if (blockedNotes.current.has(note)) break;
          blockedNotes.current.add(note);
          toast(`${KINDS[m.kind]} is blocked for ${siteOf(navRef.current.url) || 'this site'}. Change it in ⋮ → Site settings.`);
          break;
        }
        case 'popup-blocked':
          setBlockedPopup({ url: m.url, pageUrl: navRef.current.url });
          break;
        case 'reader': {
          if (readerWait.current) clearTimeout(readerWait.current);
          readerWait.current = null;
          const url = m.url || navRef.current.url;
          const title = m.title || navRef.current.title;
          setReader((r) => (r ? (m.blocks.length ? { status: 'ready', url, title, blocks: m.blocks } : { status: 'empty', url, title }) : r));
          break;
        }
      }
      return true;
    },
    [askPermission, fail, fetchItself, takePiece, toast],
  );

  /** A file the web view handed over: an iPhone download, an Android PDF, a blob: or data: page. */
  const onFileRequest = useCallback(
    (url: string) => {
      if (/^data:/i.test(url)) {
        const decoded = decodeDataUrl(url);
        if (!decoded) return;
        if ((decoded.base64.length * 3) / 4 > MAX_FILE_BYTES) {
          fail(problemMessage('too-big', 'save'));
          return;
        }
        saveFile({ base64: decoded.base64, name: 'download', mime: decoded.mime, from: navRef.current.url })
          .then((file) => done(file, 'save'))
          .catch((e: unknown) => fail("The file didn't save on this phone. Check that it has free space, then try again.", undefined, errorDetail(e)));
        return;
      }
      if (/^blob:/i.test(url)) {
        setActivity({ kind: 'working', label: 'Downloading…' });
        view.current?.inject(grabFileScript(url, 'save'));
        return;
      }
      if (!/^https?:/i.test(url)) return;
      setActivity({ kind: 'working', label: `Downloading ${fileNameFromUrl(url) || 'file'}…` });
      stopWaiting(url);
      waits.current.set(
        url,
        setTimeout(() => {
          waits.current.delete(url);
          fetchItself(url, 'save');
        }, PAGE_ANSWER_MS),
      );
      view.current?.inject(grabFileScript(url, 'save'));
    },
    [done, fail, fetchItself, view],
  );

  /** ⋮ → Print or save as PDF (print), the top row's Download (save), or Share as PDF (share). */
  const printPage = useCallback((purpose: PagePurpose = 'print') => {
    const url = navRef.current.url;
    printPurpose.current = { purpose, at: Date.now() };
    setActivity({ kind: 'working', label: 'Making your PDF…' });
    stopPrintWait();
    printWait.current = setTimeout(() => {
      printWait.current = null;
      // No answer: a PDF the phone's own viewer is showing, which has no page scripts.
      if (/^https?:/i.test(url)) fetchItself(url, 'print', nameWithExtension(navRef.current.title || fileNameFromUrl(url) || 'document', 'application/pdf'));
      else fail("This page can't be turned into a PDF here.");
    }, PRINT_ANSWER_MS);
    view.current?.inject(PRINT_PAGE_JS);
  }, [fail, fetchItself, view]);

  const savePdfOnPage = useCallback(() => {
    if (!pdfOnPage) return;
    setActivity({ kind: 'working', label: 'Saving the PDF…' });
    view.current?.inject(grabFoundPdfScript(pdfOnPage.key, 'save'));
    setPdfOnPage(null);
  }, [pdfOnPage, view]);

  /* Find in page. */
  const findColors = useMemo(() => ({ match: tint('amber', 0.45), current: accents.amber.solid, currentText: color.black }), [accents, color]);
  const runFind = useCallback((query: string, step: FindStep) => view.current?.inject(findScript(query, step, findColors)), [findColors, view]);
  useEffect(() => {
    if (!find.open) return;
    const timer = setTimeout(() => runFind(find.query, 'set'), 250);
    return () => clearTimeout(timer);
  }, [find.open, find.query, runFind]);
  const openFind = useCallback(() => setFind({ ...CLOSED_FIND, open: true }), []);
  const setFindQuery = useCallback((query: string) => setFind((f) => ({ ...f, query })), []);
  const findNext = useCallback(() => runFind(find.query, 'next'), [find.query, runFind]);
  const findPrev = useCallback(() => runFind(find.query, 'prev'), [find.query, runFind]);
  const closeFind = useCallback(() => {
    runFind('', 'clear');
    setFind(CLOSED_FIND);
  }, [runFind]);
  /** A new page has its text: the search runs again on it. */
  const onPageReady = useCallback(() => {
    if (find.open && find.query) runFind(find.query, 'set');
  }, [find.open, find.query, runFind]);

  /* Desktop site, per site, remembered. */
  const desktop = isDesktopSite(nav.url, data.desktop);
  const toggleDesktop = useCallback(async () => {
    const url = navRef.current.url;
    if (!/^https?:/i.test(url)) return;
    const on = !isDesktopSite(url);
    await setDesktopSite(url, on);
    haptic.select();
    toast(on ? `Desktop site on for ${siteOf(url)}. Pinch to zoom.` : `Mobile site again for ${siteOf(url)}.`);
    reloadFresh();
  }, [reloadFresh, toast]);

  /* Link actions. */
  const shareLink = useCallback(() => {
    const url = navRef.current.url;
    Share.share({ message: url, url }).catch(() => toast("The share screen didn't open. Use Copy link instead."));
  }, [toast]);
  const copyLink = useCallback(() => {
    Clipboard.setStringAsync(navRef.current.url)
      .then(() => {
        haptic.success();
        toast('Link copied.');
      })
      .catch(() => toast("The link wasn't copied. Try again."));
  }, [toast]);
  const openExternal = useCallback((url?: string) => {
    Linking.openURL(url ?? navRef.current.url).catch(() => toast("Your phone's browser didn't open. Use Copy link and paste it there."));
  }, [toast]);

  /** Clear browsing data: only what the in-app browser keeps for websites. */
  const clearData = useCallback(
    async (what: ClearChoice) => {
      if (what.siteData) {
        // The page on screen clears its own storage first, while it's still open.
        await new Promise<void>((resolve) => {
          const timer = setTimeout(() => {
            clearedWait.current = null;
            resolve();
          }, CLEAR_WAIT_MS);
          clearedWait.current = () => {
            clearTimeout(timer);
            clearedWait.current = null;
            resolve();
          };
          view.current?.inject(CLEAR_SITE_DATA_JS);
        });
        await clearPortalCookies();
      }
      view.current?.clearWebData(what);
      if (what.history) await clearHistory();
      haptic.success();
      toast(what.siteData ? "Cleared. You're signed out of school portals." : 'Cleared.');
      if (what.siteData || what.cache) reloadFresh();
    },
    [reloadFresh, toast, view],
  );

  /* Site settings, from ⋮ → Site settings. A private tab changes them only until it closes. */
  const setRule = useCallback(
    async <K extends SiteRuleKind>(kind: K, value: SiteRules[K]) => {
      const url = navRef.current.url;
      if (!/^https?:/i.test(url)) return;
      haptic.select();
      await setSiteRule(url, kind, value);
    },
    [],
  );
  /** The last private tab closed: what was allowed in private tabs is forgotten. */
  const endPrivateSession = useCallback(() => setAllowedHere({}), []);
  const resetRules = useCallback(async () => {
    const url = navRef.current.url;
    setAllowedHere({});
    await resetSiteRules(url);
    haptic.success();
    toast(`Site settings reset for ${siteOf(url) || 'this site'}.`);
  }, [toast]);

  /* Pop-ups the page opened by itself. */
  const openBlockedPopup = useCallback(() => {
    const target = blockedPopup?.url;
    setBlockedPopup(null);
    if (target) view.current?.inject(goToScript(target));
  }, [blockedPopup, view]);
  const allowPopups = useCallback(async () => {
    const target = blockedPopup?.url;
    setBlockedPopup(null);
    await setSiteRule(navRef.current.url, 'popups', 'allow');
    haptic.success();
    if (target) view.current?.inject(goToScript(target));
    else toast('Pop-ups allowed for this site. Tap the button on the page again.');
  }, [blockedPopup, toast, view]);

  /* Reading mode: the page's text in a clean sheet, read inside the page. */
  const openReader = useCallback(() => {
    const url = navRef.current.url;
    setReader({ status: 'loading', url });
    if (readerWait.current) clearTimeout(readerWait.current);
    readerWait.current = setTimeout(() => {
      readerWait.current = null;
      setReader((r) => (r?.status === 'loading' ? { status: 'empty', url: r.url, title: navRef.current.title } : r));
    }, READER_WAIT_MS);
    view.current?.inject(READER_JS);
  }, [view]);
  const closeReader = useCallback(() => {
    if (readerWait.current) clearTimeout(readerWait.current);
    readerWait.current = null;
    setReader(null);
  }, []);

  const bookmark = bookmarkFor(nav.url, data.bookmarks);

  return {
    data,
    desktop,
    bookmark,
    activity,
    dismissActivity: () => setActivity(null),
    ready,
    closeReady: () => setReady(null),
    pdfOnPage: !!pdfOnPage && pdfOnPage.url === nav.url,
    savePdfOnPage,
    dismissPdfOnPage: () => setPdfOnPage(null),
    find,
    openFind,
    setFindQuery,
    findNext,
    findPrev,
    closeFind,
    onPageReady,
    onMessage,
    onFileRequest,
    printPage,
    toggleDesktop,
    shareLink,
    copyLink,
    openExternal,
    clearData,
    isPrivate,
    endPrivateSession,
    rules,
    ownRules: hasOwnSiteRules(nav.url, data.sites),
    setRule,
    resetRules,
    blockedPopup: blockedPopup && blockedPopup.pageUrl === nav.url ? blockedPopup : null,
    openBlockedPopup,
    allowPopups,
    dismissBlockedPopup: () => setBlockedPopup(null),
    reader,
    openReader,
    closeReader,
  };
}

export type PortalBrowser = ReturnType<typeof usePortalBrowser>;
