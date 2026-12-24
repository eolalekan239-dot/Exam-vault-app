/**
 * Study Mode, the pure part: what a saved Study Mode means at a given moment, how each control
 * changes it, how it travels to and from the server, which parts of the app it pauses and which
 * notifications it holds back. No React and no storage here, so it can be tested with any clock.
 *
 * Everything is worked out from timestamps (when it started, when the break or session ends), not
 * from a running timer, so it holds across screens, the background and a closed app: a break that
 * ended while the phone was off is simply over the next time anything looks.
 */

/** The two break lengths, in minutes. */
export const STUDY_BREAKS = [5, 10] as const;
export type StudyBreakMinutes = (typeof STUDY_BREAKS)[number];

/** Session lengths offered when turning it on. `null` is "until I end it". */
export const STUDY_LENGTHS: readonly { minutes: number | null; label: string }[] = [
  { minutes: null, label: 'Until I end it' },
  { minutes: 25, label: '25 min' },
  { minutes: 45, label: '45 min' },
  { minutes: 60, label: '1 hour' },
  { minutes: 120, label: '2 hours' },
];

/** The server keeps a session to 12 hours at most; the app never asks for more. */
export const MAX_SESSION_MS = 12 * 60 * 60_000;
/** "Study Mode ended" shows for this long after a session ends, unless it's dismissed. */
export const ENDED_NOTICE_MS = 60 * 60_000;

/** What's saved on the phone (and, signed in, with the account). Times are the phone's ms. */
export type StudyModeRecord = {
  v: 1;
  /** On, from startedAt until the student ends it or endsAt passes. */
  active: boolean;
  startedAt: number | null;
  /** When a timed session ends; null for "until I end it". */
  endsAt: number | null;
  /** The social break now or last taken in this session. */
  breakMinutes: StudyBreakMinutes | null;
  breakStartedAt: number | null;
  breakUntil: number | null;
  /** When the last session ended (by the student; a timed one ends at endsAt). */
  endedAt: number | null;
  /** Breaks taken this session. */
  breaks: number;
  /** "Study Mode ended" was dismissed (or there's nothing to say: no session yet). */
  noticeSeen: boolean;
  /** When the student last changed it, for "the newest change wins" across phones. */
  changedAt: number;
  /** Changed on this phone and not yet saved with the account. */
  dirty: boolean;
  /** The account it was last saved with (null: never saved). */
  owner: string | null;
};

export const EMPTY_STUDY_MODE: StudyModeRecord = {
  v: 1,
  active: false,
  startedAt: null,
  endsAt: null,
  breakMinutes: null,
  breakStartedAt: null,
  breakUntil: null,
  endedAt: null,
  breaks: 0,
  noticeSeen: true,
  changedAt: 0,
  dirty: false,
  owner: null,
};

/** The four states a student can see. */
export type StudyModeStatus = 'normal' | 'active' | 'break' | 'ended';

export const STATUS_LABEL: Record<StudyModeStatus, string> = {
  normal: 'Normal mode',
  active: 'Study Mode active',
  break: 'Temporary social break',
  ended: 'Study Mode ended',
};

export type StudyModeView = {
  status: StudyModeStatus;
  /** Campus social is paused right now. */
  locked: boolean;
  /** On a break: ms left. 0 otherwise. */
  breakLeft: number;
  /** A timed session (on or on a break): ms left. null otherwise. */
  sessionLeft: number | null;
  /** When this view next changes by itself (a break or session ends, the ended notice expires). */
  nextChangeAt: number | null;
  startedAt: number | null;
  /** When it ended (status 'ended'). */
  endedAt: number | null;
  /** It ended on its own: the timed session ran out. */
  endedByTimer: boolean;
};

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** What the record means at `now`. */
export function viewStudyMode(rec: StudyModeRecord, now: number): StudyModeView {
  const base = { breakLeft: 0, sessionLeft: null, startedAt: rec.startedAt, endedAt: null, endedByTimer: false } as const;
  if (rec.active) {
    if (isNum(rec.endsAt) && now >= rec.endsAt) {
      // A timed session that ran out: ended, whether or not anything was open at the time.
      const shown = !rec.noticeSeen && now - rec.endsAt < ENDED_NOTICE_MS;
      return shown
        ? { ...base, status: 'ended', locked: false, endedAt: rec.endsAt, endedByTimer: true, nextChangeAt: rec.endsAt + ENDED_NOTICE_MS }
        : { ...base, status: 'normal', locked: false, nextChangeAt: null };
    }
    const sessionLeft = isNum(rec.endsAt) ? rec.endsAt - now : null;
    if (isNum(rec.breakUntil) && now < rec.breakUntil) {
      const next = isNum(rec.endsAt) ? Math.min(rec.breakUntil, rec.endsAt) : rec.breakUntil;
      return { ...base, status: 'break', locked: false, breakLeft: rec.breakUntil - now, sessionLeft, nextChangeAt: next };
    }
    return { ...base, status: 'active', locked: true, sessionLeft, nextChangeAt: isNum(rec.endsAt) ? rec.endsAt : null };
  }
  if (isNum(rec.endedAt) && !rec.noticeSeen && now - rec.endedAt < ENDED_NOTICE_MS && now >= rec.endedAt) {
    return { ...base, status: 'ended', locked: false, endedAt: rec.endedAt, nextChangeAt: rec.endedAt + ENDED_NOTICE_MS };
  }
  return { ...base, status: 'normal', locked: false, nextChangeAt: null };
}

/* ------------------------------------------------------------------------- the controls */

/** Turns Study Mode on: until the student ends it (`minutes` null) or for `minutes`. */
export function startSession(rec: StudyModeRecord, now: number, minutes: number | null): StudyModeRecord {
  const length = isNum(minutes) && minutes > 0 ? Math.min(minutes * 60_000, MAX_SESSION_MS) : null;
  return {
    ...rec,
    active: true,
    startedAt: now,
    endsAt: length ? now + length : null,
    breakMinutes: null,
    breakStartedAt: null,
    breakUntil: null,
    endedAt: null,
    breaks: 0,
    // Not seen yet: when a timed session runs out, "Study Mode ended" shows once.
    noticeSeen: false,
    changedAt: now,
    dirty: true,
  };
}

/** A 5- or 10-minute social break. Only while Study Mode is on and not already on a break. */
export function startBreak(rec: StudyModeRecord, now: number, minutes: StudyBreakMinutes): StudyModeRecord {
  if (viewStudyMode(rec, now).status !== 'active' || !(STUDY_BREAKS as readonly number[]).includes(minutes)) return rec;
  return {
    ...rec,
    breakMinutes: minutes,
    breakStartedAt: now,
    breakUntil: now + minutes * 60_000,
    breaks: rec.breaks + 1,
    changedAt: now,
    dirty: true,
  };
}

/** Ends a break early: back to studying. */
export function endBreak(rec: StudyModeRecord, now: number): StudyModeRecord {
  if (viewStudyMode(rec, now).status !== 'break') return rec;
  return { ...rec, breakMinutes: null, breakStartedAt: null, breakUntil: null, changedAt: now, dirty: true };
}

/** Ends Study Mode. A session that already ran out stays ended when it ran out. */
export function endSession(rec: StudyModeRecord, now: number): StudyModeRecord {
  if (!rec.active) return rec;
  const ranOut = isNum(rec.endsAt) && rec.endsAt <= now;
  return {
    ...rec,
    active: false,
    endsAt: null,
    breakMinutes: null,
    breakStartedAt: null,
    breakUntil: null,
    endedAt: ranOut ? rec.endsAt : now,
    noticeSeen: false,
    changedAt: now,
    dirty: true,
  };
}

/** Hides "Study Mode ended". Nothing to save with the account. */
export function dismissNotice(rec: StudyModeRecord): StudyModeRecord {
  return rec.noticeSeen ? rec : { ...rec, noticeSeen: true };
}

/** A record read back from the phone, or null if it isn't one. */
export function readStudyMode(raw: unknown): StudyModeRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (r.v !== 1 || typeof r.active !== 'boolean') return null;
  const num = (v: unknown) => (isNum(v) ? v : null);
  const minutes = r.breakMinutes === 5 || r.breakMinutes === 10 ? r.breakMinutes : null;
  return {
    v: 1,
    active: r.active,
    startedAt: num(r.startedAt),
    endsAt: num(r.endsAt),
    breakMinutes: minutes,
    breakStartedAt: minutes ? num(r.breakStartedAt) : null,
    breakUntil: minutes ? num(r.breakUntil) : null,
    endedAt: num(r.endedAt),
    breaks: isNum(r.breaks) && r.breaks >= 0 ? Math.floor(r.breaks) : 0,
    noticeSeen: r.noticeSeen !== false,
    changedAt: num(r.changedAt) ?? 0,
    dirty: r.dirty === true,
    owner: typeof r.owner === 'string' ? r.owner : null,
  };
}

/* ------------------------------------------------------------------------- the server */

/** What study_mode_get and study_mode_set return. Times are the server's ISO strings. */
export type ServerStudyMode = {
  active?: boolean | null;
  started_at?: string | null;
  ends_at?: string | null;
  break_minutes?: number | null;
  break_until?: string | null;
  ended_at?: string | null;
  changed_at?: string | null;
  locked?: boolean | null;
  server_now?: string | null;
};

/** study_mode_set's arguments for this record. `offset` is the server's clock minus the phone's. */
export function toServerArgs(rec: StudyModeRecord, offset: number) {
  const iso = (ms: number | null) => (isNum(ms) ? new Date(ms + offset).toISOString() : null);
  const onBreak = rec.active && isNum(rec.breakUntil) && !!rec.breakMinutes;
  return {
    p_active: rec.active,
    p_started_at: rec.active ? iso(rec.startedAt) : null,
    p_ends_at: rec.active ? iso(rec.endsAt) : null,
    p_break_minutes: onBreak ? rec.breakMinutes : null,
    p_break_started_at: onBreak ? iso(rec.breakStartedAt ?? (rec.breakUntil as number) - (rec.breakMinutes as number) * 60_000) : null,
    p_changed_at: iso(rec.changedAt || null),
  };
}

/** The server's Study Mode as a record on this phone's clock, saved for `owner`. */
export function fromServer(row: ServerStudyMode, offset: number, local: StudyModeRecord, owner: string): StudyModeRecord {
  const at = (iso: string | null | undefined) => {
    const ms = iso ? Date.parse(iso) : NaN;
    return Number.isFinite(ms) ? ms - offset : null;
  };
  const startedAt = at(row.started_at);
  const minutes = row.break_minutes === 5 || row.break_minutes === 10 ? row.break_minutes : null;
  const breakUntil = minutes ? at(row.break_until) : null;
  const endedAt = at(row.ended_at);
  const sameSession = isNum(startedAt) && isNum(local.startedAt) && Math.abs(startedAt - local.startedAt) < 5_000;
  const sameEnd = isNum(endedAt) && isNum(local.endedAt) && Math.abs(endedAt - local.endedAt) < 5_000;
  const active = row.active === true;
  return {
    v: 1,
    active,
    startedAt,
    endsAt: active ? at(row.ends_at) : null,
    breakMinutes: breakUntil ? minutes : null,
    breakStartedAt: breakUntil && minutes ? breakUntil - minutes * 60_000 : null,
    breakUntil,
    endedAt: active ? null : endedAt,
    breaks: sameSession ? Math.max(local.breaks, breakUntil ? 1 : 0) : breakUntil ? 1 : 0,
    // Running: its end hasn't been seen yet (this phone keeps what it knows of the same session).
    // Ended on another phone: this one says so too, once.
    noticeSeen: active ? (sameSession ? local.noticeSeen : false) : sameEnd ? local.noticeSeen : !isNum(endedAt),
    changedAt: at(row.changed_at) ?? 0,
    dirty: false,
    owner,
  };
}

/* ------------------------------------------------------------------------- what it pauses */

/** The paused parts of the app, each with the words its Study Mode notice uses. */
export const STUDY_AREAS = {
  feed: { title: 'Campus Feed is paused', what: 'Posts from students' },
  post: { title: 'Posts and comments are paused', what: 'Posts, comments and likes' },
  compose: { title: 'Posting is paused', what: 'New posts' },
  rooms: { title: 'Chat rooms are paused', what: 'Chat rooms' },
  chats: { title: 'Private chats are paused', what: 'Private chats' },
  friends: { title: 'Friends are paused', what: 'Friends and friend requests' },
  profiles: { title: 'Student profiles are paused', what: 'Student profiles' },
} as const;
export type StudyArea = keyof typeof STUDY_AREAS;

/**
 * Every screen file under src/app that Study Mode pauses, and what it shows instead. Kept here so
 * a test can check each one is wrapped and nothing academic is. The Feed tab pauses only its
 * Campus part (News, For you and Pages stay open), so it's listed apart.
 */
export const PAUSED_ROUTES: Readonly<Record<string, StudyArea>> = {
  'social/compose.tsx': 'compose',
  'social/post/[id].tsx': 'post',
  'social/rooms.tsx': 'rooms',
  'social/room/[id].tsx': 'rooms',
  'social/chat/[id].tsx': 'chats',
  'social/friends.tsx': 'friends',
  'user/[id].tsx': 'profiles',
};
export const PARTLY_PAUSED_ROUTES = ['(tabs)/feed.tsx'] as const;

/** What stays open, as the Study Mode screen lists it. */
export const STAYS_OPEN = [
  'Exam practice, CBT and past questions',
  'Applicant workspace, subject combination and points',
  'Study Notebook, notes and the course storefront',
  'Timetable, calendar and the reading timer',
  'School portal, School Hub, school news and the campus map',
  'SchoolVault AI and the Help Center',
  'Links & directories (study links)',
  'Live location, for getting somewhere safely',
] as const;

export const PAUSED_LIST = [
  'Campus Feed posts, comments and likes',
  'New posts',
  'Chat rooms and private chats',
  'Friends, friend requests and student profiles',
  'Notifications about likes, comments, messages and friend requests',
] as const;

/**
 * Notification kinds from campus social that wait while Study Mode is on. Account, security and
 * moderation ones (system, link_hidden, link_kept, link_removed, link_review) still come through,
 * and so do study reminders, reading alarms and school news alerts.
 */
export const SOCIAL_NOTIFICATION_KINDS = ['like', 'comment', 'reply', 'friend_request', 'friend_accept', 'message'] as const;

export function isSocialNotificationKind(kind: unknown): boolean {
  return typeof kind === 'string' && (SOCIAL_NOTIFICATION_KINDS as readonly string[]).includes(kind);
}

/** A phone notification's data that came from campus social (a push about a like, a message…). */
export function isSocialNotificationData(data: unknown): boolean {
  if (!data || typeof data !== 'object') return false;
  const d = data as Record<string, unknown>;
  return d.source === 'campus-social' || isSocialNotificationKind(d.type) || isSocialNotificationKind(d.kind);
}

/* ------------------------------------------------------------------------- words */

/** "4:05", "12:00", "1:02:03": a countdown. */
export function countdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const ss = String(s).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

function hoursAndMinutes(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  if (!h) return `${m} min`;
  return m ? `${h} h ${m} min` : `${h} h`;
}

/** Time spent: "1 h 5 min", "25 min", "less than a minute" (whole minutes, rounded down). */
export function minutesText(ms: number): string {
  const minutes = Math.floor(Math.max(0, ms) / 60_000);
  if (minutes < 1) return 'less than a minute';
  return hoursAndMinutes(minutes);
}

/**
 * Time still to go, rounded up: "25 min" for the whole first minute of a 25-minute session, then
 * "24 min", down to "1 min" for the last minute (never "less than a minute" while time is left).
 */
export function minutesLeftText(ms: number): string {
  const minutes = Math.ceil(Math.max(0, ms) / 60_000);
  if (minutes < 1) return 'less than a minute';
  return hoursAndMinutes(minutes);
}
