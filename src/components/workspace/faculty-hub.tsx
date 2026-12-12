import { router } from 'expo-router';
import { View } from 'react-native';

import type { IconName } from '@/components/icon';
import { Reveal } from '@/components/motion';
import { ListRow, SectionHeader } from '@/components/ui';
import { HubHero, HubScreen, ShortcutRows } from '@/components/workspace/hub';
import { getInstitution } from '@/data/institutions';
import { useActiveSchool } from '@/hooks/use-active-school';
import { useStore } from '@/store/app-store';
import { createStyles } from '@/theme';
import { moduleAccent, space } from '@/theme/tokens';
import { Button } from '@/ui/button';
import { openPortal } from '@/utils/portal';
import { openSchoolAction } from '@/utils/portalResolver';

const ACCENT = moduleAccent.faculty;

/** Official sites lecturers use most, each checked in December 2026. */
export const FACULTY_LINKS: { label: string; detail: string; url: string; icon: IconName }[] = [
  { label: 'TETFund National Research Fund', detail: 'NRF calls, concept notes and grant guidelines', url: 'https://nrf.tetfund.gov.ng/', icon: 'lightbulb' },
  { label: 'TETFund interventions', detail: 'AST&D, conference attendance, book development and more', url: 'https://tetfund.gov.ng/interventions', icon: 'building' },
  { label: 'National Universities Commission', detail: 'CCMAS curricula, accreditation and NUC circulars', url: 'https://www.nuc.edu.ng/', icon: 'school' },
  { label: 'African Journals Online (AJOL)', detail: 'Find and check African peer-reviewed journals', url: 'https://www.ajol.info/', icon: 'book' },
  { label: 'Google Scholar', detail: 'Your citations, h-index and profile', url: 'https://scholar.google.com/', icon: 'search' },
  { label: 'ORCID', detail: 'Your researcher iD for submissions and grants', url: 'https://orcid.org/', icon: 'verified' },
];

/**
 * The Lecturer workspace's hub (ProfReady Faculty Studio): grant concept notes, peer-review
 * replies, promotion points, CCMAS course outlines and lecture notes, exam papers with marking
 * schemes, supervision, the lecturer's campus card, and the staff portal.
 */
export function FacultyHub({ tab }: { tab?: boolean }) {
  const styles = useStyles();
  const { data } = useStore();
  const active = useActiveSchool();
  const school = getInstitution(data.profile.schoolId) ?? active;

  return (
    <HubScreen workspace="lecturer" tab={tab} subtitle="Grants · promotion · teaching">
      <HubHero workspace="lecturer" title="Faculty Hub">
        <View style={styles.actions}>
          {school ? (
            <Button label={`${school.acronym || 'Staff'} staff portal`} icon="building" compact onPress={() => openSchoolAction(school, 'staff')} />
          ) : (
            <Button label="Pick your school" icon="school" compact onPress={() => router.navigate('/school-hub')} />
          )}
          <Button label="My lecturer card" icon="person" variant="secondary" compact onPress={() => router.push('/faculty/card')} />
        </View>
      </HubHero>

      <ShortcutRows workspace="lecturer" school={school} title="Your studio" skip={['Staff portal']} />

      <Reveal index={4}>
        <SectionHeader title="Research and publishing" />
      </Reveal>
      <ListRow
        icon="chat"
        accent={ACCENT}
        title="Peer-review reply and galley proof"
        subtitle="Answer reviewers point by point, then check the proof"
        onPress={() => router.push('/faculty/rebuttal')}
      />
      <ListRow icon="checklist" accent={ACCENT} title="Journal submission checker" subtitle="Scope, indexing, guidelines and statements" onPress={() => router.push('/pg/journal')} />
      <ListRow icon="quote" accent={ACCENT} title="Citation helper" subtitle="APA 7, Harvard and IEEE" onPress={() => router.push('/pg/cite')} />

      <Reveal index={5}>
        <SectionHeader title="Teaching and supervision" />
      </Reveal>
      <ListRow icon="people" accent={ACCENT} title="Supervision" subtitle="B.Sc., M.Sc. and Ph.D. students, their stages and next meetings" onPress={() => router.push('/faculty/supervision')} />
      <ListRow icon="clock" accent={moduleAccent.timetable} title="Timetable" subtitle="Your lectures, office hours and venues" onPress={() => router.push('/timetable')} />

      <Reveal index={6}>
        <SectionHeader title="Official sites" />
      </Reveal>
      {FACULTY_LINKS.map((link) => (
        <ListRow key={link.url} icon={link.icon} accent={moduleAccent.directory} title={link.label} subtitle={link.detail} onPress={() => openPortal(link.url, link.label)} />
      ))}
    </HubScreen>
  );
}

const useStyles = createStyles(() => ({
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
}));
