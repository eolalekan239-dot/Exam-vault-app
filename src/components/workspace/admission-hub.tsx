import { router } from 'expo-router';
import { View } from 'react-native';

import { DrillAccess, MistakeVaultBadge, useFreeDrill } from '@/components/applicant/access';
import { MyChoiceRow } from '@/components/applicant/course-picker';
import { Reveal } from '@/components/motion';
import { AppText } from '@/components/text';
import { ListRow, SectionHeader } from '@/components/ui';
import { openUnlock } from '@/components/unlock-feature-modal';
import { HubHero, HubScreen, ShortcutRows, Steps } from '@/components/workspace/hub';
import { getInstitution } from '@/data/institutions';
import { useActiveSchool } from '@/hooks/use-active-school';
import { useAdmissionChoice } from '@/services/admissionChoice';
import { useStore } from '@/store/app-store';
import { createStyles, useTokens } from '@/theme';
import { moduleAccent, space } from '@/theme/tokens';
import { Button } from '@/ui/button';
import { Card } from '@/ui/card';
import { openPortal } from '@/utils/portal';
import { openSchoolAction } from '@/utils/portalResolver';
import { STORE_BUILD } from '@/utils/storeBuild';

const ACCENT = moduleAccent.admission;

/** What getting into a Nigerian university through UTME usually takes, in order. */
const ADMISSION_STEPS = [
  'Register for UTME with JAMB, with this school and your course as your first choice.',
  'Score at least the cut-off the school sets for your course. JAMB sets a national minimum each year; schools and courses set their own, usually higher.',
  'Buy the Post-UTME or screening form on the school’s admission portal only, when the school announces it.',
  "Upload your O'Level and UTME results, and write the screening test or send your documents, as the school asks.",
  'Check your admission status on the school’s portal, then accept the offer on JAMB CAPS.',
  'Pay the acceptance fee and complete clearance before the deadline.',
];

/**
 * The Applicant workspace's hub: UTME, WAEC, NECO and Post-UTME practice, Direct Entry and
 * pre-degree packs, and the target school's admission portal, steps and cut-off guidance.
 */
export function AdmissionHub({ tab }: { tab?: boolean }) {
  const { color } = useTokens();
  const styles = useStyles();
  const { data } = useStore();
  const active = useActiveSchool();
  const school = getInstitution(data.profile.schoolId) ?? active;
  const name = school ? school.acronym || school.name : null;
  const free = useFreeDrill();
  const { choice } = useAdmissionChoice();
  const practiceLabel = free.paid || free.settingUp ? 'Exam practice' : free.left === 0 ? (STORE_BUILD ? 'Exam practice' : 'Unlock unlimited CBT') : "Start today's free drill";

  return (
    <HubScreen workspace="applicant" tab={tab} subtitle={name ? `Target: ${name}` : 'UTME · Post-UTME · Direct Entry'}>
      <HubHero
        workspace="applicant"
        body={
          name
            ? `Practise for UTME, WAEC, NECO and Post-UTME, check Direct Entry, and follow ${name}’s admission portal.`
            : 'Practise for UTME, WAEC, NECO and Post-UTME, check Direct Entry, and pick a target school to follow its admission portal.'
        }>
        <View style={styles.actions}>
          {school ? (
            <>
              <Button label="Admission portal" icon="ticket" compact onPress={() => openSchoolAction(school, 'applicant')} />
              <Button label="Change school" icon="school" variant="secondary" compact onPress={() => router.navigate('/school-hub')} />
            </>
          ) : (
            <Button label="Pick a target school" icon="school" compact onPress={() => router.navigate('/school-hub')} />
          )}
        </View>
      </HubHero>

      <Reveal index={1}>
        <MyChoiceRow choice={choice} />
      </Reveal>
      <Reveal index={1}>
        <Card style={styles.card}>
          <AppText variant="bodyStrong">Practice today</AppText>
          <DrillAccess free={free} />
          <View style={styles.actions}>
            <Button
              label={practiceLabel}
              icon={!free.paid && free.left === 0 && !STORE_BUILD ? 'lockOpen' : 'play'}
              compact
              onPress={() => (!free.paid && free.left === 0 && !STORE_BUILD ? openUnlock('cbt') : router.push('/admission/practice'))}
            />
            <Button label="Pre-degree packs" icon="layers" variant="secondary" compact onPress={() => router.push('/admission/packs')} />
          </View>
        </Card>
      </Reveal>
      <MistakeVaultBadge />

      <ShortcutRows workspace="applicant" school={school} title="Practise and check" skip={['Admission portal']} />

      <Reveal index={4}>
        <SectionHeader title={name ? `Getting into ${name}` : 'Getting admitted'} />
      </Reveal>
      <Reveal index={5}>
        <Card style={styles.card}>
          <Steps steps={ADMISSION_STEPS} accent={ACCENT} />
          <AppText variant="caption" color={color.textMuted}>
            Every school runs its own screening. Read its admission brief before you pay for anything, and only pay on its official portal.
          </AppText>
          <View style={styles.actions}>
            {school ? <Button label="School news" icon="news" variant="secondary" compact onPress={() => openSchoolAction(school, 'news')} /> : null}
            <Button label="JAMB" icon="openExternal" variant="ghost" compact onPress={() => openPortal('https://www.jamb.gov.ng/', 'JAMB')} />
          </View>
        </Card>
      </Reveal>

      <Reveal index={6}>
        <Card style={styles.card}>
          <AppText variant="bodyStrong">Cut-off marks</AppText>
          <AppText variant="small" color={color.textMuted}>
            SchoolVault doesn’t guess cut-offs: they change every year and differ by course. When {name ?? 'your school'} publishes them, they’re on its news
            and admission pages. Meanwhile, work out your aggregate and the Post-UTME score you’d need.
          </AppText>
          <View style={styles.actions}>
            <Button label="Aggregate calculator" icon="calculator" compact onPress={() => router.push('/cbt/aggregate')} />
            <Button label="Subject combination" icon="checklist" variant="secondary" compact onPress={() => router.push('/cbt/combination')} />
            <Button label="Points calculator" icon="target" variant="ghost" compact onPress={() => router.push('/admission/points')} />
          </View>
        </Card>
      </Reveal>

      <Reveal index={6}>
        <SectionHeader title="More for applicants" />
      </Reveal>
      <ListRow icon="search" accent={ACCENT} title="Search past questions" subtitle="Every question saved on this phone, by word or subject" onPress={() => router.push('/cbt/search')} />
      <ListRow icon="layers" accent={ACCENT} title="Question packs" subtitle="Files and links you added" onPress={() => router.push('/cbt/packs')} />
      <ListRow icon="notebook" accent={moduleAccent.notebook} title="Study Notebook" subtitle="Study your own notes, PDFs and syllabus with AI" onPress={() => router.push('/notebook')} />
      <ListRow
        icon="ticket"
        accent={ACCENT}
        title={STORE_BUILD ? 'My packages' : 'Packages & access codes'}
        subtitle={STORE_BUILD ? 'What your packages and passes cover' : 'Your packages, redeem a code, or buy codes for your students'}
        onPress={() => router.push('/billing')}
      />
    </HubScreen>
  );
}

const useStyles = createStyles(() => ({
  card: { gap: space.md },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
}));
