/**
 * ScopePicker: choosing what a question package covers — its exams, the JAMB course or the WAEC /
 * NECO track, the subjects, and up to N verified past-paper years per subject. Used when buying a
 * package for yourself and when redeeming a package code. The server checks the same rules again
 * (sv_scope_snapshot) before anything is paid for or redeemed. The student's saved course and class
 * (Course & subjects) fill in the subjects that have verified papers; nothing else is guessed, so
 * the student still chooses any subject the course leaves open.
 */
import { useState } from 'react';
import { View } from 'react-native';

import { CoursePickRow } from '@/components/applicant/course-picker';
import { Icon } from '@/components/icon';
import { AppText } from '@/components/text';
import { SectionHeader } from '@/components/ui';
import { useAdmissionChoice } from '@/services/admissionChoice';
import { nameOf, TRACKS, type Catalogue, type PackageExam, type PackageProduct, type Scope, type ScopeExam, type Track } from '@/services/applicant/orders';
import { createStyles, useTokens } from '@/theme';
import { moduleAccent, radius, space, tint } from '@/theme/tokens';
import { Chip, ChipWrap } from '@/ui/chip';
import { PressableScale } from '@/ui/pressable-scale';
import { SegmentedPills } from '@/ui/segmented-pills';
import { StatusBanner } from '@/ui/status-banner';
import { courseById, fillCourse, ssceSubjectsOf, STREAM_PRESETS, type AdmissionChoice } from '@/utils/admissionChoice';
import { UTME_SUBJECTS, type CourseRule } from '@/utils/utme';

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

/** What a fresh choice can be filled in from: the student's saved course and class, and the verified papers. */
export type Prefill = { choice: AdmissionChoice; papers: Papers | null; maxYears: number; tracks: Catalogue['tracks'] };

/** "A, B and C". */
function join(names: string[]) {
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** A subject with its newest verified years, up to the limit. */
function newest(verified: Record<string, number[]>, subject: string, maxYears: number) {
  return { subject, years: (verified[subject] ?? []).slice(0, maxYears) };
}

/** The usual subjects of a class for this exam: the student's own if it's their saved class, else the class's usual ones. */
function classSubjects(track: Track, saved: AdmissionChoice | null, allowed: string[]) {
  const usual = saved?.stream === track ? ssceSubjectsOf(saved) : STREAM_PRESETS[track];
  return usual.filter((s) => allowed.includes(s));
}

/**
 * An exam's entry in a fresh choice: English already in for JAMB. With the student's saved course
 * (JAMB) or class (WAEC, NECO), their subjects that have verified papers, each with its newest years.
 */
export function freshExam(rule: PackageExam, prefill?: Prefill): ScopeExam {
  const base: ScopeExam = { exam: rule.exam, subjects: rule.required.map((subject) => ({ subject, years: [] })) };
  if (!prefill) return base;
  const verified = prefill.papers?.[rule.exam] ?? {};
  const has = (s: string) => (verified[s]?.length ?? 0) > 0;
  const fill = (subjects: string[]) => [...new Set([...rule.required, ...subjects])].slice(0, rule.maxSubjects).map((s) => newest(verified, s, prefill.maxYears));
  if (rule.rule === 'jamb_course') {
    const course = courseById(prefill.choice.courseId);
    if (!course) return base;
    return { ...base, course: course.id, subjects: fill(fillCourse(course, { keep: prefill.choice.utme, canUse: has, guess: false }).subjects) };
  }
  if (rule.rule === 'track') {
    const track = prefill.choice.stream;
    if (!track) return base;
    return { ...base, track, subjects: fill(classSubjects(track, prefill.choice, prefill.tracks[track] ?? []).filter(has)) };
  }
  return base;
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
  const { choice: saved } = useAdmissionChoice();
  const multi = product.exams.length > 1;
  const chosen = new Map(scope.exams.map((e) => [e.exam, e]));

  const toggleExam = (rule: PackageExam) => {
    if (chosen.has(rule.exam)) onChange({ exams: scope.exams.filter((e) => e.exam !== rule.exam) });
    else onChange({ exams: [...scope.exams, freshExam(rule, { choice: saved, papers, maxYears: product.maxYears ?? 1, tracks: catalogue.tracks })] });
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
        return <ExamChoice key={exam} rule={rule} entry={entry} maxYears={product.maxYears ?? 1} catalogue={catalogue} papers={papers} saved={saved} onChange={putExam} />;
      })}
    </View>
  );
}

function ExamChoice({
  rule,
  entry,
  maxYears,
  catalogue,
  papers,
  saved,
  onChange,
}: {
  rule: PackageExam;
  entry: ScopeExam;
  maxYears: number;
  catalogue: Props['catalogue'];
  papers: Papers;
  saved: AdmissionChoice;
  onChange: (next: ScopeExam) => void;
}) {
  const { color } = useTokens();
  const styles = useStyles();
  const [note, setNote] = useState<string | null>(null);
  const offered = subjectsFor(rule, entry, catalogue, papers);
  const verified = papers[rule.exam] ?? {};
  const picked = entry.subjects.map((s) => s.subject);
  const has = (s: string) => (verified[s]?.length ?? 0) > 0;
  const names = (slugs: string[]) => join(slugs.map((s) => nameOf(catalogue, s)));
  /** Keeps the years already chosen for a subject; a new one starts with its newest years. */
  const withYears = (subjects: string[]) => {
    const chosenYears = new Map(entry.subjects.map((s) => [s.subject, s.years]));
    return subjects.map((subject) => (chosenYears.has(subject) ? { subject, years: chosenYears.get(subject) ?? [] } : newest(verified, subject, maxYears)));
  };

  // Choosing a course fills in the subjects it needs (those with verified papers); the rest stay the student's choice.
  const pickCourse = (course: CourseRule) => {
    const keep = picked.filter((s) => !rule.required.includes(s));
    const fill = fillCourse(course, { keep, canUse: has, guess: false });
    const subjects = [...new Set([...rule.required, ...fill.subjects])].slice(0, rule.maxSubjects);
    onChange({ ...entry, course: course.id, subjects: withYears(subjects) });
    const dropped = keep.filter((s) => !subjects.includes(s));
    const missing = course.required.filter((s) => !has(s));
    const lines = [
      dropped.length ? `${names(dropped)} ${dropped.length === 1 ? "doesn't" : "don't"} fit ${course.name}, so ${dropped.length === 1 ? 'it was' : 'they were'} taken out.` : '',
      missing.length ? `${names(missing)} ${missing.length === 1 ? 'has' : 'have'} no verified ${rule.title} past papers yet, so ${missing.length === 1 ? 'it' : 'they'} can't be added.` : '',
      subjects.length < rule.maxSubjects ? `Choose ${rule.maxSubjects - subjects.length === 1 ? 'one more subject' : `${rule.maxSubjects - subjects.length} more subjects`} below.` : '',
    ].filter(Boolean);
    setNote(lines.length ? lines.join(' ') : null);
  };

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

  // Choosing a class keeps the subjects it allows and adds its usual ones (the student's own for their saved class).
  const chooseTrack = (track: Track) => {
    setNote(null);
    const allowed = catalogue.tracks[track] ?? [];
    const kept = picked.filter((s) => allowed.includes(s) || rule.required.includes(s));
    const usual = classSubjects(track, saved, allowed);
    const subjects = [...new Set([...rule.required, ...kept, ...usual.filter(has)])].slice(0, rule.maxSubjects);
    onChange({ ...entry, track, subjects: withYears(subjects) });
    const missing = usual.filter((s) => !has(s));
    if (missing.length) setNote(`${names(missing)} ${missing.length === 1 ? 'has' : 'have'} no verified ${rule.title} past papers yet, so ${missing.length === 1 ? 'it was' : 'they were'} left out.`);
  };

  const range = rule.minSubjects === rule.maxSubjects ? `${rule.maxSubjects} subjects` : rule.minSubjects > 1 ? `${rule.minSubjects} to ${rule.maxSubjects} subjects` : `up to ${rule.maxSubjects} subjects`;

  return (
    <View style={styles.wrap}>
      <SectionHeader title={`${rule.title} · ${range}`} />
      {rule.rule === 'jamb_course' ? (
        <CoursePickRow
          courseId={entry.course ?? null}
          subjects={picked.filter((s) => s !== 'english')}
          onPick={pickCourse}
          placeholder="Choose your course"
          hint="Its subjects are filled in and checked, as in the JAMB brochure"
        />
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
