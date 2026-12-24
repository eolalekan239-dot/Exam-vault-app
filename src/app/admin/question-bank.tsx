import { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';

import { Screen, StackHeader } from '@/components/screen';
import { SocialGate } from '@/components/social';
import { AppText } from '@/components/text';
import { EmptyState } from '@/components/ui';
import { syncAlocCatalogue, verifiedPapers, type CatalogueExam, type CatalogueResult } from '@/services/applicant/bank';
import { loadCatalogue, type PackageExam } from '@/services/applicant/orders';
import { isAppAdmin } from '@/services/schoolPhotoReview';
import { toSocialError } from '@/services/social/client';
import { createStyles, useTokens } from '@/theme';
import { space } from '@/theme/tokens';
import { StatusPill } from '@/ui/badges';
import { Button } from '@/ui/button';
import { Card } from '@/ui/card';
import { PageSkeleton } from '@/ui/skeleton';
import { StatusBanner } from '@/ui/status-banner';

/**
 * Admins: which entry-exam past papers are verified (the years a package can be bought or
 * redeemed for), and a button per exam that reads ALOC's list of papers through the
 * question-bank function and records the ones with enough questions. The ALOC key stays on the
 * server (ALOC_ACCESS_TOKEN); nothing here can make an exam available or put a package on sale.
 */
export default function QuestionBankAdminScreen() {
  return (
    <Screen header={<StackHeader title="Question bank" ai={false} />}>
      <SocialGate needProfile={false} intro="Sign in with your admin account to manage the question bank.">
        <AdminOnly />
      </SocialGate>
    </Screen>
  );
}

function AdminOnly() {
  const [admin, setAdmin] = useState<boolean | null>(null);
  useEffect(() => {
    let alive = true;
    isAppAdmin()
      .then((yes) => alive && setAdmin(yes))
      .catch(() => alive && setAdmin(false));
    return () => {
      alive = false;
    };
  }, []);
  if (admin === null) return <PageSkeleton label="Checking your account…" />;
  if (!admin) {
    return (
      <EmptyState
        icon="lock"
        title="For School Vault admins"
        body="Only admins can manage the question bank. An admin is added once in the Supabase SQL Editor."
      />
    );
  }
  return <Bank />;
}

const EXAMS: { exam: CatalogueExam; title: string }[] = [
  { exam: 'JAMB', title: 'JAMB/UTME' },
  { exam: 'WAEC', title: 'WAEC' },
  { exam: 'NECO', title: 'NECO' },
  { exam: 'POST_UTME', title: 'Post-UTME' },
];

type Counts = { papers: number; subjects: number; ready: number };

function Bank() {
  const { color } = useTokens();
  const styles = useStyles();
  const [counts, setCounts] = useState<Partial<Record<CatalogueExam, Counts>> | null>(null);
  const [exams, setExams] = useState<PackageExam[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<CatalogueExam | null>(null);
  const [result, setResult] = useState<{ exam: CatalogueExam; result: CatalogueResult } | null>(null);

  const load = useCallback(() => {
    setError(null);
    Promise.all([
      Promise.all(EXAMS.map(async ({ exam }) => [exam, await verifiedPapers(exam)] as const)),
      loadCatalogue().then((c) => c.exams),
    ])
      .then(([lists, rules]) => {
        const next: Partial<Record<CatalogueExam, Counts>> = {};
        for (const [exam, papers] of lists) next[exam] = { papers: papers.length, subjects: new Set(papers.map((p) => p.subject)).size, ready: papers.filter((p) => p.ready).length };
        setCounts(next);
        setExams(rules);
      })
      .catch((e: unknown) => setError(toSocialError(e).message));
  }, []);
  useEffect(() => {
    const timer = setTimeout(load, 0);
    return () => clearTimeout(timer);
  }, [load]);

  const read = async (exam: CatalogueExam) => {
    setBusy(exam);
    setError(null);
    setResult(null);
    try {
      setResult({ exam, result: await syncAlocCatalogue(exam) });
      load();
    } catch (e) {
      setError(toSocialError(e).message);
    } finally {
      setBusy(null);
    }
  };

  if (!counts && !error) return <PageSkeleton label="Counting verified past papers…" />;

  return (
    <View style={styles.page}>
      <AppText variant="small" color={color.textMuted}>
        A package can only be bought or redeemed for verified papers. Read ALOC’s list to record JAMB, WAEC and NECO papers that have at least 20 questions. Each paper’s questions are copied into the bank the first time a student needs them.
      </AppText>
      {error ? <StatusBanner tone="danger" label={error} onPress={load} detail="Tap to try again" /> : null}
      {result ? <ResultBanner exam={result.exam} result={result.result} /> : null}
      {EXAMS.map(({ exam, title }) => {
        const c = counts?.[exam];
        const rule = exams.find((e) => e.exam === exam);
        return (
          <Card key={exam} style={styles.card}>
            <View style={styles.pills}>
              <StatusPill label={title} tone="info" dot={false} />
              <StatusPill label={rule?.available ? 'Open for packages' : 'Not available yet'} tone={rule?.available ? 'success' : 'neutral'} dot={false} />
            </View>
            <AppText variant="bodyStrong">
              {c ? `${c.papers} verified ${c.papers === 1 ? 'paper' : 'papers'} in ${c.subjects} ${c.subjects === 1 ? 'subject' : 'subjects'}` : 'Not counted'}
            </AppText>
            <AppText variant="small" color={color.textMuted}>
              {c ? `${c.ready} copied into the bank so far.` : 'The count couldn’t be read.'}
              {exam === 'POST_UTME' ? ' Post-UTME papers are listed for you to check: add the real ones in the Supabase Table Editor (applicant_papers).' : ''}
            </AppText>
            <Button label="Read ALOC’s list" icon="sync" compact loading={busy === exam} disabled={!!busy} onPress={() => void read(exam)} />
          </Card>
        );
      })}
      <AppText variant="caption" color={color.textMuted}>
        Opening an exam for packages, and putting packages on sale, are done in Supabase: see docs/applicant-packages-step2.md.
      </AppText>
    </View>
  );
}

function ResultBanner({ exam, result }: { exam: CatalogueExam; result: CatalogueResult }) {
  const title = EXAMS.find((e) => e.exam === exam)?.title ?? exam;
  const found = `ALOC lists ${result.papers} ${title} ${result.papers === 1 ? 'paper' : 'papers'} in ${result.subjects} ${result.subjects === 1 ? 'subject' : 'subjects'}.`;
  if (!result.recorded) return <StatusBanner tone="warning" label={found} detail={result.note ?? undefined} />;
  const r = result.recorded;
  const detail = [`${r.added} added, ${r.updated} updated`, r.tooSmall ? `${r.tooSmall} under 20 questions left out` : '', r.skipped ? `${r.skipped} skipped` : '', result.missing.length ? `not on ALOC: ${result.missing.join(', ')}` : '']
    .filter(Boolean)
    .join(' · ');
  return <StatusBanner tone="success" label={found} detail={detail} />;
}

const useStyles = createStyles(() => ({
  page: { gap: space.md },
  card: { gap: space.sm },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: space.xs },
}));
