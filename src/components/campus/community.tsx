/**
 * Pieces of the campus map students build together: how complete the map is, "Was this
 * right?" ratings, map requests to claim, and the form to report a missing or wrong place or
 * path in the Suggestions & App Reports room.
 */
import { router } from 'expo-router';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';

import { Icon } from '@/components/icon';
import { ProgressBar } from '@/components/motion';
import { AppText } from '@/components/text';
import { TextField } from '@/components/ui';
import type { LiveFix } from '@/hooks/use-live-location';
import { REQUEST_WORDS, STATUS_WORDS, rateMap, toMapError, type MapRequest, type MapRequestKind, type MapStatus } from '@/services/campusMapping';
import { createStyles, useTokens } from '@/theme';
import { alpha, moduleAccent, radius, space } from '@/theme/tokens';
import { StatusPill, type Tone } from '@/ui/badges';
import { Button } from '@/ui/button';
import { Chip } from '@/ui/chip';
import { PressableScale } from '@/ui/pressable-scale';
import { formatCoordinates, formatDistance, type GeoPoint } from '@/utils/geo';
import { haptic } from '@/utils/haptics';

const STATUS_TONE: Record<MapStatus['label'], Tone> = {
  not_started: 'neutral',
  getting_started: 'info',
  partly_mapped: 'warning',
  well_mapped: 'accent',
  complete: 'success',
};

/** How complete the shared map is: a label, a bar, and what's counted. Tappable when `onPress` opens Map your campus. */
export function MapStatusCard({ status, onPress, title = 'Campus map by students' }: { status: MapStatus; onPress?: () => void; title?: string }) {
  const { accents, color } = useTokens();
  const MAP = accents[moduleAccent.map];
  const styles = useStyles();
  const t = status.targets;
  const body = (
    <View style={styles.status}>
      <View style={styles.row}>
        <Icon name="paths" size={18} color={MAP.fg} />
        <AppText variant="label" style={styles.flex} numberOfLines={2}>
          {title}
        </AppText>
        <StatusPill label={STATUS_WORDS[status.label]} tone={STATUS_TONE[status.label]} />
        {onPress ? <Icon name="chevronRight" size={16} color={color.textMuted} /> : null}
      </View>
      <ProgressBar value={status.score / 100} height={6} color={MAP.solid} />
      <AppText variant="caption" color={color.textMuted}>
        {`${Math.min(status.verifiedPlaces, 999)}/${t.verifiedPlaces} verified places · ${status.pathKm.toFixed(1)}/${t.pathKm} km of paths · ${Math.min(status.ratings, 999)}/${t.ratings} ratings`}
        {status.paths > 0 && status.connectedShare < 0.9 ? ` · ${Math.round(status.connectedShare * 100)}% of paths join up` : ''}
        {status.openRequests ? ` · ${status.openRequests} open ${status.openRequests === 1 ? 'request' : 'requests'}` : ''}
      </AppText>
    </View>
  );
  if (!onPress) return body;
  return (
    <PressableScale scaleTo={0.98} onPress={onPress} accessibilityRole="button" accessibilityLabel={`${title}: ${STATUS_WORDS[status.label]}. Open Map your campus`}>
      {body}
    </PressableScale>
  );
}

export type RatingTarget = {
  schoolId: string;
  placeIds?: string[];
  pathIds?: number[];
  /** Every entry is the student's own: they can't rate it. */
  mine: boolean;
  /** Their earlier rating, if any. */
  myReview: boolean | null;
};

/**
 * "Was this right?": thumbs up, or thumbs down with a quick note. Ratings verify places and paths;
 * a few "wrong" ratings flag one for an admin to check.
 */
export function AccuracyPrompt({
  target,
  question = 'Was the map right?',
  signedIn,
  onSignIn,
}: {
  target: RatingTarget;
  question?: string;
  signedIn: boolean;
  onSignIn: () => void;
}) {
  const { accents, color } = useTokens();
  const MAP = accents[moduleAccent.map];
  const styles = useStyles();
  const [phase, setPhase] = useState<'ask' | 'note' | 'busy' | 'done'>('ask');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<boolean | null>(null);
  const nothing = !target.placeIds?.length && !target.pathIds?.length;
  if (nothing) return null;
  if (target.mine) {
    return (
      <View style={styles.rate}>
        <Icon name="info" size={16} color={MAP.fg} />
        <AppText variant="caption" color={color.textMuted} style={styles.flex}>
          You added this to the campus map. Classmates’ ratings verify it.
        </AppText>
      </View>
    );
  }

  const send = async (accurate: boolean) => {
    if (!signedIn) return onSignIn();
    setPhase('busy');
    setError(null);
    try {
      await rateMap({ schoolId: target.schoolId, accurate, placeIds: target.placeIds, pathIds: target.pathIds, note: accurate ? '' : note });
      haptic.success();
      setSent(accurate);
      setPhase('done');
    } catch (e) {
      setError(toMapError(e).message);
      setPhase(accurate ? 'ask' : 'note');
    }
  };

  if (phase === 'done') {
    return (
      <View style={styles.rate}>
        <Icon name="checkCircle" size={16} color={color.success} />
        <AppText variant="caption" color={color.textMuted} style={styles.flex}>
          {sent ? 'Thanks. Your rating helps verify the campus map.' : 'Thanks. Enough “wrong” ratings send it to be checked.'}
        </AppText>
      </View>
    );
  }
  const earlier = target.myReview;
  return (
    <View style={styles.rateBox}>
      <AppText variant="label">{earlier === null ? question : `You rated this ${earlier ? 'right' : 'wrong'}. Change it?`}</AppText>
      {phase === 'note' ? (
        <>
          <TextField
            placeholder="What was wrong? (optional): wrong spot, path blocked, gate locked…"
            value={note}
            onChangeText={setNote}
            maxLength={200}
            multiline
            inputStyle={styles.noteInput}
            accessibilityLabel="What was wrong"
          />
          <View style={styles.row}>
            <Button label="Cancel" variant="secondary" compact onPress={() => setPhase('ask')} style={styles.flex} />
            <Button label="Send" icon="send" compact onPress={() => send(false)} style={styles.flex} />
          </View>
        </>
      ) : (
        <View style={styles.row}>
          <Button
            label="Accurate"
            icon="thumbsUp"
            variant="secondary"
            compact
            loading={phase === 'busy'}
            onPress={() => send(true)}
            style={styles.flex}
            accessibilityLabel="Yes, the map was accurate"
          />
          <Button
            label="Inaccurate"
            icon="thumbsDown"
            variant="secondary"
            compact
            disabled={phase === 'busy'}
            onPress={() => (signedIn ? setPhase('note') : onSignIn())}
            style={styles.flex}
            accessibilityLabel="No, something was wrong"
          />
        </View>
      )}
      {!signedIn ? (
        <AppText variant="caption" color={color.textFaint}>
          Rating needs a free School Vault account, so each student counts once.
        </AppText>
      ) : null}
      {error ? (
        <AppText variant="caption" color={color.danger}>
          {error}
        </AppText>
      ) : null}
    </View>
  );
}

const ago = (iso: string) => {
  const ms = Date.now() - Date.parse(iso);
  if (!Number.isFinite(ms) || ms < 0) return '';
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return minutes <= 1 ? 'just now' : `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return `${days} ${days === 1 ? 'day' : 'days'} ago`;
};

/** A map request: what's missing or wrong, where, and what the student can do about it. */
export function RequestRow({
  request,
  meters,
  busy,
  onShow,
  onClaim,
  onMap,
  onRelease,
  onClose,
}: {
  request: MapRequest;
  /** How far the student is from it. */
  meters?: number | null;
  busy?: boolean;
  onShow?: () => void;
  onClaim?: () => void;
  /** Start mapping it: drop the pin or record the path. */
  onMap?: () => void;
  onRelease?: () => void;
  onClose?: () => void;
}) {
  const { accents, color } = useTokens();
  const MAP = accents[moduleAccent.map];
  const styles = useStyles();
  const words = REQUEST_WORDS[request.kind];
  const isPath = request.kind === 'missing_path' || request.kind === 'wrong_path' || request.kind === 'blocked_path';
  const claimed = request.status === 'claimed';
  /** While a change is on its way, taps wait. */
  const unlessBusy = (action: () => void) => () => {
    if (!busy) action();
  };
  return (
    <View style={styles.request}>
      <View style={styles.row}>
        <View style={[styles.requestIcon, { backgroundColor: alpha(MAP.solid, 0.14) }]}>
          <Icon name={isPath ? 'paths' : 'pinAdd'} size={18} color={MAP.fg} />
        </View>
        <View style={styles.flex}>
          <AppText variant="label" numberOfLines={2}>
            {request.name ? `${words.title}: ${request.name}` : words.title}
          </AppText>
          <AppText variant="caption" color={color.textMuted} numberOfLines={1}>
            {[meters != null ? `${formatDistance(meters)} away` : formatCoordinates(request.point), ago(request.createdAt)].filter(Boolean).join(' · ')}
          </AppText>
        </View>
        {claimed ? <StatusPill label={request.claimedByMe ? 'You’re mapping it' : 'Being mapped'} tone={request.claimedByMe ? 'accent' : 'info'} /> : null}
      </View>
      {request.note ? (
        <AppText variant="caption" color={color.textMuted} numberOfLines={3}>
          {request.note}
        </AppText>
      ) : null}
      <View style={styles.wrap}>
        {onShow ? <Chip accent={moduleAccent.map} label="Show on map" icon="map" onPress={onShow} /> : null}
        {onClaim && !claimed ? <Chip accent={moduleAccent.map} label="I’ll map it" icon="flag" onPress={unlessBusy(onClaim)} /> : null}
        {onMap && (request.claimedByMe || !claimed) ? (
          <Chip accent={moduleAccent.map} label={isPath ? 'Record the path' : 'Drop the pin'} icon={isPath ? 'record' : 'pinAdd'} onPress={unlessBusy(onMap)} />
        ) : null}
        {onRelease && request.claimedByMe ? <Chip accent={moduleAccent.map} label="Let someone else" icon="close" onPress={unlessBusy(onRelease)} /> : null}
        {onClose && request.mine ? <Chip accent={moduleAccent.map} label="No longer needed" icon="check" onPress={unlessBusy(onClose)} /> : null}
      </View>
    </View>
  );
}

/** Under a map request in the Suggestions & App Reports room: opens it on the campus map, to claim it and map it. */
export function MapRequestLink({ requestId }: { requestId: string }) {
  const { accents, color } = useTokens();
  const MAP = accents[moduleAccent.map];
  const styles = useStyles();
  return (
    <PressableScale
      scaleTo={0.98}
      onPress={() => router.push({ pathname: '/map-your-campus', params: { request: requestId, go: String(Date.now()) } })}
      accessibilityRole="button"
      accessibilityLabel="Open this map request on the campus map"
      style={styles.link}>
      <View style={[styles.requestIcon, { backgroundColor: alpha(MAP.solid, 0.14) }]}>
        <Icon name="map" size={18} color={MAP.fg} />
      </View>
      <View style={styles.flex}>
        <AppText variant="label">Open on the campus map</AppText>
        <AppText variant="caption" color={color.textMuted}>
          Claim it, then drop the pin or record the path
        </AppText>
      </View>
      <Icon name="chevronRight" size={16} color={color.textMuted} />
    </PressableScale>
  );
}

export type ReportDraft = {
  kind: MapRequestKind;
  name: string;
  note: string;
  /** Where it is (a missing place), or where a missing path starts. */
  point: GeoPoint | null;
  /** Where a missing path leads. */
  to: GeoPoint | null;
  /** What the report is about, in words ("From where you are to the Main Library"). */
  about?: string;
  placeId?: string;
  pathId?: number;
};

const KIND_HELP: Record<MapRequestKind, string> = {
  missing_place: 'A building, gate, office or spot that isn’t on the map.',
  missing_path: 'A way you walk that isn’t mapped, so there are no directions.',
  wrong_place: 'The pin is in the wrong spot, or the name or kind is wrong.',
  wrong_path: 'The path isn’t really there, or goes another way.',
  blocked_path: 'The path is closed, locked or fenced off.',
};

/** Reporting a missing or wrong place or path: posted in the Suggestions & App Reports room with the spot, for a classmate to claim. */
export function ReportForm({
  draft,
  kinds,
  fix,
  busy,
  error,
  signedIn,
  onChange,
  onPick,
  onSubmit,
  onSignIn,
}: {
  draft: ReportDraft;
  kinds: MapRequestKind[];
  fix: LiveFix | null;
  busy: boolean;
  error: string | null;
  signedIn: boolean;
  onChange: (draft: ReportDraft) => void;
  /** Pick the spot on the map instead. */
  onPick?: () => void;
  onSubmit: () => void;
  onSignIn: () => void;
}) {
  const { color } = useTokens();
  const styles = useStyles();
  const set = (patch: Partial<ReportDraft>) => onChange({ ...draft, ...patch });
  const needsName = draft.kind === 'missing_place';
  const ready = !!draft.point && (!needsName || draft.name.trim().length >= 2);
  return (
    <>
      <ScrollView style={styles.form} contentContainerStyle={styles.formContent} keyboardShouldPersistTaps="handled">
        {kinds.length > 1 ? (
          <View style={styles.wrap}>
            {kinds.map((kind) => (
              <Chip accent={moduleAccent.map} key={kind} label={REQUEST_WORDS[kind].title} selected={draft.kind === kind} onPress={() => set({ kind })} />
            ))}
          </View>
        ) : null}
        <AppText variant="caption" color={color.textMuted}>
          {KIND_HELP[draft.kind]}
        </AppText>
        {draft.kind === 'missing_place' || draft.kind === 'missing_path' ? (
          <TextField
            placeholder={needsName ? 'Name of the place, like Faculty of Law or Gate 2' : 'Where it leads (optional), like Main Library'}
            value={draft.name}
            onChangeText={(name) => set({ name })}
            maxLength={80}
            accessibilityLabel={needsName ? 'Name of the missing place' : 'Where the path leads'}
          />
        ) : null}
        <View style={styles.where}>
          <Icon name="pin" size={16} color={draft.point ? color.text : color.textMuted} />
          <AppText variant="caption" color={draft.point ? color.text : color.textMuted} style={styles.flex}>
            {draft.about ?? (draft.point ? `At ${formatCoordinates(draft.point)}` : 'Where is it? Use where you are, or pick the spot on the map.')}
          </AppText>
        </View>
        <View style={styles.wrap}>
          {fix ? (
            <Chip
              accent={moduleAccent.map}
              label="Where I am now"
              icon="myLocation"
              onPress={() => set({ point: { lat: fix.lat, lon: fix.lon }, about: undefined })}
            />
          ) : null}
          {onPick ? <Chip accent={moduleAccent.map} label="Pick on the map" icon="map" onPress={onPick} /> : null}
        </View>
        <TextField
          placeholder="Anything that helps: landmarks, which gate, opening hours (optional)"
          value={draft.note}
          onChangeText={(note) => set({ note })}
          maxLength={300}
          multiline
          inputStyle={styles.noteInput}
          accessibilityLabel="Note"
        />
        <AppText variant="caption" color={color.textFaint}>
          It’s posted in the Suggestions & App Reports room with the map spot, so a classmate can claim it and map it.
        </AppText>
        {error ? (
          <AppText variant="caption" color={color.danger}>
            {error}
          </AppText>
        ) : null}
      </ScrollView>
      {signedIn ? (
        <Button label="Post in Suggestions room" icon="megaphone" loading={busy} disabled={!ready} onPress={onSubmit} style={styles.submit} />
      ) : (
        <Button label="Sign in to report" icon="login" onPress={onSignIn} style={styles.submit} />
      )}
    </>
  );
}

const useStyles = createStyles((_c, _scheme, { color }) => ({
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  status: { gap: space.sm, padding: space.md, borderRadius: radius.input, backgroundColor: color.fill },
  rate: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md, borderRadius: radius.input, backgroundColor: color.fill },
  rateBox: { gap: space.sm, padding: space.md, borderRadius: radius.input, backgroundColor: color.fill },
  noteInput: { minHeight: 56, textAlignVertical: 'top' },
  request: { gap: space.sm, padding: space.md, borderRadius: radius.input, backgroundColor: color.fill },
  link: { flexDirection: 'row', alignItems: 'center', gap: space.sm, width: 280, maxWidth: '100%', marginTop: space.xs, padding: space.md, borderRadius: radius.input, backgroundColor: color.card },
  requestIcon: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  form: { flexGrow: 0 },
  formContent: { gap: space.md, paddingBottom: space.sm },
  where: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  submit: { marginTop: space.sm },
}));
