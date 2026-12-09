/** Campus social data, as the Supabase tables in supabase/migrations store it. */

export type SocialRole = 'student' | 'lecturer';

export type SocialProfile = {
  id: string;
  username: string;
  display_name: string;
  bio: string;
  role: SocialRole;
  school_id: string | null;
  school_name: string | null;
  faculty: string | null;
  department: string | null;
  level: string | null;
  avatar_url: string | null;
  created_at?: string;
  updated_at?: string;
};

/** What the profile form edits (the id comes from the account). */
export type ProfileDraft = Omit<SocialProfile, 'id' | 'created_at' | 'updated_at'>;

export const TOPICS = [
  { value: 'general', label: 'General' },
  { value: 'question', label: 'Questions' },
  { value: 'study', label: 'Study' },
  { value: 'exam', label: 'Exams' },
  { value: 'resources', label: 'Resources' },
  { value: 'events', label: 'Events' },
  { value: 'opportunities', label: 'Opportunities' },
  { value: 'campus_life', label: 'Campus life' },
  { value: 'lost_found', label: 'Lost & found' },
] as const;

export type Topic = (typeof TOPICS)[number]['value'];

export function topicLabel(topic: string) {
  return TOPICS.find((t) => t.value === topic)?.label ?? 'General';
}

export type FeedPost = {
  id: string;
  author_id: string;
  school_id: string | null;
  topic: Topic;
  tags: string[];
  body: string;
  link_url: string | null;
  link_title: string | null;
  media_url: string | null;
  media_type: 'image' | null;
  media_width: number | null;
  media_height: number | null;
  file_url: string | null;
  file_name: string | null;
  file_size: number | null;
  file_mime: string | null;
  like_count: number;
  comment_count: number;
  hidden: boolean;
  created_at: string;
  updated_at: string;
  author_username: string;
  author_name: string;
  author_avatar_url: string | null;
  author_school_name: string | null;
  author_department: string | null;
  author_level: string | null;
  author_role: SocialRole;
  liked_by_me: boolean;
};

/** The author fields shown on a comment or a message. */
export type AuthorSummary = Pick<SocialProfile, 'id' | 'username' | 'display_name' | 'avatar_url' | 'school_name'>;

export type PostComment = {
  id: string;
  post_id: string;
  author_id: string;
  parent_id: string | null;
  body: string;
  hidden: boolean;
  created_at: string;
  author: AuthorSummary | null;
};

export type ChatRoom = { id: string; name: string; description: string; sort: number; mine?: boolean };

export type ChatMessage = {
  id: string;
  room_id: string;
  author_id: string;
  body: string;
  link_url: string | null;
  hidden: boolean;
  created_at: string;
  author: AuthorSummary | null;
  /** Sent from this phone and not confirmed by the server yet. */
  pending?: boolean;
};

export const LINK_CATEGORIES = [
  { value: 'video', label: 'Videos', icon: 'video' },
  { value: 'past_questions', label: 'Past questions', icon: 'paper' },
  { value: 'notes', label: 'Notes', icon: 'note' },
  { value: 'course_material', label: 'Course material', icon: 'book' },
  { value: 'tutorial', label: 'Tutorials', icon: 'school' },
  { value: 'portal', label: 'Portals', icon: 'globe' },
  { value: 'scholarship', label: 'Scholarships', icon: 'sparkles' },
  { value: 'tool', label: 'Tools', icon: 'grid' },
  { value: 'news', label: 'News', icon: 'bell' },
  { value: 'other', label: 'Other', icon: 'link' },
] as const;

export type LinkCategory = (typeof LINK_CATEGORIES)[number]['value'];

export type DirectoryLink = {
  id: string;
  submitted_by: string | null;
  school_id: string | null;
  category: LinkCategory;
  title: string;
  url: string;
  description: string;
  course_code: string | null;
  tags: string[];
  created_at: string;
};

export type NotificationKind = 'like' | 'comment' | 'reply' | 'system';

export type AppNotification = {
  id: string;
  user_id: string;
  actor_id: string | null;
  type: NotificationKind;
  post_id: string | null;
  comment_id: string | null;
  body: string;
  read_at: string | null;
  created_at: string;
  actor: AuthorSummary | null;
};

export type ReportTarget = 'post' | 'comment' | 'message' | 'link' | 'profile';

export const REPORT_REASONS = [
  { value: 'spam', label: 'Spam' },
  { value: 'harassment', label: 'Bullying or harassment' },
  { value: 'hate', label: 'Hate speech' },
  { value: 'sexual', label: 'Sexual content' },
  { value: 'violence', label: 'Violence or threats' },
  { value: 'scam', label: 'Scam or fraud' },
  { value: 'misinformation', label: 'False information' },
  { value: 'other', label: 'Something else' },
] as const;

export type ReportReason = (typeof REPORT_REASONS)[number]['value'];

/** "My School" or every school. */
export type Scope = 'school' | 'all';
