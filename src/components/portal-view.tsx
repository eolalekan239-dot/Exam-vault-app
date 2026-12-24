import { forwardRef, useImperativeHandle, useRef } from 'react';
import { Linking, Platform } from 'react-native';
import { WebView, type WebViewNavigation } from 'react-native-webview';

import { createStyles } from '@/theme';
import { BRIDGE_JS, DESKTOP_USER_AGENT, DESKTOP_VIEWPORT_JS, isPdfUrl } from '@/utils/portalBridge';

export type PortalNavState = { url: string; title: string; canGoBack: boolean; canGoForward: boolean; loading: boolean };

export type PortalViewHandle = {
  goBack: () => void;
  goForward: () => void;
  reload: () => void;
  /** Runs a script in the page that's open now (auto-fill, portal sync, browser tools). */
  inject: (script: string) => void;
  /**
   * Clears what the in-app browser keeps for websites: site storage, cached files, the back
   * list. Never the SchoolVault account, which isn't kept by the web view.
   */
  clearWebData: (what: { siteData: boolean; cache: boolean; history: boolean }) => void;
};

type Props = {
  url: string;
  dataSaver: boolean;
  onProgress: (progress: number) => void;
  onNavState: (state: PortalNavState) => void;
  /** The page's text has arrived and can be shown, even if images and scripts are still loading. */
  onReady: () => void;
  /** The page loaded but says it doesn't exist ("404", "Page not found", a server's default page). */
  onNotFound?: () => void;
  /** Every file on the page has loaded, or the load failed. Slow school sites can take minutes to get here. */
  onLoadEnd: () => void;
  onError: (description: string) => void;
  /** The server answered the page itself with an error status, like 404. */
  onHttpError?: (status: number) => void;
  /** Any other message a page script posted (auto-fill, portal sync and browser tool results). */
  onPageMessage?: (message: string) => void;
  /** Shows sites as on a computer: a desktop Chrome user agent and a 1024-wide page to zoom. */
  desktop?: boolean;
  /**
   * A file the web view can't save by itself: an iPhone download, a PDF on Android (its web
   * view can't show them), or a `blob:` or `data:` file the page opened.
   */
  onFileRequest?: (url: string) => void;
  /**
   * A private tab: nothing is cached or kept for forms. On iPhone it also gets its own cookies,
   * gone when the tab closes. Android has one cookie store for the whole app (see portal.tsx).
   */
  privateMode?: boolean;
  /** The site settings script (camera, location, file uploads, pop-ups), run before the page's own. */
  siteScript?: string;
  /** Android: whether the page may get the phone's location (the site is set to Allow). */
  geolocation?: boolean;
  /** iPhone: the camera and microphone, as the site's settings say. */
  mediaCapture?: 'prompt' | 'grantIfSameHostElsePrompt' | 'deny';
  /** Pop-ups the page opens by itself (not from a tap) are allowed. */
  popups?: boolean;
  /** A tel:, mailto:, WhatsApp or other app link that no app on the phone opened. */
  onAppLinkFailed?: (url: string) => void;
};

/** Hides images, video and background pictures to save mobile data on heavy school sites. */
const DATA_SAVER_JS = `(function(){try{if(document.getElementById('__sv-ds'))return;var s=document.createElement('style');s.id='__sv-ds';s.innerHTML='img,video,picture,iframe,source{display:none!important}*{background-image:none!important}';(document.head||document.documentElement).appendChild(s);}catch(e){}})();true;`;

const READY_MESSAGE = 'examvault:page-ready';
const NOT_FOUND_MESSAGE = 'examvault:not-found';

/**
 * Words in a page's title or main heading that mean there is nothing there: a 404 page
 * served as a normal page, or a web server's placeholder.
 */
const NOT_FOUND_PATTERN = [
  '\\b404\\b',
  'page not found',
  'not found',
  'cannot be found',
  'could not be found',
  "does ?n[o']?t exist",
  'no longer available',
  'apache2? .{0,24}default page',
  'it works!',
  'index of /',
  'iis windows server',
  'default web ?site page',
  'account (has been )?suspended',
  'domain .{0,24}for sale',
  'welcome to nginx',
].join('|');

/**
 * Tells the app once the page's HTML has been read (DOMContentLoaded), which is long
 * before a slow school site finishes loading every image and script, and whether the
 * page says it doesn't exist. Ignores the blank page the web view starts on.
 */
const READY_JS = `(function(){function send(){try{if(!/^https?:/.test(location.protocol)||!window.ReactNativeWebView)return;var h=document.querySelector('h1');var text=((document.title||'')+' '+(h&&h.textContent||'')).slice(0,300);var missing=new RegExp(${JSON.stringify(
  NOT_FOUND_PATTERN,
)},'i').test(text);window.ReactNativeWebView.postMessage(missing?'${NOT_FOUND_MESSAGE}':'${READY_MESSAGE}');}catch(e){}}if(document.readyState==='loading'){document.addEventListener('DOMContentLoaded',send);}else{send();}})();true;`;

/** The in-app browser page itself (iOS and Android). */
export const PortalView = forwardRef<PortalViewHandle, Props>(function PortalView(
  {
    url,
    dataSaver,
    onProgress,
    onNavState,
    onReady,
    onNotFound,
    onLoadEnd,
    onError,
    onHttpError,
    onPageMessage,
    desktop = false,
    onFileRequest,
    privateMode = false,
    siteScript = '',
    geolocation = false,
    mediaCapture = 'prompt',
    popups = false,
    onAppLinkFailed,
  },
  ref,
) {
  const styles = useStyles();
  // WebView's typings default its extra props to `undefined`, which makes every prop `never`; `object` fixes that.
  const web = useRef<WebView<object>>(null);
  useImperativeHandle(ref, () => ({
    goBack: () => web.current?.goBack(),
    goForward: () => web.current?.goForward(),
    reload: () => web.current?.reload(),
    inject: (script: string) => web.current?.injectJavaScript(script),
    clearWebData: ({ siteData, cache, history }) => {
      const view = web.current;
      if (!view) return;
      if (Platform.OS === 'ios') {
        // iOS: `true` also clears every site's local storage and databases (not cookies);
        // `false` clears only the memory and offline caches, so site data is kept when asked.
        if (siteData) view.clearCache(true);
        else if (cache) view.clearCache(false);
      } else {
        // Android: the web view's HTTP cache; site storage of the page on screen is cleared by the page itself.
        if (siteData || cache) view.clearCache(true);
        if (siteData) view.clearFormData?.();
        if (history) view.clearHistory?.();
      }
    },
  }));

  // The browser tools go in before the page's own scripts, and again when it has loaded in case
  // Android attached the first copy too late (the second copy does nothing if the first worked).
  // Site settings go first, so the page's own scripts only ever see the checked camera and location.
  const beforeLoad = siteScript + READY_JS + BRIDGE_JS + (desktop ? DESKTOP_VIEWPORT_JS : '');
  const afterLoad = (dataSaver ? DATA_SAVER_JS : '') + siteScript + BRIDGE_JS + (desktop ? DESKTOP_VIEWPORT_JS : '');

  return (
    <WebView<object>
      ref={web}
      source={{ uri: url }}
      style={styles.web}
      originWhitelist={['*']}
      javaScriptEnabled
      // Keep students signed in: cookies and site storage persist between visits and are
      // shared with the rest of the app's web pages. A private tab on iPhone starts with none.
      sharedCookiesEnabled={!privateMode}
      thirdPartyCookiesEnabled
      domStorageEnabled
      // Pages, scripts and pictures load from the phone's cache when the site allows it,
      // while every page still checks the school's server for new results and notices.
      // A private tab keeps nothing: on iPhone everything of it is gone when it closes.
      cacheEnabled={!privateMode}
      cacheMode={privateMode ? 'LOAD_NO_CACHE' : 'LOAD_DEFAULT'}
      incognito={privateMode && Platform.OS === 'ios'}
      saveFormDataDisabled={privateMode}
      // Site settings (⋮ → Site settings): location on Android, the camera on iPhone, pop-ups.
      geolocationEnabled={geolocation}
      mediaCapturePermissionGrantType={mediaCapture}
      javaScriptCanOpenWindowsAutomatically={popups}
      // Android: draw with the GPU so scrolling stays smooth on heavy pages.
      androidLayerType="hardware"
      allowsBackForwardNavigationGestures
      pullToRefreshEnabled
      // Pop-ups and target="_blank" links open in this same view, like a one-tab browser.
      setSupportMultipleWindows={false}
      allowsInlineMediaPlayback
      // Like Chrome: school sites often load http images on https pages.
      mixedContentMode="compatibility"
      // Desktop site: Chrome on Windows, so portals that refuse phones show their full page.
      userAgent={desktop ? DESKTOP_USER_AGENT : undefined}
      applicationNameForUserAgent={desktop ? undefined : 'ExamVaultApp'}
      // Pinch to zoom (Android shows no zoom buttons), and wide pages fit the screen first.
      scalesPageToFit
      setBuiltInZoomControls
      setDisplayZoomControls={false}
      // Android saves other downloads itself, to the phone's Downloads folder.
      downloadingMessage="Downloading to your phone's Downloads folder…"
      lackPermissionToDownloadMessage="SchoolVault can't save this file. Open the page in your browser to download it."
      // iOS: a link the web view can't show (a file sent as a download) is saved by the app.
      onFileDownload={(e) => onFileRequest?.(e.nativeEvent.downloadUrl)}
      injectedJavaScriptBeforeContentLoaded={beforeLoad}
      injectedJavaScript={afterLoad}
      onMessage={(e) => {
        const message = e.nativeEvent.data;
        if (message === READY_MESSAGE) onReady();
        else if (message === NOT_FOUND_MESSAGE) (onNotFound ?? onReady)();
        else onPageMessage?.(message);
      }}
      onLoadProgress={(e) => onProgress(e.nativeEvent.progress)}
      onLoadEnd={onLoadEnd}
      onNavigationStateChange={(e: WebViewNavigation) =>
        onNavState({ url: e.url, title: e.title, canGoBack: e.canGoBack, canGoForward: e.canGoForward, loading: e.loading })
      }
      onError={(e) => onError(e.nativeEvent.description ?? '')}
      onHttpError={(e) => onHttpError?.(e.nativeEvent.statusCode)}
      // Android: the page's process crashed or was closed to free memory. Without this the whole app would close.
      onRenderProcessGone={() => onError('The page stopped working.')}
      // iOS: the same, but the web view can simply reload.
      onContentProcessDidTerminate={() => web.current?.reload()}
      onShouldStartLoadWithRequest={(request) => {
        const target = request.url;
        // Android doesn't say which frame a load is for. Its web view only asks here about web
        // addresses for the page itself; a blob: or data: file opened in a frame is saved too,
        // since Android can't show those in a frame either.
        const topFrame = request.isTopFrame !== false;
        if (/^(blob|data):/i.test(target)) {
          // A file the page made, opened as a page: saved instead (Android can't open these at all).
          if (topFrame && onFileRequest && !/^data:text\/html/i.test(target)) {
            onFileRequest(target);
            return false;
          }
          return true;
        }
        if (/^https?:/i.test(target)) {
          // Android's web view can't show PDFs: the app downloads them with the student's session.
          if (Platform.OS === 'android' && topFrame && onFileRequest && isPdfUrl(target)) {
            onFileRequest(target);
            return false;
          }
          return true;
        }
        if (/^about:/i.test(target)) return true;
        // tel:, mailto:, whatsapp: and app links open in their own apps; the student hears if none did.
        Linking.openURL(target).catch(() => onAppLinkFailed?.(target));
        return false;
      }}
    />
  );
});

const useStyles = createStyles((c) => ({
  web: { flex: 1, backgroundColor: c.background },
}));
