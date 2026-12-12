import { router, useLocalSearchParams } from 'expo-router';
import { Linking, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { openAssistant } from '@/components/ai';
import { Icon, type IconName } from '@/components/icon';
import { PressableScale } from '@/components/pressable-scale';
import { CATEGORY_ICON } from '@/components/school';
import { AppText } from '@/components/text';
import { GhostButton, PrimaryButton, IconBadge, IconButton } from '@/components/ui';
import { MaxContentWidth, Radius, Spacing } from '@/constants/theme';
import { getInstitution, kindOf, placeOf, trackForCategory } from '@/data/institutions';
import { activeSchoolIdOf } from '@/hooks/use-active-school';
import { useStore } from '@/store/app-store';
import { createStyles, useColors } from '@/theme';
import { haptic } from '@/utils/haptics';
import { ACTION_INFO, describeDestination, openSchoolAction, ROLE_PORTALS, savedLinkKey, SCHOOL_PAGES, type PortalAction } from '@/utils/portalResolver';
import { useWorkspace } from '@/hooks/use-workspace';
import { WORKSPACE_INFO } from '@/services/roles';
import { StatusPill } from '@/ui/badges';
import { SUPPORT_EMAIL } from '@/utils/website';
import { accents, moduleAccent, space, tint } from '@/theme/tokens';

/** The school directory, links and ProfReady research are indigo. */
const DIRECTORY = accents[moduleAccent.directory];

/**
 * A school's sheet, opened from the School Hub directory: where each of its buttons goes,
 * and "Set as my school". It is a form sheet that fits its contents; on a short screen,
 * or with very large text, the contents scroll.
 */
export default function SchoolSheet() {
  const styles = useStyles();
  const colors = useColors();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data, dispatch } = useStore();
  const { workspace } = useWorkspace();
  const school = getInstitution(id);
  const close = () => (router.canGoBack() ? router.back() : router.replace('/school-hub'));

  const body = () => {
    if (!school) {
      return (
        <>
          <AppText variant="heading">School not found</AppText>
          <AppText variant="small">This school isn&apos;t in the School Hub list. Search for it there instead.</AppText>
          <PrimaryButton label="Close" onPress={close} />
        </>
      );
    }
    const mine = getInstitution(data.profile.schoolId)?.id === school.id;
    const active = activeSchoolIdOf(data) === school.id;
    const noAddress = !school.baseDomain && !school.loginUrl;
    const portalOnly = !school.courseRegUrl && !school.resultsUrl;
    const setMine = () => {
      haptic.success();
      // Students who skipped the "studying for" step get the matching kind of school.
      const track = data.profile.track ? undefined : trackForCategory(school.category);
      dispatch({ type: 'profile', patch: { schoolId: school.id, ...(track ? { track } : null) } });
      // The active school follows your own school again.
      dispatch({ type: 'activeSchool', schoolId: undefined });
    };
    const setActive = () => {
      haptic.success();
      dispatch({ type: 'activeSchool', schoolId: mine ? undefined : school.id });
    };
    const report = () =>
      Linking.openURL(
        `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(`School Hub link: ${school.acronym}`)}&body=${encodeURIComponent(
          `School: ${school.name} (${school.acronym})\nWhich button: \nThe right link: \n`,
        )}`,
      ).catch(() => {});

    return (
      <>
        <View style={styles.head}>
          <IconBadge name={CATEGORY_ICON[school.category]} size={44} />
          <View style={styles.headText}>
            <AppText variant="caption">{kindOf(school)}</AppText>
            <AppText variant="heading" numberOfLines={3}>
              {school.name}
            </AppText>
            <AppText variant="small" numberOfLines={2}>
              <AppText variant="smallStrong" color={DIRECTORY.fg}>
                {school.acronym}
              </AppText>
              {`  ·  ${placeOf(school)}`}
            </AppText>
          </View>
          <IconButton
            icon="sparkles"
            label={`Ask SchoolVault AI about ${school.acronym || school.name}`}
            color={DIRECTORY.fg}
            size={34}
            onPress={() => {
              // The sheet closes first, so the assistant opens over School Hub, not over a sheet.
              close();
              openAssistant({ screen: 'A school', focus: { kind: 'school', id: school.id } });
            }}
          />
          <IconButton icon="close" label="Close" size={34} onPress={close} />
        </View>

        <AppText variant="eyebrow" color={DIRECTORY.fg} accessibilityRole="header">
          Portals
        </AppText>
        <View style={styles.group}>
          {ROLE_PORTALS.map((action, i) => (
            <ActionRow
              key={action}
              first={i === 0}
              icon={ACTION_INFO[action].icon}
              title={PORTAL_WHO[action] ?? ACTION_INFO[action].label}
              detail={describeDestination(school, action, data.portalLinks)}
              saved={!!data.portalLinks[savedLinkKey(school.id, action)]}
              yours={workspace ? WORKSPACE_INFO[workspace].portal === action : false}
              onPress={() => openSchoolAction(school, action)}
            />
          ))}
        </View>
        <AppText variant="eyebrow" color={DIRECTORY.fg} accessibilityRole="header">
          Pages
        </AppText>
        <View style={styles.group}>
          {SCHOOL_PAGES.map((action, i) => (
            <ActionRow
              key={action}
              first={i === 0}
              icon={ACTION_INFO[action].icon}
              title={ACTION_INFO[action].label}
              detail={describeDestination(school, action, data.portalLinks)}
              saved={!!data.portalLinks[savedLinkKey(school.id, action)]}
              yours={false}
              onPress={() => openSchoolAction(school, action)}
            />
          ))}
        </View>

        <View style={styles.note}>
          <Icon name="info" size={14} color={colors.textMuted} />
          <AppText variant="small" style={styles.noteText}>
            {noAddress
              ? `We don't have ${school.acronym}'s web address yet, so these buttons search the web for it. Found the right page? Tap the bookmark in the browser and it opens straight away next time.`
              : portalOnly
                ? 'Course registration and results are inside the student portal: sign in, then open them from your dashboard. Tap the bookmark in the browser to save any page.'
                : 'Tap the bookmark in the browser to save the right page for any button.'}
          </AppText>
        </View>

        {mine ? (
          <View style={styles.mine} accessibilityLabel={`${school.acronym} is your school`}>
            <Icon name="checkCircle" size={18} color={DIRECTORY.fg} />
            <AppText variant="bodyStrong">Your school{active ? '' : ` · now browsing ${getInstitution(activeSchoolIdOf(data))?.acronym ?? 'another school'}`}</AppText>
          </View>
        ) : (
          <PrimaryButton label="Set as my school" icon="check" onPress={setMine} />
        )}
        {active && !mine ? (
          <View style={styles.mine} accessibilityLabel={`${school.acronym} is your active school`}>
            <Icon name="layers" size={18} color={DIRECTORY.fg} />
            <AppText variant="bodyStrong">Active school: news, map and courses follow {school.acronym}</AppText>
          </View>
        ) : !active ? (
          <GhostButton
            label={mine ? `Switch back to ${school.acronym}` : `Browse as ${school.acronym} (active school)`}
            icon="layers"
            onPress={setActive}
          />
        ) : null}
        <PressableScale onPress={report} accessibilityLabel="Report a wrong link" hitSlop={8} style={styles.report}>
          <Icon name="mail" size={14} color={DIRECTORY.fg} />
          <AppText variant="smallStrong" color={DIRECTORY.fg}>
            Report a wrong link
          </AppText>
        </PressableScale>
      </>
    );
  };

  return (
    <ScrollView
      // Sized by its contents (the sheet fits them), up to the screen's height.
      style={[styles.scroll, { maxHeight: height - insets.top - Spacing.xl }]}
      contentContainerStyle={[styles.sheet, { paddingBottom: Math.max(insets.bottom, Spacing.md) + Spacing.md }]}
      nestedScrollEnabled
      showsVerticalScrollIndicator={false}>
      {body()}
    </ScrollView>
  );
}

/** Who each of the four portals is for. */
const PORTAL_WHO: Partial<Record<PortalAction, string>> = {
  applicant: 'Applicants · Admission and Post-UTME',
  login: 'Returning students · Student portal',
  postgrad: 'Postgraduates · PG school applications',
  staff: 'Staff and lecturers · Staff portal',
};

function ActionRow({
  icon,
  title,
  detail,
  saved,
  yours,
  first,
  onPress,
}: {
  icon: IconName;
  title: string;
  detail: string;
  saved: boolean;
  /** The portal for the workspace in front. */
  yours: boolean;
  first: boolean;
  onPress: () => void;
}) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <PressableScale
      highlight
      scaleTo={0.98}
      onPress={() => {
        haptic.tap();
        onPress();
      }}
      accessibilityLabel={`${title}. ${detail}${yours ? '. Your workspace’s portal' : ''}`}
      style={[styles.row, !first && styles.rowDivider]}>
      <View style={styles.rowIcon}>
        <Icon name={icon} size={18} color={DIRECTORY.fg} />
      </View>
      <View style={styles.rowText}>
        <AppText variant="bodyStrong" numberOfLines={1}>
          {title}
        </AppText>
        <AppText variant="small" numberOfLines={1} ellipsizeMode="middle">
          {detail}
        </AppText>
      </View>
      {yours ? <StatusPill label="Yours" accent={moduleAccent.directory} /> : null}
      {saved ? <Icon name="bookmarkFill" size={16} color={DIRECTORY.fg} /> : null}
      <Icon name="chevronRight" size={14} color={colors.textMuted} />
    </PressableScale>
  );
}

const useStyles = createStyles((c) => ({
  scroll: { flexGrow: 0, backgroundColor: c.background },
  sheet: {
    gap: Spacing.md,
    paddingHorizontal: Spacing.lg,
    paddingTop: Spacing.xl,
    width: '100%',
    maxWidth: MaxContentWidth,
    alignSelf: 'center',
  },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: Spacing.md },
  headText: { flex: 1, gap: space.xxs },
  group: {
    borderRadius: Radius.lg,
    backgroundColor: c.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
    overflow: 'hidden',
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md, paddingHorizontal: Spacing.md, minHeight: 58, paddingVertical: space.sm },
  rowDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border },
  rowIcon: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: tint(moduleAccent.directory, 0.18),
  },
  rowText: { flex: 1, gap: space.xxs },
  note: { flexDirection: 'row', gap: Spacing.sm, alignItems: 'flex-start', paddingHorizontal: Spacing.xs },
  noteText: { flex: 1 },
  mine: {
    height: 52,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.sm,
    borderRadius: Radius.md,
    backgroundColor: tint(moduleAccent.directory, 0.18),
  },
  report: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space.sm, paddingVertical: Spacing.xs },
}));
