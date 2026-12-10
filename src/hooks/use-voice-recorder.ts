import {
  AudioQuality,
  getRecordingPermissionsAsync,
  IOSOutputFormat,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
  type AudioRecorder,
  type RecordingOptions,
  type RecordingStatus,
} from 'expo-audio';
import { useEffect, useRef, useState } from 'react';

import { deleteRecording, VOICE_BIT_RATE, VOICE_EXTENSION, VOICE_SAMPLE_RATE } from '@/services/voice';

/** Mono AAC for speech, in an ADTS stream on both phones (see services/voice.ts). */
const OPTIONS: RecordingOptions = {
  extension: VOICE_EXTENSION,
  sampleRate: VOICE_SAMPLE_RATE,
  numberOfChannels: 1,
  bitRate: VOICE_BIT_RATE,
  isMeteringEnabled: true,
  android: { outputFormat: 'aac_adts', audioEncoder: 'aac' },
  ios: { outputFormat: IOSOutputFormat.MPEG4AAC, audioQuality: AudioQuality.MEDIUM },
  web: { mimeType: 'audio/webm', bitsPerSecond: VOICE_BIT_RATE },
};

export type VoiceClip = { uri: string; seconds: number };

/** granted; denied (the phone can ask again); blocked (only the phone's settings can allow it). */
export type MicAccess = 'unknown' | 'granted' | 'denied' | 'blocked';

type Phase = 'idle' | 'starting' | 'recording' | 'stopping';

export type StartResult = 'recording' | 'denied' | 'blocked' | 'cancelled' | 'failed';

async function endRecordingMode() {
  await setAudioModeAsync({ allowsRecording: false }).catch(() => {});
}

/** Asks for the microphone if it hasn't been allowed yet. */
async function askForMic(): Promise<Exclude<MicAccess, 'unknown'>> {
  try {
    let permission = await getRecordingPermissionsAsync();
    if (!permission.granted && permission.canAskAgain) permission = await requestRecordingPermissionsAsync();
    if (permission.granted) return 'granted';
    return permission.canAskAgain ? 'denied' : 'blocked';
  } catch {
    return 'denied';
  }
}

/** Gets the phone's audio and the recorder ready; false when they can't be. */
async function getReady(recorder: AudioRecorder): Promise<boolean> {
  try {
    await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
    await recorder.prepareToRecordAsync();
    return true;
  } catch {
    return false;
  }
}

function startRecorder(recorder: AudioRecorder, seconds: number): boolean {
  try {
    recorder.record({ forDuration: seconds });
    return true;
  } catch {
    return false;
  }
}

/**
 * Records one clip at a time from the microphone, for voice notes and spoken questions to
 * SchoolVault AI. It stops by itself at `maxSeconds`, and hands the clip to `onLimit` then.
 */
export function useVoiceRecorder({ maxSeconds, onLimit }: { maxSeconds: number; onLimit?: (clip: VoiceClip | null) => void }) {
  const onStatus = useRef<(status: RecordingStatus) => void>(() => {});
  const recorder = useAudioRecorder(OPTIONS, (status) => onStatus.current(status));
  const state = useAudioRecorderState(recorder, 150);
  const [phase, setPhase] = useState<Phase>('idle');
  const [access, setAccess] = useState<MicAccess>('unknown');
  const phaseRef = useRef<Phase>('idle');
  const limitRef = useRef(onLimit);

  const move = (next: Phase) => {
    phaseRef.current = next;
    setPhase(next);
  };

  useEffect(() => {
    limitRef.current = onLimit;
    // The recorder stopped without being asked: it reached the limit.
    onStatus.current = (status) => {
      if (!status.isFinished || phaseRef.current !== 'recording') return;
      phaseRef.current = 'idle';
      setPhase('idle');
      void endRecordingMode();
      const uri = status.url ?? recorder.uri;
      limitRef.current?.(uri ? { uri, seconds: maxSeconds } : null);
    };
  });

  // Leaving the screen mid-recording throws the recording away.
  useEffect(
    () => () => {
      if (phaseRef.current === 'idle') return;
      phaseRef.current = 'idle';
      recorder
        .stop()
        .catch(() => {})
        .finally(() => {
          deleteRecording(recorder.uri ?? undefined);
          void endRecordingMode();
        });
    },
    [recorder],
  );

  /**
   * Starts recording. Otherwise says why not: the microphone isn't allowed (`denied`: the phone
   * can ask again; `blocked`: only its settings can allow it), it was cancelled while getting
   * ready, or it couldn't start.
   */
  const start = async (): Promise<StartResult> => {
    if (phaseRef.current !== 'idle') return 'failed';
    move('starting');
    const allowed = await askForMic();
    setAccess(allowed);
    if (allowed !== 'granted') {
      move('idle');
      return allowed;
    }
    const ready = await getReady(recorder);
    // Cancelled while the microphone was getting ready.
    if ((phaseRef.current as Phase) !== 'starting') {
      await endRecordingMode();
      return 'cancelled';
    }
    if (!ready || !startRecorder(recorder, maxSeconds)) {
      move('idle');
      await endRecordingMode();
      return 'failed';
    }
    move('recording');
    return 'recording';
  };

  /** Stops and returns the clip (its file is the caller's to keep or delete). */
  const stop = async (): Promise<VoiceClip | null> => {
    if (phaseRef.current !== 'recording') return null;
    const seconds = Math.min(maxSeconds, recorder.currentTime || state.durationMillis / 1000);
    move('stopping');
    try {
      await recorder.stop();
    } catch {
      // A recorder that already stopped still has its file.
    }
    await endRecordingMode();
    move('idle');
    const uri = recorder.uri;
    return uri ? { uri, seconds } : null;
  };

  /** Stops and throws the recording away. */
  const cancel = async () => {
    if (phaseRef.current === 'starting') {
      move('idle');
      return;
    }
    const clip = await stop();
    deleteRecording(clip?.uri);
  };

  // Metering is in decibels, about -60 (quiet) to 0 (loud): as 0 to 1 for a level meter.
  const level = state.metering === undefined ? 0 : Math.min(1, Math.max(0, (state.metering + 60) / 60));

  return { phase, access, seconds: phase === 'recording' ? state.durationMillis / 1000 : 0, level, start, stop, cancel };
}
