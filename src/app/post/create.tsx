import { router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ScrollView, View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';

import { Icon } from '@/components/icon';
import { Reveal } from '@/components/motion';
import { Screen, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { Chip, EmptyState, PrimaryButton, TextField } from '@/components/ui';
import { Motion, Radius, Spacing } from '@/constants/theme';
import { findCourseByCode } from '@/data/catalog';
import { makeId, useStore } from '@/store/app-store';
import type { PostKind } from '@/store/types';
import { createStyles, useColors } from '@/theme';
import { haptic } from '@/utils/haptics';
import { POST_KINDS } from '@/utils/pages';
import { parseLink } from '@/utils/portal';

const MAX_TEXT = 1000;

const LINK_LABEL: Partial<Record<PostKind, string>> = {
  class: 'Class link (Google Meet, Zoom, Teams…)',
  material: 'Link to the material',
};

export default function CreatePostScreen() {
  const styles = useStyles();
  const colors = useColors();
  const params = useLocalSearchParams<{ pageId?: string }>();
  const { data, dispatch } = useStore();
  const [pageId, setPageId] = useState(params.pageId ?? data.pages[0]?.id);
  const [kind, setKind] = useState<PostKind>('update');
  const [text, setText] = useState('');
  const [link, setLink] = useState('');
  const [code, setCode] = useState('');

  if (!data.pages.length) {
    return (
      <Screen header={<StackHeader title="New post" backIcon="close" />}>
        <EmptyState
          icon="people"
          title="Create a page first"
          body="Posts go to one of your pages, so your students or classmates can find them."
          action="Create a page"
          onAction={() => router.replace('/page/create')}
        />
      </Screen>
    );
  }

  const url = parseLink(link);
  const course = findCourseByCode(code, data.profile.track);
  const needsLink = kind === 'class';
  const valid = !!pageId && text.trim().length > 0 && url !== null && (!needsLink || !!url);

  const submit = () => {
    if (!valid || !pageId) return;
    dispatch({
      type: 'addPost',
      post: {
        id: makeId(),
        pageId,
        kind,
        text: text.trim(),
        link: url ?? undefined,
        courseId: course?.id,
        createdAt: Date.now(),
      },
    });
    haptic.success();
    router.back();
  };

  return (
    <Screen header={<StackHeader title="New post" backIcon="close" />}>
      {data.pages.length > 1 ? (
        <Reveal style={styles.group}>
          <AppText variant="smallStrong">Post to</AppText>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
            {data.pages.map((page) => (
              <Chip key={page.id} label={page.name} selected={pageId === page.id} onPress={() => setPageId(page.id)} />
            ))}
          </ScrollView>
        </Reveal>
      ) : (
        <Reveal>
          <AppText variant="small">
            Posting to <AppText variant="smallStrong">{data.pages[0].name}</AppText>
          </AppText>
        </Reveal>
      )}

      <Reveal index={1} style={styles.group}>
        <AppText variant="smallStrong">Type</AppText>
        <View style={styles.wrap}>
          {POST_KINDS.map((k) => (
            <Chip key={k.kind} label={k.label} icon={k.icon} selected={kind === k.kind} onPress={() => setKind(k.kind)} />
          ))}
        </View>
      </Reveal>

      <Reveal index={2} style={styles.group}>
        <TextField
          placeholder={kind === 'class' ? 'What the class covers and when it starts' : 'Write your update'}
          value={text}
          onChangeText={setText}
          maxLength={MAX_TEXT}
          multiline
          inputStyle={styles.multiline}
          accessibilityLabel="Post text"
        />
        <AppText variant="small" style={styles.counter}>
          {text.length}/{MAX_TEXT}
        </AppText>
      </Reveal>

      <Reveal index={3} style={styles.group}>
        <AppText variant="smallStrong">{LINK_LABEL[kind] ?? 'Link (optional)'}</AppText>
        <TextField
          icon={kind === 'class' ? 'video' : 'link'}
          placeholder="https://"
          value={link}
          onChangeText={setLink}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          accessibilityLabel="Link"
        />
        {url === null ? (
          <Animated.View entering={FadeIn.duration(Motion.fast)}>
            <AppText variant="small" color={colors.danger}>
              That doesn&apos;t look like a web link.
            </AppText>
          </Animated.View>
        ) : null}

        <AppText variant="smallStrong" style={styles.spaced}>
          Course (optional)
        </AppText>
        <TextField
          icon="syllabus"
          placeholder="Course code, e.g. CHM 101"
          value={code}
          onChangeText={setCode}
          autoCapitalize="characters"
          autoCorrect={false}
          maxLength={12}
          accessibilityLabel="Course code"
        />
        {course ? (
          <Animated.View entering={FadeIn.duration(Motion.base)} style={styles.linked}>
            <Icon name="checkCircle" size={16} color={colors.success} />
            <AppText variant="small" numberOfLines={1} style={styles.flex}>
              Students can open {course.code} · {course.title}
            </AppText>
          </Animated.View>
        ) : null}
      </Reveal>

      <Reveal index={4}>
        <PrimaryButton label="Post" icon="megaphone" onPress={submit} disabled={!valid} />
      </Reveal>
    </Screen>
  );
}

const useStyles = createStyles((c) => ({
  flex: { flex: 1 },
  group: { gap: Spacing.sm },
  chips: { gap: Spacing.sm, paddingRight: Spacing.lg },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: Spacing.sm },
  multiline: { minHeight: 140, textAlignVertical: 'top' },
  counter: { alignSelf: 'flex-end' },
  spaced: { marginTop: Spacing.sm },
  linked: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    padding: Spacing.sm,
    borderRadius: Radius.sm,
    backgroundColor: c.successSoft,
  },
}));
