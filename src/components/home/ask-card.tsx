import { LinearGradient } from 'expo-linear-gradient';
import { useIsFocused } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  FadeIn,
  FadeInRight,
  FadeOut,
  Keyframe,
  useAnimatedScrollHandler,
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated';

import { openAssistant } from '@/components/ai';
import { BrandTile } from '@/components/brand';
import { AskComposer } from '@/components/home/ask-composer';
import { AskTools } from '@/components/home/ask-tools';
import { type IconName } from '@/components/icon';
import { AppText } from '@/components/text';
import type { Workspace } from '@/store/types';
import { createStyles, useMotion, useTokens, type MotionLevel } from '@/theme';
import { breathe, timing } from '@/theme/motion';
import { alpha, moduleAccent, radius, space } from '@/theme/tokens';
import { Chip } from '@/ui/chip';
import { CornerTint } from '@/ui/corner-tint';
import { PressableScale } from '@/ui/pressable-scale';

type Ask = { label: string; icon: IconName; prompt: string };

/** Three one-tap asks for each workspace; the undergraduate ones also show before a workspace is picked. */
const ASK_SHORTCUTS: Record<Workspace, Ask[]> = {
  applicant: [
    { label: 'Explain a topic', icon: 'lightbulb', prompt: 'Explain a topic from one of my UTME subjects step by step, at JAMB level. Ask me which subject and topic first.' },
    { label: 'Quiz me', icon: 'quiz', prompt: 'Quiz me with 5 UTME-style questions, one at a time. Ask me which subject first.' },
    { label: 'Plan my prep', icon: 'calendar', prompt: 'Plan my UTME and Post-UTME preparation week by week around my timetable and calendar.' },
  ],
  undergraduate: [
    { label: 'Explain a topic', icon: 'lightbulb', prompt: 'Explain a topic from one of my courses step by step. Ask me which one first.' },
    { label: 'Quiz me', icon: 'quiz', prompt: 'Quiz me with 5 exam-style questions on one of my courses, one at a time.' },
    { label: 'Plan my week', icon: 'calendar', prompt: 'Plan my study week around my timetable and what is coming up on my calendar.' },
  ],
  postgraduate: [
    { label: 'Sharpen my topic', icon: 'target', prompt: 'Help me sharpen my research topic into a clear problem, aim and objectives. Ask me about my field first.' },
    { label: 'Defence question', icon: 'quiz', prompt: 'Ask me one tough question a defence panel might ask about my study, then give feedback on my answer.' },
    { label: 'Plan my week', icon: 'calendar', prompt: 'Plan my research week around my timetable, my supervisor meetings and what is coming up on my calendar.' },
  ],
  lecturer: [
    { label: 'Learning outcomes', icon: 'syllabus', prompt: 'Help me write measurable learning outcomes for one of my courses. Ask me the course first.' },
    { label: 'Set questions', icon: 'paper', prompt: 'Set 5 multiple-choice questions with a marking scheme for a topic I teach. Ask me the course and topic first.' },
    { label: 'Plan my week', icon: 'calendar', prompt: 'Plan my week around my lectures, office hours, supervision and what is coming up on my calendar.' },
  ],
};

/** What the assistant says it knows, by workspace. */
const ASK_LINE: Record<Workspace, string> = {
  applicant: 'SchoolVault AI knows your subjects, target school, timetable and Study Notebook.',
  undergraduate: 'SchoolVault AI knows your courses, timetable, notes and Study Notebook.',
  postgraduate: 'SchoolVault AI knows your research tools, timetable, notes and Study Notebook.',
  lecturer: 'SchoolVault AI knows your faculty tools, timetable, notes and Study Notebook.',
};

/** The box's own line first, then examples of what to ask, one every few seconds. */
const FIRST_PROMPT = 'Ask about a topic, a paper or your week…';
const PROMPTS: Record<Workspace, string[]> = {
  applicant: [FIRST_PROMPT, 'Quiz me on Use of English…', 'Plan my UTME prep…'],
  undergraduate: [FIRST_PROMPT, 'Quiz me on Physics…', 'Plan my week…'],
  postgraduate: [FIRST_PROMPT, 'Sharpen my research topic…', 'Plan my week…'],
  lecturer: [FIRST_PROMPT, 'Set 5 questions on a topic…', 'Plan my week…'],
};

/** How long each example stays before the next slides up. */
const ROTATE_MS = 3000;
/** One breath of the mark tile, 0.8 → 1 → 0.8. */
const BREATH_MS = 3000;
/** The width of the fade where the chips run off the card's right edge. */
const FADE = 40;

// The next example rises a few points into place as the last one rises out of sight.
const PROMPT_IN = new Keyframe({
  0: { opacity: 0, transform: [{ translateY: 10 }] },
  100: { opacity: 1, transform: [{ translateY: 0 }], easing: Easing.out(Easing.cubic) },
}).duration(360);
const PROMPT_OUT = new Keyframe({
  0: { opacity: 1, transform: [{ translateY: 0 }] },
  100: { opacity: 0, transform: [{ translateY: -10 }], easing: Easing.in(Easing.cubic) },
}).duration(260);

function promptIn(level: MotionLevel) {
  return level === 'reduced' ? FadeIn.duration(timing.reduced) : PROMPT_IN;
}

function promptOut(level: MotionLevel) {
  return level === 'reduced' ? FadeOut.duration(timing.reduced) : PROMPT_OUT;
}

function chipIn(level: MotionLevel, index: number) {
  if (level === 'reduced') return FadeIn.duration(timing.reduced);
  return FadeInRight.duration(timing.enter).delay(index * timing.stagger);
}

/**
 * The AI entry point on Home: a flat card (ClassPass "For you") with a soft violet corner, the
 * title on the left and the SchoolVault mark in a small tile on the right, then a bordered box
 * (Thumbtack "How can we help?") that lifts into a floating composer when tapped, and three
 * one-tap asks. Only the mark tile loops, and only on full motion.
 */
export function AskCard({ workspace }: { workspace: Workspace | null }) {
  const { color, scheme, accents } = useTokens();
  const styles = useStyles();
  const level = useMotion();
  const focused = useIsFocused();
  const role = workspace ?? 'undergraduate';
  const asks = ASK_SHORTCUTS[role];
  const prompts = PROMPTS[role];

  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [turn, setTurn] = useState(0);
  const hasDraft = draft.trim().length > 0;
  const prompt = prompts[turn % prompts.length];

  // A new example every few seconds, but not while the box is being typed in, holds a draft, or
  // the screen is out of sight.
  const rotating = focused && !open && !hasDraft && prompts.length > 1;
  useEffect(() => {
    if (!rotating) return;
    const id = setInterval(() => setTurn((n) => n + 1), ROTATE_MS);
    return () => clearInterval(id);
  }, [rotating]);

  const send = (text: string) => {
    const value = text.trim();
    if (!value) return;
    setOpen(false);
    setDraft('');
    openAssistant({ screen: 'Home', prompt: value });
  };
  // Hands what's typed so far to the full chat, unsent, and opens it there.
  const handOff = (start?: 'voice' | 'attach') => {
    const value = draft.trim();
    setOpen(false);
    setDraft('');
    openAssistant({ screen: 'Home', draft: value || undefined, start });
  };
  const tools = {
    onSparkle: () => handOff(),
    onMic: () => handOff('voice'),
    onAttach: () => handOff('attach'),
    onSend: () => send(draft),
  };

  return (
    <View style={styles.card}>
      <CornerTint color={accents[moduleAccent.ai].solid} opacity={scheme === 'dark' ? 0.18 : 0.1} />
      <View style={styles.head}>
        <View style={styles.headText}>
          <AppText variant="headline" accessibilityRole="header">
            {workspace === 'lecturer' ? 'How can I help today?' : 'How can I help you study?'}
          </AppText>
          <AppText variant="small" color={color.textMuted}>
            {ASK_LINE[role]}
          </AppText>
        </View>
        <MarkTile active={focused} />
      </View>

      <View>
        <PressableScale
          scaleTo={1}
          highlight
          onPress={() => setOpen(true)}
          accessibilityLabel="Type a question for SchoolVault AI"
          accessibilityHint={hasDraft ? `Your question so far: ${draft.trim()}` : undefined}
          style={styles.box}>
          {hasDraft ? (
            <AppText variant="body" color={color.text} numberOfLines={2} style={styles.draft}>
              {draft.trim()}
            </AppText>
          ) : (
            <RotatingPrompt text={prompt} turn={turn} level={level} />
          )}
          {/* Room for the tools, which sit over the box so they take their own taps. */}
          <View style={styles.toolSpace} />
        </PressableScale>
        <View style={styles.tools} pointerEvents="box-none">
          <AskTools ready={hasDraft} {...tools} />
        </View>
      </View>

      <AskChips asks={asks} level={level} cardColor={color.card} />

      <AskComposer visible={open} onClose={() => setOpen(false)} value={draft} onChangeText={setDraft} placeholder={prompt} {...tools} />
    </View>
  );
}

/** One example prompt at a time; a new one rises in as the old one rises away. */
function RotatingPrompt({ text, turn, level }: { text: string; turn: number; level: MotionLevel }) {
  const { color } = useTokens();
  const styles = useStyles();
  return (
    <View style={styles.prompt} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      {/* An invisible copy holds one line's height at any text size; the examples overlap in it. */}
      <AppText variant="body" numberOfLines={1} style={styles.sizer}>
        {text}
      </AppText>
      <Animated.View key={turn} entering={turn === 0 ? undefined : promptIn(level)} exiting={promptOut(level)} style={styles.promptLine}>
        <AppText variant="body" color={color.textFaint} numberOfLines={1}>
          {text}
        </AppText>
      </Animated.View>
    </View>
  );
}

/** The SchoolVault mark in a 40 pt tile, breathing very slowly between 0.8 and 1 on full motion. */
function MarkTile({ active }: { active: boolean }) {
  const styles = useStyles();
  const level = useMotion();
  const glow = useSharedValue(1);
  const breathing = active && level === 'full';

  useEffect(() => {
    if (!breathing) return;
    glow.set(breathe(0.8, 1, BREATH_MS));
    return () => {
      cancelAnimation(glow);
      glow.set(1);
    };
  }, [breathing, glow]);

  const breath = useAnimatedStyle(() => ({ opacity: glow.get() }));
  return (
    <Animated.View style={[styles.mark, breath]} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      <BrandTile size={40} />
    </Animated.View>
  );
}

/**
 * The one-tap asks in a row that scrolls sideways to the card's edges. Where chips run off the
 * right edge they fade into the card, and the fade goes once the row is scrolled to its end; once
 * scrolled, the left edge fades the same way.
 */
function AskChips({ asks, level, cardColor }: { asks: Ask[]; level: MotionLevel; cardColor: string }) {
  const styles = useStyles();
  const offset = useSharedValue(0);
  const content = useSharedValue(0);
  const frame = useSharedValue(0);
  const onScroll = useAnimatedScrollHandler((e) => {
    offset.set(e.contentOffset.x);
  });
  const fadeEnd = useAnimatedStyle(() => {
    const left = content.get() - frame.get() - offset.get();
    return { opacity: Math.max(0, Math.min(1, left / FADE)) };
  });
  // Once scrolled, the chips that went off the left edge fade out there too.
  const fadeStart = useAnimatedStyle(() => ({ opacity: Math.max(0, Math.min(1, offset.get() / FADE)) }));

  return (
    <View style={styles.chipsWrap}>
      <Animated.ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        onScroll={onScroll}
        scrollEventThrottle={16}
        onLayout={(e) => frame.set(e.nativeEvent.layout.width)}
        onContentSizeChange={(width) => content.set(width)}
        contentContainerStyle={styles.chips}>
        {asks.map((item, i) => (
          <Animated.View key={item.label} entering={chipIn(level, i)}>
            <Chip label={item.label} icon={item.icon} accent={moduleAccent.ai} scaleTo={0.97} onPress={() => openAssistant({ screen: 'Home', prompt: item.prompt })} />
          </Animated.View>
        ))}
      </Animated.ScrollView>
      <Animated.View pointerEvents="none" style={[styles.fade, styles.fadeStart, fadeStart]}>
        <LinearGradient colors={[cardColor, alpha(cardColor, 0)]} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={StyleSheet.absoluteFill} />
      </Animated.View>
      <Animated.View pointerEvents="none" style={[styles.fade, styles.fadeEnd, fadeEnd]}>
        <LinearGradient colors={[alpha(cardColor, 0), cardColor]} start={{ x: 0, y: 0.5 }} end={{ x: 1, y: 0.5 }} style={StyleSheet.absoluteFill} />
      </Animated.View>
    </View>
  );
}

const useStyles = createStyles((_c, _scheme, { color }) => ({
  card: {
    gap: space.md,
    padding: space.lg,
    borderRadius: radius.card,
    backgroundColor: color.card,
    borderWidth: 1,
    borderColor: color.border,
    overflow: 'hidden',
  },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: space.md },
  headText: { flex: 1, gap: space.xxs },
  mark: { marginTop: space.xxs },

  box: {
    minHeight: 100,
    paddingTop: space.md + space.xxs,
    paddingHorizontal: space.md + space.xxs,
    paddingBottom: space.sm,
    borderRadius: radius.input,
    backgroundColor: color.surface,
    borderWidth: 1,
    borderColor: color.borderStrong,
  },
  draft: { minHeight: 22 },
  prompt: { overflow: 'hidden' },
  sizer: { opacity: 0 },
  promptLine: { position: 'absolute', left: 0, right: 0, top: 0 },
  toolSpace: { height: 36, marginTop: space.md },
  tools: { position: 'absolute', left: space.sm + space.xxs, right: space.sm, bottom: space.sm },

  // The row runs to the card's edges; the card's padding moves inside the scroll.
  chipsWrap: { marginHorizontal: -space.lg },
  chips: { gap: space.sm, paddingHorizontal: space.lg },
  fade: { position: 'absolute', top: 0, bottom: 0, width: FADE },
  fadeStart: { left: 0 },
  fadeEnd: { right: 0 },
}));
