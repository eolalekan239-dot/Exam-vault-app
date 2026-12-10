import { useState } from 'react';
import { View } from 'react-native';
import Animated, { FadeIn } from 'react-native-reanimated';

import { openCourse } from '@/components/course-card';
import { QuizOption, type OptionState } from '@/components/quiz-option';
import { AppText } from '@/components/text';
import { Badge, Card, GhostButton } from '@/components/ui';
import { Motion, Spacing } from '@/constants/theme';
import { questionOfTheDay } from '@/data/catalog';
import { haptic } from '@/utils/haptics';
import { createStyles, useColors } from '@/theme';
import { space } from '@/theme/tokens';

/** Today's question, answered right on the card, with the worked solution. */
export function QuestionOfTheDay({ track }: { track?: string }) {
  const colors = useColors();
  const styles = useStyles();
  const { course, item } = questionOfTheDay(new Date(), track);
  const [picked, setPicked] = useState<number | null>(null);

  const stateFor = (i: number): OptionState => {
    if (picked === null) return 'idle';
    if (i === item.k) return 'correct';
    if (i === picked) return 'wrong';
    return 'dim';
  };

  return (
    <Card gradient>
      <View style={styles.head}>
        <AppText variant="caption">Question of the day</AppText>
        <Badge label={course.code} tone="muted" />
      </View>
      <AppText variant="bodyStrong">{item.q}</AppText>
      <View style={styles.options}>
        {item.o.map((text, i) => (
          <QuizOption
            key={i}
            index={i}
            text={text}
            state={stateFor(i)}
            disabled={picked !== null}
            onPress={() => {
              setPicked(i);
              if (i === item.k) haptic.success();
              else haptic.error();
            }}
          />
        ))}
      </View>
      {picked !== null ? (
        <Animated.View entering={FadeIn.duration(Motion.slow)} style={styles.solution}>
          <AppText variant="smallStrong" color={picked === item.k ? colors.success : colors.danger}>
            {picked === item.k ? 'Correct!' : `Not quite. The answer is ${item.o[item.k]}.`}
          </AppText>
          {item.s.map((line, i) => (
            <AppText key={i} variant="mono">
              {line}
            </AppText>
          ))}
          <GhostButton label={`More ${course.code} practice`} icon="quiz" onPress={() => openCourse(course)} />
        </Animated.View>
      ) : null}
    </Card>
  );
}

const useStyles = createStyles((c) => ({
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  options: { gap: Spacing.sm, marginTop: Spacing.xs },
  solution: { gap: space.sm, marginTop: Spacing.sm },
}));
