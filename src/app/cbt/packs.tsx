import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ScrollView, View } from 'react-native';

import { subjectShort } from '@/components/cbt';
import { Icon } from '@/components/icon';
import { Reveal } from '@/components/motion';
import { PressableScale } from '@/components/pressable-scale';
import { Screen, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { Badge, Card, Chip, GhostButton, PrimaryButton, IconButton, SectionHeader, TextField } from '@/components/ui';
import { Radius, Spacing } from '@/constants/theme';
import {
  ALOC_EXAMS,
  appAlocKey,
  deleteQuestions,
  fetchAloc,
  fetchPackFromUrl,
  getAlocKey,
  loadQuestions,
  makePackMeta,
  pickPackFile,
  saveQuestions,
  setAlocKey,
  starterPack,
  subjectName,
  SUBJECTS,
  type AlocExam,
  type BankQuestion,
} from '@/services/questionBank';
import { addPickedFile } from '@/services/notebook/add';
import { notebookToAddTo } from '@/services/notebook/notebooks';
import { isOtherDocument, shareJsonFile } from '@/services/sharing';
import { useWorkspace } from '@/hooks/use-workspace';
import { useStore } from '@/store/app-store';
import type { PackMeta, PackSource } from '@/store/types';
import { createStyles, useColors } from '@/theme';
import { confirmAction } from '@/utils/confirm';
import { AUTOFILL_OFF } from '@/utils/autofill';
import { haptic } from '@/utils/haptics';
import { hostOf, openPortal } from '@/utils/portal';
import { timeAgo } from '@/utils/time';
import { accents, moduleAccent, space } from '@/theme/tokens';

/** CBT practice and exams are amber. */
const CBT = accents[moduleAccent.cbt];

const SOURCE_LABEL: Record<PackSource, string> = {
  bundled: 'Ships with SchoolVault',
  aloc: 'From ALOC',
  url: 'From a link',
  file: 'From a file',
  store: 'From the storefront',
  written: 'Written on this phone',
  bank: 'From the SchoolVault question bank',
};
const EXAM_LABEL: Record<AlocExam, string> = { jamb: 'JAMB (UTME)', waec: 'WAEC', neco: 'NECO', post_utme: 'Post-UTME' };
const ALOC_COUNTS = [15, 30, 45];

type Status = { tone: 'success' | 'danger'; text: string } | null;

/** Question packs: what's on the phone, and adding more from ALOC, a link or a file. */
export default function PacksScreen() {
  const styles = useStyles();
  const colors = useColors();
  const { data, dispatch } = useStore();
  // ALOC's JAMB, WAEC, NECO and Post-UTME downloads are the Applicant workspace's (and everyone's before one is picked).
  const entry = useWorkspace().can('entryExams');
  const starter = starterPack().meta;
  const packs = [starter, ...data.packs];

  // ALOC
  const [keySaved, setKeySaved] = useState<boolean | null>(null);
  // SchoolVault's own ALOC key (set when the app is built): with it, no key of one's own is needed.
  const shared = !!appAlocKey();
  const [ownKeyForm, setOwnKeyForm] = useState(false);
  const [keyText, setKeyText] = useState('');
  const [alocSubject, setAlocSubject] = useState('english');
  const [exam, setExam] = useState<AlocExam>('jamb');
  const [year, setYear] = useState('');
  const [alocCount, setAlocCount] = useState(30);
  // Link
  const [link, setLink] = useState('');
  const [busy, setBusy] = useState<'aloc' | 'link' | 'file' | null>(null);
  const [status, setStatus] = useState<Status>(null);

  useEffect(() => {
    let current = true;
    getAlocKey().then((key) => {
      if (current) setKeySaved(!!key);
    });
    return () => {
      current = false;
    };
  }, []);

  const addPack = async (meta: PackMeta, questions: BankQuestion[]) => {
    await saveQuestions(meta.id, questions);
    dispatch({ type: 'savePack', pack: meta });
    haptic.success();
  };

  const saveKey = async () => {
    const key = keyText.trim();
    if (key.length < 8) {
      setStatus({ tone: 'danger', text: 'That key looks too short. Copy the whole key from your ALOC dashboard.' });
      return;
    }
    await setAlocKey(key);
    setKeyText('');
    setKeySaved(true);
    setOwnKeyForm(false);
    setStatus({ tone: 'success', text: 'ALOC key saved in secure storage on this phone.' });
  };

  const removeKey = async () => {
    if (!(await confirmAction('Remove your ALOC key?', 'Packs you downloaded stay on this phone.', 'Remove'))) return;
    await setAlocKey(null);
    setKeySaved(false);
    setStatus(null);
  };

  const downloadAloc = async () => {
    const key = (await getAlocKey()) ?? appAlocKey();
    if (!key) {
      setKeySaved(false);
      return;
    }
    const y = Number(year);
    if (year && (!Number.isInteger(y) || y < 1978 || y > new Date().getFullYear())) {
      setStatus({ tone: 'danger', text: 'Enter a year like 2015, or leave it empty for mixed years.' });
      return;
    }
    setBusy('aloc');
    setStatus(null);
    const result = await fetchAloc({ key, subject: alocSubject, exam, year: y || undefined, count: alocCount });
    if (result.questions.length) {
      const title = `${subjectName(alocSubject)} · ${EXAM_LABEL[exam]}${y ? ` ${y}` : ''}`;
      const meta = makePackMeta(`aloc-${alocSubject}-${exam}-${y || 'mixed'}-${Date.now().toString(36)}`, title, result.questions, 'aloc', 'aloc.com.ng', exam);
      await addPack(meta, result.questions);
      setStatus({
        tone: 'success',
        text: `Added ${result.questions.length} ${subjectName(alocSubject)} questions.${result.creditsRemaining !== undefined ? ` ALOC credits left: ${result.creditsRemaining}.` : ''}${result.error ? ` (${result.error})` : ''}`,
      });
    } else {
      setStatus({ tone: 'danger', text: result.error ?? 'ALOC sent no questions for that choice. Try another year or exam.' });
    }
    setBusy(null);
  };

  const importLink = async () => {
    setBusy('link');
    setStatus(null);
    const parsed = await fetchPackFromUrl(link);
    if (parsed.error || !parsed.questions.length) {
      setStatus({ tone: 'danger', text: parsed.error ?? 'No questions found at that link.' });
    } else {
      const meta = makePackMeta(`url-${Date.now().toString(36)}`, parsed.title || `Questions from ${hostOf(link.trim())}`, parsed.questions, 'url', link.trim());
      await addPack(meta, parsed.questions);
      setLink('');
      setStatus({ tone: 'success', text: `Added ${parsed.questions.length} questions${parsed.skipped ? ` (${parsed.skipped} skipped: incomplete)` : ''}.` });
    }
    setBusy(null);
  };

  const importFile = async () => {
    setBusy('file');
    setStatus(null);
    const parsed = await pickPackFile();
    if (parsed) {
      if ((parsed.error || !parsed.questions.length) && isOtherDocument(parsed.file)) {
        // Lecture notes or a PDF of past questions: the Study Notebook can read it and make a quiz from it.
        const add = await confirmAction(
          "That isn't a question pack",
          `Add "${parsed.name}" to your Study Notebook instead? SchoolVault AI can make practice questions from it there.`,
          'Add to notebook',
          false,
        );
        if (add) {
          const notebookId = notebookToAddTo(data.notebook, dispatch);
          const outcome = await addPickedFile(parsed.file, { notebookId, sources: data.notebook.sources, dispatch, now: Date.now() });
          if (outcome.ok) {
            dispatch({ type: 'selectNotebookSources', ids: [outcome.source.id] });
            setBusy(null);
            router.push({ pathname: '/notebook/[id]', params: { id: notebookId } });
            return;
          }
          setStatus({ tone: 'danger', text: outcome.problem });
        }
      } else if (parsed.error || !parsed.questions.length) {
        setStatus({ tone: 'danger', text: parsed.error ?? 'No questions found in that file.' });
      } else {
        const meta = makePackMeta(`file-${Date.now().toString(36)}`, parsed.title || parsed.name.replace(/\.json$/i, ''), parsed.questions, 'file', parsed.name);
        await addPack(meta, parsed.questions);
        setStatus({ tone: 'success', text: `Added ${parsed.questions.length} questions from ${parsed.name}.` });
      }
    }
    setBusy(null);
  };

  const sharePack = async (pack: PackMeta) => {
    const questions = await loadQuestions(pack.id);
    const outcome = await shareJsonFile(`SchoolVault ${pack.title}`, { format: 'examvault-pack/1', title: pack.title, questions }, `Share ${pack.title}`);
    if (outcome === 'unavailable' || outcome === 'failed') setStatus({ tone: 'danger', text: "Sharing isn't available on this device." });
  };

  const removePack = async (pack: PackMeta) => {
    if (!(await confirmAction(`Delete ${pack.title}?`, `Its ${pack.count} questions will be removed from this phone.`))) return;
    await deleteQuestions(pack.id);
    dispatch({ type: 'removePack', id: pack.id });
  };

  return (
    <Screen header={<StackHeader title="Question packs" subtitle={`${packs.reduce((n, p) => n + p.count, 0)} questions on this phone`} />}>
      {status ? (
        <Reveal>
          <View style={[styles.status, { backgroundColor: status.tone === 'success' ? colors.successSoft : colors.dangerSoft }]}>
            <Icon name={status.tone === 'success' ? 'checkCircle' : 'info'} size={16} color={status.tone === 'success' ? colors.success : colors.danger} />
            <AppText variant="small" color={colors.text} style={styles.flex}>
              {status.text}
            </AppText>
          </View>
        </Reveal>
      ) : null}

      <SectionHeader title="On this phone" />
      {packs.map((pack, i) => (
        <Reveal key={pack.id} index={i}>
          <View style={styles.pack}>
            <View style={styles.row}>
              <AppText variant="bodyStrong" style={styles.flex} numberOfLines={2}>
                {pack.title}
              </AppText>
              <Badge label={`${pack.count}`} tone="muted" />
            </View>
            <AppText variant="small">
              {pack.subjects.map(subjectShort).join(' · ')} · {SOURCE_LABEL[pack.source]}
              {pack.addedAt ? ` · ${timeAgo(pack.addedAt)}` : ''}
            </AppText>
            <View style={styles.row}>
              <PressableScale
                onPress={() =>
                  router.push({ pathname: '/cbt/exam', params: { mode: 'practice', pack: pack.id, subjects: pack.subjects.join(','), count: '40' } })
                }
                accessibilityLabel={`Practise ${pack.title}`}
                hitSlop={6}
                style={styles.action}>
                <Icon name="play" size={14} color={CBT.fg} />
                <AppText variant="smallStrong" color={CBT.fg}>
                  Practise
                </AppText>
              </PressableScale>
              <PressableScale onPress={() => sharePack(pack)} accessibilityLabel={`Share ${pack.title} as a file`} hitSlop={6} style={styles.action}>
                <Icon name="share" size={14} color={CBT.fg} />
                <AppText variant="smallStrong" color={CBT.fg}>
                  Share file
                </AppText>
              </PressableScale>
              {pack.source !== 'bundled' && pack.source !== 'store' ? (
                <PressableScale
                  onPress={() => router.push({ pathname: '/storefront/edit', params: { kind: 'pack', pack: pack.id } })}
                  accessibilityLabel={`Publish ${pack.title} to the course storefront`}
                  hitSlop={6}
                  style={styles.action}>
                  <Icon name="store" size={14} color={CBT.fg} />
                  <AppText variant="smallStrong" color={CBT.fg}>
                    Publish
                  </AppText>
                </PressableScale>
              ) : null}
              <View style={styles.flex} />
              {pack.source !== 'bundled' ? <IconButton icon="trash" label={`Delete ${pack.title}`} onPress={() => removePack(pack)} size={34} color={colors.danger} /> : null}
            </View>
          </View>
        </Reveal>
      ))}

      <SectionHeader title={entry ? 'Add real past questions' : 'Add questions'} />
      {entry ? (
        <Card style={styles.card}>
          <View style={styles.row}>
            <Icon name="download" size={18} color={CBT.fg} />
            <AppText variant="heading" style={styles.flex}>
              From ALOC
            </AppText>
            {keySaved ? <Badge label="Key saved" tone="success" /> : shared ? <Badge label="Ready" tone="success" /> : null}
          </View>
          <AppText variant="small">
            {shared
              ? 'JAMB, WAEC, NECO and Post-UTME past questions from the ALOC question bank, through SchoolVault’s access. Have your own ALOC key? Add it to use your own credits; it stays in secure storage on this phone and is sent only to ALOC.'
              : 'JAMB, WAEC, NECO and Post-UTME past questions from the ALOC question bank, with your own ALOC key. The key stays in secure storage on this phone and is sent only to ALOC.'}
          </AppText>
          {keySaved === false && (!shared || ownKeyForm) ? (
            <>
              <TextField
                icon="key"
                placeholder="Paste your ALOC API key"
                value={keyText}
                onChangeText={setKeyText}
                secureTextEntry
                {...AUTOFILL_OFF}
                accessibilityLabel="ALOC API key"
              />
              <PrimaryButton label="Save key" icon="lock" onPress={saveKey} disabled={!keyText.trim()} />
              <GhostButton label="Get a key at aloc.com.ng" icon="openExternal" onPress={() => openPortal('https://aloc.com.ng/docs', 'ALOC')} />
            </>
          ) : keySaved || (keySaved === false && shared) ? (
            <>
              <AppText variant="caption" color={colors.textMuted}>
                Subject
              </AppText>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
                {SUBJECTS.map((s) => (
                  <Chip key={s.slug} label={s.name} selected={alocSubject === s.slug} onPress={() => setAlocSubject(s.slug)} />
                ))}
              </ScrollView>
              <AppText variant="caption" color={colors.textMuted}>
                Exam
              </AppText>
              <View style={styles.wrap}>
                {ALOC_EXAMS.map((e) => (
                  <Chip key={e} label={EXAM_LABEL[e]} selected={exam === e} onPress={() => setExam(e)} />
                ))}
              </View>
              <View style={styles.inline}>
                <TextField
                  icon="calendar"
                  placeholder="Year (optional)"
                  value={year}
                  onChangeText={setYear}
                  keyboardType="number-pad"
                  maxLength={4}
                  style={styles.flex}
                  accessibilityLabel="Exam year"
                />
                {ALOC_COUNTS.map((n) => (
                  <Chip key={n} label={String(n)} selected={alocCount === n} onPress={() => setAlocCount(n)} />
                ))}
              </View>
              <PrimaryButton label={`Download ${alocCount} questions`} icon="download" onPress={downloadAloc} loading={busy === 'aloc'} disabled={!!busy} />
              {keySaved ? (
                <GhostButton label="Remove ALOC key" tone="danger" onPress={removeKey} />
              ) : (
                <GhostButton label="Use my own ALOC key" icon="key" onPress={() => setOwnKeyForm(true)} />
              )}
            </>
          ) : null}
        </Card>
      ) : null}

      <Card style={styles.card}>
        <View style={styles.row}>
          <Icon name="link" size={18} color={CBT.fg} />
          <AppText variant="heading" style={styles.flex}>
            From a link
          </AppText>
        </View>
        <AppText variant="small">An https link to a JSON file of questions, like one your lecturer or study group published.</AppText>
        <TextField
          icon="globe"
          placeholder="https://…/questions.json"
          value={link}
          onChangeText={setLink}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          accessibilityLabel="Link to a question pack"
        />
        <PrimaryButton label="Import from link" icon="download" onPress={importLink} loading={busy === 'link'} disabled={!!busy || !/^https:\/\//i.test(link.trim())} />
      </Card>

      <Card style={styles.card}>
        <View style={styles.row}>
          <Icon name="upload" size={18} color={CBT.fg} />
          <AppText variant="heading" style={styles.flex}>
            From a file
          </AppText>
        </View>
        <AppText variant="small">A pack a classmate shared with you (from &quot;Share file&quot;), or any JSON file of questions.</AppText>
        <PrimaryButton label="Choose a file" icon="attachment" onPress={importFile} loading={busy === 'file'} disabled={!!busy} />
      </Card>

      <FormatHelp />
    </Screen>
  );
}

/** What a question file should look like, for lecturers making their own. */
function FormatHelp() {
  const styles = useStyles();
  const colors = useColors();
  const [open, setOpen] = useState(false);
  return (
    <Card style={styles.card}>
      <PressableScale onPress={() => setOpen(!open)} accessibilityLabel="How to write a question file" style={styles.row}>
        <Icon name="info" size={16} color={colors.textMuted} />
        <AppText variant="smallStrong" style={styles.flex}>
          Making your own pack
        </AppText>
        <Icon name={open ? 'arrowUp' : 'chevronDown'} size={14} color={colors.textMuted} />
      </PressableScale>
      {open ? (
        <>
          <AppText variant="small">
            A JSON file with a list of questions. Each needs the question, four or five options and the right answer (A–E, or its position from
            0). Steps, topic, year and a passage are optional.
          </AppText>
          <View style={styles.code}>
            <AppText variant="mono" selectable>
              {`{\n  "title": "PHY 101 test 1",\n  "questions": [\n    {\n      "subject": "physics",\n      "question": "The SI unit of force is",\n      "options": ["joule", "newton", "watt", "pascal"],\n      "answer": "B",\n      "solution": ["Force = mass × acceleration", "kg·m/s² is the newton"]\n    }\n  ]\n}`}
            </AppText>
          </View>
          <AppText variant="small">ALOC exports and most question-bank files work as they are.</AppText>
        </>
      ) : null}
    </Card>
  );
}

const useStyles = createStyles((c) => ({
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  inline: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  chips: { gap: Spacing.sm },
  card: { gap: Spacing.md },
  pack: {
    gap: space.sm,
    padding: Spacing.md,
    borderRadius: Radius.lg,
    backgroundColor: c.surface,
    borderWidth: 1,
    borderColor: c.border,
  },
  action: { flexDirection: 'row', alignItems: 'center', gap: space.xs, paddingVertical: space.sm, paddingRight: Spacing.md },
  status: { flexDirection: 'row', gap: Spacing.sm, alignItems: 'flex-start', padding: Spacing.md, borderRadius: Radius.md },
  code: { padding: Spacing.md, borderRadius: Radius.md, backgroundColor: c.surfaceRaised },
}));
