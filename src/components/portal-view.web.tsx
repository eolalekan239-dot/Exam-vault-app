import { forwardRef, useEffect, useImperativeHandle } from 'react';
import { View } from 'react-native';

import { AppText } from '@/components/text';
import { Card, PrimaryButton } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { createStyles } from '@/theme';
import { hostOf } from '@/utils/portal';

export type PortalNavState = { url: string; title: string; canGoBack: boolean; canGoForward: boolean; loading: boolean };
export type PortalViewHandle = {
  goBack: () => void;
  goForward: () => void;
  reload: () => void;
  inject: (script: string) => void;
  clearWebData: (what: { siteData: boolean; cache: boolean; history: boolean }) => void;
};

type Props = {
  url: string;
  dataSaver: boolean;
  onProgress: (progress: number) => void;
  onNavState: (state: PortalNavState) => void;
  onReady: () => void;
  onNotFound?: () => void;
  onLoadEnd: () => void;
  onError: (description: string) => void;
  onHttpError?: (status: number) => void;
  onPageMessage?: (message: string) => void;
  desktop?: boolean;
  onFileRequest?: (url: string) => void;
  privateMode?: boolean;
  siteScript?: string;
  geolocation?: boolean;
  mediaCapture?: 'prompt' | 'grantIfSameHostElsePrompt' | 'deny';
  popups?: boolean;
  onAppLinkFailed?: (url: string) => void;
};

/**
 * On the web most school sites refuse to be shown inside another page, so the
 * web build opens them in a new tab instead of an embedded browser.
 */
export const PortalView = forwardRef<PortalViewHandle, Props>(function PortalView({ url, onLoadEnd, onNavState }, ref) {
  const styles = useStyles();
  useImperativeHandle(ref, () => ({ goBack: () => {}, goForward: () => {}, reload: () => {}, inject: () => {}, clearWebData: () => {} }));
  useEffect(() => {
    // No page title on the web: the browser keeps the one it opened with.
    onNavState({ url, title: '', canGoBack: false, canGoForward: false, loading: false });
    onLoadEnd();
  }, [url, onLoadEnd, onNavState]);

  return (
    <View style={styles.wrap}>
      <Card style={styles.card}>
        <AppText variant="heading">{hostOf(url)}</AppText>
        <AppText variant="small">
          On the phone app this page opens right here. In a web browser it opens in a new tab.
        </AppText>
        <PrimaryButton label="Open in a new tab" icon="openExternal" onPress={() => window.open(url, '_blank', 'noopener')} />
      </Card>
    </View>
  );
});

const useStyles = createStyles((c) => ({
  wrap: { flex: 1, padding: Spacing.lg, justifyContent: 'center', backgroundColor: c.background },
  card: { gap: Spacing.md, maxWidth: 520, alignSelf: 'center', width: '100%' },
}));
