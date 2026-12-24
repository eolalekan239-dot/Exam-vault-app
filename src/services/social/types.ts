/** Campus social data, as the Supabase tables in supabase/migrations store it. */

export type SocialRole = 'student' | 'lecturer';

/** The optional relationship status in "About you". Never required; left blank by default. */
export const RELATIONSHIP_STATUSES = [
  { value: 'single', label: 'Single' },
  { value: 'in_relationship', label: 'In a relationship' },
  { value: 'prefer_not_to_say', label: 'Prefer not to say' },
] as const;

export type RelationshipStatus = (typeof RELATIONSHIP_STATUSES)[number]['value'];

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
  /**
   * Optional, from "About you". Absent on profiles saved before it existed, or while the server
   * doesn't have the column yet. Shown to other students only as Single or In a relationship.
   */
  relationship_status?: RelationshipStatus | null;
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
  /** Up to three students who commented most recently, newest first (from the friends update of the server). */
  recent_commenters?: { id: string; name: string; avatar_url: string | null }[];
  /** How many different students commented. */
  commenter_count?: number;
  /** A shared item (a place, timetable, task list or PDF): its id and the snapshot its card draws from. */
  share_id?: string | null;
  share_preview?: unknown;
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
  /** A shared item (a place, timetable, task list or PDF): its id and the snapshot its card draws from. */
  share_id?: string | null;
  share_preview?: unknown;
  /** An optional tag (the Suggestions & App Reports room offers them): feature (Suggestion), bug (Bug report), or the older portal and study. */
  tag?: string | null;
  /** The part of the app a Suggestions & App Reports message is about, like payments or help_center. */
  area?: string | null;
  /** A map request posted from the campus map: a missing or wrong place or path to claim and map. */
  map_report_id?: string | null;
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
  /**
   * Hidden after 3 reports (or for breaking a link rule) until an admin checks it. Only the
   * student who shared it sees a hidden link in the list.
   */
  hidden?: boolean;
  report_count?: number;
  /** When an admin last kept it (from the link safety SQL on). */
  reviewed_at?: string | null;
};

/** A link in Settings → Review links, from link_review_queue(). */
export type LinkReviewItem = {
  id: string;
  title: string;
  url: string;
  category: LinkCategory;
  description: string;
  course_code: string | null;
  school_id: string | null;
  created_at: string;
  hidden: boolean;
  report_count: number;
  reviewed_at: string | null;
  /** The link rule it breaks, if any: then it can only be removed. */
  rule: 'checkout' | 'shortener' | 'invalid' | null;
  shared_by: { id: string; username: string; display_name: string } | null;
  /** Report reasons since an admin last kept it, with how many students gave each. */
  reasons: Partial<Record<ReportReason, number>>;
  /** What reporters wrote, newest first (at most 5). */
  notes: string[];
};

export type NotificationKind =
  | 'like'
  | 'comment'
  | 'reply'
  | 'system'
  | 'friend_request'
  | 'friend_accept'
  | 'message'
  /** Your link was hidden after reports, kept or removed by an admin. The body is its title. */
  | 'link_hidden'
  | 'link_kept'
  | 'link_removed'
  /** Admins: a link is waiting in Review links. */
  | 'link_review';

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

/** Where the student stands with another student. */
export type FriendStatus = 'none' | 'requested' | 'incoming' | 'friends';

/** A friendship row, with both students' names and photos. */
export type Friendship = {
  id: string;
  requester_id: string;
  addressee_id: string;
  status: 'pending' | 'accepted';
  created_at: string;
  accepted_at: string | null;
  requester: AuthorSummary | null;
  addressee: AuthorSummary | null;
};

/** A friendship from the student's side: the other student and where they stand. */
export type FriendEntry = {
  /** The friendship's id. */
  id: string;
  friend: AuthorSummary;
  status: Exclude<FriendStatus, 'none'>;
  /** When they became friends, or when the request was sent. */
  since: string;
};

export type DirectMessage = {
  id: string;
  sender_id: string;
  recipient_id: string;
  body: string;
  link_url: string | null;
  read_at: string | null;
  created_at: string;
  /** Sent from this phone and not confirmed by the server yet. */
  pending?: boolean;
  /** A shared item (a place, timetable, task list or PDF): its id and the snapshot its card draws from. */
  share_id?: string | null;
  share_preview?: unknown;
};

/** One private chat in the student's list: the friend and the latest message. */
export type Conversation = {
  friend: AuthorSummary;
  last_body: string;
  last_at: string;
  last_from_me: boolean;
  unread: number;
};
