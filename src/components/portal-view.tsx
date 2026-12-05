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
  onLoadEnd: () => void;
  onError: (message: string) => void;
};

/** Hides images, video and background pictures to save mobile data on heavy school sites. */
const DATA_SAVER_JS = `(function(){try{var s=document.createElement('style');s.innerHTML='img,video,picture,iframe,source{display:none!important}*{background-image:none!important}';(document.head||document.documentElement).appendChild(s);}catch(e){}})();true;`;

/** The in-app browser page itself (iOS and Android). */
export const PortalView = forwardRef<PortalViewHandle, Props>(function PortalView(
  { url, dataSaver, onProgress, onNavState, onLoadEnd, onError },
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
      applicationNameForUserAgent="ExamVaultApp"
      injectedJavaScript={dataSaver ? DATA_SAVER_JS : undefined}
      onLoadProgress={(e) => onProgress(e.nativeEvent.progress)}
      onLoadEnd={onLoadEnd}
      onNavigationStateChange={(e: WebViewNavigation) =>
        onNavState({ url: e.url, title: e.title, canGoBack: e.canGoBack, canGoForward: e.canGoForward, loading: e.loading })
      }
      onError={(e) => onError(e.nativeEvent.description || 'This page could not be loaded.')}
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
