import { forwardRef, useImperativeHandle, useRef } from 'react';
import { Linking, Platform } from 'react-native';
import { WebView, type WebViewNavigation } from 'react-native-webview';

import { createStyles } from '@/theme';

export type PortalNavState = { url: string; title: string; canGoBack: boolean; canGoForward: boolean; loading: boolean };

export type PortalViewHandle = {
  goBack: () => void;
  goForward: () => void;
  reload: () => void;
  /** Runs a script in the page that's open now (auto-fill, portal sync). */
  inject: (script: string) => void;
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
  /** Any other message a page script posted (auto-fill and portal sync results). */
  onPageMessage?: (message: string) => void;
};

/** Hides images, video and background pictures to save mobile data on heavy school sites. */
const DATA_SAVER_JS = `(function(){try{var s=document.createElement('style');s.innerHTML='img,video,picture,iframe,source{display:none!important}*{background-image:none!important}';(document.head||document.documentElement).appendChild(s);}catch(e){}})();true;`;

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
  { url, dataSaver, onProgress, onNavState, onReady, onNotFound, onLoadEnd, onError, onHttpError, onPageMessage },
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
  }));

  return (
    <WebView<object>
      ref={web}
      source={{ uri: url }}
      style={styles.web}
      originWhitelist={['*']}
      // Keep students signed in: cookies and site storage persist between visits and are
      // shared with the rest of the app's web pages.
      sharedCookiesEnabled
      thirdPartyCookiesEnabled
      domStorageEnabled
      // Pages, scripts and pictures load from the phone's cache when the site allows it,
      // while every page still checks the school's server for new results and notices.
      cacheEnabled
      cacheMode="LOAD_DEFAULT"
      // Android: draw with the GPU so scrolling stays smooth on heavy pages.
      androidLayerType="hardware"
      allowsBackForwardNavigationGestures
      pullToRefreshEnabled
      setSupportMultipleWindows={false}
      allowsInlineMediaPlayback
      // Like Chrome: school sites often load http images on https pages.
      mixedContentMode="compatibility"
      applicationNameForUserAgent="ExamVaultApp"
      injectedJavaScriptBeforeContentLoaded={READY_JS}
      injectedJavaScript={dataSaver ? DATA_SAVER_JS : undefined}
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
        if (/^(https?|about|data|blob):/i.test(target)) {
          // Android's web view can't show PDFs, so hand them to the phone's PDF viewer.
          if (Platform.OS === 'android' && /\.pdf($|\?)/i.test(target)) {
            Linking.openURL(target).catch(() => {});
            return false;
          }
          return true;
        }
        // tel:, mailto:, whatsapp: and app links open in their own apps.
        Linking.openURL(target).catch(() => {});
        return false;
      }}
    />
  );
});

const useStyles = createStyles((c) => ({
  web: { flex: 1, backgroundColor: c.background },
}));
