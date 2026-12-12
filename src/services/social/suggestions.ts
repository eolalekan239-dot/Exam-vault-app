/**
 * The Suggestions room: ideas, feature requests, bug reports and feedback for SchoolVault.
 * It is an ordinary room (live, saved for offline, reports hide a message) whose messages can
 * carry one optional tag. Tags work in any room; only this one offers them.
 */
import type { IconName } from '@/components/icon';
import type { AccentName } from '@/theme/tokens';

export const SUGGESTIONS_ROOM_ID = 'suggestions';

export type SuggestionTag = 'feature' | 'bug' | 'portal' | 'study';

export const SUGGESTION_TAGS: SuggestionTag[] = ['feature', 'bug', 'portal', 'study'];

export const TAG_INFO: Record<SuggestionTag, { label: string; icon: IconName; accent: AccentName; hint: string }> = {
  feature: { label: 'Feature', icon: 'lightbulb', accent: 'violet', hint: 'An idea or something the app should do' },
  bug: { label: 'Bug', icon: 'flag', accent: 'coral', hint: 'Something that broke or looks wrong' },
  portal: { label: 'Portal', icon: 'login', accent: 'indigo', hint: 'A school link or portal that misbehaves' },
  study: { label: 'Study', icon: 'book', accent: 'teal', hint: 'Past questions, practice or study tools' },
};

export function isSuggestionTag(value: unknown): value is SuggestionTag {
  return typeof value === 'string' && (SUGGESTION_TAGS as string[]).includes(value);
}
