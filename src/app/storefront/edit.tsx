import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';

import { subjectShort } from '@/components/cbt';
import { Icon } from '@/components/icon';
import { PressableScale } from '@/components/pressable-scale';
import { Screen, StackHeader } from '@/components/screen';
import { StoreBody } from '@/components/storefront';
import { AppText } from '@/components/text';
import { Card, Chip, EmptyState, GhostButton, PrimaryButton, SectionHeader, TextField } from '@/components/ui';
import { Radius, Spacing } from '@/constants/theme';
import { useActiveSchool } from '@/hooks/use-active-school';
import { useStorePublish } from '@/hooks/use-store-publish';
import { loadQuestions, subjectSlug } from '@/services/questionBank';
import { useStore } from '@/store/app-store';
import type { StoreItem, StoreKind } from '@/store/types';
import { createStyles, useColors } from '@/theme';
import { haptic } from '@/utils/haptics';
import { myCourseCodes } from '@/utils/my-courses';
import { parseQuestionText, questionsToText } from '@/utils/question-text';
import { MAX_AUTHOR, MAX_BODY, MAX_DESCRIPTION, MAX_TITLE, normalizeCourseCode, STORE_KINDS } from '@/utils/storefront';
import { softShadow, space } from '@/theme/tokens';

type PackMode = 'mine' | 'write';

const TEMPLATES: Partial<Record<StoreKind, string>> = {
  course: `# About the course
What the course covers, and who it is for.

## Topics
-
-

## Reading list
-

## Assessment
- Continuous assessment: 30%
- Examination: 70%

## Contact
Office hours, and how to reach the lecturer.`,
  guide: `# Key topics
-
-

# Likely questions
1.
2.

# Tips
- `,
};

const TITLE_HINT: Record<StoreKind, string> = {
  course: 'e.g. PHY 101: General Physics I',
  notes: 'e.g. Week 3: Motion in one dimension',
  guide: 'e.g. How to pass PHY 101',
  pack: 'e.g. PHY 101 past questions, 2019–2023',
};

const QUESTIONS_HINT = `1. What is the SI unit of force?
A. Joule
B. Newton
C. Watt
D. Pascal
Answer: B
Explanation: F = ma, measured in newtons.`;

/** Publishing a page to the storefront, or editing one the student published. */
export default function StoreEditScreen() {
  const { id, kind, pack } = useLocalSearchParams<{ id?: string; kind?: string; pack?: string }>();
  const { data, ready } = useStore();
  const existing = id ? data.storefront.find((i) => i.id === id) : undefined;
  // The form starts from saved data (the student's name, their packs), so it waits for it to load.
  if (!ready) return <Screen header={<StackHeader title={id ? 'Edit page' : 'Publish'} backIcon="close" />}>{null}</Screen>;
  if (id && (!existing || existing.imported)) {
    return (
      <Screen header={<StackHeader title="Publish" />}>
        <EmptyState
          icon="store"
          title="This page can't be edited"
          body={existing ? 'It came from someone else, so only they can change it.' : 'It may have been deleted.'}
          action="Course storefront"
          onAction={() => router.replace('/storefront')}
        />
      </Screen>
    );
  }
  const presetKind = STORE_KINDS.find((k) => k.value === kind)?.value;
  return <Editor key={existing?.id ?? 'new'} existing={existing} presetKind={presetKind} presetPack={pack} />;
}

function Editor({ existing, presetKind, presetPack }: { existing?: StoreItem; presetKind?: StoreKind; presetPack?: string }) {
  const styles = useStyles();
  const colors = useColors();
  const { data } = useStore();
  const publishItem = useStorePublish();
  const school = useActiveSchool();
  // A classmate's pack isn't offered: publishing it again would put this student's name on it.
  const ownPacks = data.packs.filter((p) => p.source !== 'store');
  const preset = ownPacks.find((p) => p.id === presetPack);

  const [kind, setKind] = useState<StoreKind>(existing?.kind ?? presetKind ?? 'notes');
  const [title, setTitle] = useState(existing?.title ?? preset?.title ?? '');
  const [courseCode, setCourseCode] = useState(existing?.courseCode ?? '');
  const [description, setDescription] = useState(existing?.description ?? '');
  const [body, setBody] = useState(existing?.body ?? '');
  const [author, setAuthor] = useState(existing?.author ?? data.profile.name);
  const [packId, setPackId] = useState(existing?.packId ?? preset?.id);
  const [packMode, setPackMode] = useState<PackMode>(ownPacks.length ? 'mine' : 'write');
  const [questionsText, setQuestionsText] = useState('');
  const [preview, setPreview] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const info = STORE_KINDS.find((k) => k.value === kind) ?? STORE_KINDS[0];
  const codes = [...new Set([...(courseCode ? [normalizeCourseCode(courseCode)] : []), ...myCourseCodes(data).map(normalizeCourseCode)])].filter(Boolean);
  const subject = subjectSlug(normalizeCourseCode(courseCode)) || 'general';
  const written = kind === 'pack' && packMode === 'write' ? parseQuestionText(questionsText, subject) : null;
  const chosenPack = ownPacks.find((p) => p.id === packId);
  const cleanTitle = title.replace(/\s+/g, ' ').trim();

  const missing = !cleanTitle
    ? 'Give it a title.'
    : kind !== 'pack' && !body.trim()
      ? 'Write the page first.'
      : kind === 'pack' && packMode === 'mine' && !chosenPack
        ? 'Choose one of your question packs.'
        : kind === 'pack' && packMode === 'write' && !written?.questions.length
          ? 'Write at least one question, with its options and answer.'
          : null;

  const choosePackMode = async (next: PackMode) => {
    setPackMode(next);
    // Writing starts from the chosen pack's questions, so a pack can be corrected before it goes out.
    if (next === 'write' && !questionsText.trim() && chosenPack) {
      const questions = await loadQuestions(chosenPack.id);
      if (questions.length) setQuestionsText((text) => text || questionsToText(questions));
    }
  };

  const publish = async () => {
    if (missing || saving) return;
    setSaving(true);
    setError(null);
    try {
      const item = await publishItem(
        {
          kind,
          title: cleanTitle,
          courseCode,
          description,
          body,
          author,
          schoolId: school?.id,
          packId: kind === 'pack' && packMode === 'mine' ? chosenPack?.id : undefined,
          questions: kind === 'pack' && packMode === 'write' ? written?.questions : undefined,
        },
        existing,
      );
      haptic.success();
      // An edit goes back to the page it came from; a new page replaces this form.
      if (existing && router.canGoBack()) router.back();
      else router.replace({ pathname: '/storefront/[id]', params: existing ? { id: item.id } : { id: item.id, added: 'published' } });
    } catch {
      setError("Couldn't save it on this phone. Try again.");
      haptic.error();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Screen header={<StackHeader title={existing ? 'Edit page' : 'Publish'} subtitle="Course storefront" backIcon="close" />}>
      <View style={styles.group}>
        <AppText variant="smallStrong">What are you publishing?</AppText>
        <View style={styles.wrap}>
          {STORE_KINDS.map((k) => (
            <Chip key={k.value} label={k.one} icon={k.icon} selected={kind === k.value} onPress={() => setKind(k.value)} />
          ))}
        </View>
        <AppText variant="small">{info.hint}</AppText>
      </View>

      <View style={styles.group}>
        <AppText variant="smallStrong">Title</AppText>
        <TextField value={title} onChangeText={setTitle} placeholder={TITLE_HINT[kind]} maxLength={MAX_TITLE} accessibilityLabel="Title" />
      </View>

      <View style={styles.group}>
        <AppText variant="smallStrong">Course code</AppText>
        {codes.length ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.chips}>
            {codes.map((code) => (
              <Chip
                key={code}
                label={code}
                selected={normalizeCourseCode(courseCode) === code}
                onPress={() => setCourseCode(normalizeCourseCode(courseCode) === code ? '' : code)}
              />
            ))}
          </ScrollView>
        ) : null}
        <TextField
          value={courseCode}
          onChangeText={setCourseCode}
          onBlur={() => setCourseCode((code) => normalizeCourseCode(code))}
          placeholder="e.g. PHY 101 (optional)"
          autoCapitalize="characters"
          autoCorrect={false}
          maxLength={20}
          accessibilityLabel="Course code"
        />
      </View>

      <View style={styles.group}>
        <AppText variant="smallStrong">Short description</AppText>
        <TextField
          value={description}
          onChangeText={setDescription}
          placeholder="What it covers, in a sentence or two (optional)"
          multiline
          maxLength={MAX_DESCRIPTION}
          inputStyle={styles.short}
          textAlignVertical="top"
          accessibilityLabel="Short description"
        />
      </View>

      {kind === 'pack' ? (
        <View style={styles.group}>
          <SectionHeader title="Questions" />
          <View style={styles.wrap}>
            <Chip label="One of my packs" icon="quiz" selected={packMode === 'mine'} onPress={() => choosePackMode('mine')} />
            <Chip label="Write or paste questions" icon="pencil" selected={packMode === 'write'} onPress={() => choosePackMode('write')} />
          </View>
          {packMode === 'mine' ? (
            ownPacks.length ? (
              ownPacks.map((p) => {
                const selected = p.id === packId;
                return (
                  <PressableScale
                    key={p.id}
                    onPress={() => {
                      haptic.select();
                      setPackId(p.id);
                      if (!cleanTitle) setTitle(p.title);
                    }}
                    accessibilityLabel={`${p.title}, ${p.count} questions`}
                    accessibilityState={{ selected }}
                    style={[styles.pack, selected && styles.packSelected]}>
                    <Icon name={selected ? 'checkCircle' : 'quiz'} size={20} color={selected ? colors.accentFill : colors.textMuted} />
                    <View style={styles.flex}>
                      <AppText variant="bodyStrong" numberOfLines={1}>
                        {p.title}
                      </AppText>
                      <AppText variant="small">
                        {p.count} questions · {p.subjects.map(subjectShort).join(' · ')}
                      </AppText>
                    </View>
                  </PressableScale>
                );
              })
            ) : (
              <Card>
                <AppText variant="small">
                  You have no question packs yet. Write questions here, or add a pack in CBT practice from ALOC, a link or a file.
                </AppText>
                <GhostButton label="Question packs" icon="quiz" onPress={() => router.push('/cbt/packs')} />
              </Card>
            )
          ) : (
            <>
              <AppText variant="small">
                Type or paste the questions: each one numbered, its options as A. B. C. D., then &quot;Answer: B&quot; or a * after the right
                option. An &quot;Explanation:&quot; line is optional.
              </AppText>
              <TextField
                value={questionsText}
                onChangeText={setQuestionsText}
                placeholder={QUESTIONS_HINT}
                multiline
                inputStyle={styles.long}
                textAlignVertical="top"
                autoCorrect={false}
                accessibilityLabel="Questions"
              />
              {written && questionsText.trim() ? (
                <View style={styles.parsed}>
                  <AppText variant="smallStrong" color={written.questions.length ? colors.success : colors.danger}>
                    {written.questions.length} {written.questions.length === 1 ? 'question' : 'questions'} ready
                    {written.problems.length ? ` · ${written.problems.length} to fix` : ''}
                  </AppText>
                  {written.problems.slice(0, 4).map((problem) => (
                    <AppText key={problem} variant="small">
                      {problem}
                    </AppText>
                  ))}
                </View>
              ) : null}
            </>
          )}
        </View>
      ) : (
        <View style={styles.group}>
          <View style={styles.row}>
            <AppText variant="smallStrong" style={styles.flex}>
              The page
            </AppText>
            {TEMPLATES[kind] && !body.trim() ? <Chip label="Use a template" icon="syllabus" onPress={() => setBody(TEMPLATES[kind] ?? '')} /> : null}
            {body.trim() ? <Chip label={preview ? 'Edit' : 'Preview'} icon={preview ? 'edit' : 'book'} selected={preview} onPress={() => setPreview((p) => !p)} /> : null}
          </View>
          {preview && body.trim() ? (
            <Card>
              <StoreBody body={body} />
            </Card>
          ) : (
            <TextField
              value={body}
              onChangeText={setBody}
              placeholder={'# Heading\nWrite in paragraphs.\n- a point\n1. a step'}
              multiline
              maxLength={MAX_BODY}
              inputStyle={styles.long}
              textAlignVertical="top"
              accessibilityLabel="The page"
            />
          )}
          <AppText variant="small" color={colors.textMuted}>
            # for a heading, ## for a smaller one, - for a point, 1. for steps.
          </AppText>
        </View>
      )}

      <View style={styles.group}>
        <AppText variant="smallStrong">Your name</AppText>
        <TextField icon="person" value={author} onChangeText={setAuthor} placeholder="As your classmates will see it" maxLength={MAX_AUTHOR} accessibilityLabel="Your name" />
        <AppText variant="small" color={colors.textMuted}>
          Shown as {data.profile.role === 'lecturer' ? 'a lecturer' : 'a student'}, from your profile.
        </AppText>
      </View>

      <View style={styles.group}>
        <PrimaryButton label={existing ? 'Save changes' : 'Publish'} icon="upload" onPress={publish} disabled={!!missing} loading={saving} />
        {error ? (
          <AppText variant="small" color={colors.danger} style={styles.center}>
            {error}
          </AppText>
        ) : (
          <AppText variant="small" color={colors.textMuted} style={styles.center}>
            {missing ?? 'It is saved in your storefront. Share it from there as a file; nothing is uploaded.'}
          </AppText>
        )}
      </View>
    </Screen>
  );
}

const useStyles = createStyles((c, scheme) => ({
  flex: { flex: 1 },
  group: { gap: Spacing.sm },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  chips: { gap: Spacing.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm },
  short: { minHeight: 72, paddingVertical: Spacing.sm },
  long: { minHeight: 240, paddingVertical: Spacing.md },
  center: { textAlign: 'center' },
  parsed: { gap: space.xs, padding: Spacing.md, borderRadius: Radius.md, backgroundColor: c.surfaceRaised },
  pack: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    padding: Spacing.md,
    borderRadius: Radius.md,
    borderWidth: 1,
    borderColor: 'transparent',
    backgroundColor: c.surface,
    ...softShadow(scheme),
  },
  packSelected: { borderColor: c.accentFill, backgroundColor: c.surfaceRaised },
}));
