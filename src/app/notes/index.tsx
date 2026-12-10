import { router } from 'expo-router';
import { useDeferredValue, useEffect, useState } from 'react';
import { ScrollView, View } from 'react-native';

import { Icon } from '@/components/icon';
import { Reveal } from '@/components/motion';
import { PressableScale } from '@/components/pressable-scale';
import { Screen, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { Badge, Chip, EmptyState, IconButton, TextField } from '@/components/ui';
import { Radius, Spacing } from '@/constants/theme';
import { useNow } from '@/hooks/use-now';
import { pruneRecordings, VOICE_AVAILABLE } from '@/services/voice';
import { useStore } from '@/store/app-store';
import type { Note } from '@/store/types';
import { createStyles, useColors } from '@/theme';
import { noteTitle, notePreview } from '@/utils/notes';
import { timeAgo, voiceClock } from '@/utils/time';
import { space } from '@/theme/tokens';

const PAGE = 30;

/** The student's own notes, kept on the phone: searchable, pinned first, grouped by course. */
export default function NotesScreen() {
  const styles = useStyles();
  const { data, ready } = useStore();
  const now = useNow().getTime();
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<string>('all');
  const [shown, setShown] = useState(PAGE);
  const search = useDeferredValue(query.trim().toLowerCase());

  const courses = [...new Set(data.notes.map((n) => n.courseCode).filter((c): c is string => !!c))].sort();
  const list = data.notes
    .filter((n) => (filter === 'all' ? true : filter === 'pinned' ? n.pinned : n.courseCode === filter))
    .filter((n) => !search || `${n.title}\n${n.body}\n${n.courseCode ?? ''}`.toLowerCase().includes(search))
    .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned) || b.updatedAt - a.updatedAt);

  const course = filter !== 'all' && filter !== 'pinned' ? filter : undefined;
  const open = (id?: string) => router.push({ pathname: '/notes/[id]', params: { id: id ?? 'new', course: id ? undefined : course } });
  /** A new voice note: the note opens recording. */
  const record = () => router.push({ pathname: '/notes/[id]', params: { id: 'new', record: '1', course } });

  // Recordings left behind by notes that were never saved (the app closed first) are deleted.
  // Only with notes on hand: an empty list might mean they couldn't be read.
  const used = data.notes.flatMap((n) => (n.audio ? [n.audio.file] : [])).join('\n');
  const hasNotes = data.notes.length > 0;
  useEffect(() => {
    if (ready && hasNotes && VOICE_AVAILABLE) pruneRecordings(new Set(used ? used.split('\n') : []));
  }, [ready, hasNotes, used]);

  return (
    <Screen
      header={
        <StackHeader
          title="Notes"
          subtitle={data.notes.length ? `${data.notes.length} on this phone` : undefined}
          right={
            <View style={styles.headerActions}>
              <IconButton icon="book" label="Study Notebook" onPress={() => router.push('/notebook')} size={38} />
              {VOICE_AVAILABLE ? <IconButton icon="mic" label="Record a voice note" onPress={record} size={38} /> : null}
              <IconButton icon="plus" label="New note" onPress={() => open()} size={38} />
            </View>
          }
        />
      }>
      {data.notes.length ? (
        <>
          <TextField icon="search" placeholder="Search your notes" value={query} onChangeText={setQuery} returnKeyType="search" accessibilityLabel="Search notes" />
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
            <Chip label="All" selected={filter === 'all'} onPress={() => setFilter('all')} count={data.notes.length} />
            {data.notes.some((n) => n.pinned) ? <Chip label="Pinned" icon="bookmarkFill" selected={filter === 'pinned'} onPress={() => setFilter('pinned')} /> : null}
            {courses.map((code) => (
              <Chip key={code} label={code} selected={filter === code} onPress={() => setFilter(code)} count={data.notes.filter((n) => n.courseCode === code).length} />
            ))}
          </ScrollView>
          {list.length ? (
            list.slice(0, shown).map((note, i) => <NoteCard key={note.id} note={note} now={now} index={i} onPress={() => open(note.id)} />)
          ) : (
            <AppText variant="small">No notes match that.</AppText>
          )}
          {list.length > shown ? <Chip label={`Show more (${list.length - shown})`} onPress={() => setShown((n) => n + PAGE)} /> : null}
        </>
      ) : (
        <>
          <EmptyState
            icon="note"
            title="Write your first note"
            body={`Lecture points, formulas, a reading list or a thesis outline${VOICE_AVAILABLE ? ', or record your voice and have AI write it out' : ''}. Notes stay on your phone and work offline.`}
            action="New note"
            onAction={() => open()}
          />
          {VOICE_AVAILABLE ? <Chip label="Record a voice note" icon="mic" onPress={record} /> : null}
        </>
      )}
    </Screen>
  );
}

function NoteCard({ note, now, index, onPress }: { note: Note; now: number; index: number; onPress: () => void }) {
  const styles = useStyles();
  const colors = useColors();
  const preview = notePreview(note);
  return (
    <Reveal index={Math.min(index, 6)}>
      <PressableScale highlight onPress={onPress} accessibilityLabel={`${noteTitle(note)}. Open note`} style={styles.card}>
        <View style={styles.row}>
          {note.pinned ? <Icon name="bookmarkFill" size={14} color={colors.accent} /> : null}
          <AppText variant="bodyStrong" numberOfLines={1} style={styles.flex}>
            {noteTitle(note)}
          </AppText>
          <AppText variant="small" color={colors.textMuted}>
            {timeAgo(note.updatedAt, now)}
          </AppText>
        </View>
        {preview ? (
          <AppText variant="small" numberOfLines={3}>
            {preview}
          </AppText>
        ) : null}
        {note.courseCode || note.audio ? (
          <View style={styles.badges}>
            {note.audio ? (
              <View style={styles.voice} accessibilityLabel={`Voice note, ${voiceClock(note.audio.seconds)}`}>
                <Icon name="mic" size={12} color={colors.accent} />
                <AppText variant="caption" color={colors.accent}>
                  {voiceClock(note.audio.seconds)}
                </AppText>
              </View>
            ) : null}
            {note.courseCode ? <Badge label={note.courseCode} tone="muted" /> : null}
          </View>
        ) : null}
      </PressableScale>
    </Reveal>
  );
}

const useStyles = createStyles((c) => ({
  flex: { flex: 1 },
  headerActions: { flexDirection: 'row', gap: Spacing.xs },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  chips: { gap: Spacing.sm },
  card: {
    gap: space.sm,
    padding: Spacing.lg,
    borderRadius: Radius.lg,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.border,
  },
  badges: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  voice: { flexDirection: 'row', alignItems: 'center', gap: space.xs, paddingHorizontal: Spacing.sm, paddingVertical: space.xxs, borderRadius: Radius.pill, backgroundColor: c.accentSoft },
}));
