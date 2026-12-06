import { useState } from 'react';
import { Linking, StyleSheet, Switch, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';

import { Icon, type IconName } from '@/components/icon';
import { AmbientRipples, expandLayout, Reveal, revealEntering } from '@/components/motion';
import { PressableScale } from '@/components/pressable-scale';
import { AppHeader, Screen } from '@/components/screen';
import { AppText } from '@/components/text';
import { Card, GoldButton, IconBadge, ListRow, SectionHeader, TextField } from '@/components/ui';
import { Motion, Radius, Spacing } from '@/constants/theme';
import { getInstitution, INSTITUTION_TYPE_LABEL, INSTITUTIONS, type Institution } from '@/data/institutions';
import { useStore } from '@/store/app-store';
import { haptic } from '@/utils/haptics';
import { normalizeUrl, openPortal } from '@/utils/portal';
import { SUPPORT_EMAIL, Website } from '@/utils/website';
import { createStyles, SchemeProvider, useColors, useMotion } from '@/theme';

export default function SchoolHubScreen() {
  const colors = useColors();
  const styles = useStyles();
  const { data, dispatch } = useStore();
  const school = getInstitution(data.profile.schoolId);
  const [picking, setPicking] = useState(false);
  const [address, setAddress] = useState('');

  const go = () => {
    const url = normalizeUrl(address);
    if (url) {
      openPortal(url);
      setAddress('');
    }
  };

  return (
    <Screen tab header={<AppHeader />}>
      <Reveal>
        <View style={styles.title}>
          <AppText variant="display">School Hub</AppText>
          <AppText variant="small">Your school&apos;s portals, right inside ExamVault.</AppText>
        </View>
      </Reveal>

      <Reveal index={1} style={styles.urlRow}>
        <TextField
          icon="globe"
          placeholder="Enter a school website or search"
          value={address}
          onChangeText={setAddress}
          onSubmitEditing={go}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          returnKeyType="go"
          style={styles.url}
          accessibilityLabel="Website address"
        />
        <PressableScale onPress={go} accessibilityLabel="Open website" style={styles.goButton}>
          <Icon name="arrowRight" size={20} color={colors.onGold} />
        </PressableScale>
      </Reveal>

      {school && !picking ? (
        <Animated.View key={school.id} entering={FadeIn.duration(Motion.base)} style={styles.section}>
          <SchoolCard school={school} onChange={() => setPicking(true)} />
          <View style={styles.grid}>
            <QuickCard icon="login" title="Student login" subtitle="Portal sign-in" onPress={() => openPortal(school.portal ?? school.website, `${school.shortName} portal`)} />
            <QuickCard
              icon="registration"
              title="Course registration"
              subtitle="Register courses"
              onPress={() => openPortal(school.portal ?? school.website, `${school.shortName} course registration`)}
            />
            <QuickCard icon="results" title="Results" subtitle="Check your results" onPress={() => openPortal(school.portal ?? school.website, `${school.shortName} results`)} />
            <QuickCard icon="globe" title="School website" subtitle="News and calendar" onPress={() => openPortal(school.website, school.name)} />
          </View>
          {!school.portal ? (
            <AppText variant="small">
              Course registration and results open on {school.shortName}&apos;s main site; follow its student portal link.
            </AppText>
          ) : null}
        </Animated.View>
      ) : (
        <SchoolPicker
          current={school?.id}
          onPick={(id) => {
            dispatch({ type: 'profile', patch: { schoolId: id } });
            setPicking(false);
          }}
          onCancel={school ? () => setPicking(false) : undefined}
        />
      )}

      <Reveal index={3}>
        <SectionHeader title="ExamVault on the web" />
      </Reveal>
      <Reveal index={4} style={styles.list}>
        <ListRow icon="search" title="Browse ExamVault" subtitle="Every course, paper and marking scheme" onPress={() => openPortal(Website.browse, 'ExamVault')} />
        <ListRow icon="ticket" title="Redeem an access code" subtitle="Codes from vendors open papers instantly" onPress={() => openPortal(Website.redeem, 'Redeem code')} />
        <ListRow icon="key" title="My access" subtitle="Active access, payments and references" onPress={() => openPortal(Website.myAccess, 'My access')} />
      </Reveal>

      <Reveal index={5}>
        <Card>
          <View style={styles.saverRow}>
            <IconBadge name="dataSaver" size={36} />
            <View style={styles.flex}>
              <AppText variant="bodyStrong">Data saver</AppText>
              <AppText variant="small">Hide pictures and videos on school sites to save data.</AppText>
            </View>
            <Switch
              value={data.dataSaver}
              onValueChange={(value) => {
                haptic.select();
                dispatch({ type: 'dataSaver', value });
              }}
              trackColor={{ true: colors.goldFill, false: colors.surfaceRaised }}
              thumbColor="#FFFFFF"
              accessibilityLabel="Data saver"
            />
          </View>
        </Card>
      </Reveal>

      <Reveal index={6}>
        <ListRow
          icon="mail"
          title="Fix a link"
          subtitle="Report a broken portal link or suggest your school"
          onPress={() =>
            Linking.openURL(
              `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent('School Hub link')}&body=${encodeURIComponent(
                `School: ${school?.name ?? ''}\nLink that needs fixing:\n`,
              )}`,
            ).catch(() => {})
          }
        />
      </Reveal>
    </Screen>
  );
}

/** Brand card: navy in light and dark mode. */
function SchoolCard(props: { school: Institution; onChange: () => void }) {
  return (
    <SchemeProvider scheme="dark">
      <SchoolCardBody {...props} />
    </SchemeProvider>
  );
}

function SchoolCardBody({ school, onChange }: { school: Institution; onChange: () => void }) {
  const colors = useColors();
  const styles = useStyles();
  return (
    <Card gradient style={styles.schoolCard}>
      <AmbientRipples size={200} />
      <AppText variant="caption">{INSTITUTION_TYPE_LABEL[school.type]}</AppText>
      <AppText variant="title">{school.name}</AppText>
      <View style={styles.schoolMeta}>
        <Icon name="location" size={14} color={colors.textSecondary} />
        <AppText variant="small">{school.city}</AppText>
        <View style={styles.flex} />
        <PressableScale onPress={onChange} accessibilityLabel="Change school" hitSlop={8}>
          <AppText variant="smallStrong" color={colors.gold}>
            Change
          </AppText>
        </PressableScale>
      </View>
    </Card>
  );
}

function QuickCard({ icon, title, subtitle, onPress }: { icon: IconName; title: string; subtitle: string; onPress: () => void }) {
  const styles = useStyles();
  return (
    <PressableScale
      onPress={() => {
        haptic.tap();
        onPress();
      }}
      accessibilityLabel={title}
      style={styles.quick}>
      <IconBadge name={icon} size={40} />
      <AppText variant="bodyStrong" numberOfLines={1}>
        {title}
      </AppText>
      <AppText variant="small" numberOfLines={1}>
        {subtitle}
      </AppText>
    </PressableScale>
  );
}

function SchoolPicker({
  current,
  onPick,
  onCancel,
}: {
  current?: string;
  onPick: (id: string) => void;
  onCancel?: () => void;
}) {
  const colors = useColors();
  const styles = useStyles();
  const level = useMotion();
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const list = INSTITUTIONS.filter(
    (s) => !q || s.name.toLowerCase().includes(q) || s.shortName.toLowerCase().includes(q) || s.city.toLowerCase().includes(q),
  );
  return (
    <Animated.View entering={revealEntering(level)} layout={expandLayout(level)} style={styles.section}>
      <SectionHeader title="Pick your school" action={onCancel ? 'Cancel' : undefined} onAction={onCancel} />
      <TextField icon="search" placeholder="Search schools" value={query} onChangeText={setQuery} autoCorrect={false} />
      {list.map((s) => (
        <ListRow
          key={s.id}
          icon="school"
          title={s.name}
          subtitle={`${s.shortName} · ${s.city}`}
          onPress={() => onPick(s.id)}
          right={current === s.id ? <Icon name="checkCircle" size={20} color={colors.gold} /> : undefined}
        />
      ))}
      {!list.length ? (
        <Card>
          <AppText variant="small">
            Not listed yet? Type your school&apos;s website in the address bar above, and send us the link with &quot;Fix a link&quot;.
          </AppText>
          <GoldButton label="Open ExamVault" onPress={() => openPortal(Website.home, 'ExamVault')} />
        </Card>
      ) : null}
    </Animated.View>
  );
}

const useStyles = createStyles((c) => ({
  flex: { flex: 1 },
  title: { gap: 4, marginTop: Spacing.sm },
  urlRow: { flexDirection: 'row', gap: Spacing.sm, alignItems: 'center' },
  url: { flex: 1 },
  goButton: {
    width: 48,
    height: 48,
    borderRadius: Radius.md,
    backgroundColor: c.goldFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  section: { gap: Spacing.md },
  schoolCard: { gap: 6, minHeight: 130 },
  schoolMeta: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 4 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.md },
  quick: {
    flexBasis: '46%',
    flexGrow: 1,
    gap: 6,
    padding: Spacing.lg,
    borderRadius: Radius.lg,
    backgroundColor: c.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: c.border,
  },
  list: { gap: Spacing.md },
  saverRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md },
}));
