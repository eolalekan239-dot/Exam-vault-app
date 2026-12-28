/**
 * Drawing on the shared campus map (School Vault admins): the panel while the points go in, and
 * the form to describe the drawing and add it. A drawn path joins the mapped paths like a walked
 * one; a wall, fence, water, building or private area is something directions go around.
 */
import { ScrollView, View } from 'react-native';

import { barrierColor } from '@/components/campus/barrier-color';
import { PATH_WORDS } from '@/components/campus/recorder';
import { Icon, type IconName } from '@/components/icon';
import { AppText } from '@/components/text';
import { TextField } from '@/components/ui';
import { createStyles, useTokens } from '@/theme';
import { alpha, moduleAccent, radius, space } from '@/theme/tokens';
import { Button, IconButton } from '@/ui/button';
import { Chip } from '@/ui/chip';
import { DRAW_MAX_POINTS, areaText, drawingIsArea, type DrawCheck, type Drawing } from '@/utils/campus-draw';
import { BARRIER_KINDS, PATH_TYPES, type BarrierKind } from '@/utils/campus-route';
import { formatDistance } from '@/utils/geo';

export const BARRIER_WORDS: Record<BarrierKind, { label: string; icon: IconName }> = {
  wall: { label: 'Wall', icon: 'wall' },
  fence: { label: 'Fence', icon: 'fence' },
  water: { label: 'Water', icon: 'water' },
  building: { label: 'Building', icon: 'building' },
  private: { label: 'Private area', icon: 'lock' },
};

/** What it is, in a few words: "wall", "pond or lake", "private area". */
export function barrierName(kind: BarrierKind, area: boolean) {
  if (kind === 'water') return area ? 'pond or lake' : 'stream or river';
  return kind === 'private' ? 'private area' : kind;
}

/** What a wall, fence, water, building or private area changes for directions. */
export function barrierEffect(kind: BarrierKind) {
  switch (kind) {
    case 'wall':
    case 'fence':
      return `Directions won’t cut through the ${kind} to reach a path, and paths admins draw can’t cross it: leave a gap where there’s a gate.`;
    case 'water':
      return 'Directions won’t wade across it to reach a path, and paths admins draw can cross it only as a Bridge.';
    default:
      return `Directions won’t cut across the ${barrierName(kind, true)} to reach the nearest path.`;
  }
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export function drawingTitle(drawing: Drawing) {
  if (drawing.for === 'path') return 'Draw a path';
  const name = barrierName(drawing.kind, drawingIsArea(drawing));
  return `Draw ${/^[aeiou]/.test(name) ? 'an' : 'a'} ${name}`;
}

const least = (drawing: Drawing) => (drawingIsArea(drawing) ? 3 : 2);

/** "4 corners · 320 m²", "3 points · 120 m". */
function countText(drawing: Drawing, check: DrawCheck) {
  const n = drawing.points.length;
  const area = drawingIsArea(drawing);
  const what = area ? (n === 1 ? 'corner' : 'corners') : n === 1 ? 'point' : 'points';
  const size = area ? (check.squareMeters ? areaText(check.squareMeters) : null) : n > 1 ? formatDistance(check.meters) : null;
  return [`${n} ${what}`, size].filter(Boolean).join(' · ');
}

function instructions(drawing: Drawing) {
  if (drawing.for === 'path') {
    return drawing.points.length
      ? 'Move the map so the cross is on the path’s next bend, then tap Add point (or tap the map there). Add a point at least every 150 m.'
      : 'Put the cross where the path starts, on a mapped path if it joins one, then tap Add point. Tapping the map adds a point there too.';
  }
  if (drawingIsArea(drawing)) return 'Tap Add corner at each corner, in order around the edge. The outline closes back to the first corner by itself.';
  return drawing.kind === 'water'
    ? 'Add points along the stream, at each bend. Stop where there’s a bridge and draw the bridge as a path.'
    : 'Put the cross on one end and tap Add point, then add a point at each bend. Stop where there’s a gate and start again after it.';
}

type Tone = 'warning' | 'info' | 'success';

/** The live check under the buttons: why it can't go in yet, a note, or how it joins. */
function liveHint(drawing: Drawing, check: DrawCheck): { text: string; tone: Tone } | null {
  if (drawing.points.length < least(drawing)) return null;
  if (check.problem) return { text: check.problem, tone: 'warning' };
  if (check.note) return { text: check.note, tone: 'info' };
  if (drawing.for === 'path' && check.joins) {
    const { start, end, crossings } = check.joins;
    if (!start && !end && !crossings) return { text: 'The campus’s first path: the next ones join it.', tone: 'info' };
    const ends = start && end ? 'Both ends join mapped paths' : start ? 'The start joins a mapped path' : end ? 'The end joins a mapped path' : null;
    const crossed = crossings ? `crosses ${crossings} mapped ${crossings === 1 ? 'path' : 'paths'}` : null;
    return { text: `${[ends, crossed].filter(Boolean).join(' and ').replace(/^c/, 'C')}.`, tone: 'success' };
  }
  return null;
}

export function DrawPanel({
  drawing,
  check,
  onChange,
  onAdd,
  onUndo,
  onClear,
  onDone,
  onCancel,
}: {
  drawing: Drawing;
  check: DrawCheck;
  onChange: (drawing: Drawing) => void;
  /** Adds the point under the cross. */
  onAdd: () => void;
  onUndo: () => void;
  onClear: () => void;
  onDone: () => void;
  onCancel: () => void;
}) {
  const { color, mapColor } = useTokens();
  const styles = useStyles();
  const n = drawing.points.length;
  const area = drawingIsArea(drawing);
  const tint = drawing.for === 'path' ? mapColor.drawing : barrierColor(drawing.kind, mapColor);
  const hint = liveHint(drawing, check);
  return (
    <View style={styles.panel}>
      <View style={styles.row}>
        <View style={[styles.headIcon, { backgroundColor: alpha(tint, 0.16) }]}>
          <Icon name={drawing.for === 'path' ? 'draw' : BARRIER_WORDS[drawing.kind].icon} size={20} color={tint} />
        </View>
        <View style={styles.flex}>
          <AppText variant="headline" accessibilityRole="header">
            {drawingTitle(drawing)}
          </AppText>
          <AppText variant="caption" color={color.textMuted} tabular>
            {countText(drawing, check)}
          </AppText>
        </View>
      </View>
      {drawing.for === 'barrier' ? (
        <>
          <View style={styles.wrap}>
            {BARRIER_KINDS.map((kind) => (
              <Chip
                accent={moduleAccent.map}
                key={kind}
                label={BARRIER_WORDS[kind].label}
                icon={BARRIER_WORDS[kind].icon}
                selected={drawing.kind === kind}
                onPress={() => onChange({ ...drawing, kind })}
              />
            ))}
          </View>
          {drawing.kind === 'water' ? (
            <View style={styles.wrap}>
              <Chip accent={moduleAccent.map} label="Stream or river" icon="water" selected={!drawing.area} onPress={() => onChange({ ...drawing, area: false })} />
              <Chip accent={moduleAccent.map} label="Pond or lake" icon="area" selected={drawing.area} onPress={() => onChange({ ...drawing, area: true })} />
            </View>
          ) : null}
        </>
      ) : null}
      <AppText variant="caption" color={color.textMuted}>
        {instructions(drawing)}
      </AppText>
      <View style={styles.row}>
        <IconButton icon="undo" label={area ? 'Undo the last corner' : 'Undo the last point'} disabled={!n} onPress={onUndo} />
        <IconButton icon="eraser" label="Clear the drawing" disabled={!n} onPress={onClear} />
        <Button label={area ? 'Add corner' : 'Add point'} icon="plus" disabled={n >= DRAW_MAX_POINTS} onPress={onAdd} style={styles.flex} />
      </View>
      {hint ? <Hint text={hint.text} tone={hint.tone} /> : null}
      <View style={styles.row}>
        <Button label="Cancel" variant="secondary" compact onPress={onCancel} style={styles.flex} />
        <Button label="Done" icon="check" compact disabled={n < least(drawing)} onPress={onDone} style={styles.flex} />
      </View>
    </View>
  );
}

/** Describing a drawing and adding it: a path's kind and who can use it, or a note on a wall or area. */
export function DrawForm({
  drawing,
  check,
  busy,
  error,
  onChange,
  onSubmit,
  onBack,
}: {
  drawing: Drawing;
  check: DrawCheck;
  busy: boolean;
  error: string | null;
  onChange: (drawing: Drawing) => void;
  onSubmit: () => void;
  /** Back to the map to change the points. */
  onBack: () => void;
}) {
  const { color } = useTokens();
  const styles = useStyles();
  const area = drawingIsArea(drawing);
  const joins = drawing.for === 'path' ? check.joins : null;
  const joinLine = (joined: boolean, which: 'Start' | 'End') => (
    <AppText variant="caption" color={joined ? color.success : color.textMuted}>
      {joined ? `${which}: joins a mapped path` : `${which}: a new junction for the next path to join`}
    </AppText>
  );
  return (
    <>
      <ScrollView style={styles.form} contentContainerStyle={styles.formContent} keyboardShouldPersistTaps="handled">
        <View style={styles.stats}>
          <Stat value={area ? areaText(check.squareMeters ?? 0) : formatDistance(check.meters)} label={area ? 'area' : 'long'} />
          <Stat value={String(drawing.points.length)} label={area ? 'corners' : 'points'} />
        </View>
        {drawing.for === 'path' ? (
          <>
            <AppText variant="caption">What kind of path is it?</AppText>
            <View style={styles.wrap}>
              {PATH_TYPES.map((type) => (
                <Chip
                  accent={moduleAccent.map}
                  key={type}
                  label={PATH_WORDS[type].label}
                  icon={PATH_WORDS[type].icon}
                  selected={drawing.type === type}
                  onPress={() => onChange({ ...drawing, type })}
                />
              ))}
            </View>
            <AppText variant="caption">Who can use it?</AppText>
            <View style={styles.wrap}>
              <Chip accent={moduleAccent.map} label="Open to everyone" icon="people" selected={!drawing.restricted} onPress={() => onChange({ ...drawing, restricted: false })} />
              <Chip accent={moduleAccent.map} label="Restricted" icon="lock" selected={drawing.restricted} onPress={() => onChange({ ...drawing, restricted: true })} />
            </View>
            {drawing.restricted ? (
              <TextField
                placeholder="How: staff only, locked after 6 pm, needs an ID card…"
                value={drawing.note}
                onChangeText={(note) => onChange({ ...drawing, note })}
                maxLength={120}
                accessibilityLabel="How the path is restricted"
              />
            ) : null}
            <AppText variant="caption" color={color.textMuted}>
              {drawing.restricted ? 'Restricted paths show on the map, but directions never send anyone along them.' : 'Directions can use it as soon as it’s added.'}
            </AppText>
            {joins && !check.problem ? (
              <View style={styles.joins}>
                {joinLine(joins.start, 'Start')}
                {joinLine(joins.end, 'End')}
                {joins.crossings ? (
                  <AppText variant="caption" color={color.success}>
                    {`Crosses ${joins.crossings} mapped ${joins.crossings === 1 ? 'path' : 'paths'}: it joins ${joins.crossings === 1 ? 'it' : 'them'} there`}
                  </AppText>
                ) : null}
              </View>
            ) : null}
          </>
        ) : (
          <>
            <View style={styles.row}>
              <Icon name={BARRIER_WORDS[drawing.kind].icon} size={18} color={color.text} />
              <AppText variant="label" style={styles.flex}>
                {capital(barrierName(drawing.kind, area))}
              </AppText>
            </View>
            <AppText variant="caption" color={color.textMuted}>
              {barrierEffect(drawing.kind)}
            </AppText>
            <TextField
              placeholder="A note for other admins (optional): gate at the north end…"
              value={drawing.note}
              onChangeText={(note) => onChange({ ...drawing, note })}
              maxLength={120}
              accessibilityLabel="A note about it, for other admins (optional)"
            />
          </>
        )}
        {check.problem ? <Hint text={check.problem} tone="warning" /> : check.note ? <Hint text={check.note} tone="info" /> : null}
        <AppText variant="caption" color={color.textFaint}>
          {drawing.for === 'path'
            ? 'Everyone at your school sees it, marked as drawn by an admin. Classmates rate it like any path.'
            : 'Students don’t see it on the map: their directions just go around it. Admins can remove it here.'}
        </AppText>
        {error ? (
          <AppText variant="caption" color={color.danger}>
            {error}
          </AppText>
        ) : null}
      </ScrollView>
      <View style={styles.row}>
        <Button label="Keep drawing" variant="secondary" onPress={onBack} style={styles.flex} />
        <Button
          label={drawing.for === 'path' ? 'Add path to the map' : 'Add to the map'}
          icon="check"
          loading={busy}
          disabled={!!check.problem}
          onPress={onSubmit}
          style={styles.grow}
        />
      </View>
    </>
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  const { color } = useTokens();
  const styles = useStyles();
  return (
    <View style={styles.stat}>
      <AppText variant="title" tabular>
        {value}
      </AppText>
      <AppText variant="caption" color={color.textMuted}>
        {label}
      </AppText>
    </View>
  );
}

function Hint({ text, tone }: { text: string; tone: Tone }) {
  const { color } = useTokens();
  const styles = useStyles();
  const hue = tone === 'warning' ? color.warning : tone === 'success' ? color.success : color.info;
  return (
    <View style={[styles.hint, { backgroundColor: alpha(hue, 0.12) }]} accessibilityLiveRegion="polite">
      <Icon name={tone === 'success' ? 'checkCircle' : 'info'} size={16} color={hue} />
      <AppText variant="caption" color={color.text} style={styles.flex}>
        {text}
      </AppText>
    </View>
  );
}

const useStyles = createStyles((_c, _scheme, { color }) => ({
  flex: { flex: 1 },
  grow: { flex: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  panel: { gap: space.md },
  headIcon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  stats: { flexDirection: 'row', gap: space.sm },
  stat: { flex: 1, gap: space.xxs, padding: space.md, borderRadius: radius.input, backgroundColor: color.fill },
  hint: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md, borderRadius: radius.input },
  joins: { gap: space.xxs, padding: space.md, borderRadius: radius.input, backgroundColor: color.fill },
  form: { flexGrow: 0 },
  formContent: { gap: space.md, paddingBottom: space.sm },
}));
