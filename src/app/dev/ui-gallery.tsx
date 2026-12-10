/**
 * The hidden component gallery: every piece of the UI kit with sample content, for checking the
 * design system on a phone. Opened by long-pressing the version line at the bottom of Settings.
 */
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Screen, StackHeader } from '@/components/screen';
import { AppText } from '@/components/text';
import { TextField } from '@/components/ui';
import { color, space } from '@/theme/tokens';
import {
  Avatar,
  AvatarCluster,
  BottomSheet,
  Button,
  CalendarMonthGrid,
  Card,
  ChatBubble,
  ChatTimestamp,
  Checklist,
  Chip,
  ChipBar,
  Composer,
  DayStrip,
  dateKey,
  Fab,
  FloatingComposer,
  GlowMark,
  IconButton,
  MetaRow,
  MetricGrid,
  OtpInput,
  PageSkeleton,
  type PageSkeletonShape,
  PromoCard,
  SearchBar,
  SegmentedPills,
  SessionControls,
  SkeletonCard,
  SkeletonRow,
  Sparkline,
  StatusBanner,
  StatusPill,
  ThinkingIndicator,
  TrustBadge,
  VoiceNoteBubble,
} from '@/ui';

const SAMPLE_PEOPLE = [
  { id: '1', name: 'Ada Obi' },
  { id: '2', name: 'Tunde Bello' },
  { id: '3', name: 'Ngozi Eze' },
  { id: '4', name: 'Musa Yusuf' },
  { id: '5', name: 'Kemi Ade' },
];

const PACE = [42, 55, 38, 61, 70, 48, 52, 90, 84, 46, 40, 58, 64, 49, 37, 45, 66, 72, 50, 44];

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={styles.section}>
      <AppText variant="eyebrow">{title}</AppText>
      {children}
    </View>
  );
}

export default function UiGallery() {
  const [filter, setFilter] = useState('all');
  const [view, setView] = useState<'day' | 'week' | 'month'>('week');
  const [search, setSearch] = useState('');
  const [code, setCode] = useState('');
  const [message, setMessage] = useState('');
  const [sheet, setSheet] = useState(false);
  const [composer, setComposer] = useState(false);
  const [composerText, setComposerText] = useState('');
  const [kind, setKind] = useState<'note' | 'task' | 'ask'>('note');
  const [running, setRunning] = useState(true);
  const [playing, setPlaying] = useState(false);
  const [skeleton, setSkeleton] = useState<PageSkeletonShape>('rows');
  const [checks, setChecks] = useState([
    { id: 'a', label: 'Read chapter 4', done: true },
    { id: 'b', label: 'Do 20 practice questions', done: false },
    { id: 'c', label: 'Review wrong answers', done: false },
  ]);
  const now = new Date();
  const today = dateKey(now);
  const [day, setDay] = useState(today);
  const strip = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
    return { key: dateKey(d), label: i === 0 ? 'Today' : d.toLocaleDateString('en-NG', { weekday: 'short', day: 'numeric' }), dot: i % 3 === 1 };
  });
  const marks = {
    [today]: [{ color: color.primary, label: 'Lecture' }],
    [dateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 2))]: [
      { color: color.danger, label: 'Exam' },
      { color: color.warning, label: 'Task' },
    ],
  };

  return (
    <Screen header={<StackHeader title="UI gallery" subtitle="Every shared component" ai={false} />}>
      <Section title="Type">
        <AppText variant="display">Display 32</AppText>
        <AppText variant="title">Title 24</AppText>
        <AppText variant="headline">Headline 18</AppText>
        <AppText variant="body">Body 15: the quick brown fox jumps over the lazy dog.</AppText>
        <AppText variant="label">Label 13</AppText>
        <AppText variant="caption">Caption 12</AppText>
        <AppText variant="title" tabular>
          01:23:45 · 98.6%
        </AppText>
      </Section>

      <Section title="Buttons">
        <Button label="Get started" iconRight="arrowRight" pill onPress={() => {}} />
        <Button label="Primary" onPress={() => {}} />
        <Button label="Loading" loading onPress={() => {}} />
        <Button label="Disabled" disabled onPress={() => {}} />
        <Button label="Secondary" variant="secondary" icon="plus" onPress={() => {}} />
        <Button label="Danger" variant="danger" icon="trash" onPress={() => {}} />
        <View style={styles.row}>
          <Button label="Compact" compact onPress={() => {}} />
          <Button label="Ghost" variant="ghost" compact onPress={() => {}} />
          <IconButton icon="bell" label="Notifications" badge={3} onPress={() => {}} />
          <IconButton icon="plus" label="Add" variant="primary" onPress={() => {}} />
          <Fab label="New" onPress={() => {}} />
        </View>
      </Section>

      <Section title="Chips and pills">
        <ChipBar
          inset={0}
          value={filter}
          onChange={setFilter}
          items={[
            { value: 'all', label: 'All' },
            { value: 'exams', label: 'Exams', count: 3 },
            { value: 'classes', label: 'Classes' },
            { value: 'tasks', label: 'Tasks', icon: 'checkCircle' },
          ]}
        />
        <View style={styles.row}>
          <Chip label="Sort by" caret onPress={() => {}} />
          <Chip label="Selected" selected onPress={() => {}} />
        </View>
        <SegmentedPills
          value={view}
          onChange={setView}
          options={[
            { value: 'day', label: 'Day' },
            { value: 'week', label: 'Week' },
            { value: 'month', label: 'Month' },
          ]}
        />
        <View style={styles.row}>
          <StatusPill label="Live" tone="success" />
          <StatusPill label="Offline" tone="warning" />
          <StatusPill label="Private" icon="lock" />
        </View>
        <TrustBadge icon="shieldCheck" label="Verified school" detail="Matched to the official website" tone="success" />
      </Section>

      <Section title="Search and fields">
        <SearchBar value={search} onChangeText={setSearch} placeholder="Search courses, schools, notes" />
        <SearchBar value={search} onChangeText={setSearch} placeholder="Search the campus" variant="floating" />
        <TextField icon="lock" placeholder="Password" secureTextEntry />
        <OtpInput value={code} onChange={setCode} digits={6} />
      </Section>

      <Section title="Cards">
        <Card>
          <AppText variant="headline">A card</AppText>
          <AppText variant="small">Dark surface, hairline border, 20 pt corners, no shadow.</AppText>
        </Card>
        <Card variant="hero">
          <AppText variant="headline">Hero card</AppText>
          <AppText variant="small">For the one focal thing on a screen.</AppText>
        </Card>
        <PromoCard eyebrow="For you" title="Practise for your exam" body="20 timed questions from past papers." action="Start" onAction={() => {}} icon="target" onDismiss={() => {}} />
        <Card>
          <MetaRow icon="clock" title="Mon 9:00 – 11:00" subtitle="Repeats weekly" />
          <MetaRow icon="pin" title="Main lecture theatre" onPress={() => {}} />
          <MetaRow icon="bell" title="30 minutes before" />
        </Card>
      </Section>

      <Section title="People">
        <View style={styles.row}>
          <Avatar name="Ada Obi" size={44} />
          <Avatar name="Tunde Bello" size={44} ring />
          <Avatar name="Ngozi Eze" size={44} shape="squircle" />
        </View>
        <View style={styles.row}>
          <AvatarCluster people={SAMPLE_PEOPLE.slice(0, 2)} size={68} />
          <AvatarCluster people={SAMPLE_PEOPLE.slice(0, 3)} size={68} />
          <AvatarCluster people={SAMPLE_PEOPLE} total={42} size={68} />
        </View>
      </Section>

      <Section title="Chat">
        <ChatTimestamp label="9:16 AM" />
        <ChatBubble text="Did anyone get question 14?" avatar={<Avatar name="Tunde Bello" size={28} />} time="9:16" />
        <ChatBubble mine text="Yes, it's option C. The trick is the units." time="9:17" />
        <ChatBubble mine>
          <VoiceNoteBubble mine seconds={34} playing={playing} progress={playing ? 0.4 : 0} onToggle={() => setPlaying((p) => !p)} />
        </ChatBubble>
        <Composer value={message} onChangeText={setMessage} onSend={() => setMessage('')} onMic={() => {}} onGallery={() => {}} onCamera={() => {}} />
      </Section>

      <Section title="Session">
        <StatusBanner label={running ? 'Exam running' : 'Paused'} tone={running ? 'accent' : 'warning'} onPress={() => setRunning((r) => !r)} />
        <MetricGrid
          items={[
            { value: '24:10', label: 'Time left' },
            { value: '18', unit: '/40', label: 'Answered' },
            { value: '52', unit: 's', label: 'Per question' },
            { value: '3', label: 'Flagged', tone: 'warning' },
            { value: '72', unit: '%', label: 'Last score', tone: 'success' },
            { value: '2', label: 'Sections' },
          ]}
        />
        <Sparkline values={PACE} bands={[{ from: 7, to: 9, tone: 'warning' }]} axis={['Q1', 'Q10', 'Q20']} maxLabel="90s" minLabel="37s" accessibilityLabel="Seconds per question" />
        <SessionControls
          running={running}
          onToggle={() => setRunning((r) => !r)}
          onStop={() => {}}
          left={{ icon: 'more', label: 'More', onPress: () => {} }}
          right={{ icon: 'flag', label: 'Flag question', onPress: () => {} }}
        />
      </Section>

      <Section title="Planner">
        <DayStrip inset={0} days={strip} value={day} onChange={setDay} />
        <CalendarMonthGrid year={now.getFullYear()} month={now.getMonth()} today={today} selected={day} marks={marks} onSelect={setDay} />
        <Checklist items={checks} onToggle={(id, done) => setChecks((cs) => cs.map((c) => (c.id === id ? { ...c, done } : c)))} />
        <Checklist items={[{ id: 'x', label: 'Works offline' }, { id: 'y', label: 'Answers explained' }]} />
      </Section>

      <Section title="Brand and loading">
        <View style={styles.center}>
          <GlowMark size={200} />
          <ThinkingIndicator />
        </View>
        <SkeletonRow />
        <SkeletonCard media />
        <SegmentedPills
          value={skeleton}
          onChange={setSkeleton}
          accessibilityLabel="Page skeleton shape"
          options={[
            { value: 'rows', label: 'Rows' },
            { value: 'cards', label: 'Cards' },
            { value: 'article', label: 'Story' },
            { value: 'text', label: 'Text' },
            { value: 'profile', label: 'Profile' },
            { value: 'post', label: 'Post' },
          ]}
        />
        <View style={styles.skeletonFrame}>
          <PageSkeleton shape={skeleton} label="Loading example" />
        </View>
      </Section>

      <Section title="Sheets">
        <Button label="Open bottom sheet" variant="secondary" onPress={() => setSheet(true)} />
        <Button label="Open quick capture" variant="secondary" onPress={() => setComposer(true)} />
      </Section>

      <BottomSheet visible={sheet} onClose={() => setSheet(false)} title="Bottom sheet" subtitle="Drag down or tap outside to close">
        <AppText variant="body">Sheets spring up, follow your finger, and snap or close when let go.</AppText>
        <Button label="Done" onPress={() => setSheet(false)} />
      </BottomSheet>
      <FloatingComposer
        visible={composer}
        onClose={() => setComposer(false)}
        value={composerText}
        onChangeText={setComposerText}
        onSubmit={() => setComposerText('')}
        kinds={[
          { value: 'note', icon: 'note', label: 'Note' },
          { value: 'task', icon: 'checkCircle', label: 'Task' },
          { value: 'ask', icon: 'sparkles', label: 'Ask AI' },
        ]}
        kind={kind}
        onKindChange={setKind}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  section: { gap: space.md, paddingBottom: space.lg, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: color.border },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: space.sm },
  center: { alignItems: 'center', gap: space.lg },
  skeletonFrame: { height: 420, overflow: 'hidden' },
});
