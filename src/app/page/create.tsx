import { router } from 'expo-router';
import { useState } from 'react';
import Animated, { FadeIn } from 'react-native-reanimated';

import { Icon } from '@/components/icon';
import { Reveal } from '@/components/motion';
import { Screen, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { PrimaryButton, TextField, Tile } from '@/components/ui';
import { Motion, Radius, Spacing } from '@/constants/theme';
import { findCourseByCode } from '@/data/catalog';
import { makeId, makeInviteCode, useStore } from '@/store/app-store';
import type { PageKind } from '@/store/types';
import { createStyles, useColors } from '@/theme';
import { haptic } from '@/utils/haptics';
import { PAGE_KINDS } from '@/utils/pages';

export default function CreatePageScreen() {
  const styles = useStyles();
  const colors = useColors();
  const { data, dispatch } = useStore();
  const [kind, setKind] = useState<PageKind>(data.profile.role === 'lecturer' ? 'lecturer' : 'course');
  const [name, setName] = useState('');
  const [courseCode, setCourseCode] = useState('');
  const [description, setDescription] = useState('');

  const info = PAGE_KINDS.find((k) => k.kind === kind) ?? PAGE_KINDS[0];
  const linked = findCourseByCode(courseCode, data.profile.track);
  const valid = name.trim().length >= 3;

  const create = () => {
    if (!valid) return;
    const id = makeId();
    dispatch({
      type: 'createPage',
      page: {
        id,
        name: name.trim(),
        kind,
        courseCode: courseCode.trim().toUpperCase() || undefined,
        description: description.trim(),
        inviteCode: makeInviteCode(),
        ownerName: data.profile.name.trim() || 'You',
        createdAt: Date.now(),
      },
    });
    haptic.success();
    router.replace({ pathname: '/page/[id]', params: { id } });
  };

  return (
    <Screen header={<StackHeader title="New page" backIcon="close" />}>
      <Reveal>
        <AppText variant="small">
          A page is where you post updates, lessons, materials and online class links. You get an invite code to
          share.
        </AppText>
      </Reveal>

      <Reveal index={1} style={styles.kinds}>
        {PAGE_KINDS.map((k) => (
          <Tile key={k.kind} icon={k.icon} label={k.label} selected={kind === k.kind} onPress={() => setKind(k.kind)} />
        ))}
      </Reveal>
      <Animated.View key={kind} entering={FadeIn.duration(Motion.base)}>
        <AppText variant="small">{info.hint}.</AppText>
      </Animated.View>

      <Reveal index={2} style={styles.form}>
        <Label text="Page name" />
        <TextField
          placeholder={info.example}
          value={name}
          onChangeText={setName}
          maxLength={60}
          autoCapitalize="words"
          returnKeyType="next"
          accessibilityLabel="Page name"
        />

        <Label text={kind === 'course' ? 'Course code' : 'Course code (optional)'} />
        <TextField
          icon="syllabus"
          placeholder="e.g. PHY 101"
          value={courseCode}
          onChangeText={setCourseCode}
          maxLength={12}
          autoCapitalize="characters"
          autoCorrect={false}
          accessibilityLabel="Course code"
        />
        {linked ? (
          <Animated.View entering={FadeIn.duration(Motion.base)} style={styles.linked}>
            <Icon name="checkCircle" size={16} color={colors.success} />
            <AppText variant="small" style={styles.flex} numberOfLines={1}>
              Linked to {linked.code} · {linked.title}
            </AppText>
          </Animated.View>
        ) : null}

        <Label text="About (optional)" />
        <TextField
          placeholder="What students will find here"
          value={description}
          onChangeText={setDescription}
          maxLength={240}
          multiline
          inputStyle={styles.multiline}
          accessibilityLabel="About the page"
        />
      </Reveal>

      <Reveal index={3}>
        <PrimaryButton label="Create page" icon="plus" onPress={create} disabled={!valid} />
      </Reveal>
    </Screen>
  );
}

function Label({ text }: { text: string }) {
  const styles = useStyles();
  return (
    <AppText variant="smallStrong" style={styles.label}>
      {text}
    </AppText>
  );
}

const useStyles = createStyles((c) => ({
  flex: { flex: 1 },
  kinds: { flexDirection: 'row', gap: Spacing.md },
  form: { gap: Spacing.sm },
  label: { marginTop: Spacing.sm },
  multiline: { minHeight: 88, textAlignVertical: 'top' },
  linked: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    padding: Spacing.sm,
    borderRadius: Radius.sm,
    backgroundColor: c.successSoft,
  },
}));
