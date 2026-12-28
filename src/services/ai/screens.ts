/**
 * The screens SchoolVault AI can open with open_screen: each one's title, icon and route.
 *
 * Kept apart from aiActionExecutor.ts, with no imports but types, so the Help Center
 * (services/ai/help.ts) can map a guide's screen to an open_screen button without loading the
 * executor and everything it brings in.
 */
import type { IconName } from '@/components/icon';
import { APP_SCREENS, SCREENS_WITH_ID, type AppScreen } from '@/services/ai/types';
import { STORE_BUILD } from '@/utils/storeBuild';

export type ScreenInfo = {
  title: string;
  icon: IconName;
  /** Its route. Tabs and one-of-a-kind screens are gone back to if open; screens of one item open fresh. */
  route?: string;
  params?: Record<string, string>;
};

export const SCREENS: Record<AppScreen, ScreenInfo> = {
  home: { title: 'Home', icon: 'home', route: '/' },
  courses: { title: 'Courses and past questions', icon: 'questions', route: '/questions' },
  my_vault: { title: 'My Vault', icon: 'vault', route: '/vault' },
  school_hub: { title: 'School Hub', icon: 'school', route: '/school-hub' },
  school: { title: 'School page', icon: 'school', route: '/school/[id]' },
  social_feed: { title: 'Campus feed', icon: 'feed', route: '/feed', params: { tab: 'feed' } },
  school_news: { title: 'School news', icon: 'news', route: '/feed', params: { tab: 'news' } },
  create_page: { title: 'Create a page', icon: 'plus', route: '/page/create' },
  join_page: { title: 'Join a page', icon: 'key', route: '/page/join' },
  chat: { title: 'SchoolVault AI chat', icon: 'sparkles' },
  cbt_practice: { title: 'CBT practice', icon: 'quiz', route: '/cbt' },
  question_packs: { title: 'Question packs', icon: 'layers', route: '/cbt/packs' },
  notes: { title: 'Notes', icon: 'note', route: '/notes' },
  note: { title: 'Note', icon: 'note', route: '/notes/[id]' },
  voice_note: { title: 'Voice note', icon: 'mic', route: '/notes/[id]' },
  study_notebook: { title: 'Study Notebook', icon: 'book', route: '/notebook' },
  notebook_source: { title: 'Notebook source', icon: 'book', route: '/notebook/source/[id]' },
  notebook_output: { title: 'Saved write-up', icon: 'book', route: '/notebook/output/[id]' },
  calendar: { title: 'Calendar', icon: 'calendar', route: '/calendar' },
  timetable: { title: 'Timetable', icon: 'clock', route: '/timetable' },
  cgpa: { title: 'CGPA calculator', icon: 'calculator', route: '/cgpa' },
  reading_timer: { title: 'Reading timer', icon: 'timer', route: '/reading' },
  study_mode: { title: 'Study Mode', icon: 'target', route: '/study-mode' },
  campus_map: { title: 'Campus map', icon: 'map', route: '/campus' },
  map_your_campus: { title: 'Map your campus', icon: 'paths', route: '/map-your-campus' },
  storefront: { title: 'Course storefront', icon: 'store', route: '/storefront' },
  storefront_page: { title: 'Storefront page', icon: 'store', route: '/storefront/[id]' },
  news_article: { title: 'News story', icon: 'news', route: '/article' },
  course: { title: 'Course', icon: 'syllabus', route: '/course/[id]' },
  pg_research: { title: 'Research Hub', icon: 'graduation', route: '/pg' },
  admission_hub: { title: 'Admission Hub', icon: 'ticket', route: '/admission' },
  admission_subjects: { title: 'Course & subjects', icon: 'school', route: '/admission/subjects' },
  entry_practice: { title: 'Exam practice: JAMB, WAEC, NECO and Post-UTME', icon: 'quiz', route: '/admission/practice' },
  direct_entry_checker: { title: 'Direct Entry checker', icon: 'checklist', route: '/admission/direct-entry' },
  entry_packs: { title: 'IJMB, JUPEB, NCE and Pre-Degree packs', icon: 'layers', route: '/admission/packs' },
  mistake_vault: { title: 'Mistake Vault', icon: 'target', route: '/admission/mistakes' },
  points_calculator: { title: 'Points calculator', icon: 'calculator', route: '/admission/points' },
  passes: { title: STORE_BUILD ? 'My packages' : 'Packages & access codes', icon: 'ticket', route: '/billing' },
  thesis_studio: { title: 'Thesis studio', icon: 'thesis', route: '/pg/thesis' },
  concept_note: { title: 'Concept note and proposal', icon: 'doc', route: '/pg/concept' },
  journal_checker: { title: 'Journal submission checker', icon: 'checklist', route: '/pg/journal' },
  defense_practice: { title: 'Defence practice', icon: 'target', route: '/pg/defense' },
  pg_readiness: { title: 'PG admission readiness', icon: 'checklist', route: '/pg/readiness' },
  pg_funding: { title: 'Scholarships and fellowships', icon: 'trophy', route: '/pg/funding' },
  citations: { title: 'Citation helper', icon: 'quote', route: '/pg/cite' },
  thesis_templates: { title: 'Thesis and proposal templates', icon: 'doc', route: '/pg/templates' },
  research_topics: { title: 'Research topic helper', icon: 'lightbulb', route: '/pg/topics' },
  faculty_hub: { title: 'Faculty Hub', icon: 'building', route: '/faculty' },
  grant_concept_note: { title: 'NRF concept note', icon: 'lightbulb', route: '/faculty/nrf' },
  reviewer_response: { title: 'Reviewer response', icon: 'chat', route: '/faculty/rebuttal' },
  promotion_calculator: { title: 'Promotion points', icon: 'chart', route: '/faculty/promotion' },
  course_outline: { title: 'Course outline and lecture notes', icon: 'syllabus', route: '/faculty/outline' },
  exam_papers: { title: 'Exam papers', icon: 'paper', route: '/faculty/papers' },
  supervision: { title: 'Supervision', icon: 'people', route: '/faculty/supervision' },
  lecturer_card: { title: 'Lecturer card', icon: 'person', route: '/faculty/card' },
  suggestions_room: { title: 'Suggestions & App Reports', icon: 'lightbulb', route: '/social/room/[id]', params: { id: 'suggestions', name: 'Suggestions & App Reports' } },
  chat_rooms: { title: 'Chat rooms', icon: 'chat', route: '/social/rooms' },
  friends: { title: 'Friends and private chats', icon: 'people', route: '/social/friends' },
  links_directory: { title: 'Links & directories', icon: 'link', route: '/social/links' },
  campus_account: { title: 'School Vault account', icon: 'person', route: '/social/account' },
  purchased_codes: { title: 'My purchased codes', icon: 'ticket', route: '/billing/codes' },
  help_center: { title: 'Help Center', icon: 'info', route: '/help' },
  help_article: { title: 'Help Center guide', icon: 'info', route: '/help/[id]' },
  profile: { title: 'Profile and settings', icon: 'person', route: '/settings' },
  notifications: { title: 'Notifications', icon: 'bell', route: '/notifications' },
  ai_settings: { title: 'AI settings', icon: 'settings', route: '/ai-settings' },
  website_past_papers: { title: 'Past papers on the ExamVault website', icon: 'globe' },
  website_plans: { title: 'ExamVault website plans', icon: 'globe' },
};

/**
 * The open_screen screen for a route (a Help Center guide's screen, say), or undefined when the
 * route has none or needs an id. A route with no params takes the first screen at that path.
 */
export function screenForRoute(href: unknown): AppScreen | undefined {
  const pathname = typeof href === 'string' ? href : href && typeof href === 'object' && 'pathname' in href ? String((href as { pathname: unknown }).pathname) : undefined;
  if (!pathname) return undefined;
  const params = href && typeof href === 'object' && 'params' in href ? ((href as { params?: Record<string, unknown> }).params ?? {}) : null;
  for (const screen of APP_SCREENS) {
    const info = SCREENS[screen];
    if (info.route !== pathname || SCREENS_WITH_ID.includes(screen)) continue;
    if (params && info.params && !Object.entries(info.params).every(([k, v]) => k === 'name' || params[k] === v)) continue;
    return screen;
  }
  return undefined;
}
