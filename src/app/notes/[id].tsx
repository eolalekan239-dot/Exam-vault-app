import * as Clipboard from 'expo-clipboard';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, ScrollView, Share, TextInput, View, type TextInputInstance } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { openAssistant } from '@/components/ai';
import { Backdrop, Screen, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { Chip, EmptyState, IconButton } from '@/components/ui';
import { MaxContentWidth, Spacing } from '@/constants/theme';
import { makeId, useStore } from '@/store/app-store';
import type { Note } from '@/store/types';
import { createStyles, useColors, useScheme } from '@/theme';
import { confirmAction } from '@/utils/confirm';
import { haptic } from '@/utils/haptics';
import { myCourseCodes } from '@/utils/my-courses';
import { noteText, wordCount } from '@/utils/notes';

type Dispatch = ReturnType<typeof useStore>['dispatch'];

/** Saves the note, or removes it once it is empty. */
function commit(dispatch: Dispatch, note: Note) {
  if (!note.title.trim() && !note.body.trim()) dispatch({ type: 'deleteNote', id: note.id });
  else dispatch({ type: 'saveNote', note });
}

/** Writing a note. It saves as the student types and when they leave. */
export default function NoteEditorScreen() {
  const { id, course } = useLocalSearchParams<{ id: string; course?: string }>();
  const { data } = useStore();
  const existing = data.notes.find((n) => n.id === id);
  if (id !== 'new' && !existing) {
    return (
      <Screen header={<StackHeader title="Note" />}>
        <EmptyState icon="note" title="This note isn't here" body="It may have been deleted." action="All notes" onAction={() => router.replace('/notes')} />
      </Screen>
    );
  }
  return <Editor initial={existing} course={course} />;
}

function Editor({ initial, course }: { initial?: Note; course?: string }) {
  const styles = useStyles();
  const colors = useColors();
  const scheme = useScheme();
  const insets = useSafeAreaInsets();
  const { data, dispatch } = useStore();
  const [draft, setDraft] = useState<Note>(
    () => initial ?? { id: makeId(), title: '', body: '', courseCode: course || undefined, createdAt: Date.now(), updatedAt: Date.now() },
  );
  const [copied, setCopied] = useState(false);
  const bodyRef = useRef<TextInputInstance>(null);
  // What still has to be saved, and the timer that saves it (read when the screen closes).
  const save = useRef<{ note: Note | null; timer?: ReturnType<typeof setTimeout> }>({ note: null });

  useEffect(() => {
    const box = save.current;
    return () => {
      clearTimeout(box.timer);
      if (box.note) commit(dispatch, box.note);
    };
  }, [dispatch]);

  const change = (patch: Partial<Note>) => {
    const next = { ...draft, ...patch, updatedAt: Date.now() };
    setDraft(next);
    const box = save.current;
    box.note = next;
    clearTimeout(box.timer);
    box.timer = setTimeout(() => {
      if (box.note) commit(dispatch, box.note);
      box.note = null;
    }, 700);
  };

  const done = () => {
    const box = save.current;
    clearTimeout(box.timer);
    if (box.note) commit(dispatch, box.note);
    box.note = null;
    if (router.canGoBack()) router.back();
    else router.replace('/notes');
  };

  const remove = async () => {
    if (!(await confirmAction('Delete this note?', 'It will be removed from this phone.'))) return;
    const box = save.current;
    clearTimeout(box.timer);
    box.note = null;
    dispatch({ type: 'deleteNote', id: draft.id });
    if (router.canGoBack()) router.back();
    else router.replace('/notes');
  };

  const copy = async () => {
    await Clipboard.setStringAsync(noteText(draft)).catch(() => {});
    haptic.success();
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  const courses = [...new Set([...(draft.courseCode ? [draft.courseCode] : []), ...myCourseCodes(data)])];
  const words = wordCount(`${draft.title} ${draft.body}`);
  const empty = !draft.title.trim() && !draft.body.trim();

  // ExamVault AI reads the saved note, so what was just typed is saved first.
  const ask = () => {
    const box = save.current;
    clearTimeout(box.timer);
    if (box.note) commit(dispatch, box.note);
    box.note = null;
    openAssistant({ screen: 'A note', focus: empty ? undefined : { kind: 'note', id: draft.id } });
  };

  return (
    <Backdrop>
      {/* Edge-to-edge Android doesn't resize for the keyboard, so the editor makes room itself. */}
      <KeyboardAvoidingView behavior="padding" style={styles.flex}>
        <View style={[styles.flex, { paddingTop: insets.top, paddingBottom: Math.max(insets.bottom, Spacing.sm) }]}>
          <StackHeader
            title={initial ? 'Note' : 'New note'}
            onBack={done}
            ai={false}
            right={
              <View style={styles.actions}>
                <IconButton icon="sparkles" label="Ask ExamVault AI" color={colors.gold} onPress={ask} size={36} />
                <IconButton
                  icon={draft.pinned ? 'bookmarkFill' : 'bookmark'}
                  label={draft.pinned ? 'Unpin' : 'Pin to the top'}
                  onPress={() => {
                    haptic.select();
                    change({ pinned: !draft.pinned });
                  }}
                  disabled={empty}
                  size={36}
                />
                <IconButton icon="share" label="Share" onPress={() => Share.share({ message: noteText(draft) }).catch(() => {})} disabled={empty} size={36} />
                <IconButton icon="trash" label="Delete note" onPress={remove} disabled={!initial && empty} size={36} />
              </View>
            }
          />
          <View style={styles.page}>
            <TextInput
              value={draft.title}
              onChangeText={(title) => change({ title })}
              placeholder="Title"
              placeholderTextColor={colors.textMuted}
              selectionColor={colors.gold}
              keyboardAppearance={scheme}
              style={styles.title}
              maxLength={120}
              returnKeyType="next"
              submitBehavior="submit"
              onSubmitEditing={() => bodyRef.current?.focus()}
              autoFocus={!initial}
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
            <TextInput
              ref={bodyRef}
              value={draft.body}
              onChangeText={(body) => change({ body })}
              placeholder="Start writing…"
              placeholderTextColor={colors.textMuted}
              selectionColor={colors.gold}
              keyboardAppearance={scheme}
              style={styles.body}
              multiline
              textAlignVertical="top"
              scrollEnabled
              accessibilityLabel="Note"
            />
            <View style={styles.footer}>
              <AppText variant="small" color={colors.textMuted} style={styles.flex}>
                {empty ? 'Notes save as you type.' : `${words} ${words === 1 ? 'word' : 'words'} · saved on this phone`}
              </AppText>
              <Chip label={copied ? 'Copied' : 'Copy'} icon={copied ? 'check' : 'copy'} selected={copied} onPress={copy} />
            </View>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Backdrop>
  );
}

const useStyles = createStyles((c) => ({
  flex: { flex: 1 },
  actions: { flexDirection: 'row', gap: 4 },
  page: { flex: 1, gap: Spacing.sm, paddingHorizontal: Spacing.lg, width: '100%', maxWidth: MaxContentWidth, alignSelf: 'center' },
  title: { fontSize: 22, lineHeight: 28, fontWeight: 700, color: c.text, paddingVertical: Spacing.sm },
  chipRow: { flexGrow: 0 },
  chips: { gap: Spacing.sm },
  body: { flex: 1, fontSize: 16, lineHeight: 24, color: c.text, paddingTop: Spacing.sm, paddingBottom: Spacing.lg },
  footer: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, paddingTop: Spacing.xs },
}));
