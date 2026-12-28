/**
 * Recording a path for the shared campus map: the live panel while the student walks, and the
 * form to describe the path and send it once they stop. Where the GPS lost the student, the walk
 * goes in as separate paths and the stretch it missed is left for them to walk again.
 */
import { ScrollView, View } from 'react-native';

import { Icon } from '@/components/icon';
import { AppText } from '@/components/text';
import { TextField } from '@/components/ui';
import { RECORDER_PROBLEMS, type PathRecorder } from '@/hooks/use-path-recorder';
import { createStyles, useTokens } from '@/theme';
import { alpha, moduleAccent, radius, space } from '@/theme/tokens';
import { Button } from '@/ui/button';
import { Chip } from '@/ui/chip';
import { PATH_TYPES, type PathType } from '@/utils/campus-route';
import { formatDistance } from '@/utils/geo';
import {
  MAX_WALK_ACCURACY,
  SNAP_DISTANCE,
  WALK_PROBLEMS,
  walkMeters,
  type EndJoin,
  type LeftPart,
  type RecordedWalk,
  type WalkCheck,
  type WalkProblem,
} from '@/utils/path-recorder';

const clock = (seconds: number) => {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
};

export const PATH_WORDS: Record<PathType, { label: string; icon: 'footpath' | 'road' | 'stairs' | 'bridge' | 'walk' }> = {
  walkway: { label: 'Walkway', icon: 'walk' },
  footpath: { label: 'Footpath', icon: 'footpath' },
  road: { label: 'Road', icon: 'road' },
  stairs: { label: 'Stairs', icon: 'stairs' },
  bridge: { label: 'Bridge', icon: 'bridge' },
};

/** The live panel while a path is recorded: distance, time and GPS, with Pause, Resume and Finish. */
export function RecorderPanel({ recorder, target, onFinish, onCancel }: { recorder: PathRecorder; target?: string; onFinish: () => void; onCancel: () => void }) {
  const { accents, color } = useTokens();
  const MAP = accents[moduleAccent.map];
  const styles = useStyles();
  const { state, accuracy, problem, away } = recorder;
  const rough = accuracy === null || accuracy > MAX_WALK_ACCURACY;
  if (state === 'idle' || state === 'starting') {
    return (
      <View style={styles.panel}>
        <AppText variant="headline">{target ? `Record the path to ${target}` : 'Record a path'}</AppText>
        <AppText variant="caption" color={color.textMuted}>
          Stand where the path starts, out in the open. Tap Start, walk the path at your normal pace with School Vault open (the screen stays on), and tap Finish
          where it ends. Paths that start or end within {SNAP_DISTANCE} m of a mapped path join it.
        </AppText>
        {problem ? <Problem text={RECORDER_PROBLEMS[problem]} /> : null}
        <View style={styles.row}>
          <Button label="Cancel" variant="secondary" onPress={onCancel} style={styles.flex} />
          <Button label={state === 'starting' ? 'Getting GPS…' : 'Start'} icon="record" loading={state === 'starting'} onPress={() => void recorder.start()} style={styles.flex} />
        </View>
      </View>
    );
  }
  const paused = state === 'paused';
  return (
    <View style={styles.panel}>
      <View style={styles.row}>
        <View style={[styles.dot, { backgroundColor: paused ? color.textMuted : color.danger }]} />
        <AppText variant="label" style={styles.flex}>
          {paused ? 'Paused' : 'Recording'}
          {target ? ` · to ${target}` : ''}
        </AppText>
        <AppText variant="caption" color={rough ? color.warning : color.success} tabular>
          {accuracy === null ? 'Waiting for GPS' : `GPS ±${Math.round(accuracy)} m`}
        </AppText>
      </View>
      <View style={styles.stats}>
        <Stat value={formatDistance(recorder.meters)} label="walked" />
        <Stat value={clock(recorder.seconds)} label="time" />
        <Stat value={String(recorder.kept)} label="GPS points" />
      </View>
      {recorder.rough + recorder.jumps > 0 ? (
        <AppText variant="caption" color={color.textFaint}>
          Left out: {recorder.rough} rough {recorder.rough === 1 ? 'fix' : 'fixes'}
          {recorder.jumps ? `, ${recorder.jumps} GPS ${recorder.jumps === 1 ? 'jump' : 'jumps'}` : ''}.
        </AppText>
      ) : null}
      {rough && !paused && accuracy !== null ? <Problem text="The GPS is rough here. Keep to open ground; rough points are left out." tone="info" /> : null}
      {recorder.gaps.length ? <Problem text={gapText(recorder.gaps.length)} /> : null}
      {away !== null ? (
        <Problem text={`You’re ${away} m from where you paused. Walk back there to carry on, or finish the path where you paused.`} />
      ) : null}
      {problem ? <Problem text={RECORDER_PROBLEMS[problem]} /> : null}
      <View style={styles.row}>
        {paused ? (
          <Button label="Resume" icon="play" variant="secondary" onPress={() => void recorder.resume()} style={styles.flex} />
        ) : (
          <Button label="Pause" icon="pause" variant="secondary" onPress={recorder.pause} style={styles.flex} />
        )}
        <Button label="Finish" icon="check" onPress={onFinish} style={styles.flex} />
      </View>
      <Button label="Discard this walk" variant="ghost" compact onPress={onCancel} />
      <View style={[styles.hint, { backgroundColor: alpha(MAP.solid, 0.1) }]}>
        <Icon name="info" size={14} color={MAP.fg} />
        <AppText variant="caption" color={color.textMuted} style={styles.flex}>
          Keep School Vault open while you walk: Expo Go can’t record in the background.
        </AppText>
      </View>
    </View>
  );
}

/** Said while recording, once the GPS has lost the student: what happens to that stretch. */
const gapText = (gaps: number) =>
  `The GPS lost you ${gaps === 1 ? 'once' : `${gaps} times`} (dotted on the map). That stretch won’t be saved: keep walking, and walk it again later so the parts join.`;

/** Why a part of the walk was left out, in a few words. */
const LEFT_WORDS: Record<WalkProblem, string> = {
  too_short: 'too short',
  too_long: 'over 5 km',
  not_walked: 'didn’t look walked',
  gps_rough: 'GPS too rough',
  gps_gap: 'GPS gap',
  too_many: 'too many points',
};

/** The parts left out of a walk that are worth a word (a lone GPS point isn't). */
function leftText(left: LeftPart[]) {
  const worth = left.filter((l) => l.walk.meters >= 1);
  if (!worth.length) return null;
  return `Left out: ${worth.map((l) => `a ${formatDistance(l.walk.meters)} part (${LEFT_WORDS[l.problem]})`).join(', ')}.`;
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

function Problem({ text, tone = 'warning' }: { text: string; tone?: 'warning' | 'info' }) {
  const { color } = useTokens();
  const styles = useStyles();
  const hue = tone === 'warning' ? color.warning : color.info;
  return (
    <View style={[styles.problem, { backgroundColor: alpha(hue, 0.12) }]}>
      <Icon name={tone === 'warning' ? 'info' : 'location'} size={16} color={hue} />
      <AppText variant="caption" color={color.text} style={styles.flex}>
        {text}
      </AppText>
    </View>
  );
}

export type PathDraft = { type: PathType; restricted: boolean; note: string };

/**
 * Describing a recorded walk and sending it: what kind of path, whether it's open to everyone, and
 * where it joins the map. A walk the GPS lost part of the way goes in as one path per part.
 */
export function PathForm({
  walk,
  check,
  joins,
  draft,
  busy,
  error,
  onChange,
  onSubmit,
  onRetry,
  onDiscard,
}: {
  walk: RecordedWalk;
  check: WalkCheck;
  /** Where each part that can be sent joins the mapped paths, in order. */
  joins: { start: EndJoin; end: EndJoin }[];
  draft: PathDraft;
  busy: boolean;
  error: string | null;
  onChange: (draft: PathDraft) => void;
  onSubmit: () => void;
  onRetry: () => void;
  onDiscard: () => void;
}) {
  const { color } = useTokens();
  const styles = useStyles();
  const set = (patch: Partial<PathDraft>) => onChange({ ...draft, ...patch });
  const { problem, send } = check;
  const several = send.length > 1;
  const joinText = (end: EndJoin, which: 'Start' | 'End') =>
    end.joins
      ? `${which}: joins a mapped path (${Math.max(1, Math.round(end.meters))} m away)`
      : `${which}: a new junction${Number.isFinite(end.meters) ? ` (nearest mapped path ${formatDistance(end.meters)} away)` : ''}`;
  const partText = (join: { start: EndJoin; end: EndJoin }, i: number) => {
    const ends = Number(join.start.joins) + Number(join.end.joins);
    const how = ends === 2 ? 'both ends join mapped paths' : ends === 1 ? 'one end joins a mapped path' : 'doesn’t touch the mapped paths yet';
    return `Part ${i + 1} · ${formatDistance(send[i]?.meters ?? 0)}: ${how}`;
  };
  const gaps = walk.gaps.length;
  const left = leftText(check.left);
  return (
    <>
      <ScrollView style={styles.form} contentContainerStyle={styles.formContent} keyboardShouldPersistTaps="handled">
        <View style={styles.stats}>
          <Stat value={formatDistance(walkMeters(walk))} label="long" />
          <Stat value={clock(walk.seconds)} label="walked" />
          <Stat value={walk.accuracy === null ? '–' : `±${Math.round(walk.accuracy)} m`} label="GPS" />
        </View>
        {gaps && !problem ? (
          <Problem
            text={
              several
                ? `The GPS lost you ${gaps === 1 ? 'once' : `${gaps} times`} (dotted on the map), so this walk goes in as ${send.length} separate paths. The dotted stretch isn’t saved: walk it again later to join them.`
                : 'The GPS lost you part of the way (dotted on the map). Only the part it followed goes in: walk the dotted stretch again later.'
            }
          />
        ) : null}
        {problem ? (
          <>
            <Problem text={WALK_PROBLEMS[problem]} />
            <View style={styles.row}>
              <Button label="Discard" variant="secondary" onPress={onDiscard} style={styles.flex} />
              <Button label="Record again" icon="record" onPress={onRetry} style={styles.flex} />
            </View>
          </>
        ) : (
          <>
            <AppText variant="caption">What kind of path is it?</AppText>
            <View style={styles.wrap}>
              {PATH_TYPES.map((type) => (
                <Chip accent={moduleAccent.map} key={type} label={PATH_WORDS[type].label} icon={PATH_WORDS[type].icon} selected={draft.type === type} onPress={() => set({ type })} />
              ))}
            </View>
            <AppText variant="caption">Who can use it?</AppText>
            <View style={styles.wrap}>
              <Chip accent={moduleAccent.map} label="Open to everyone" icon="people" selected={!draft.restricted} onPress={() => set({ restricted: false })} />
              <Chip accent={moduleAccent.map} label="Restricted" icon="lock" selected={draft.restricted} onPress={() => set({ restricted: true })} />
            </View>
            {draft.restricted ? (
              <TextField
                placeholder="How: staff only, locked after 6 pm, needs an ID card…"
                value={draft.note}
                onChangeText={(note) => set({ note })}
                maxLength={120}
                accessibilityLabel="How the path is restricted"
              />
            ) : null}
            <AppText variant="caption" color={color.textMuted}>
              {draft.restricted ? 'Restricted paths show on the map, but directions never send anyone along them.' : 'Directions can use it as soon as it joins the mapped paths.'}
            </AppText>
            <View style={styles.joins}>
              {several ? (
                joins.map((join, i) => (
                  <AppText key={i} variant="caption" color={join.start.joins || join.end.joins ? color.success : color.textMuted}>
                    {partText(join, i)}
                  </AppText>
                ))
              ) : joins[0] ? (
                <>
                  <AppText variant="caption" color={joins[0].start.joins ? color.success : color.textMuted}>
                    {joinText(joins[0].start, 'Start')}
                  </AppText>
                  <AppText variant="caption" color={joins[0].end.joins ? color.success : color.textMuted}>
                    {joinText(joins[0].end, 'End')}
                  </AppText>
                </>
              ) : null}
            </View>
            {left ? (
              <AppText variant="caption" color={color.textMuted}>
                {left}
              </AppText>
            ) : null}
            <AppText variant="caption" color={color.textFaint}>
              Everyone at your school sees it. Classmates rate it to verify it, and an admin checks paths rated wrong.
            </AppText>
          </>
        )}
        {error ? (
          <AppText variant="caption" color={color.danger}>
            {error}
          </AppText>
        ) : null}
      </ScrollView>
      {problem ? null : (
        <View style={styles.row}>
          <Button label="Discard" variant="secondary" onPress={onDiscard} style={styles.flex} />
          <Button label={several ? `Add ${send.length} paths to the map` : 'Add path to the map'} icon="check" loading={busy} onPress={onSubmit} style={styles.grow} />
        </View>
      )}
    </>
  );
}

const useStyles = createStyles((_c, _scheme, { color }) => ({
  flex: { flex: 1 },
  grow: { flex: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  panel: { gap: space.md },
  dot: { width: 10, height: 10, borderRadius: 5 },
  stats: { flexDirection: 'row', gap: space.sm },
  stat: { flex: 1, gap: space.xxs, padding: space.md, borderRadius: radius.input, backgroundColor: color.fill },
  problem: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md, borderRadius: radius.input },
  hint: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.sm, borderRadius: radius.input },
  joins: { gap: space.xxs, padding: space.md, borderRadius: radius.input, backgroundColor: color.fill },
  form: { flexGrow: 0 },
  formContent: { gap: space.md, paddingBottom: space.sm },
}));
