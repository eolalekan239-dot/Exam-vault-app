/**
 * Suggestions & App Reports: School Vault's official room for feature suggestions and bug
 * reports, pinned at the top of Rooms and open to every workspace for free. It is an ordinary
 * room (live, saved for offline, three reports hide a message) whose messages can carry a type
 * (chat_messages.tag: Suggestion or Bug report) and the part of the app it's about
 * (chat_messages.area), drawn as badges so the team can sort through them in the app.
 */
import type { IconName } from '@/components/icon';
import type { AccentName } from '@/theme/tokens';

export const SUGGESTIONS_ROOM_ID = 'suggestions';
export const SUGGESTIONS_ROOM_NAME = 'Suggestions & App Reports';
export const SUGGESTIONS_ROOM_DESCRIPTION = 'Suggest a feature or report a bug in School Vault. The team reads every message.';

/** Opens the room, from Settings, the Help Center, the side panel and SchoolVault AI. */
export const SUGGESTIONS_ROOM_HREF = { pathname: '/social/room/[id]', params: { id: SUGGESTIONS_ROOM_ID, name: SUGGESTIONS_ROOM_NAME } } as const;

/**
 * A message's type. The composer offers feature (Suggestion) and bug (Bug report); portal and
 * study were quick tags before the room had areas, and still show on older messages. map (Map
 * request) is posted by the campus map when a student reports a missing or wrong place or path.
 */
export type SuggestionTag = 'feature' | 'bug' | 'portal' | 'study' | 'map';

export const SUGGESTION_TAGS: SuggestionTag[] = ['feature', 'bug', 'map', 'portal', 'study'];

/** The types a new message can have. */
export const REPORT_KINDS = ['feature', 'bug'] as const satisfies readonly SuggestionTag[];
export type ReportKind = (typeof REPORT_KINDS)[number];

export const TAG_INFO: Record<SuggestionTag, { label: string; plural: string; icon: IconName; accent: AccentName; hint: string }> = {
  feature: { label: 'Suggestion', plural: 'Suggestions', icon: 'lightbulb', accent: 'violet', hint: 'Describe the feature and how it would help you' },
  bug: { label: 'Bug report', plural: 'Bug reports', icon: 'flag', accent: 'coral', hint: 'What happened, on which screen, and what you expected' },
  portal: { label: 'Portal', plural: 'Portal', icon: 'login', accent: 'indigo', hint: 'A school link or portal that misbehaves' },
  study: { label: 'Study', plural: 'Study', icon: 'book', accent: 'teal', hint: 'Past questions, practice or study tools' },
  map: { label: 'Map request', plural: 'Map requests', icon: 'paths', accent: 'green', hint: 'Report it from the campus map' },
};

export function isSuggestionTag(value: unknown): value is SuggestionTag {
  return typeof value === 'string' && (SUGGESTION_TAGS as string[]).includes(value);
}

/** The part of the app a message is about (optional). Stored in chat_messages.area. */
export type ReportArea =
  | 'applicant'
  | 'undergraduate'
  | 'postgraduate'
  | 'lecturer'
  | 'help_center'
  | 'payments'
  | 'portals'
  | 'study_tools'
  | 'social'
  | 'ai'
  | 'campus_map'
  | 'other';

export const REPORT_AREAS: ReportArea[] = [
  'applicant',
  'undergraduate',
  'postgraduate',
  'lecturer',
  'help_center',
  'payments',
  'portals',
  'study_tools',
  'social',
  'ai',
  'campus_map',
  'other',
];

export const AREA_INFO: Record<ReportArea, { label: string; icon: IconName }> = {
  applicant: { label: 'Applicant', icon: 'graduation' },
  undergraduate: { label: 'Undergrad', icon: 'book' },
  postgraduate: { label: 'Postgrad', icon: 'thesis' },
  lecturer: { label: 'Lecturer', icon: 'syllabus' },
  help_center: { label: 'Help Center', icon: 'info' },
  payments: { label: 'Payments/Codes', icon: 'ticket' },
  portals: { label: 'School portals', icon: 'login' },
  study_tools: { label: 'Study tools', icon: 'notebook' },
  social: { label: 'Social & rooms', icon: 'chat' },
  ai: { label: 'SchoolVault AI', icon: 'sparkles' },
  campus_map: { label: 'Campus map', icon: 'map' },
  other: { label: 'Other', icon: 'more' },
};

export function isReportArea(value: unknown): value is ReportArea {
  return typeof value === 'string' && (REPORT_AREAS as string[]).includes(value);
}

/** The room's guidelines, shown at its top. */
export const SUGGESTION_GUIDELINES = [
  'One idea or problem per message. Pick Suggestion or Bug report, and the part of the app.',
  'For a bug: the screen, what you tapped, what happened and what you expected.',
  'Be kind and stay on School Vault. Three reports hide a message.',
  'Never post passwords, card details or unused codes. Payment problem? Email support with your Paystack reference.',
];
