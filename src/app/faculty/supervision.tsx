import { useState } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import { expandLayout, Reveal } from '@/components/motion';
import { Screen, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { EmptyState, SectionHeader, TextField } from '@/components/ui';
import { useNow } from '@/hooks/use-now';
import { itemId, savedStore, useSaved } from '@/services/workspaceStore';
import { useStore } from '@/store/app-store';
import { createStyles, useMotion, useTokens } from '@/theme';
import { alpha, moduleAccent, radius, space } from '@/theme/tokens';
import { StatusPill } from '@/ui/badges';
import { Button } from '@/ui/button';
import { Card } from '@/ui/card';
import { Chip, ChipBar, ChipWrap } from '@/ui/chip';
import { MetricGrid } from '@/ui/metrics';
import { PressableScale } from '@/ui/pressable-scale';
import { ymd } from '@/utils/calendar';
import { confirmAction } from '@/utils/confirm';
import { haptic } from '@/utils/haptics';

const ACCENT = moduleAccent.faculty;

const LEVELS = [
  { value: 'bsc', label: 'B.Sc./B.A.' },
  { value: 'pgd', label: 'PGD' },
  { value: 'msc', label: 'Master’s' },
  { value: 'mphil', label: 'M.Phil.' },
  { value: 'phd', label: 'Ph.D.' },
] as const;

type Level = (typeof LEVELS)[number]['value'];

const STAGES = ['Topic', 'Proposal', 'Chapters 1–3', 'Data collection', 'Analysis', 'Chapters 4–5', 'Final draft', 'Defended'] as const;

type Supervisee = { id: string; name: string; level: Level; topic: string; stage: number; meeting: string; time: string; notes: string; updatedAt: number };

const EMPTY: Supervisee = { id: '', name: '', level: 'bsc', topic: '', stage: 0, meeting: '', time: '', notes: '', updatedAt: 0 };

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

const store = savedStore<Supervisee[]>('supervision', [], (raw) =>
  Array.isArray(raw)
    ? raw
        .filter((s): s is Supervisee => !!s && typeof s === 'object' && typeof (s as Supervisee).id === 'string' && typeof (s as Supervisee).name === 'string')
        .map((s) => ({
          ...EMPTY,
          ...s,
          level: LEVELS.some((l) => l.value === s.level) ? s.level : 'bsc',
          stage: Number.isInteger(s.stage) ? Math.min(STAGES.length - 1, Math.max(0, s.stage)) : 0,
        }))
    : null,
);

/**
 * Supervision tracker: each B.Sc., Master's, M.Phil. or Ph.D. student the lecturer supervises,
 * their topic, where they are (topic to defended), the next meeting (which can go into the
 * calendar with a reminder) and notes. Saved on the phone.
 */
export default function SupervisionScreen() {
  const { accents, color } = useTokens();
  const styles = useStyles();
  const motion = useMotion();
  const { dispatch } = useStore();
  const [list, setList, loaded] = useSaved(store);
  const [filter, setFilter] = useState<'all' | Level>('all');
  const [draft, setDraft] = useState<Supervisee | null>(null);
  const [added, setAdded] = useState<string | null>(null);
  const hue = accents[ACCENT];
  const now = ymd(useNow());

  const shown = list.filter((s) => filter === 'all' || s.level === filter).sort((a, b) => (a.meeting || '9999').localeCompare(b.meeting || '9999'));
  const upcoming = list.filter((s) => s.meeting && s.meeting >= now).length;
  const dateOk = !draft?.meeting || DATE.test(draft.meeting);
  const timeOk = !draft?.time || TIME.test(draft.time);

  const save = () => {
    if (!draft || !draft.name.trim() || !dateOk || !timeOk) return;
    const next = { ...draft, id: draft.id || itemId(), name: draft.name.trim(), topic: draft.topic.trim(), updatedAt: Date.now() };
    setList((l) => (draft.id ? l.map((s) => (s.id === draft.id ? next : s)) : [next, ...l]));
    setDraft(null);
    haptic.success();
  };

  const remove = async (s: Supervisee) => {
    if (!(await confirmAction(`Remove ${s.name}?`, 'Their record is removed from this phone.', 'Remove'))) return;
    setList((l) => l.filter((x) => x.id !== s.id));
    setDraft(null);
  };

  const toCalendar = (s: Supervisee) => {
    if (!DATE.test(s.meeting)) return;
    dispatch({
      type: 'saveEvent',
      event: {
        id: `supervision-${s.id}-${s.meeting}`,
        title: `Supervision: ${s.name}`,
        date: s.meeting,
        ...(TIME.test(s.time) ? { time: s.time, remind: 30 } : null),
        kind: 'event',
        note: [s.topic, `Stage: ${STAGES[s.stage]}`].filter(Boolean).join('\n'),
      },
    });
    setAdded(s.id);
    haptic.success();
  };

  return (
    <Screen header={<StackHeader title="Supervision" subtitle="B.Sc. · Master’s · Ph.D. students" />}>
      <Reveal>
        <Card variant="hero" accent={ACCENT} style={styles.card}>
          <MetricGrid
            items={[
              { value: `${list.length}`, label: 'Students' },
              { value: `${list.filter((s) => s.level === 'phd' || s.level === 'mphil').length}`, label: 'M.Phil./Ph.D.' },
              { value: `${upcoming}`, label: 'Meetings ahead', tone: upcoming ? 'accent' : undefined },
            ]}
          />
          {!draft ? <Button label="Add a student" icon="personAdd" onPress={() => setDraft({ ...EMPTY })} /> : null}
        </Card>
      </Reveal>

      <Animated.View layout={expandLayout(motion)} style={styles.list}>
        {draft ? (
          <Card style={styles.card}>
            <TextField placeholder="Student's name" value={draft.name} onChangeText={(name) => setDraft((d) => d && { ...d, name })} autoComplete="off" accessibilityLabel="Student's name" />
            <ChipWrap>
              {LEVELS.map((l) => (
                <Chip key={l.value} label={l.label} accent={ACCENT} selected={draft.level === l.value} onPress={() => setDraft((d) => d && { ...d, level: l.value })} />
              ))}
            </ChipWrap>
            <TextField placeholder="Topic" value={draft.topic} onChangeText={(topic) => setDraft((d) => d && { ...d, topic })} multiline accessibilityLabel="Topic" />
            <AppText variant="caption" color={color.textMuted}>
              Stage
            </AppText>
            <ChipWrap>
              {STAGES.map((stage, i) => (
                <Chip key={stage} label={stage} accent={ACCENT} selected={draft.stage === i} onPress={() => setDraft((d) => d && { ...d, stage: i })} />
              ))}
            </ChipWrap>
            <View style={styles.row}>
              <TextField
                placeholder="Next meeting, YYYY-MM-DD"
                value={draft.meeting}
                onChangeText={(meeting) => setDraft((d) => d && { ...d, meeting: meeting.replace(/[^0-9-]/g, '').slice(0, 10) })}
                keyboardType="numbers-and-punctuation"
                style={styles.flex}
                accessibilityLabel="Next meeting date"
              />
              <TextField
                placeholder="HH:MM"
                value={draft.time}
                onChangeText={(time) => setDraft((d) => d && { ...d, time: time.replace(/[^0-9:]/g, '').slice(0, 5) })}
                keyboardType="numbers-and-punctuation"
                style={styles.time}
                accessibilityLabel="Meeting time"
              />
            </View>
            {!dateOk || !timeOk ? (
              <AppText variant="caption" color={color.warning}>
                Write the date like 2026-03-14 and the time like 14:30.
              </AppText>
            ) : null}
            <TextField placeholder="Notes: corrections, agreed next steps" value={draft.notes} onChangeText={(notes) => setDraft((d) => d && { ...d, notes })} multiline inputStyle={styles.input} accessibilityLabel="Notes" />
            <View style={styles.actions}>
              <Button label={draft.id ? 'Save changes' : 'Add'} icon="check" compact disabled={!draft.name.trim() || !dateOk || !timeOk} onPress={save} />
              <Button label="Cancel" variant="ghost" compact onPress={() => setDraft(null)} />
              {draft.id ? <Button label="Remove" icon="trash" variant="danger" compact onPress={() => void remove(draft)} /> : null}
            </View>
          </Card>
        ) : null}

        {list.length ? (
          <ChipBar
            items={[{ value: 'all' as const, label: 'All', count: list.length }, ...LEVELS.map((l) => ({ value: l.value, label: l.label, count: list.filter((s) => s.level === l.value).length }))]}
            value={filter}
            onChange={setFilter}
            accent={ACCENT}
            inset={0}
            accessibilityLabel="Level"
          />
        ) : null}

        {loaded && !list.length && !draft ? <EmptyState icon="people" title="No students yet" body="Add the students you supervise to track their progress and meetings." /> : null}

        {shown.length ? (
          <Reveal index={1}>
            <SectionHeader title="Your students" />
          </Reveal>
        ) : null}
        {shown.map((s) => {
          const level = LEVELS.find((l) => l.value === s.level)?.label ?? '';
          const progress = (s.stage + 1) / STAGES.length;
          return (
            <PressableScale key={s.id} onPress={() => setDraft({ ...s })} accessibilityRole="button" accessibilityLabel={`${s.name}, ${level}, ${STAGES[s.stage]}. Edit`} style={styles.item}>
              <View style={styles.row}>
                <AppText variant="bodyStrong" style={styles.flex} numberOfLines={1}>
                  {s.name}
                </AppText>
                <StatusPill label={STAGES[s.stage]} accent={ACCENT} tone={s.stage === STAGES.length - 1 ? 'success' : undefined} />
              </View>
              <AppText variant="caption" color={color.textMuted} numberOfLines={2}>
                {[level, s.topic].filter(Boolean).join(' · ')}
              </AppText>
              <View style={styles.track}>
                <View style={[styles.fill, { width: `${Math.round(progress * 100)}%`, backgroundColor: hue.fg }]} />
              </View>
              {s.meeting ? (
                <View style={styles.row}>
                  <AppText variant="small" color={s.meeting < now ? color.textMuted : color.text} style={styles.flex} tabular>
                    {s.meeting < now ? 'Last meeting' : 'Next meeting'}: {s.meeting}
                    {s.time ? ` at ${s.time}` : ''}
                  </AppText>
                  {s.meeting >= now ? (
                    <Button
                      label={added === s.id ? 'In your calendar' : 'Add to calendar'}
                      icon={added === s.id ? 'check' : 'calendar'}
                      variant="ghost"
                      compact
                      disabled={added === s.id}
                      onPress={() => toCalendar(s)}
                    />
                  ) : null}
                </View>
              ) : null}
            </PressableScale>
          );
        })}
      </Animated.View>
    </Screen>
  );
}

const useStyles = createStyles((_c, _scheme, { color }) => ({
  flex: { flex: 1 },
  card: { gap: space.md },
  list: { gap: space.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  input: { minHeight: 90, textAlignVertical: 'top' },
  time: { width: 96 },
  item: { gap: space.sm, padding: space.md, borderRadius: radius.button, backgroundColor: color.surface, borderWidth: 1, borderColor: color.border },
  track: { height: 4, borderRadius: radius.pill, backgroundColor: alpha(color.text, 0.08), overflow: 'hidden' },
  fill: { height: 4, borderRadius: radius.pill },
}));
