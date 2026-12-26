import { router, useLocalSearchParams } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import Animated, { FadeOut } from 'react-native-reanimated';

import { CourseRow } from '@/components/course-card';
import { expandLayout, Reveal, revealEntering } from '@/components/motion';
import { AppHeader, Screen, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { Card, Chip, EmptyState, ListRow, TextField } from '@/components/ui';
import { Motion, Spacing } from '@/constants/theme';
import {
  departmentsFor,
  facultiesFor,
  filterCourses,
  getTrack,
  levelLabel,
  levelsFor,
  STATS,
  TRACKS,
} from '@/data/catalog';
import { useWorkspace } from '@/hooks/use-workspace';
import { useStore } from '@/store/app-store';
import { openPortal } from '@/utils/portal';
import { CODE_PRICE_NAIRA, CODE_USES, SHOW_PARTNER_WEBSITE, Website } from '@/utils/website';
import { createStyles, useColors, useMotion } from '@/theme';
import { space } from '@/theme/tokens';

/** SchoolVault's courses and past questions, filtered by institution, faculty, department and level. */
export function PastQuestions({ tab }: { tab?: boolean }) {
  const styles = useStyles();
  const motion = useMotion();
  const params = useLocalSearchParams<{ free?: string }>();
  const { data } = useStore();
  const { workspace, can } = useWorkspace();
  const [track, setTrack] = useState(data.profile.track ?? 'university');
  const [facultyId, setFacultyId] = useState<string>();
  const [departmentId, setDepartmentId] = useState<string>();
  const [level, setLevel] = useState<number>();
  const [query, setQuery] = useState('');
  const [freeOnly, setFreeOnly] = useState(SHOW_PARTNER_WEBSITE && params.free === '1');
  // Arriving from "Free courses" on Home turns the free filter on.
  const [freeParam, setFreeParam] = useState(params.free);
  if (params.free !== freeParam) {
    setFreeParam(params.free);
    if (SHOW_PARTNER_WEBSITE && params.free === '1') setFreeOnly(true);
  }

  const faculties = facultiesFor(track);
  const departments = facultyId ? departmentsFor(facultyId) : [];
  const levels = levelsFor({ track, facultyId, departmentId });
  const searching = query.trim().length > 0;
  const results = (
    searching ? filterCourses({ query }) : filterCourses({ track, facultyId, departmentId, level })
  ).filter((c) => !freeOnly || c.free);
  const trackInfo = getTrack(track);
  const exam = trackInfo?.kind === 'exam';

  return (
    <Screen tab={tab} header={tab ? <AppHeader /> : <StackHeader title="Past questions" subtitle="SchoolVault courses" />}>
      <Reveal>
        <View style={styles.title}>
          <AppText variant="display">Past Questions</AppText>
          <AppText variant="small">
            {SHOW_PARTNER_WEBSITE
              ? `${STATS.courses} courses · ${STATS.papers} papers with marking schemes on SchoolVault`
              : `${STATS.courses} courses · key points and practice quizzes`}
          </AppText>
        </View>
      </Reveal>

      {workspace !== 'lecturer' ? (
        <Reveal index={1}>
          <ListRow
            icon="timer"
            title="CBT practice and UTME simulator"
            subtitle="Timed UTME, practice by subject, question search, aggregate and subject checkers. Works offline."
            onPress={() => router.push('/cbt')}
          />
        </Reveal>
      ) : null}

      <Reveal index={1}>
        <TextField
          icon="search"
          placeholder="Search course code or title, e.g. MTH 101"
          value={query}
          onChangeText={setQuery}
          autoCapitalize="characters"
          autoCorrect={false}
          returnKeyType="search"
          clearButtonMode="while-editing"
          accessibilityLabel="Search courses"
        />
      </Reveal>

      {!searching ? (
        <Reveal index={2}>
          <Card style={styles.filters}>
            <Step label="Institution">
              {TRACKS.map((t) => (
                <Chip
                  key={t.slug}
                  label={t.short}
                  selected={track === t.slug}
                  onPress={() => {
                    setTrack(t.slug);
                    setFacultyId(undefined);
                    setDepartmentId(undefined);
                    setLevel(undefined);
                  }}
                />
              ))}
            </Step>
            <Step label={exam ? 'Subject group' : 'Faculty'}>
              {faculties.map((f) => (
                <Chip
                  key={f.id}
                  label={f.label}
                  selected={facultyId === f.id}
                  onPress={() => {
                    setFacultyId(facultyId === f.id ? undefined : f.id);
                    setDepartmentId(undefined);
                    setLevel(undefined);
                  }}
                />
              ))}
            </Step>
            {facultyId && departments.length > 1 ? (
              <Step label="Department" animated>
                {departments.map((d) => (
                  <Chip
                    key={d.id}
                    label={d.label}
                    selected={departmentId === d.id}
                    onPress={() => {
                      setDepartmentId(departmentId === d.id ? undefined : d.id);
                      setLevel(undefined);
                    }}
                  />
                ))}
              </Step>
            ) : null}
            {levels.length > 1 ? (
              <Step label="Level" animated>
                {levels.map((l) => (
                  <Chip key={l} label={levelLabel(l)} selected={level === l} onPress={() => setLevel(level === l ? undefined : l)} />
                ))}
              </Step>
            ) : null}
            <View style={styles.freeRow}>
              {SHOW_PARTNER_WEBSITE ? <Chip label="Free only" icon="free" selected={freeOnly} onPress={() => setFreeOnly(!freeOnly)} /> : null}
              {trackInfo?.note ? (
                <AppText variant="small" style={styles.note}>
                  {trackInfo.note}
                </AppText>
              ) : null}
            </View>
          </Card>
        </Reveal>
      ) : null}

      <View style={styles.resultsHead}>
        <AppText variant="heading">
          {results.length} {results.length === 1 ? 'course' : 'courses'}
        </AppText>
        {searching ? (
          <AppText variant="small">in every institution</AppText>
        ) : (
          <AppText variant="small">{trackInfo?.name}</AppText>
        )}
      </View>

      {results.length ? (
        <Animated.View layout={expandLayout(motion)} style={styles.list}>
          {results.map((course, i) => (
            <Reveal key={course.id} index={i}>
              <CourseRow course={course} />
            </Reveal>
          ))}
        </Animated.View>
      ) : (
        <EmptyState
          icon="search"
          title="No courses match"
          body={SHOW_PARTNER_WEBSITE ? 'Try fewer filters, or search the whole SchoolVault website.' : 'Try fewer filters.'}
          action={SHOW_PARTNER_WEBSITE ? 'Search on SchoolVault' : undefined}
          onAction={() => openPortal(query ? Website.search(query) : Website.browse, 'SchoolVault')}
        />
      )}

      {can('websiteAccess') ? (
        <ListRow
          icon="lockOpen"
          title={`₦${CODE_PRICE_NAIRA} opens ${CODE_USES} papers`}
          subtitle="Pay with OPay, card or transfer, or redeem an access code. Papers open in SchoolVault's secure reader."
          onPress={() => openPortal(Website.plans, 'Unlock papers')}
        />
      ) : null}
    </Screen>
  );
}

function Step({ label, children, animated }: { label: string; children: ReactNode; animated?: boolean }) {
  const colors = useColors();
  const styles = useStyles();
  const level = useMotion();
  return (
    <Animated.View
      entering={animated ? revealEntering(level) : undefined}
      exiting={animated ? FadeOut.duration(Motion.fast) : undefined}
      style={styles.step}>
      <AppText variant="caption" color={colors.textMuted} style={styles.stepLabel}>
        {label}
      </AppText>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        {children}
      </ScrollView>
    </Animated.View>
  );
}

const useStyles = createStyles((c) => ({
  title: { gap: space.xs, marginTop: Spacing.sm },
  filters: { gap: Spacing.md, paddingHorizontal: 0 },
  step: { gap: Spacing.sm },
  stepLabel: { paddingHorizontal: Spacing.lg },
  chips: { gap: Spacing.sm, paddingHorizontal: Spacing.lg },
  freeRow: { flexDirection: 'row', alignItems: 'center', gap: Spacing.md, paddingHorizontal: Spacing.lg },
  note: { flex: 1 },
  resultsHead: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between' },
  list: { gap: Spacing.md },
}));
