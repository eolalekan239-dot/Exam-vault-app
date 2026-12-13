import { useEffect, useState } from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';

import { Icon } from '@/components/icon';
import { expandLayout, Reveal } from '@/components/motion';
import { Screen, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { SectionHeader, TextField } from '@/components/ui';
import {
  AUTHORSHIP_RULES,
  checkPromotion,
  pointsOf,
  PROMOTION_RANKS,
  PROMOTION_START,
  PUB_KINDS,
  readPromotion,
  type PromotionRecord,
  type Publication,
  type PubKind,
  type RankTarget,
} from '@/data/promotion';
import { itemId, savedStore, useSaved } from '@/services/workspaceStore';
import { useStore } from '@/store/app-store';
import { createStyles, useMotion, useTokens } from '@/theme';
import { alpha, moduleAccent, radius, space } from '@/theme/tokens';
import { StatusPill } from '@/ui/badges';
import { Button, IconButton } from '@/ui/button';
import { Card } from '@/ui/card';
import { Chip, ChipWrap } from '@/ui/chip';
import { PressableScale } from '@/ui/pressable-scale';
import { haptic } from '@/utils/haptics';

const ACCENT = moduleAccent.faculty;

const store = savedStore<PromotionRecord>('promotion', PROMOTION_START, readPromotion);

/** A number from a field, or the fallback when it isn't one. */
const num = (text: string, fallback = 0) => {
  const n = Number.parseFloat(text.replace(',', '.'));
  return Number.isFinite(n) && n >= 0 ? n : fallback;
};
const show = (n: number) => `${Math.round(n * 100) / 100}`;

type PubDraft = Omit<Publication, 'year' | 'authors'> & { year: string; authors: string };

const NEW_PUB: PubDraft = { id: '', title: '', kind: 'journal', year: '', authors: '1', lead: true, international: false, sinceLast: true };

/** A number field with its label beside it, for settings rows. */
function NumberRow({ label, value, onChange, suffix }: { label: string; value: number; onChange: (n: number) => void; suffix?: string }) {
  const { color } = useTokens();
  const styles = useStyles();
  const [text, setText] = useState(show(value));
  return (
    <View style={styles.setting}>
      <AppText variant="body" style={styles.flex}>
        {label}
      </AppText>
      <TextField
        value={text}
        onChangeText={(t) => {
          setText(t);
          onChange(num(t, 0));
        }}
        keyboardType="decimal-pad"
        style={styles.number}
        accessibilityLabel={label}
      />
      {suffix ? (
        <AppText variant="small" color={color.textMuted} style={styles.suffix}>
          {suffix}
        </AppText>
      ) : null}
    </View>
  );
}

/**
 * Academic Promotion & APER Points Calculator: publications scored with the co-authorship split
 * and journal weighting the lecturer's university uses, checked against the next rank's targets
 * (points, points since the last promotion, international and lead-author shares, years in rank,
 * a Ph.D., and the APER average). Every target and weight is editable, because each university
 * sets its own.
 */
export default function PromotionScreen() {
  const { accents, color } = useTokens();
  const styles = useStyles();
  const motion = useMotion();
  const [record, setRecord, loaded] = useSaved(store);
  const { data } = useStore();
  const [draft, setDraft] = useState<PubDraft | null>(null);
  const [open, setOpen] = useState<'rules' | 'targets' | null>(null);
  const [aperYear, setAperYear] = useState('');
  const [aperScore, setAperScore] = useState('');
  const check = checkPromotion(record);
  const target = check.target;
  const goal: RankTarget | undefined = target ? record.targets[target] : undefined;
  const hue = accents[ACCENT];

  const patch = (next: Partial<PromotionRecord>) => setRecord((r) => ({ ...r, ...next }));

  // Nothing saved yet: start from the rank on the lecturer's profile, not Lecturer II.
  const profileRank = data.profile.workspace === 'lecturer' ? data.profile.level : undefined;
  useEffect(() => {
    if (loaded && record === PROMOTION_START && profileRank && PROMOTION_RANKS.includes(profileRank) && profileRank !== record.rank) {
      setRecord((r) => ({ ...r, rank: profileRank }));
    }
  }, [loaded, record, profileRank, setRecord]);
  const setGoal = (next: Partial<RankTarget>) =>
    target && goal && setRecord((r) => ({ ...r, targets: { ...r.targets, [target]: { ...r.targets[target], ...next } } }));

  const savePub = () => {
    if (!draft || !draft.title.trim()) return;
    const pub: Publication = {
      id: draft.id || itemId(),
      title: draft.title.trim(),
      kind: draft.kind,
      year: draft.year ? Math.round(num(draft.year)) || undefined : undefined,
      authors: Math.max(1, Math.round(num(draft.authors, 1))),
      lead: draft.lead,
      international: draft.international,
      sinceLast: draft.sinceLast,
    };
    setRecord((r) => ({ ...r, publications: draft.id ? r.publications.map((p) => (p.id === draft.id ? pub : p)) : [pub, ...r.publications] }));
    setDraft(null);
    haptic.success();
  };

  const addAper = () => {
    const year = Math.round(num(aperYear));
    const score = num(aperScore, -1);
    if (year < 1990 || year > 2100 || score < 0) return;
    setRecord((r) => ({ ...r, aper: [...r.aper.filter((a) => a.year !== year), { year, score }].sort((a, b) => b.year - a.year) }));
    setAperYear('');
    setAperScore('');
  };

  return (
    <Screen header={<StackHeader title="Promotion points" subtitle="Assistant Lecturer to Professor · APER" />}>
      <Reveal>
        <Card variant="hero" accent={ACCENT} style={styles.card}>
          <AppText variant="caption" color={color.textMuted}>
            Your rank now
          </AppText>
          <ChipWrap>
            {PROMOTION_RANKS.map((rank) => (
              <Chip key={rank} label={rank} accent={ACCENT} selected={record.rank === rank} onPress={() => patch({ rank })} />
            ))}
          </ChipWrap>
          <View style={styles.row}>
            <NumberRow label="Years in this rank" value={record.yearsInRank} onChange={(yearsInRank) => patch({ yearsInRank })} />
          </View>
          <ChipWrap>
            <Chip label="I have a Ph.D." icon={record.phd ? 'check' : undefined} accent={ACCENT} selected={record.phd} onPress={() => patch({ phd: !record.phd })} />
          </ChipWrap>

          {target ? (
            <>
              <View style={styles.row}>
                <AppText variant="headline" style={styles.flex}>
                  Towards {target}
                </AppText>
                <StatusPill label={check.ready ? 'Targets met' : 'Not yet'} tone={check.ready ? 'success' : 'warning'} />
              </View>
              {check.rows.map((row) => (
                <View key={row.label} style={styles.target} accessible accessibilityLabel={`${row.label}: ${row.have} of ${row.need}${row.met ? ', met' : ''}`}>
                  <View style={styles.row}>
                    <AppText variant="small" style={styles.flex}>
                      {row.label}
                    </AppText>
                    <AppText variant="small" color={row.met ? color.success : color.textMuted} tabular>
                      {row.have} / {row.need}
                    </AppText>
                    {row.met ? <Icon name="checkCircle" size={16} color={color.success} /> : null}
                  </View>
                  <View style={styles.track}>
                    <View
                      style={[styles.fill, { width: `${Math.round(Math.min(1, Math.max(0, row.progress)) * 100)}%`, backgroundColor: row.met ? color.success : hue.fg }]}
                    />
                  </View>
                </View>
              ))}
            </>
          ) : (
            <AppText variant="body">You&apos;re at the top rank. Keep your record here for appraisals.</AppText>
          )}
        </Card>
      </Reveal>

      <Reveal index={1}>
        <SectionHeader title={`Publications (${record.publications.length})`} />
      </Reveal>
      <Animated.View layout={expandLayout(motion)} style={styles.list}>
        {draft ? (
          <Card style={styles.card}>
            <TextField
              placeholder="Title of the work"
              value={draft.title}
              onChangeText={(title) => setDraft((d) => d && { ...d, title })}
              multiline
              accessibilityLabel="Title"
            />
            <ChipWrap>
              {PUB_KINDS.map((k) => (
                <Chip key={k.value} label={k.label} accent={ACCENT} selected={draft.kind === k.value} onPress={() => setDraft((d) => d && { ...d, kind: k.value as PubKind })} />
              ))}
            </ChipWrap>
            <View style={styles.row}>
              <TextField
                placeholder="Year"
                value={draft.year}
                onChangeText={(year) => setDraft((d) => d && { ...d, year: year.replace(/[^0-9]/g, '').slice(0, 4) })}
                keyboardType="number-pad"
                style={styles.flex}
                accessibilityLabel="Year"
              />
              <TextField
                placeholder="Authors"
                value={draft.authors}
                onChangeText={(authors) => setDraft((d) => d && { ...d, authors: authors.replace(/[^0-9]/g, '').slice(0, 3) })}
                keyboardType="number-pad"
                style={styles.flex}
                accessibilityLabel="Number of authors, you included"
              />
            </View>
            <ChipWrap>
              <Chip label="First or corresponding author" accent={ACCENT} selected={draft.lead} onPress={() => setDraft((d) => d && { ...d, lead: !d.lead })} />
              <Chip label="International journal" accent={ACCENT} selected={draft.international} onPress={() => setDraft((d) => d && { ...d, international: !d.international })} />
              <Chip label="Since my last promotion" accent={ACCENT} selected={draft.sinceLast} onPress={() => setDraft((d) => d && { ...d, sinceLast: !d.sinceLast })} />
            </ChipWrap>
            <View style={styles.actions}>
              <Button label={draft.id ? 'Save changes' : 'Add it'} icon="check" compact disabled={!draft.title.trim()} onPress={savePub} />
              <Button label="Cancel" variant="ghost" compact onPress={() => setDraft(null)} />
              {draft.id ? (
                <Button
                  label="Remove"
                  icon="trash"
                  variant="danger"
                  compact
                  onPress={() => {
                    setRecord((r) => ({ ...r, publications: r.publications.filter((p) => p.id !== draft.id) }));
                    setDraft(null);
                  }}
                />
              ) : null}
            </View>
          </Card>
        ) : (
          <Button label="Add a publication" icon="plus" variant="secondary" onPress={() => setDraft({ ...NEW_PUB })} />
        )}

        {record.publications.map((pub) => {
          const kind = PUB_KINDS.find((k) => k.value === pub.kind)?.label ?? pub.kind;
          const meta = [kind, pub.year, `${pub.authors} author${pub.authors === 1 ? '' : 's'}`, pub.lead ? 'lead' : '', pub.international ? 'international' : '', pub.sinceLast ? 'since last' : '']
            .filter(Boolean)
            .join(' · ');
          return (
            <PressableScale
              key={pub.id}
              onPress={() => setDraft({ ...pub, year: pub.year ? `${pub.year}` : '', authors: `${pub.authors}` })}
              accessibilityRole="button"
              accessibilityLabel={`${pub.title}, ${meta}, ${show(pointsOf(pub, record))} points. Edit`}
              style={styles.pub}>
              <View style={styles.flex}>
                <AppText variant="bodyStrong" numberOfLines={2}>
                  {pub.title}
                </AppText>
                <AppText variant="caption" color={color.textMuted}>
                  {meta}
                </AppText>
              </View>
              <AppText variant="headline" color={hue.fg} tabular>
                {show(pointsOf(pub, record))}
              </AppText>
            </PressableScale>
          );
        })}
      </Animated.View>

      <Reveal index={2}>
        <SectionHeader title="APER scores" />
      </Reveal>
      <Card style={styles.card}>
        {record.aper.map((a) => (
          <View key={a.year} style={styles.row}>
            <AppText variant="body" style={styles.flex} tabular>
              {a.year}
            </AppText>
            <AppText variant="bodyStrong" tabular>
              {show(a.score)}
            </AppText>
            <IconButton icon="trash" label={`Remove ${a.year}`} variant="ghost" onPress={() => setRecord((r) => ({ ...r, aper: r.aper.filter((x) => x.year !== a.year) }))} />
          </View>
        ))}
        <View style={styles.row}>
          <TextField placeholder="Year" value={aperYear} onChangeText={(t) => setAperYear(t.replace(/[^0-9]/g, '').slice(0, 4))} keyboardType="number-pad" style={styles.flex} accessibilityLabel="APER year" />
          <TextField placeholder="Score" value={aperScore} onChangeText={setAperScore} keyboardType="decimal-pad" style={styles.flex} accessibilityLabel="APER score" />
          <Button label="Add" icon="plus" compact variant="secondary" onPress={addAper} />
        </View>
        <NumberRow label="APER pass mark (blank if none)" value={record.aperPass ?? 0} onChange={(n) => patch({ aperPass: n > 0 ? n : undefined })} />
        {check.aperAverage !== null ? (
          <AppText variant="small" color={color.textMuted} tabular>
            Average of the last three years: {check.aperAverage}
          </AppText>
        ) : null}
      </Card>

      <Reveal index={3}>
        <SectionHeader title="Your university's rules" />
      </Reveal>
      <Card style={styles.card}>
        <PressableScale onPress={() => setOpen(open === 'rules' ? null : 'rules')} accessibilityRole="button" accessibilityState={{ expanded: open === 'rules' }} style={styles.row}>
          <AppText variant="bodyStrong" style={styles.flex}>
            How points are counted
          </AppText>
          <Icon name={open === 'rules' ? 'chevronUp' : 'chevronDown'} size={18} color={color.textMuted} />
        </PressableScale>
        {open === 'rules' ? (
          <View style={styles.card}>
            <ChipWrap>
              {AUTHORSHIP_RULES.map((rule) => (
                <Chip key={rule.value} label={rule.label} accent={ACCENT} selected={record.rule === rule.value} onPress={() => patch({ rule: rule.value })} />
              ))}
            </ChipWrap>
            <AppText variant="small" color={color.textMuted}>
              {AUTHORSHIP_RULES.find((r) => r.value === record.rule)?.detail}
            </AppText>
            {record.rule === 'lead' ? <NumberRow label="Lead author's share" value={record.leadShare} onChange={(leadShare) => patch({ leadShare: Math.min(100, leadShare) })} suffix="%" /> : null}
            <NumberRow label="International journal weight" value={record.intlWeight} onChange={(intlWeight) => patch({ intlWeight: Math.max(1, intlWeight) })} suffix="×" />
            {PUB_KINDS.map((k) => (
              <NumberRow
                key={k.value}
                label={k.label}
                value={record.kindPoints[k.value]}
                onChange={(points) => setRecord((r) => ({ ...r, kindPoints: { ...r.kindPoints, [k.value]: points } }))}
                suffix="pts"
              />
            ))}
          </View>
        ) : null}

        {target && goal ? (
          <>
            <PressableScale
              onPress={() => setOpen(open === 'targets' ? null : 'targets')}
              accessibilityRole="button"
              accessibilityState={{ expanded: open === 'targets' }}
              style={styles.row}>
              <AppText variant="bodyStrong" style={styles.flex}>
                Targets for {target}
              </AppText>
              <Icon name={open === 'targets' ? 'chevronUp' : 'chevronDown'} size={18} color={color.textMuted} />
            </PressableScale>
            {open === 'targets' ? (
              <View style={styles.card} key={target}>
                <NumberRow label="Points in total" value={goal.points} onChange={(points) => setGoal({ points })} />
                <NumberRow label="Points since last promotion" value={goal.sinceLast} onChange={(sinceLast) => setGoal({ sinceLast })} />
                <NumberRow label="In international journals" value={goal.international} onChange={(international) => setGoal({ international: Math.min(100, international) })} suffix="%" />
                <NumberRow label="As lead author" value={goal.lead} onChange={(lead) => setGoal({ lead: Math.min(100, lead) })} suffix="%" />
                <NumberRow label="Years in rank" value={goal.years} onChange={(years) => setGoal({ years })} />
                <ChipWrap>
                  <Chip label="A Ph.D. is required" accent={ACCENT} selected={goal.phd} onPress={() => setGoal({ phd: !goal.phd })} />
                </ChipWrap>
              </View>
            ) : null}
          </>
        ) : null}
        <AppText variant="small" color={color.textMuted}>
          Every university publishes its own promotion guidelines, and some count only journals indexed in Scopus or Web of Science. The starting numbers here
          are examples: set them to your university&apos;s.
        </AppText>
      </Card>
    </Screen>
  );
}

const useStyles = createStyles((_c, _scheme, { color }) => ({
  flex: { flex: 1 },
  card: { gap: space.md },
  list: { gap: space.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  target: { gap: space.xs },
  track: { height: 6, borderRadius: radius.pill, backgroundColor: alpha(color.text, 0.08), overflow: 'hidden' },
  fill: { height: 6, borderRadius: radius.pill },
  setting: { flexDirection: 'row', alignItems: 'center', gap: space.sm, flex: 1 },
  number: { width: 96 },
  suffix: { width: 28 },
  pub: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    padding: space.md,
    borderRadius: radius.button,
    backgroundColor: color.surface,
    borderWidth: 1,
    borderColor: color.border,
  },
}));
