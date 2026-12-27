import { useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { View } from 'react-native';

import { AskAiInline } from '@/components/ai';
import { Icon } from '@/components/icon';
import { Reveal } from '@/components/motion';
import { newsDate } from '@/components/news';
import { RemoteImage } from '@/components/remote-image';
import { Screen, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { EmptyState, GhostButton, IconButton } from '@/components/ui';
import { Spacing } from '@/constants/theme';
import { getInstitution } from '@/data/institutions';
import type { AiFocus } from '@/services/ai/types';
import { loadArticle, markRead, readNewsCache, type ArticleBlock, type NewsItem } from '@/services/newsSync';
import { useStore } from '@/store/app-store';
import { createStyles, useColors } from '@/theme';
import { hostOf, openPortal } from '@/utils/portal';
import { PageSkeleton } from '@/ui/skeleton';
import { space, type as t } from '@/theme/tokens';
import { shareOrCopy } from '@/utils/share-or-copy';

type State = { key: string; item: NewsItem | null; done: boolean };

/** Reads a school news story inside the app, from the copy saved on the phone when there is one. */
export default function ArticleScreen() {
  const styles = useStyles();
  const colors = useColors();
  const { data } = useStore();
  const params = useLocalSearchParams<{ school?: string; id?: string }>();
  const school = getInstitution(params.school);
  const key = `${params.school}:${params.id}`;
  const [state, setState] = useState<State | null>(null);

  useEffect(() => {
    if (!params.school || !params.id) return;
    const schoolId = params.school;
    const id = params.id;
    let current = true;
    readNewsCache(schoolId).then(async (cache) => {
      const item = cache?.items.find((i) => i.id === id) ?? null;
      if (!current) return;
      setState({ key: `${schoolId}:${id}`, item, done: !item || !!item.blocks?.length || !!item.empty });
      if (!item) return;
      markRead(schoolId, id);
      if (item.blocks?.length || item.empty) return;
      const full = await loadArticle(schoolId, item);
      if (current) setState({ key: `${schoolId}:${id}`, item: full, done: true });
    });
    return () => {
      current = false;
    };
  }, [params.school, params.id]);

  const mine = state?.key === key ? state : null;
  const item = mine?.item;
  const share = () => {
    if (item) void shareOrCopy(`${item.title}\n${item.link}`);
  };
  // SchoolVault AI reads the saved copy of the story, once it has finished loading.
  const focus: AiFocus | undefined = item && mine?.done && params.school ? { kind: 'news', schoolId: params.school, id: item.id } : undefined;

  return (
    <Screen
      header={
        <StackHeader
          title={school ? `${school.acronym} news` : 'News'}
          backIcon="close"
          ai={focus}
          right={item ? <IconButton icon="share" label="Share this story" onPress={share} size={38} /> : null}
        />
      }>
      {/* A link without a school or story would otherwise load forever. */}
      {!mine && params.school && params.id ? (
        <PageSkeleton shape="article" label="Opening story…" />
      ) : !item ? (
        <EmptyState icon="news" title="This story isn't saved anymore" body="Go back and pull down on School news to load the latest stories." />
      ) : (
        <>
          <Reveal>
            <View style={styles.head}>
              <AppText variant="caption">
                {[newsDate(item), hostOf(item.link)].filter(Boolean).join(' · ')}
              </AppText>
              <AppText variant="title" selectable>
                {item.title}
              </AppText>
            </View>
          </Reveal>
          {item.image && !item.blocks?.some((b) => b.t === 'img' && b.src === item.image) ? (
            <Reveal index={1}>
              <RemoteImage src={item.image} dataSaver={data.dataSaver} fit="cover" />
            </Reveal>
          ) : null}
          {item.blocks?.length ? (
            <Reveal index={2} style={styles.body}>
              {item.blocks.map((block, i) => (
                <Block key={i} block={block} dataSaver={data.dataSaver} />
              ))}
            </Reveal>
          ) : mine.done ? (
            <Reveal index={2} style={styles.body}>
              {item.excerpt ? (
                <AppText variant="body" selectable>
                  {item.excerpt}
                </AppText>
              ) : null}
              <AppText variant="small">
                {item.empty
                  ? `This story is a video, picture or file. Open it on ${hostOf(item.link)} to see it.`
                  : "The full story couldn't be loaded. You may be offline, or the page may have moved."}
              </AppText>
            </Reveal>
          ) : (
            <PageSkeleton shape="text" label="Loading the full story…" />
          )}
          {focus ? <AskAiInline label="Summarise with SchoolVault AI" prompt="Summarise this story in a few points, and tell me what it means for me." focus={focus} /> : null}
          <GhostButton label={`Open on ${hostOf(item.link)}`} icon="globe" onPress={() => openPortal(item.link, school?.acronym)} />
          <View style={styles.note}>
            <Icon name="info" size={14} color={colors.textMuted} />
            <AppText variant="small" color={colors.textMuted} style={styles.flex}>
              From {school?.name ?? 'the school'}&apos;s website. Saved on this phone for offline reading.
            </AppText>
          </View>
        </>
      )}
    </Screen>
  );
}

function Block({ block, dataSaver }: { block: ArticleBlock; dataSaver: boolean }) {
  const styles = useStyles();
  const colors = useColors();
  switch (block.t) {
    case 'h':
      return (
        <AppText variant="heading" selectable style={styles.blockHeading}>
          {block.text}
        </AppText>
      );
    case 'li':
      return (
        <View style={styles.bullet}>
          <AppText variant="body" color={colors.accent}>
            •
          </AppText>
          <AppText variant="body" selectable style={styles.flex}>
            {block.text}
          </AppText>
        </View>
      );
    case 'quote':
      return (
        <View style={styles.quote}>
          <AppText variant="body" selectable color={colors.textSecondary}>
            {block.text}
          </AppText>
        </View>
      );
    case 'img':
      return <RemoteImage src={block.src} dataSaver={dataSaver} fit="cover" />;
    default:
      return (
        <AppText variant="body" selectable style={styles.paragraph}>
          {block.text}
        </AppText>
      );
  }
}

const useStyles = createStyles((c) => ({
  flex: { flex: 1 },
  head: { gap: Spacing.sm },
  body: { gap: Spacing.md },
  paragraph: { lineHeight: t.reading.lineHeight },
  blockHeading: { marginTop: Spacing.sm },
  bullet: { flexDirection: 'row', gap: Spacing.sm, paddingLeft: Spacing.xs },
  quote: { borderLeftWidth: 3, borderLeftColor: c.accentFill, paddingLeft: Spacing.md },
  note: { flexDirection: 'row', gap: space.sm, alignItems: 'flex-start' },
}));
