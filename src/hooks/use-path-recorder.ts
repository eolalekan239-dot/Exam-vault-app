/**
 * Records a walk for the shared campus map: GPS fixes every couple of metres while the student
 * walks, with the screen kept awake. Rough fixes, GPS jumps and made-up (mock) locations are
 * left out, and pauses don't count as walking time. Where the GPS loses the student, the walk
 * splits into parts: the stretch it missed is drawn dotted and never saved.
 *
 * Works in Expo Go: it records while School Vault is open. Expo Go can't track location in the
 * background on Android, so recording pauses if the app is put away, and says so.
 */
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import * as Location from 'expo-location';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Platform } from 'react-native';

import { distanceMeters, type GeoPoint } from '@/utils/geo';
import { addFix, finishTrack, newTrack, trackMeters, type RecordedFix, type RecordedWalk } from '@/utils/path-recorder';

export type RecorderState = 'idle' | 'starting' | 'recording' | 'paused' | 'finished';

/** Why recording can't go on right now. */
export type RecorderProblem = 'no_access' | 'gps_off' | 'mocked' | 'background' | 'failed';

const KEEP_AWAKE_TAG = 'schoolvault-path-recorder';
/** After a pause, the walk carries on only from close to where it stopped (metres). */
const RESUME_WITHIN = 20;

export type PathRecorder = {
  state: RecorderState;
  /** The walk so far, as recorded (for drawing): a line for each part the GPS followed. */
  lines: GeoPoint[][];
  /** Where the GPS lost the student between parts: drawn dotted, never saved. */
  gaps: [GeoPoint, GeoPoint][];
  /** GPS points kept so far. */
  kept: number;
  meters: number;
  /** Walking time so far, pauses left out (seconds). */
  seconds: number;
  /** The latest GPS margin (metres), for the "GPS signal" line. */
  accuracy: number | null;
  /** Fixes left out as too rough, and as jumps. */
  rough: number;
  jumps: number;
  /** After a pause: how far the student is from where they stopped, while it's too far to carry on. */
  away: number | null;
  problem: RecorderProblem | null;
  start(): Promise<void>;
  pause(): void;
  resume(): Promise<void>;
  /** Stops recording and returns the walk's parts, simplified, ready to check and send. */
  finish(): RecordedWalk;
  /** Throws the walk away. */
  reset(): void;
};

export function usePathRecorder(): PathRecorder {
  const [state, setState] = useState<RecorderState>('idle');
  const [lines, setLines] = useState<GeoPoint[][]>([]);
  const [gaps, setGaps] = useState<[GeoPoint, GeoPoint][]>([]);
  const [kept, setKept] = useState(0);
  const [accuracy, setAccuracy] = useState<number | null>(null);
  const [counts, setCounts] = useState({ rough: 0, jumps: 0 });
  const [away, setAway] = useState<number | null>(null);
  const [problem, setProblem] = useState<RecorderProblem | null>(null);
  const [seconds, setSeconds] = useState(0);

  /** The walk so far: its parts, and the gaps between them. */
  const track = useRef(newTrack());
  const subscription = useRef<Location.LocationSubscription | null>(null);
  const stateRef = useRef<RecorderState>('idle');
  /** Walking time before the current stretch (ms), and when the current one started. */
  const walked = useRef(0);
  const since = useRef<number | null>(null);
  /** Back from a pause: set until the student is near where the walk stopped. */
  const resuming = useRef(false);

  const setBoth = useCallback((next: RecorderState) => {
    stateRef.current = next;
    setState(next);
  }, []);

  /** Walking time so far (ms), pauses left out. */
  const clock = useCallback(() => walked.current + (since.current === null ? 0 : Date.now() - since.current), []);

  const stopWatching = useCallback(() => {
    subscription.current?.remove();
    subscription.current = null;
    if (since.current !== null) {
      walked.current += Date.now() - since.current;
      since.current = null;
    }
    deactivateKeepAwake(KEEP_AWAKE_TAG).catch(() => {});
  }, []);

  const take = useCallback((location: Location.LocationObject) => {
    if (stateRef.current !== 'recording') return;
    if (location.mocked) {
      setProblem('mocked');
      return;
    }
    const fix: RecordedFix = {
      lat: location.coords.latitude,
      lon: location.coords.longitude,
      accuracy: location.coords.accuracy ?? null,
      at: location.timestamp || Date.now(),
    };
    setAccuracy(fix.accuracy);
    const walk = track.current;
    const part = walk.parts[walk.parts.length - 1];
    const last = part ? part.fixes[part.fixes.length - 1] : null;
    // Back from a pause: carry on only from near where the walk stopped, never across a gap.
    if (last && resuming.current) {
      const meters = distanceMeters(last, fix);
      if (meters > RESUME_WITHIN) {
        setAway(Math.round(meters));
        return;
      }
      resuming.current = false;
      setAway(null);
    }
    const verdict = addFix(walk, fix, clock());
    if (verdict === 'rough') {
      setCounts((c) => ({ ...c, rough: c.rough + 1 }));
      return;
    }
    if (verdict === 'jump') {
      setCounts((c) => ({ ...c, jumps: c.jumps + 1 }));
      return;
    }
    setProblem((p) => (p === 'mocked' || p === 'failed' ? null : p));
    if (verdict === 'still') return;
    const point = { lat: fix.lat, lon: fix.lon };
    // After a dropout the fix starts a new line; the gap to it is drawn dotted.
    const gap = verdict === 'gap' ? walk.gaps[walk.gaps.length - 1] : null;
    setLines((current) => (gap || !current.length ? [...current, [point]] : [...current.slice(0, -1), [...current[current.length - 1], point]]));
    if (gap) setGaps((current) => [...current, gap]);
    setKept(walk.kept);
  }, [clock]);

  const watch = useCallback(async () => {
    try {
      let permission = await Location.getForegroundPermissionsAsync();
      if (!permission.granted && permission.canAskAgain) permission = await Location.requestForegroundPermissionsAsync();
      if (!permission.granted) {
        setProblem('no_access');
        return false;
      }
      if (!(await Location.hasServicesEnabledAsync())) {
        setProblem('gps_off');
        return false;
      }
      subscription.current?.remove();
      subscription.current = await Location.watchPositionAsync(
        { accuracy: Location.Accuracy.BestForNavigation, distanceInterval: 2, timeInterval: 1000, mayShowUserSettingsDialog: true },
        take,
        () => setProblem('failed'),
      );
      if (Platform.OS !== 'web') activateKeepAwakeAsync(KEEP_AWAKE_TAG).catch(() => {});
      since.current = Date.now();
      setProblem(null);
      return true;
    } catch {
      setProblem('failed');
      return false;
    }
  }, [take]);

  const start = useCallback(async () => {
    track.current = newTrack();
    walked.current = 0;
    since.current = null;
    resuming.current = false;
    setLines([]);
    setGaps([]);
    setKept(0);
    setCounts({ rough: 0, jumps: 0 });
    setAway(null);
    setSeconds(0);
    setAccuracy(null);
    setBoth('starting');
    // Recording before the GPS answers, so the first fixes count.
    stateRef.current = 'recording';
    const ok = await watch();
    setBoth(ok ? 'recording' : 'idle');
  }, [setBoth, watch]);

  const pause = useCallback(() => {
    if (stateRef.current !== 'recording') return;
    stopWatching();
    setBoth('paused');
    setSeconds(Math.round(walked.current / 1000));
  }, [setBoth, stopWatching]);

  const resume = useCallback(async () => {
    if (stateRef.current !== 'paused') return;
    // The next fix must be near where the walk stopped.
    resuming.current = track.current.kept > 0;
    stateRef.current = 'recording';
    const ok = await watch();
    setBoth(ok ? 'recording' : 'paused');
  }, [setBoth, watch]);

  const finish = useCallback((): RecordedWalk => {
    stopWatching();
    setBoth('finished');
    resuming.current = false;
    setAway(null);
    setSeconds(Math.round(walked.current / 1000));
    return finishTrack(track.current, walked.current);
  }, [setBoth, stopWatching]);

  const reset = useCallback(() => {
    stopWatching();
    track.current = newTrack();
    walked.current = 0;
    resuming.current = false;
    setLines([]);
    setGaps([]);
    setKept(0);
    setCounts({ rough: 0, jumps: 0 });
    setAway(null);
    setSeconds(0);
    setAccuracy(null);
    setProblem(null);
    setBoth('idle');
  }, [setBoth, stopWatching]);

  // The walking clock, once a second while recording.
  useEffect(() => {
    if (state !== 'recording') return;
    const timer = setInterval(() => {
      const current = since.current === null ? 0 : Date.now() - since.current;
      setSeconds(Math.round((walked.current + current) / 1000));
    }, 1000);
    return () => clearInterval(timer);
  }, [state]);

  // Put away, the app stops getting fixes in Expo Go: pause, and say why.
  useEffect(() => {
    const listener = AppState.addEventListener('change', (next) => {
      if (next !== 'active' && stateRef.current === 'recording') {
        stopWatching();
        setBoth('paused');
        setSeconds(Math.round(walked.current / 1000));
        setProblem('background');
      }
    });
    return () => listener.remove();
  }, [setBoth, stopWatching]);

  // Leaving the screen stops the GPS and lets the screen sleep again.
  useEffect(() => () => stopWatching(), [stopWatching]);

  return {
    state,
    lines,
    gaps,
    kept,
    meters: lines.reduce((total, line) => total + trackMeters(line), 0),
    seconds,
    accuracy,
    rough: counts.rough,
    jumps: counts.jumps,
    away,
    problem,
    start,
    pause,
    resume,
    finish,
    reset,
  };
}

export const RECORDER_PROBLEMS: Record<RecorderProblem, string> = {
  no_access: 'School Vault needs your location to record a path. Allow it, then try again.',
  gps_off: 'Your phone’s location (GPS) is off. Switch it on, then try again.',
  mocked: 'Your phone is using a made-up (mock) location, so the walk can’t be recorded. Turn mock location off.',
  background: 'Recording paused when School Vault went into the background. Keep the app open while you walk, then tap Resume.',
  failed: 'The GPS stopped answering. Step into the open, then tap Resume.',
};
