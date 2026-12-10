import { View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';

import { Icon } from '@/components/icon';
import { PressableScale } from '@/components/pressable-scale';
import { AppText } from '@/components/text';
import { Badge, IconBadge } from '@/components/ui';
import { Motion, Radius, Spacing } from '@/constants/theme';
import type { StoreItem } from '@/store/types';
import { createStyles, useColors } from '@/theme';
import { bodyBlocks, kindInfo } from '@/utils/storefront';
import { timeAgo } from '@/utils/time';
import { space } from '@/theme/tokens';

export type Status = { tone: 'success' | 'danger'; text: string } | null;

/** "by Dr. Okafor · Lecturer" */
export function byLine(item: Pick<StoreItem, 'author' | 'authorRole'>) {
  return `by ${item.author || 'a classmate'} · ${item.authorRole === 'lecturer' ? 'Lecturer' : 'Student'}`;
}

/** A coloured line saying what just happened, like a file that was added or couldn't be read. */
export function StatusNote({ status }: { status: Status }) {
  const styles = useStyles();
  const colors = useColors();
  if (!status) return null;
  const good = status.tone === 'success';
  return (
    <Animated.View
      entering={FadeIn.duration(Motion.base)}
      style={[styles.status, { backgroundColor: good ? colors.successSoft : colors.dangerSoft }]}
      accessibilityLiveRegion="polite">
      <Icon name={good ? 'checkCircle' : 'info'} size={16} color={good ? colors.success : colors.danger} />
      <AppText variant="small" color={colors.text} style={styles.flex}>
        {status.text}
      </AppText>
    </Animated.View>
  );
}

/** One page in the storefront list. */
export function StoreItemCard({ item, onPress }: { item: StoreItem; onPress: () => void }) {
  const styles = useStyles();
  const colors = useColors();
  const info = kindInfo(item.kind);
  return (
    <PressableScale highlight onPress={onPress} accessibilityLabel={`${item.title}, ${info.one}, ${byLine(item)}`} style={styles.card}>
      <IconBadge name={info.icon} />
      <View style={styles.cardText}>
        <AppText variant="bodyStrong" numberOfLines={2}>
          {item.title}
        </AppText>
        <AppText variant="small" numberOfLines={1}>
          {info.one}
          {item.courseCode ? ` · ${item.courseCode}` : ''}
        </AppText>
        <View style={styles.cardMeta}>
          {item.authorRole === 'lecturer' ? <Badge label="Lecturer" tone="success" /> : null}
          {!item.imported ? <Badge label="Yours" tone="muted" /> : null}
          <AppText variant="small" color={colors.textMuted} numberOfLines={1} style={styles.flex}>
            {item.author || 'A classmate'} · {timeAgo(item.createdAt)}
          </AppText>
        </View>
      </View>
      <Icon name="chevronRight" size={16} color={colors.textMuted} />
    </PressableScale>
  );
}

/** A page's text, laid out: headings, points, numbered steps and paragraphs. The text can be selected. */
export function StoreBody({ body }: { body: string }) {
  const styles = useStyles();
  const colors = useColors();
  const blocks = bodyBlocks(body);
  if (!blocks.length) return <AppText variant="small">Nothing written yet.</AppText>;
  return (
    <View style={styles.body}>
      {blocks.map((block, i) => {
        if (block.type === 'h1') {
          return (
            <AppText key={i} variant="title" selectable style={i ? styles.h1 : null}>
              {block.text}
            </AppText>
          );
        }
        if (block.type === 'h2') {
          return (
            <AppText key={i} variant="heading" selectable style={i ? styles.h2 : null}>
              {block.text}
            </AppText>
          );
        }
        if (block.type === 'p') {
          return (
            <AppText key={i} selectable>
              {block.text}
            </AppText>
          );
        }
        return (
          <View key={i} style={styles.point}>
            <AppText variant="bodyStrong" color={colors.accent} style={styles.marker}>
              {block.type === 'bullet' ? '•' : `${block.n}.`}
            </AppText>
            <AppText selectable style={styles.flex}>
              {block.text}
            </AppText>
          </View>
        );
      })}
    </View>
  );
}

const useStyles = createStyles((c) => ({
  flex: { flex: 1 },
  status: { flexDirection: 'row', alignItems: 'center', gap: Spacing.sm, padding: Spacing.md, borderRadius: Radius.md },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    padding: Spacing.md,
    backgroundColor: c.surface,
    borderRadius: Radius.lg,
    borderWidth: 1,
    borderColor: c.border,
  },
  cardText: { flex: 1, gap: space.xxs },
  cardMeta: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginTop: space.xxs },
  body: { gap: Spacing.sm },
  h1: { marginTop: Spacing.md },
  h2: { marginTop: Spacing.sm },
  point: { flexDirection: 'row', gap: Spacing.sm, paddingLeft: space.xxs },
  marker: { minWidth: 18 },
}));
