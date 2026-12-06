import { forwardRef, useImperativeHandle, useRef } from 'react';
import { Linking, Platform } from 'react-native';
import { WebView, type WebViewNavigation } from 'react-native-webview';

import { createStyles } from '@/theme';

export type PortalNavState = { url: string; title: string; canGoBack: boolean; canGoForward: boolean; loading: boolean };

export type PortalViewHandle = { goBack: () => void; goForward: () => void; reload: () => void };

type Props = {
  url: string;
  dataSaver: boolean;
  onProgress: (progress: number) => void;
  onNavState: (state: PortalNavState) => void;
  /** The page's text has arrived and can be shown, even if images and scripts are still loading. */
  onReady: () => void;
  /** Every file on the page has loaded, or the load failed. Slow school sites can take minutes to get here. */
  onLoadEnd: () => void;
  onError: (description: string) => void;
};

/** Hides images, video and background pictures to save mobile data on heavy school sites. */
const DATA_SAVER_JS = `(function(){try{var s=document.createElement('style');s.innerHTML='img,video,picture,iframe,source{display:none!important}*{background-image:none!important}';(document.head||document.documentElement).appendChild(s);}catch(e){}})();true;`;

const READY_MESSAGE = 'examvault:page-ready';

/**
 * Tells the app once the page's HTML has been read (DOMContentLoaded), which is
 * long before a slow school site finishes loading every image and script.
 * Ignores the blank page the web view starts on.
 */
const READY_JS = `(function(){function send(){try{if(/^https?:/.test(location.protocol)&&window.ReactNativeWebView){window.ReactNativeWebView.postMessage('${READY_MESSAGE}');}}catch(e){}}if(document.readyState==='loading'){document.addEventListener('DOMContentLoaded',send);}else{send();}})();true;`;

/** The in-app browser page itself (iOS and Android). */
export const PortalView = forwardRef<PortalViewHandle, Props>(function PortalView(
  { url, dataSaver, onProgress, onNavState, onReady, onLoadEnd, onError },
  ref,
) {
  const styles = useStyles();
  // WebView's typings default its extra props to `undefined`, which makes every prop `never`; `object` fixes that.
  const web = useRef<WebView<object>>(null);
  useImperativeHandle(ref, () => ({
    goBack: () => web.current?.goBack(),
    goForward: () => web.current?.goForward(),
    reload: () => web.current?.reload(),
  }));

  return (
    <WebView<object>
      ref={web}
      source={{ uri: url }}
      style={styles.web}
      originWhitelist={['*']}
      sharedCookiesEnabled
      thirdPartyCookiesEnabled
      domStorageEnabled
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
        if (e.nativeEvent.data === READY_MESSAGE) onReady();
      }}
      onLoadProgress={(e) => onProgress(e.nativeEvent.progress)}
      onLoadEnd={onLoadEnd}
      onNavigationStateChange={(e: WebViewNavigation) =>
        onNavState({ url: e.url, title: e.title, canGoBack: e.canGoBack, canGoForward: e.canGoForward, loading: e.loading })
      }
      onError={(e) => onError(e.nativeEvent.description ?? '')}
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
