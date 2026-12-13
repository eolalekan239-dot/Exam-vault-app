import { router } from 'expo-router';
import { View } from 'react-native';

import { Reveal } from '@/components/motion';
import { Screen, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { TextField } from '@/components/ui';
import { DocumentBuilder } from '@/components/workspace/document-builder';
import { GRANT_WRITER_SYSTEM, NRF_NOTE } from '@/data/workspaceTemplates';
import { EMPTY_DRAFT, readDraft, type BuilderDraft } from '@/services/documentDraft';
import { savedStore, useSaved } from '@/services/workspaceStore';
import { createStyles, useTokens } from '@/theme';
import { moduleAccent, space } from '@/theme/tokens';
import { Button } from '@/ui/button';
import { Card } from '@/ui/card';
import { Checklist } from '@/ui/checklist';
import { openPortal } from '@/utils/portal';

const ACCENT = moduleAccent.faculty;

const NRF_PORTAL = 'https://nrf.tetfund.gov.ng/';
const TETFUND_INTERVENTIONS = 'https://tetfund.gov.ng/interventions';

type NrfDraft = BuilderDraft & { discipline: string; institution: string };

const store = savedStore<NrfDraft>('nrf-note', { ...EMPTY_DRAFT, discipline: '', institution: '' }, (raw) => {
  const draft = readDraft(raw);
  if (!draft) return null;
  const value = raw as Partial<NrfDraft>;
  return { ...draft, discipline: typeof value.discipline === 'string' ? value.discipline : '', institution: typeof value.institution === 'string' ? value.institution : '' };
});

const TIPS = [
  { id: 'call', label: 'Use the current call', detail: 'The call on the NRF portal sets the thematic areas, the page limit, the template and the budget ceiling.' },
  { id: 'team', label: 'Build a multidisciplinary team', detail: 'Panels usually favour teams across disciplines and institutions, with roles that are clear.' },
  { id: 'impact', label: 'Show national impact', detail: 'Say who will use the results, how, and how you will know it worked.' },
  { id: 'budget', label: 'Keep the budget inside the ceiling', detail: 'Justify equipment and large items; match the budget to the work plan.' },
];

/**
 * TETFund National Research Fund (NRF) concept note builder for lecturers and research teams:
 * thematic area to work plan, section by section, with an AI that has written and reviewed grants.
 * Saved on the phone; the NRF portal is where it's submitted.
 */
export default function NrfScreen() {
  const { color } = useTokens();
  const styles = useStyles();
  const [draft, setDraft] = useSaved(store);
  const about = [
    'Funder: TETFund National Research Fund (NRF), Nigeria. The call sets the themes, page limit and budget ceiling.',
    draft.discipline.trim() ? `Discipline: ${draft.discipline.trim()}` : '',
    draft.institution.trim() ? `Lead institution: ${draft.institution.trim()}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  return (
    <Screen header={<StackHeader title="NRF concept note" subtitle="TETFund National Research Fund" />}>
      <DocumentBuilder
        sections={NRF_NOTE}
        draft={draft}
        onChange={(patch) => setDraft((d) => ({ ...d, ...patch }))}
        accent={ACCENT}
        docLabel="TETFund NRF concept note"
        aiSystem={GRANT_WRITER_SYSTEM}
        aiContext={about}
        titleLabel="Project title"
        titlePlaceholder="A clear title for the research project"
        header={
          <View style={styles.header}>
            <TextField
              placeholder="Discipline, like Agricultural Engineering"
              value={draft.discipline}
              onChangeText={(discipline) => setDraft((d) => ({ ...d, discipline }))}
              accessibilityLabel="Discipline"
            />
            <TextField
              placeholder="Lead institution"
              value={draft.institution}
              onChangeText={(institution) => setDraft((d) => ({ ...d, institution }))}
              accessibilityLabel="Lead institution"
            />
          </View>
        }
      />

      <Reveal>
        <Card style={styles.card}>
          <AppText variant="bodyStrong">What review panels look for</AppText>
          <Checklist items={TIPS} />
          <AppText variant="small" color={color.textMuted}>
            The concept note comes first; teams whose notes are shortlisted are invited to send a full proposal.
          </AppText>
          <View style={styles.actions}>
            <Button label="NRF portal" icon="openExternal" compact onPress={() => openPortal(NRF_PORTAL, 'TETFund NRF')} />
            <Button label="TETFund interventions" icon="globe" variant="secondary" compact onPress={() => openPortal(TETFUND_INTERVENTIONS, 'TETFund')} />
            <Button label="Format a reference" icon="quote" variant="ghost" compact onPress={() => router.push('/pg/cite')} />
          </View>
        </Card>
      </Reveal>
    </Screen>
  );
}

const useStyles = createStyles(() => ({
  header: { gap: space.md },
  card: { gap: space.md },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
}));
