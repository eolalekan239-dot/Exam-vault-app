import * as Clipboard from 'expo-clipboard';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { BackHandler, Keyboard, KeyboardAvoidingView, Linking, ScrollView, Share, StyleSheet, TextInput, View, type TextInputInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { openAssistant } from '@/components/ai';
import { Icon } from '@/components/icon';
import { PressableScale } from '@/components/pressable-scale';
import { Backdrop, Screen, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { Chip, EmptyState } from '@/components/ui';
import { RecordingBar, VoicePlayer } from '@/components/voice';
import { MaxContentWidth, Radius, Spacing } from '@/constants/theme';
import { useVoiceRecorder, type VoiceClip } from '@/hooks/use-voice-recorder';
import { geminiSetup, useAiConfig } from '@/services/ai/settings';
import { deleteRecording, keepRecording, MAX_NOTE_SECONDS, recordingOnPhone, transcribe, VOICE_AVAILABLE, voiceFile } from '@/services/voice';
import { makeId, useStore } from '@/store/app-store';
import type { Note } from '@/store/types';
import { createStyles, useColors, useScheme } from '@/theme';
import { space, type } from '@/theme/tokens';
import { IconButton } from '@/ui/button';
import { ThinkingIndicator } from '@/ui/glow-mark';
import { confirmAction } from '@/utils/confirm';
import { haptic } from '@/utils/haptics';
import { myCourseCodes } from '@/utils/my-courses';
import { noteText, wordCount } from '@/utils/notes';
import { voiceClock } from '@/utils/time';

type Dispatch = ReturnType<typeof useStore>['dispatch'];

const isEmpty = (note: Note) => !note.title.trim() && !note.body.trim() && !note.audio;

/** Saves the note, or removes it once it is empty. */
function commit(dispatch: Dispatch, note: Note) {
  if (isEmpty(note)) dispatch({ type: 'deleteNote', id: note.id });
  else dispatch({ type: 'saveNote', note });
}

/** A line under the recording: a problem, with a button that fixes it when there is one. */
type VoiceHint = { text: string; tone?: 'danger'; action?: { label: string; onPress: () => void } };

/**
 * Writing a note, or recording one: it saves as the student types and when they leave.
 * `?record=1` opens a new note recording the student's voice (the Notes screen's microphone,
 * or SchoolVault AI's "Record a voice note").
 */
export default function NoteEditorScreen() {
  const { id, course, record } = useLocalSearchParams<{ id: string; course?: string; record?: string }>();
  const { data } = useStore();
  const existing = data.notes.find((n) => n.id === id);
  if (id !== 'new' && !existing) {
    return (
      <Screen header={<StackHeader title="Note" />}>
        <EmptyState icon="note" title="This note isn't here" body="It may have been deleted." action="All notes" onAction={() => router.replace('/notes')} />
      </Screen>
    );
  }
  return <Editor initial={existing} course={course} record={record === '1' && !existing} />;
}

function Editor({ initial, course, record }: { initial?: Note; course?: string; record: boolean }) {
  const styles = useStyles();
  const colors = useColors();
  const scheme = useScheme();
  const insets = useSafeAreaInsets();
  const { data, dispatch } = useStore();
  const config = useAiConfig();
  const [draft, setDraft] = useState<Note>(
    () => initial ?? { id: makeId(), title: '', body: '', courseCode: course || undefined, createdAt: Date.now(), updatedAt: Date.now() },
  );
  const [copied, setCopied] = useState(false);
  const bodyRef = useRef<TextInputInstance>(null);
  // The note as last changed: what an answer arriving later (a recording kept, AI's writing) builds on.
  const latest = useRef(draft);
  // What still has to be saved, and the timer that saves it (read when the screen closes).
  const save = useRef<{ note: Note | null; timer?: ReturnType<typeof setTimeout> }>({ note: null });

  const [hint, setHint] = useState<VoiceHint | null>(null);
  const [writing, setWriting] = useState(false);
  const [writtenSoFar, setWrittenSoFar] = useState('');
  const writeAbort = useRef<AbortController | null>(null);
  const [recordSoon, setRecordSoon] = useState(record && VOICE_AVAILABLE);

  useEffect(() => {
    const box = save.current;
    return () => {
      clearTimeout(box.timer);
      if (box.note) commit(dispatch, box.note);
      writeAbort.current?.abort();
    };
  }, [dispatch]);

  const change = (patch: Partial<Note>) => {
    const next = { ...latest.current, ...patch, updatedAt: Date.now() };
    latest.current = next;
    setDraft(next);
    const box = save.current;
    box.note = next;
    clearTimeout(box.timer);
    box.timer = setTimeout(() => {
      if (box.note) commit(dispatch, box.note);
      box.note = null;
    }, 700);
  };

  /** Saves what's waiting now, rather than in a moment. */
  const saveNow = () => {
    const box = save.current;
    clearTimeout(box.timer);
    if (box.note) commit(dispatch, box.note);
    box.note = null;
  };

  /* ------------------------------------------------------------ voice */

  /** Keeps a finished recording with the note. */
  const attach = async (clip: VoiceClip | null, atLimit = false) => {
    const file = clip ? await keepRecording(clip.uri, latest.current.id) : null;
    if (!clip || !file) {
      deleteRecording(clip?.uri);
      haptic.error();
      setHint({ tone: 'danger', text: "The recording couldn't be saved on this phone. Check it has free space, then try again." });
      return;
    }
    haptic.success();
    change({ audio: { file, seconds: Math.max(1, Math.round(clip.seconds)) } });
    saveNow();
    setHint(atLimit ? { text: `Recording stopped at ${voiceClock(MAX_NOTE_SECONDS)}, the longest a voice note can be. Start a new voice note to record more.` } : null);
  };

  const recorder = useVoiceRecorder({ maxSeconds: MAX_NOTE_SECONDS, onLimit: (clip) => void attach(clip, true) });
  const recording = recorder.phase !== 'idle';

  const startRecording = async () => {
    setHint(null);
    Keyboard.dismiss();
    const started = await recorder.start();
    if (started === 'recording') {
      haptic.tap();
      return;
    }
    if (started === 'cancelled') return;
    if (started === 'failed') setHint({ tone: 'danger', text: "The microphone couldn't start. Close other apps using it, then try again." });
    else if (started === 'denied') setHint({ text: 'Allow the microphone to record voice notes.', action: { label: 'Try again', onPress: () => void startRecording() } });
    else
      setHint({
        text: "SchoolVault isn't allowed to use the microphone. Allow it in your phone's settings to record voice notes.",
        action: { label: 'Open settings', onPress: () => void Linking.openSettings() },
      });
  };

  const finishRecording = async () => {
    const clip = await recorder.stop();
    if (clip) await attach(clip);
  };

  // Opened to record: start once the screen has slid in.
  const startRef = useRef(startRecording);
  useEffect(() => {
    startRef.current = startRecording;
  });
  useEffect(() => {
    if (!recordSoon) return;
    const timer = setTimeout(() => {
      setRecordSoon(false);
      void startRef.current();
    }, 400);
    return () => clearTimeout(timer);
  }, [recordSoon]);

  /** Gemini writes the recording out, added to the end of the note. */
  const writeOut = async () => {
    const audio = latest.current.audio;
    if (!audio || writing) return;
    const setup = geminiSetup(config);
    if (!setup) {
      setHint({
        text: 'Gemini writes out voice notes. Add your free Gemini key in AI settings, even if you chose Pollinations.',
        action: { label: 'AI settings', onPress: () => router.push('/ai-settings') },
      });
      return;
    }
    setHint(null);
    Keyboard.dismiss();
    const controller = new AbortController();
    writeAbort.current = controller;
    setWriting(true);
    setWrittenSoFar('');
    const result = await transcribe(voiceFile(audio.file), 'note', setup, { signal: controller.signal, onText: setWrittenSoFar });
    if (writeAbort.current === controller) writeAbort.current = null;
    setWriting(false);
    setWrittenSoFar('');
    if (controller.signal.aborted) return;
    if (!result.ok) {
      haptic.error();
      setHint({
        tone: 'danger',
        text: result.text,
        ...(result.fix ? { action: { label: result.fix === 'key' ? 'Check your key' : 'AI settings', onPress: () => router.push('/ai-settings') } } : null),
      });
      return;
    }
    haptic.success();
    const body = latest.current.body.trimEnd();
    change({ body: body ? `${body}\n\n${result.text}` : result.text, audio: { ...audio, written: true } });
    saveNow();
  };

  const removeRecording = async () => {
    const audio = latest.current.audio;
    if (!audio) return;
    const kept = audio.written ? ' What AI wrote out stays in the note.' : '';
    if (!(await confirmAction('Delete the recording?', `The voice recording will be deleted from this phone.${kept}`, 'Delete'))) return;
    writeAbort.current?.abort();
    change({ audio: undefined });
    saveNow();
    deleteRecording(audio.file);
  };

  /* ------------------------------------------------------------ leaving */

  const leave = () => {
    if (router.canGoBack()) router.back();
    else router.replace('/notes');
  };

  // Leaving while recording keeps the recording.
  const done = async () => {
    if (recorder.phase === 'recording') await finishRecording();
    saveNow();
    leave();
  };

  // Android's back button does the same while recording.
  const doneRef = useRef(done);
  useEffect(() => {
    doneRef.current = done;
  });
  useEffect(() => {
    if (!recording) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      void doneRef.current();
      return true;
    });
    return () => subscription.remove();
  }, [recording]);

  const remove = async () => {
    if (!(await confirmAction('Delete this note?', `It will be removed from this phone${draft.audio ? ', with its recording' : ''}.`))) return;
    const box = save.current;
    clearTimeout(box.timer);
    box.note = null;
    writeAbort.current?.abort();
    await recorder.cancel();
    dispatch({ type: 'deleteNote', id: draft.id });
    if (latest.current.audio) deleteRecording(latest.current.audio.file);
    leave();
  };

  const copy = async () => {
    await Clipboard.setStringAsync(noteText(draft)).catch(() => {});
    haptic.success();
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  const courses = [...new Set([...(draft.courseCode ? [draft.courseCode] : []), ...myCourseCodes(data)])];
  const words = wordCount(`${draft.title} ${draft.body}`);
  const empty = isEmpty(draft);
  const playable = draft.audio ? recordingOnPhone(draft.audio.file) : null;

  // SchoolVault AI reads the saved note, so what was just typed is saved first.
  const ask = () => {
    saveNow();
    openAssistant({ screen: 'A note', focus: empty ? undefined : { kind: 'note', id: draft.id } });
  };

  return (
    <Backdrop>
      {/* No swipe back mid-recording: leaving with the back button keeps the recording. */}
      <Stack.Screen options={{ gestureEnabled: !recording }} />
      {/* Edge-to-edge Android doesn't resize for the keyboard, so the editor makes room itself. */}
      <KeyboardAvoidingView behavior="padding" style={styles.flex}>
        <View style={[styles.flex, { paddingTop: insets.top, paddingBottom: Math.max(insets.bottom, Spacing.sm) }]}>
          <StackHeader
            title={initial ? (initial.audio ? 'Voice note' : 'Note') : record ? 'New voice note' : 'New note'}
            onBack={done}
            ai={false}
            right={<IconButton icon="check" label="Done" variant="primary" onPress={done} size={40} />}
          />
          <View style={styles.page}>
            <TextInput
              value={draft.title}
              onChangeText={(title) => change({ title })}
              placeholder={draft.audio || recording ? 'Title (optional)' : 'Title'}
              placeholderTextColor={colors.textMuted}
              selectionColor={colors.accent}
              keyboardAppearance={scheme}
              style={styles.title}
              maxLength={120}
              returnKeyType="next"
              submitBehavior="submit"
              onSubmitEditing={() => bodyRef.current?.focus()}
              autoFocus={!initial && !record}
              accessibilityLabel="Title"
            />
            {courses.length ? (
              <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="always" contentContainerStyle={styles.chips} style={styles.chipRow}>
                <Chip label="No course" selected={!draft.courseCode} onPress={() => change({ courseCode: undefined })} />
                {courses.map((code) => (
                  <Chip key={code} label={code} selected={draft.courseCode === code} onPress={() => change({ courseCode: code })} />
                ))}
              </ScrollView>
            ) : null}

            {recording ? (
              <RecordingBar
                seconds={recorder.seconds}
                level={recorder.level}
                maxSeconds={MAX_NOTE_SECONDS}
                label={recorder.phase === 'starting' ? 'Starting the microphone…' : 'Recording your voice note'}
                onCancel={() => void recorder.cancel()}
                onDone={() => void finishRecording()}
                doneLabel="Stop and keep the recording"
              />
            ) : draft.audio ? (
              <View style={styles.voice}>
                {playable ? (
                  <VoicePlayer uri={playable} seconds={draft.audio.seconds} />
                ) : (
                  <AppText variant="small">This note&apos;s {voiceClock(draft.audio.seconds)} recording isn&apos;t on this phone.</AppText>
                )}
                {writing ? (
                  <View style={styles.writing}>
                    <ThinkingIndicator size={26} showLabel={false} label="Writing it out" />
                    <AppText variant="small" numberOfLines={3} style={styles.flex}>
                      {writtenSoFar || 'Gemini is writing out your voice note…'}
                    </AppText>
                    <IconButton icon="close" label="Stop writing it out" onPress={() => writeAbort.current?.abort()} size={32} color={colors.textMuted} />
                  </View>
                ) : (
                  <View style={styles.voiceActions}>
                    {playable ? (
                      <PressableScale
                        onPress={writeOut}
                        accessibilityRole="button"
                        accessibilityLabel={draft.audio.written ? 'Write it out with AI again, at the end of the note' : 'Write it out with AI'}
                        style={styles.writeButton}>
                        <Icon name="sparkles" size={14} color={colors.accent} />
                        <AppText variant="smallStrong" color={colors.accent}>
                          {draft.audio.written ? 'Write it out again' : 'Write it out with AI'}
                        </AppText>
                      </PressableScale>
                    ) : null}
                    {draft.audio.written ? (
                      <AppText variant="caption" style={styles.flex}>
                        Written out below
                      </AppText>
                    ) : (
                      <View style={styles.flex} />
                    )}
                    <IconButton icon="trash" label="Delete the recording" onPress={removeRecording} size={32} color={colors.textMuted} />
                  </View>
                )}
              </View>
            ) : null}

            {hint ? (
              <View style={styles.hint}>
                <Icon name={hint.tone === 'danger' ? 'wrong' : 'mic'} size={14} color={hint.tone === 'danger' ? colors.danger : colors.textMuted} />
                <AppText variant="small" color={hint.tone === 'danger' ? colors.danger : colors.textSecondary} style={styles.flex}>
                  {hint.text}
                </AppText>
                {hint.action ? (
                  <PressableScale onPress={hint.action.onPress} accessibilityRole="button" accessibilityLabel={hint.action.label} hitSlop={6} style={styles.smallButton}>
                    <AppText variant="smallStrong">{hint.action.label}</AppText>
                  </PressableScale>
                ) : null}
                <PressableScale onPress={() => setHint(null)} accessibilityLabel="Close" hitSlop={10}>
                  <Icon name="close" size={14} color={colors.textMuted} />
                </PressableScale>
              </View>
            ) : null}

            <TextInput
              ref={bodyRef}
              value={draft.body}
              onChangeText={(body) => change({ body })}
              placeholder={draft.audio ? 'Add notes, or have AI write out the recording…' : 'Start writing…'}
              placeholderTextColor={colors.textMuted}
              selectionColor={colors.accent}
              keyboardAppearance={scheme}
              style={styles.body}
              multiline
              textAlignVertical="top"
              scrollEnabled
              accessibilityLabel="Note"
            />
            <AppText variant="caption" color={colors.textMuted} tabular>
              {empty ? 'Notes save as you type.' : `${words} ${words === 1 ? 'word' : 'words'} · saved on this phone`}
            </AppText>
            {/* The note's tools sit in one bar above the keyboard. */}
            <View style={styles.toolbar}>
              <IconButton icon="sparkles" label="Ask SchoolVault AI" variant="ghost" color={colors.accent} onPress={ask} />
              {VOICE_AVAILABLE && !draft.audio && !recording ? <IconButton icon="mic" label="Record your voice" variant="ghost" onPress={startRecording} /> : null}
              <IconButton
                icon={draft.pinned ? 'bookmarkFill' : 'bookmark'}
                label={draft.pinned ? 'Unpin' : 'Pin to the top'}
                variant="ghost"
                color={draft.pinned ? colors.accent : undefined}
                onPress={() => {
                  haptic.select();
                  change({ pinned: !draft.pinned });
                }}
                disabled={empty}
              />
              <IconButton icon={copied ? 'check' : 'copy'} label={copied ? 'Copied' : 'Copy'} variant="ghost" color={copied ? colors.success : undefined} onPress={copy} disabled={empty} />
              <IconButton
                icon="share"
                label="Share"
                variant="ghost"
                onPress={() => Share.share({ message: noteText(draft) }).catch(() => {})}
                disabled={!draft.title.trim() && !draft.body.trim()}
              />
              <View style={styles.flex} />
              <IconButton icon="trash" label="Delete note" variant="ghost" color={colors.danger} onPress={remove} disabled={!initial && empty} />
            </View>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Backdrop>
  );
}

const useStyles = createStyles((c) => ({
  flex: { flex: 1 },
  page: { flex: 1, gap: Spacing.sm, paddingHorizontal: Spacing.lg, width: '100%', maxWidth: MaxContentWidth, alignSelf: 'center' },
  title: { ...type.title, color: c.text, paddingVertical: Spacing.sm },
  chipRow: { flexGrow: 0 },
  chips: { gap: Spacing.sm },
  voice: { gap: Spacing.sm },
  voiceActions: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  writeButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    paddingHorizontal: Spacing.md,
    paddingVertical: space.sm,
    borderRadius: Radius.pill,
    backgroundColor: c.accentSoft,
  },
  writing: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  hint: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    borderRadius: Radius.md,
    backgroundColor: c.surfaceRaised,
  },
  smallButton: {
    paddingHorizontal: Spacing.md,
    paddingVertical: space.sm,
    borderRadius: Radius.pill,
    borderWidth: 1,
    borderColor: c.borderStrong,
    backgroundColor: c.surface,
  },
  body: { flex: 1, ...type.reading, color: c.text, paddingTop: Spacing.sm, paddingBottom: Spacing.lg },
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.xxs,
    marginHorizontal: -Spacing.sm,
    paddingTop: Spacing.xs,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: c.border,
  },
}));
