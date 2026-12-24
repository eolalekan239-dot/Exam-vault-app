/**
 * ScopePicker: choosing what a question package covers — its exams, the JAMB course or the WAEC /
 * NECO track, the subjects, and up to N verified past-paper years per subject. Used when buying a
 * package for yourself and when redeeming a package code. The server checks the same rules again
 * (sv_scope_snapshot) before anything is paid for or redeemed.
 */
import { useState } from 'react';
import { View } from 'react-native';

import { Icon } from '@/components/icon';
import { AppText } from '@/components/text';
import { ListRow, SectionHeader } from '@/components/ui';
import { JAMB_COURSES, nameOf, OTHER_COURSE, TRACKS, type Catalogue, type PackageExam, type PackageProduct, type Scope, type ScopeExam, type Track } from '@/services/applicant/orders';
import { createStyles, useTokens } from '@/theme';
import { moduleAccent, radius, space, tint } from '@/theme/tokens';
import { BottomSheet } from '@/ui/bottom-sheet';
import { Chip, ChipWrap } from '@/ui/chip';
import { PressableScale } from '@/ui/pressable-scale';
import { SegmentedPills } from '@/ui/segmented-pills';
import { StatusBanner } from '@/ui/status-banner';
import { describeRule, UTME_SUBJECTS } from '@/utils/utme';

const ACCENT = moduleAccent.admission;

export type Papers = Record<string, Record<string, number[]>>;

type Props = {
  product: Pick<PackageProduct, 'exams' | 'maxYears' | 'title'>;
  rules: PackageExam[];
  catalogue: Pick<Catalogue, 'tracks' | 'names'>;
  papers: Papers;
  scope: Scope;
  onChange: (scope: Scope) => void;
};

/** An exam's entry in a fresh choice: English already in for JAMB. */
export function freshExam(rule: PackageExam): ScopeExam {
  return { exam: rule.exam, subjects: rule.required.map((subject) => ({ subject, years: [] })) };
}

/** What the subject chips offer for an exam: its track's subjects, the UTME list, or the subjects with papers. */
function subjectsFor(rule: PackageExam, entry: ScopeExam, catalogue: Props['catalogue'], papers: Papers) {
  if (rule.rule === 'track') return entry.track ? catalogue.tracks[entry.track] ?? [] : [];
  if (rule.rule === 'jamb_course') return ['english', ...UTME_SUBJECTS.map((s) => s.slug)];
  return Object.keys(papers[rule.exam] ?? {}).sort();
}

export function ScopePicker({ product, rules, catalogue, papers, scope, onChange }: Props) {
  const { color } = useTokens();
  const styles = useStyles();
  const multi = product.exams.length > 1;
  const chosen = new Map(scope.exams.map((e) => [e.exam, e]));

  const toggleExam = (rule: PackageExam) => {
    if (chosen.has(rule.exam)) onChange({ exams: scope.exams.filter((e) => e.exam !== rule.exam) });
    else onChange({ exams: [...scope.exams, freshExam(rule)] });
  };
  const putExam = (next: ScopeExam) => onChange({ exams: scope.exams.map((e) => (e.exam === next.exam ? next : e)) });

  return (
    <View style={styles.wrap}>
      {multi ? (
        <>
          <SectionHeader title="Exams" />
          <AppText variant="small" color={color.textMuted}>
            Choose the exams you’re preparing for. You can add more than one.
          </AppText>
          <View style={styles.list}>
            {product.exams.map((exam) => {
              const rule = rules.find((r) => r.exam === exam);
              if (!rule) return null;
              const on = chosen.has(exam);
              return (
                <PressableScale
                  key={exam}
                  onPress={() => rule.available && toggleExam(rule)}
                  disabled={!rule.available}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: on, disabled: !rule.available }}
                  accessibilityLabel={rule.available ? rule.title : `${rule.title}, not available yet`}
                  style={[styles.exam, on && { backgroundColor: tint(ACCENT, 0.16) }, !rule.available && styles.off]}>
                  <Icon name={on ? 'checkCircle' : 'circle'} size={20} color={rule.available ? color.text : color.textMuted} />
                  <View style={styles.flex}>
                    <AppText variant="bodyStrong" color={rule.available ? color.text : color.textMuted}>
                      {rule.title}
                    </AppText>
                    {!rule.available ? (
                      <AppText variant="caption" color={color.textMuted}>
                        {rule.reason ?? 'Not available yet.'}
                      </AppText>
                    ) : null}
                  </View>
                </PressableScale>
              );
            })}
          </View>
        </>
      ) : null}
      {product.exams.map((exam) => {
        const rule = rules.find((r) => r.exam === exam);
        const entry = chosen.get(exam);
        if (!rule || !entry || !rule.available) return null;
        return <ExamChoice key={exam} rule={rule} entry={entry} maxYears={product.maxYears ?? 1} catalogue={catalogue} papers={papers} onChange={putExam} />;
      })}
    </View>
  );
}

function ExamChoice({ rule, entry, maxYears, catalogue, papers, onChange }: { rule: PackageExam; entry: ScopeExam; maxYears: number; catalogue: Props['catalogue']; papers: Papers; onChange: (next: ScopeExam) => void }) {
  const { color } = useTokens();
  const styles = useStyles();
  const [note, setNote] = useState<string | null>(null);
  const [courses, setCourses] = useState(false);
  const offered = subjectsFor(rule, entry, catalogue, papers);
  const verified = papers[rule.exam] ?? {};
  const picked = entry.subjects.map((s) => s.subject);
  const course = JAMB_COURSES.find((c) => c.id === entry.course);

  const toggleSubject = (subject: string) => {
    setNote(null);
    if (rule.required.includes(subject)) {
      setNote(`${nameOf(catalogue, subject)} is part of every ${rule.title} package.`);
      return;
    }
    if (picked.includes(subject)) {
      onChange({ ...entry, subjects: entry.subjects.filter((s) => s.subject !== subject) });
      return;
    }
    if (!(verified[subject]?.length ?? 0)) {
      setNote(`There are no verified ${rule.title} ${nameOf(catalogue, subject)} past papers yet, so it can't be added.`);
      return;
    }
    if (picked.length >= rule.maxSubjects) {
      setNote(rule.minSubjects === rule.maxSubjects ? `${rule.title} has ${rule.maxSubjects} subjects: remove one to swap it.` : `Choose up to ${rule.maxSubjects} subjects.`);
      return;
    }
    // A subject starts with its newest verified years, up to the limit.
    onChange({ ...entry, subjects: [...entry.subjects, { subject, years: (verified[subject] ?? []).slice(0, maxYears) }] });
  };

  const toggleYear = (subject: string, year: number) => {
    setNote(null);
    onChange({
      ...entry,
      subjects: entry.subjects.map((s) => {
        if (s.subject !== subject) return s;
        if (s.years.includes(year)) return { ...s, years: s.years.filter((y) => y !== year) };
        if (s.years.length >= maxYears) {
          setNote(`Choose up to ${maxYears} years for each subject: remove one to swap it.`);
          return s;
        }
        return { ...s, years: [...s.years, year].sort((a, b) => b - a) };
      }),
    });
  };

  const chooseTrack = (track: Track) => {
    const allowed = new Set(catalogue.tracks[track] ?? []);
    onChange({ ...entry, track, subjects: entry.subjects.filter((s) => allowed.has(s.subject) || rule.required.includes(s.subject)) });
  };

  const range = rule.minSubjects === rule.maxSubjects ? `${rule.maxSubjects} subjects` : rule.minSubjects > 1 ? `${rule.minSubjects} to ${rule.maxSubjects} subjects` : `up to ${rule.maxSubjects} subjects`;

  return (
    <View style={styles.wrap}>
      <SectionHeader title={`${rule.title} · ${range}`} />
      {rule.rule === 'jamb_course' ? (
        <>
          <ListRow
            icon="school"
            accent={ACCENT}
            title={course ? course.name : 'Choose your course'}
            subtitle={course ? (course.id === OTHER_COURSE.id ? 'Use of English and any three subjects' : describeRule(course)) : 'Your subjects are checked against the course, as in the JAMB brochure'}
            onPress={() => setCourses(true)}
          />
          <BottomSheet visible={courses} onClose={() => setCourses(false)} title="Your course" subtitle="The course decides which UTME subjects fit." snapPoints={[0.8]}>
            <View style={styles.list}>
              {JAMB_COURSES.map((c) => {
                const on = c.id === entry.course;
                return (
                  <PressableScale
                    key={c.id}
                    onPress={() => {
                      onChange({ ...entry, course: c.id });
                      setCourses(false);
                    }}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: on }}
                    style={[styles.exam, on && { backgroundColor: tint(ACCENT, 0.16) }]}>
                    <Icon name={on ? 'checkCircle' : 'circle'} size={20} color={color.text} />
                    <View style={styles.flex}>
                      <AppText variant="bodyStrong">{c.name}</AppText>
                      <AppText variant="caption" color={color.textMuted}>
                        {c.id === OTHER_COURSE.id ? 'Use of English and any three subjects' : describeRule(c)}
                      </AppText>
                    </View>
                  </PressableScale>
                );
              })}
            </View>
          </BottomSheet>
        </>
      ) : null}
      {rule.rule === 'track' ? (
        <SegmentedPills options={TRACKS.map((t) => ({ value: t.value, label: t.label }))} value={entry.track ?? null} onChange={chooseTrack} stretch accessibilityLabel={`${rule.title} track`} />
      ) : null}
      {rule.rule === 'track' && !entry.track ? (
        <AppText variant="small" color={color.textMuted}>
          Choose your class: Science, Arts or Commercial.
        </AppText>
      ) : offered.length ? (
        <ChipWrap>
          {offered.map((subject) => {
            const has = (verified[subject]?.length ?? 0) > 0;
            return (
              <Chip
                key={subject}
                label={nameOf(catalogue, subject)}
                icon={has ? undefined : 'clock'}
                selected={picked.includes(subject)}
                accent={ACCENT}
                onPress={() => toggleSubject(subject)}
              />
            );
          })}
        </ChipWrap>
      ) : (
        <StatusBanner tone="info" label={`No ${rule.title} past papers have been verified yet.`} />
      )}
      {offered.some((s) => !(verified[s]?.length ?? 0)) ? (
        <AppText variant="caption" color={color.textMuted}>
          Subjects with a clock have no verified past papers yet.
        </AppText>
      ) : null}
      {note ? <StatusBanner tone="info" label={note} /> : null}
      {entry.subjects.map((s) => {
        const years = verified[s.subject] ?? [];
        return (
          <View key={s.subject} style={styles.subject}>
            <View style={styles.row}>
              <AppText variant="bodyStrong" style={styles.flex}>
                {nameOf(catalogue, s.subject)}
              </AppText>
              <AppText variant="caption" color={color.textMuted}>
                {s.years.length} of {maxYears} years
              </AppText>
            </View>
            {years.length ? (
              <ChipWrap>
                {years.map((year) => (
                  <Chip key={year} label={String(year)} selected={s.years.includes(year)} accent={ACCENT} onPress={() => toggleYear(s.subject, year)} />
                ))}
              </ChipWrap>
            ) : (
              <AppText variant="caption" color={color.textMuted}>
                No verified past papers yet.
              </AppText>
            )}
          </View>
        );
      })}
    </View>
  );
}

const useStyles = createStyles((c) => ({
  wrap: { gap: space.sm },
  list: { gap: space.sm },
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  exam: { flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md, borderRadius: radius.input, backgroundColor: c.surfaceRaised },
  off: { opacity: 0.7 },
  subject: { gap: space.xs, padding: space.md, borderRadius: radius.input, backgroundColor: c.surfaceRaised },
}));
