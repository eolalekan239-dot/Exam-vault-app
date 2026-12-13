import { router } from 'expo-router';
import { View } from 'react-native';

import { Reveal } from '@/components/motion';
import { Screen, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { LinkDirectory } from '@/components/workspace/link-directory';
import { getInstitution } from '@/data/institutions';
import { FUNDING, FUNDING_KINDS } from '@/data/pgFunding';
import { useActiveSchool } from '@/hooks/use-active-school';
import { useStore } from '@/store/app-store';
import { createStyles, useTokens } from '@/theme';
import { moduleAccent, space } from '@/theme/tokens';
import { Button } from '@/ui/button';
import { Card } from '@/ui/card';
import { StatusBanner } from '@/ui/status-banner';
import { openSchoolAction } from '@/utils/portalResolver';

const ACCENT = moduleAccent.postgraduate;

/**
 * PG Scholarships, Fellowships & Research Internships: PTDF, TETFund, Chevening, Commonwealth,
 * DAAD, the Pan-African University, research institutes and more, each opening its official
 * site, paired with the student's own PG school portal.
 */
export default function FundingScreen() {
  const { color } = useTokens();
  const styles = useStyles();
  const { data } = useStore();
  const active = useActiveSchool();
  const school = getInstitution(data.profile.schoolId) ?? active;

  return (
    <Screen header={<StackHeader title="Scholarships and fellowships" subtitle="Nigeria · abroad · Africa · internships" />}>
      <Reveal>
        <Card variant="hero" accent={ACCENT} style={styles.card}>
          <AppText variant="headline">Fund your postgraduate study</AppText>
          <AppText variant="small" color={color.textMuted}>
            Most awards need an admission letter or proof that you&apos;ve applied, so apply to the PG school too. Dates change every year: the official site
            always has the current call.
          </AppText>
          <View style={styles.actions}>
            {school ? (
              <Button label={`${school.acronym || 'Your'} PG school portal`} icon="thesis" compact onPress={() => openSchoolAction(school, 'postgrad')} />
            ) : (
              <Button label="Pick your school" icon="school" compact onPress={() => router.navigate('/school-hub')} />
            )}
            <Button label="Readiness checklist" icon="checkCircle" variant="secondary" compact onPress={() => router.push('/pg/readiness')} />
          </View>
        </Card>
      </Reveal>

      <StatusBanner
        tone="warning"
        icon="shieldCheck"
        label="Never pay anyone to “secure” a scholarship"
        detail="Genuine awards are applied for on the funder's own website, and none ask for a fee to an agent or a personal account."
      />

      <LinkDirectory entries={FUNDING} kinds={FUNDING_KINDS} accent={ACCENT} listTitle="Scholarships to apply for" />
    </Screen>
  );
}

const useStyles = createStyles(() => ({
  card: { gap: space.md },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
}));
