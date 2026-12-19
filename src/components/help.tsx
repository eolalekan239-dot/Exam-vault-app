import { router } from 'expo-router';
import { Linking, View } from 'react-native';

import { openAssistant } from '@/components/ai';
import { CopyButton } from '@/components/copy-button';
import { Icon, type IconName } from '@/components/icon';
import { AppText } from '@/components/text';
import { IconBadge, ListRow, SectionHeader } from '@/components/ui';
import { roleLabel, type HelpArticle, type HelpCategory, type HelpRole } from '@/data/helpCenterRegistry';
import { SUGGESTIONS_ROOM_HREF } from '@/services/social/suggestions';
import { createStyles, useTokens } from '@/theme';
import { moduleAccent, radius, softShadow, space, type AccentName } from '@/theme/tokens';
import { PressableScale } from '@/ui/pressable-scale';
import { haptic } from '@/utils/haptics';
import { SUPPORT_EMAIL, supportMailto } from '@/utils/support';

/** Each topic's icon, on its guides' rows. */
export const CATEGORY_ICON: Record<HelpCategory, IconName> = {
  'getting-started': 'home',
  schools: 'school',
  payments: 'ticket',
  workspaces: 'layers',
  tools: 'grid',
  troubleshooting: 'info',
};

/** Each audience's colour, the same as its workspace elsewhere in the app. */
export const ROLE_ACCENT: Record<HelpRole, AccentName> = {
  universal: moduleAccent.help,
  applicant: moduleAccent.admission,
  undergraduate: moduleAccent.undergraduate,
  postgraduate: moduleAccent.postgraduate,
  lecturer: moduleAccent.faculty,
};

/** A guide in a list: its topic's icon in its audience's colour, the title and the summary. */
export function GuideRow({ article, showRole }: { article: HelpArticle; showRole?: boolean }) {
  const { color } = useTokens();
  const styles = useStyles();
  return (
    <PressableScale
      onPress={() => {
        haptic.tap();
        router.push({ pathname: '/help/[id]', params: { id: article.id } });
      }}
      accessibilityLabel={`${article.title}. ${roleLabel(article.role)}. ${article.summary}`}
      highlight
      style={styles.row}>
      <IconBadge name={CATEGORY_ICON[article.category]} accent={ROLE_ACCENT[article.role]} />
      <View style={styles.rowText}>
        <AppText variant="bodyStrong" numberOfLines={2}>
          {article.title}
        </AppText>
        <AppText variant="small" numberOfLines={2}>
          {showRole && article.role !== 'universal' ? `${roleLabel(article.role)} · ${article.summary}` : article.summary}
        </AppText>
      </View>
      <Icon name="chevronRight" size={16} color={color.textFaint} />
    </PressableScale>
  );
}

/**
 * "Still need help?": SchoolVault AI, the Suggestions & App Reports room and email support (with
 * a copy button). `question` goes to the assistant as the first message when there is one.
 */
export function StillNeedHelp({ question }: { question?: string }) {
  const styles = useStyles();
  return (
    <View style={styles.group}>
      <SectionHeader title="Still need help?" />
      <ListRow
        icon="sparkles"
        accent={moduleAccent.ai}
        title="Ask SchoolVault AI"
        subtitle="It knows every guide and can open the screen for you"
        onPress={() => openAssistant({ screen: 'Help Center', ...(question?.trim() ? { prompt: question.trim() } : null) })}
      />
      <ListRow
        icon="lightbulb"
        accent={moduleAccent.suggestions}
        title="Suggestions & App Reports"
        subtitle="Suggest a feature or report a bug"
        onPress={() => router.push(SUGGESTIONS_ROOM_HREF)}
      />
      <ContactSupportRow />
    </View>
  );
}

/**
 * "Contact support": tapping it opens the student's email app with the support subject; Copy
 * copies the address. Copy sits beside the tappable part, in the same card, never inside it.
 */
export function ContactSupportRow() {
  const styles = useStyles();
  return (
    <View style={styles.row}>
      <PressableScale
        onPress={() => {
          haptic.tap();
          Linking.openURL(supportMailto()).catch(() => {});
        }}
        accessibilityLabel={`Contact support by email, ${SUPPORT_EMAIL}`}
        style={styles.contactMain}>
        <IconBadge name="mail" accent={moduleAccent.help} />
        <View style={styles.rowText}>
          <AppText variant="bodyStrong" numberOfLines={1}>
            Contact support
          </AppText>
          <AppText variant="small" numberOfLines={1}>
            {SUPPORT_EMAIL}
          </AppText>
        </View>
      </PressableScale>
      <CopyButton text={SUPPORT_EMAIL} label="Copy" />
    </View>
  );
}

const useStyles = createStyles((_c, scheme, { color }) => ({
  group: { gap: space.sm },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    minHeight: 64,
    padding: space.md,
    backgroundColor: color.card,
    borderRadius: radius.card,
    ...softShadow(scheme),
  },
  rowText: { flex: 1, gap: space.xxs },
  contactMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space.md },
}));
