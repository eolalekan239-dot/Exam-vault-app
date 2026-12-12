import { router } from 'expo-router';
import { useDeferredValue, useState } from 'react';
import { ScrollView, View } from 'react-native';

import { QuestionView, SolutionCard, subjectShort } from '@/components/cbt';
import { Icon } from '@/components/icon';
import { Reveal } from '@/components/motion';
import { PressableScale } from '@/components/pressable-scale';
import { Screen, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { Badge, Chip, EmptyState, GhostButton, IconButton, TextField } from '@/components/ui';
import { Radius, Spacing } from '@/constants/theme';
import { useQuestionBank } from '@/hooks/use-question-bank';
import { searchQuestions, SUBJECTS } from '@/services/questionBank';
import { useStore } from '@/store/app-store';
import { createStyles, useColors } from '@/theme';
import type { BankItem } from '@/utils/cbtSession';
import { PageSkeleton } from '@/ui/skeleton';
import { accents, moduleAccent, space } from '@/theme/tokens';

/** CBT practice and exams are amber. */
const CBT = accents[moduleAccent.cbt];

const PAGE = 25;
/** How many search results "Practise these" takes along. */
const PRACTICE_MAX = 60;

/** Search every question on the phone by words, subject, topic or year. */
export default function SearchQuestionsScreen() {
  const styles = useStyles();
  const colors = useColors();
  const { data, dispatch } = useStore();
  const bank = useQuestionBank();
  const [query, setQuery] = useState('');
  const deferred = useDeferredValue(query);
  const [subject, setSubject] = useState<string>();
  const [bookmarked, setBookmarked] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [limit, setLimit] = useState(PAGE);

  const pool = bookmarked ? bank.items.filter((i) => data.cbt.bookmarks.includes(i.key)) : bank.items;
  const results = searchQuestions(pool, deferred, subject, 1000);
  const subjects = SUBJECTS.filter((s) => (bank.counts[s.slug] ?? 0) > 0);

  return (
    <Screen header={<StackHeader title="Search questions" subtitle={`${bank.items.length} on this phone`} />}>
      <TextField
        icon="search"
        placeholder="Words, topic or year, e.g. osmosis 2015"
        value={query}
        onChangeText={(text) => {
          setQuery(text);
          setLimit(PAGE);
        }}
        autoCorrect={false}
        returnKeyType="search"
        clearButtonMode="while-editing"
        accessibilityLabel="Search questions"
      />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        <Chip
          label="Bookmarked"
          icon="bookmarkFill"
          count={data.cbt.bookmarks.length}
          selected={bookmarked}
          onPress={() => {
            setBookmarked(!bookmarked);
            setLimit(PAGE);
          }}
        />
        <Chip label="All subjects" selected={!subject} onPress={() => setSubject(undefined)} />
        {subjects.map((s) => (
          <Chip
            key={s.slug}
            label={s.name}
            count={bank.counts[s.slug]}
            selected={subject === s.slug}
            onPress={() => {
              setSubject(subject === s.slug ? undefined : s.slug);
              setLimit(PAGE);
            }}
          />
        ))}
      </ScrollView>

      {bank.loading ? (
        <PageSkeleton label="Opening your question bank…" />
      ) : results.length ? (
        <>
          <View style={styles.head}>
            <AppText variant="heading" style={styles.flex}>
              {results.length} {results.length === 1 ? 'question' : 'questions'}
            </AppText>
            <GhostButton
              label={results.length > PRACTICE_MAX ? `Practise ${PRACTICE_MAX}` : 'Practise these'}
              icon="play"
              onPress={() =>
                router.push({
                  pathname: '/cbt/exam',
                  params: { mode: 'practice', keys: results.slice(0, PRACTICE_MAX).map((r) => r.key).join(',') },
                })
              }
            />
          </View>
          {results.slice(0, limit).map((item, i) => (
            <Reveal key={item.key} index={Math.min(i, 8)}>
              <Result
                item={item}
                number={i + 1}
                total={results.length}
                open={open === item.key}
                onToggle={() => setOpen(open === item.key ? null : item.key)}
                bookmarked={data.cbt.bookmarks.includes(item.key)}
                onBookmark={() => dispatch({ type: 'toggleQuestionBookmark', id: item.key })}
                dataSaver={data.dataSaver}
              />
            </Reveal>
          ))}
          {results.length > limit ? <GhostButton label={`Show ${Math.min(PAGE, results.length - limit)} more`} onPress={() => setLimit(limit + PAGE)} /> : null}
        </>
      ) : (
        <EmptyState
          icon={bookmarked ? 'bookmark' : 'search'}
          title={bookmarked ? 'No bookmarked questions match' : 'No questions match'}
          body="Try other words, or add more question packs from ALOC, a link or a file."
          action="Add question packs"
          onAction={() => router.push('/cbt/packs')}
        />
      )}
      <View style={styles.note}>
        <Icon name="info" size={14} color={colors.textMuted} />
        <AppText variant="small" color={colors.textMuted} style={styles.flex}>
          Searches the questions saved on this phone, so it works offline.
        </AppText>
      </View>
    </Screen>
  );
}

function Result({
  item,
  number,
  total,
  open,
  onToggle,
  bookmarked,
  onBookmark,
  dataSaver,
}: {
  item: BankItem;
  number: number;
  total: number;
  open: boolean;
  onToggle: () => void;
  bookmarked: boolean;
  onBookmark: () => void;
  dataSaver: boolean;
}) {
  const styles = useStyles();
  const q = item.question;
  return (
    <View style={styles.result}>
      <View style={styles.row}>
        <Badge label={subjectShort(q.subject)} />
        {q.year ? <Badge label={`${q.exam ? `${q.exam.replace('_', '-').toUpperCase()} ` : ''}${q.year}`} tone="muted" /> : null}
        <AppText variant="small" numberOfLines={1} style={styles.flex}>
          {q.topic ?? item.pack.title}
        </AppText>
        <IconButton
          icon={bookmarked ? 'bookmarkFill' : 'bookmark'}
          label={bookmarked ? 'Remove bookmark' : 'Bookmark this question'}
          onPress={onBookmark}
          color={bookmarked ? CBT.fg : undefined}
          size={34}
        />
      </View>
      {open ? (
        <>
          <QuestionView item={item} number={number} total={total} picked={undefined} reveal dataSaver={dataSaver} />
          <SolutionCard question={q} picked={q.k} />
        </>
      ) : (
        <AppText variant="body" numberOfLines={3}>
          {q.q}
        </AppText>
      )}
      <PressableScale onPress={onToggle} hitSlop={8} accessibilityLabel={open ? 'Hide the answer' : 'Show the answer'} style={styles.toggle}>
        <AppText variant="smallStrong" color={CBT.fg}>
          {open ? 'Hide answer' : 'Show answer and solution'}
        </AppText>
        <Icon name={open ? 'arrowUp' : 'chevronDown'} size={14} color={CBT.fg} />
      </PressableScale>
    </View>
  );
}

const useStyles = createStyles((c) => ({
  flex: { flex: 1 },
  chips: { gap: Spacing.sm },
  head: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  result: {
    gap: Spacing.sm,
    padding: Spacing.md,
    borderRadius: Radius.lg,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.border,
  },
  toggle: { flexDirection: 'row', alignItems: 'center', gap: space.sm, alignSelf: 'flex-start' },
  note: { flexDirection: 'row', gap: space.sm, alignItems: 'center' },
}));
