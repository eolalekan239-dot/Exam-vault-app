-- School Vault: Study Mode, kept with the student's account and checked by the server.
--
-- Run after 20261226130000_read_receipts_and_sponsored_ads.sql: the Supabase deploy workflow
-- runs it (GitHub → Actions → Supabase deploy), or paste this whole file into the SQL Editor and
-- press Run. It is safe to run again. It adds one table, four functions and one trigger on each
-- social table. It changes no existing row and deletes nothing.
--
-- What it does:
-- * `study_mode_states`: one row per account. The app saves Study Mode on the phone first (so it
--   works offline) and then here, so it also holds on the student's other phones and against an
--   older app that doesn't know Study Mode.
-- * `study_mode_set(...)` saves it, `study_mode_get()` reads it back with the server's clock.
--   A break is 5 or 10 minutes and never runs past the server's clock plus its length, whatever
--   time the phone sends. A change older than the one saved (an old phone coming back online)
--   doesn't undo it.
-- * While Study Mode is on and the student isn't on a break, the server refuses their new posts,
--   post edits, comments, likes, room messages, private messages, friend requests and accepting
--   one, with hint `study_mode`. Live location shared in a chat still goes through, as do reports,
--   blocks, deleting their own posts, profile edits, Links & directories (study links) and
--   everything academic. Reading isn't blocked here: the app keeps those screens closed.
-- * Nothing is deleted: messages, posts and notifications others send the student in Study Mode
--   are stored as usual and show when Study Mode ends or on a break.
-- * `study_mode_locked_for(user)` is for server code only (for example something that sends push
--   notifications later): students can't ask about each other.

do $$
begin
  if to_regclass('public.direct_messages') is null or to_regclass('public.shares') is null then
    raise exception 'Run the campus social, friends and sharing files (20261209120000 to 20261211120000) first, then this file.';
  end if;
end $$;

-- ---------------------------------------------------------------------------------------
-- The table
-- ---------------------------------------------------------------------------------------

create table if not exists public.study_mode_states (
  user_id uuid primary key references auth.users (id) on delete cascade,
  -- On from started_at until the student ends it, or until ends_at when they set a length.
  active boolean not null default false,
  started_at timestamptz,
  ends_at timestamptz,
  -- A social break: 5 or 10 minutes, until break_until.
  break_minutes smallint check (break_minutes is null or break_minutes in (5, 10)),
  break_until timestamptz,
  ended_at timestamptz,
  -- When the student made this change, by their phone's clock (never later than the server's).
  changed_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint study_mode_states_window check (ends_at is null or started_at is null or ends_at > started_at),
  constraint study_mode_states_break check ((break_minutes is null) = (break_until is null))
);

alter table public.study_mode_states enable row level security;

drop policy if exists "Students read their own Study Mode" on public.study_mode_states;
create policy "Students read their own Study Mode" on public.study_mode_states
  for select to authenticated using (user_id = (select auth.uid()));

-- Students read their own row; it's written only through study_mode_set.
revoke all on public.study_mode_states from anon, authenticated;
grant select on public.study_mode_states to authenticated;

-- ---------------------------------------------------------------------------------------
-- Functions
-- ---------------------------------------------------------------------------------------

-- True while a student's Study Mode is on and they aren't on a break (by the server's clock).
create or replace function public.study_mode_locked_for(uid uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select s.active
      and (s.ends_at is null or s.ends_at > now())
      and (s.break_until is null or s.break_until <= now())
    from public.study_mode_states s
    where s.user_id = uid
  ), false)
$$;

-- What the app reads back: the saved state, whether it locks now, and the server's clock.
create or replace function public.study_mode_json(s public.study_mode_states)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'active', coalesce(s.active, false),
    'started_at', s.started_at,
    'ends_at', s.ends_at,
    'break_minutes', s.break_minutes,
    'break_until', s.break_until,
    'ended_at', s.ended_at,
    'changed_at', s.changed_at,
    'updated_at', s.updated_at,
    'locked', coalesce(
      s.active and (s.ends_at is null or s.ends_at > now()) and (s.break_until is null or s.break_until <= now()),
      false
    ),
    'server_now', now()
  )
$$;

create or replace function public.study_mode_get()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  saved public.study_mode_states;
begin
  if me is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  select * into saved from public.study_mode_states s where s.user_id = me;
  -- With no row yet, saved is all nulls: Study Mode off.
  return public.study_mode_json(saved);
end $$;

-- Saves the student's Study Mode as their phone has it, and returns what the server kept.
--   p_active false: Study Mode ends (at p_changed_at).
--   p_active true: on since p_started_at, until p_ends_at (null: until they end it, 12 hours at
--   most), with a break of p_break_minutes (5 or 10, or null for none) from p_break_started_at.
-- Times from the phone are never later than the server's clock, so a break can't be made longer.
create or replace function public.study_mode_set(
  p_active boolean,
  p_started_at timestamptz default null,
  p_ends_at timestamptz default null,
  p_break_minutes integer default null,
  p_break_started_at timestamptz default null,
  p_changed_at timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  t timestamptz := now();
  changed timestamptz := least(coalesce(p_changed_at, t), t);
  saved public.study_mode_states;
  started timestamptz;
  ends timestamptz;
  break_start timestamptz;
begin
  if me is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  select * into saved from public.study_mode_states s where s.user_id = me for update;
  -- A change made before the one saved (an older phone coming back online) doesn't undo it.
  if found and saved.changed_at > changed then
    return public.study_mode_json(saved);
  end if;

  if not coalesce(p_active, false) then
    insert into public.study_mode_states as s (user_id, active, started_at, ends_at, break_minutes, break_until, ended_at, changed_at, updated_at)
    values (me, false, saved.started_at, null, null, null, changed, changed, t)
    on conflict (user_id) do update
      set active = false, ends_at = null, break_minutes = null, break_until = null,
          ended_at = excluded.ended_at, changed_at = excluded.changed_at, updated_at = excluded.updated_at
    returning * into saved;
    return public.study_mode_json(saved);
  end if;

  started := least(coalesce(p_started_at, changed), t);
  ends := p_ends_at;
  if ends is not null then
    if ends <= started then
      raise exception 'A Study Mode session has to end after it starts.' using errcode = '22023', hint = 'study_mode_invalid';
    end if;
    ends := least(ends, started + interval '12 hours');
  end if;
  if p_break_minutes is not null then
    if p_break_minutes not in (5, 10) then
      raise exception 'A break is 5 or 10 minutes.' using errcode = '22023', hint = 'study_mode_invalid';
    end if;
    -- Not before the session started, and not after now: at most the minutes asked for from now.
    break_start := least(greatest(coalesce(p_break_started_at, t), started), t);
  end if;

  insert into public.study_mode_states as s (user_id, active, started_at, ends_at, break_minutes, break_until, ended_at, changed_at, updated_at)
  values (
    me, true, started, ends, p_break_minutes::smallint,
    case when p_break_minutes is null then null else break_start + make_interval(mins => p_break_minutes) end,
    null, changed, t
  )
  on conflict (user_id) do update
    set active = true, started_at = excluded.started_at, ends_at = excluded.ends_at,
        break_minutes = excluded.break_minutes, break_until = excluded.break_until, ended_at = null,
        changed_at = excluded.changed_at, updated_at = excluded.updated_at
  returning * into saved;
  return public.study_mode_json(saved);
end $$;

-- Refuses a social write from a student whose Study Mode is on (not on a break). Live location
-- shared in a chat goes through: it's for getting somewhere safely.
create or replace function public.study_mode_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  share uuid;
begin
  if me is null or not public.study_mode_locked_for(me) then
    return new;
  end if;
  if tg_table_name in ('chat_messages', 'direct_messages') then
    share := nullif(to_jsonb(new) ->> 'share_id', '')::uuid;
    if share is not null and exists (
      select 1 from public.shares sh where sh.id = share and sh.type = 'live_location' and sh.owner_id = me
    ) then
      return new;
    end if;
  end if;
  raise exception 'Study Mode is on, so campus posts, comments, likes, chats and friend requests are paused until it ends or you take a break.'
    using errcode = 'P0001', hint = 'study_mode';
end $$;

-- ---------------------------------------------------------------------------------------
-- Triggers. Named a_… so they run before the other checks on each table, and a student in Study
-- Mode hears about Study Mode rather than another rule.
-- ---------------------------------------------------------------------------------------

drop trigger if exists a_study_mode_guard on public.posts;
create trigger a_study_mode_guard before insert or update of topic, tags, body, link_url, link_title on public.posts
  for each row execute function public.study_mode_guard();

drop trigger if exists a_study_mode_guard on public.post_comments;
create trigger a_study_mode_guard before insert or update of body on public.post_comments
  for each row execute function public.study_mode_guard();

drop trigger if exists a_study_mode_guard on public.post_likes;
create trigger a_study_mode_guard before insert on public.post_likes
  for each row execute function public.study_mode_guard();

drop trigger if exists a_study_mode_guard on public.chat_messages;
create trigger a_study_mode_guard before insert on public.chat_messages
  for each row execute function public.study_mode_guard();

drop trigger if exists a_study_mode_guard on public.direct_messages;
create trigger a_study_mode_guard before insert on public.direct_messages
  for each row execute function public.study_mode_guard();

drop trigger if exists a_study_mode_guard on public.friendships;
create trigger a_study_mode_guard before insert on public.friendships
  for each row execute function public.study_mode_guard();

-- Accepting a request (request_friend or respond_friend); turning one down still works.
drop trigger if exists a_study_mode_accept_guard on public.friendships;
create trigger a_study_mode_accept_guard before update of status on public.friendships
  for each row when (new.status = 'accepted' and old.status is distinct from 'accepted')
  execute function public.study_mode_guard();

-- ---------------------------------------------------------------------------------------
-- Who may call what
-- ---------------------------------------------------------------------------------------

revoke execute on function public.study_mode_locked_for(uuid) from public, anon, authenticated;
grant execute on function public.study_mode_locked_for(uuid) to service_role;
revoke execute on function public.study_mode_json(public.study_mode_states) from public, anon, authenticated;
revoke execute on function public.study_mode_guard() from public, anon, authenticated;
revoke execute on function public.study_mode_get() from public, anon;
grant execute on function public.study_mode_get() to authenticated;
revoke execute on function public.study_mode_set(boolean, timestamptz, timestamptz, integer, timestamptz, timestamptz) from public, anon;
grant execute on function public.study_mode_set(boolean, timestamptz, timestamptz, integer, timestamptz, timestamptz) to authenticated;

notify pgrst, 'reload schema';
