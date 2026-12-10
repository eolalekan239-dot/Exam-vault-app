-- SchoolVault campus social: profiles, the inter-school feed, likes, comments and replies,
-- reports and blocks, room chat, the link directory, notifications and file storage.
--
-- Run it once in the Supabase dashboard: SQL Editor -> New query -> paste this whole file -> Run.
-- It is safe to run again: every statement checks before it creates or changes anything.
--
-- Security model
-- - Row level security is on for every table. Signed-out visitors (the anon role) can read
--   nothing; signed-in students read what is not hidden and not from someone either side blocked.
-- - Clients write only their own rows, and only the columns granted below. Counters,
--   "hidden" flags, school ids and notifications are set by triggers, never by the app.
-- - The app uses the public anon (publishable) key only. Never ship the service_role key.
-- - Feed photos live on Cloudinary (images only); small files and avatars live in the
--   "campus-files" Storage bucket (10 MB each). Videos are shared as links, never uploaded.

-- ---------------------------------------------------------------------------------------
-- Making way: tables from an older, different setup
-- ---------------------------------------------------------------------------------------
-- A project can already have a table with one of this script's names, made by another setup
-- (for example a profiles table with full_name but no username). "create table if not exists"
-- would keep that table, and the rest of the script would then fail. So a table or view that
-- lacks a column this script needs is renamed, never deleted: public.profiles becomes
-- public.profiles_old_<date>_<time>, with its rows, indexes and policies. Delete those copies in
-- the Table Editor once you no longer need them.
-- A trigger on auth.users that copies every new sign-up into public.profiles is removed too:
-- the app makes each profile itself (a username comes first), so that trigger would make
-- every sign-up fail. Tables made by this script are left alone, so running it again is safe.
do $$
declare
  expected constant jsonb := '{
    "profiles": ["id", "username", "display_name", "bio", "role", "school_id", "school_name", "faculty", "department", "level", "avatar_url", "created_at", "updated_at"],
    "posts": ["id", "author_id", "school_id", "topic", "tags", "body", "link_url", "link_title", "media_url", "media_type", "media_width", "media_height", "file_url", "file_name", "file_size", "file_mime", "like_count", "comment_count", "report_count", "hidden", "created_at", "updated_at"],
    "post_likes": ["post_id", "user_id", "created_at"],
    "post_comments": ["id", "post_id", "author_id", "parent_id", "body", "report_count", "hidden", "created_at"],
    "reports": ["id", "reporter_id", "target_type", "target_id", "reason", "details", "created_at"],
    "blocks": ["blocker_id", "blocked_id", "created_at"],
    "chat_rooms": ["id", "name", "description", "sort", "created_at"],
    "chat_messages": ["id", "room_id", "author_id", "body", "link_url", "report_count", "hidden", "created_at"],
    "link_directory": ["id", "submitted_by", "school_id", "category", "title", "url", "description", "course_code", "tags", "report_count", "hidden", "created_at"],
    "notifications": ["id", "user_id", "actor_id", "type", "post_id", "comment_id", "body", "read_at", "created_at"],
    "push_tokens": ["token", "user_id", "platform", "created_at", "updated_at"],
    "feed_posts": ["id", "author_id", "school_id", "topic", "tags", "body", "media_url", "media_type", "like_count", "comment_count", "created_at", "author_username", "author_name", "author_avatar_url", "liked_by_me"]
  }';
  stamp constant text := to_char(clock_timestamp(), 'YYYYMMDD_HH24MI');
  item record;
  rel record;
  idx record;
  trg record;
  target text;
  n integer;
begin
  for item in select key as name, array(select jsonb_array_elements_text(value)) as columns from jsonb_each(expected) loop
    select c.oid, c.relkind into rel
    from pg_class c join pg_namespace s on s.oid = c.relnamespace
    where s.nspname = 'public' and c.relname = item.name;
    continue when not found;
    continue when not exists (
      select 1 from unnest(item.columns) as needed (col)
      where not exists (
        select 1 from pg_attribute a
        where a.attrelid = rel.oid and a.attname = needed.col and a.attnum > 0 and not a.attisdropped
      )
    );
    if rel.relkind in ('r', 'p') then
      -- The old indexes are renamed first, so this script can use their names.
      for idx in select ic.relname from pg_index i join pg_class ic on ic.oid = i.indexrelid where i.indrelid = rel.oid loop
        target := left(idx.relname, 40) || '_old_' || stamp;
        n := 1;
        while to_regclass(format('public.%I', target)) is not null loop
          n := n + 1;
          target := left(idx.relname, 38) || '_old' || n || '_' || stamp;
        end loop;
        execute format('alter index public.%I rename to %I', idx.relname, target);
      end loop;
    end if;
    target := item.name || '_old_' || stamp;
    n := 1;
    while to_regclass(format('public.%I', target)) is not null loop
      n := n + 1;
      target := item.name || '_old' || n || '_' || stamp;
    end loop;
    if rel.relkind = 'v' then
      execute format('alter view public.%I rename to %I', item.name, target);
    elsif rel.relkind = 'm' then
      execute format('alter materialized view public.%I rename to %I', item.name, target);
    else
      execute format('alter table public.%I rename to %I', item.name, target);
    end if;
    raise notice 'public.% came from an older setup, so it was renamed to public.% (nothing was deleted).', item.name, target;
  end loop;

  if to_regclass('auth.users') is not null then
    for trg in
      select t.tgname
      from pg_trigger t join pg_proc p on p.oid = t.tgfoid
      where t.tgrelid = 'auth.users'::regclass
        and not t.tgisinternal
        and p.prosrc ~* 'insert\s+into\s+("?public"?\s*\.\s*)?"?profiles\M'
    loop
      begin
        execute format('drop trigger %I on auth.users', trg.tgname);
        raise notice 'Removed the trigger % on auth.users. It copied new sign-ups into public.profiles; the app makes profiles itself.', trg.tgname;
      exception when insufficient_privilege then
        raise exception 'The trigger % on auth.users copies new sign-ups into public.profiles and would make every sign-up fail. Delete it (Database -> Triggers, schema auth), then run this script again.', trg.tgname;
      end;
    end loop;
  end if;
end $$;

-- ---------------------------------------------------------------------------------------
-- Extensions
-- ---------------------------------------------------------------------------------------
create schema if not exists extensions;
do $$
begin
  begin
    create extension if not exists pg_trgm with schema extensions;
  exception when others then
    raise notice 'pg_trgm is not available; keyword search still works, without its index.';
  end;
end $$;

-- ---------------------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------------------

-- Usernames: 3-20 characters, lowercase letters, digits and underscores, starting with a letter.
create or replace function public.username_format_ok(name text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select name ~ '^[a-z][a-z0-9_]{2,19}$'
$$;

-- Names nobody may take, so no one can pose as the app or its staff.
create or replace function public.username_reserved(name text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select name = any (array[
    'admin', 'administrator', 'schoolvault', 'school_vault', 'examvault', 'exam_vault', 'support', 'help',
    'moderator', 'mod',
    'official', 'staff', 'team', 'root', 'system', 'security', 'jamb', 'waec', 'neco', 'nysc',
    'null', 'undefined', 'anonymous', 'everyone', 'here'
  ])
$$;

-- Tags: up to 6, each 1-30 lowercase letters, digits, dashes or underscores (e.g. mth101, jamb-2027).
create or replace function public.tags_ok(tags text[])
returns boolean
language sql
immutable
set search_path = ''
as $$
  select coalesce(array_length(tags, 1), 0) <= 6
     and coalesce((select bool_and(t ~ '^[a-z0-9][a-z0-9_-]{0,29}$') from unnest(tags) as t), true)
$$;

-- Web links: http(s) only, no spaces, at most 2,000 characters.
create or replace function public.link_ok(url text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select url is null or (url ~* '^https?://[^\s/$.?#][^\s]*$' and char_length(url) <= 2000)
$$;

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end $$;

-- ---------------------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------------------

-- One profile per account. The app keeps a local copy, so it still shows offline.
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text not null unique
    check (public.username_format_ok(username) and not public.username_reserved(username)),
  display_name text not null check (char_length(btrim(display_name)) between 1 and 60),
  bio text not null default '' check (char_length(bio) <= 300),
  role text not null default 'student' check (role in ('student', 'lecturer')),
  -- The school's id in SchoolVault's own directory, and its name as shown.
  school_id text check (school_id ~ '^[a-z0-9][a-z0-9-]{1,99}$'),
  school_name text check (char_length(school_name) <= 160),
  faculty text check (char_length(faculty) <= 120),
  department text check (char_length(department) <= 120),
  level text check (char_length(level) <= 20),
  avatar_url text check (avatar_url is null or avatar_url ~ '^https://'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.posts (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  -- Set from the author's profile when the post is made: the "My School" filter uses it.
  school_id text,
  topic text not null default 'general'
    check (topic in ('general', 'question', 'study', 'exam', 'resources', 'events', 'opportunities', 'campus_life', 'lost_found')),
  tags text[] not null default '{}' check (public.tags_ok(tags)),
  body text not null check (char_length(btrim(body)) between 1 and 2000),
  -- A link card: videos and heavy resources are shared this way, never uploaded.
  link_url text check (public.link_ok(link_url)),
  link_title text check (char_length(link_title) <= 200),
  -- One feed photo on Cloudinary. Only image delivery URLs are accepted, so no video.
  media_url text check (media_url is null or media_url ~ '^https://res\.cloudinary\.com/[A-Za-z0-9_-]+/image/upload/'),
  media_type text check (media_type is null or media_type = 'image'),
  media_width integer check (media_width is null or media_width between 1 and 20000),
  media_height integer check (media_height is null or media_height between 1 and 20000),
  -- One small file in the campus-files Storage bucket (10 MB at most).
  file_url text check (file_url is null or file_url ~ '^https://[^\s]+/storage/v1/object/public/campus-files/[^\s]+$'),
  file_name text check (char_length(file_name) <= 200),
  file_size integer check (file_size is null or file_size between 1 and 10485760),
  file_mime text check (char_length(file_mime) <= 120),
  like_count integer not null default 0,
  comment_count integer not null default 0,
  report_count integer not null default 0,
  hidden boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint posts_media_pair check ((media_url is null) = (media_type is null)),
  constraint posts_file_pair check ((file_url is null) = (file_name is null))
);

create index if not exists posts_created_idx on public.posts (created_at desc);
create index if not exists posts_school_created_idx on public.posts (school_id, created_at desc);
create index if not exists posts_topic_created_idx on public.posts (topic, created_at desc);
create index if not exists posts_author_idx on public.posts (author_id, created_at desc);
create index if not exists posts_tags_idx on public.posts using gin (tags);

create table if not exists public.post_likes (
  post_id uuid not null references public.posts (id) on delete cascade,
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);
create index if not exists post_likes_user_idx on public.post_likes (user_id);

create table if not exists public.post_comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts (id) on delete cascade,
  author_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  -- A reply points at the comment it answers (one level deep, like most feeds).
  parent_id uuid references public.post_comments (id) on delete cascade,
  body text not null check (char_length(btrim(body)) between 1 and 1000),
  report_count integer not null default 0,
  hidden boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists post_comments_post_idx on public.post_comments (post_id, created_at);
create index if not exists post_comments_parent_idx on public.post_comments (parent_id);
create index if not exists post_comments_author_idx on public.post_comments (author_id);

create table if not exists public.reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  target_type text not null check (target_type in ('post', 'comment', 'message', 'link', 'profile')),
  target_id uuid not null,
  reason text not null check (reason in ('spam', 'harassment', 'hate', 'sexual', 'violence', 'scam', 'misinformation', 'other')),
  details text check (char_length(details) <= 500),
  created_at timestamptz not null default now(),
  unique (reporter_id, target_type, target_id)
);
create index if not exists reports_target_idx on public.reports (target_type, target_id);

create table if not exists public.blocks (
  blocker_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  blocked_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);
create index if not exists blocks_blocked_idx on public.blocks (blocked_id);

-- Topic rooms open to every school. Each school also has its own room, "school-<school id>",
-- which needs no row here and is open only to that school's students.
create table if not exists public.chat_rooms (
  id text primary key check (id ~ '^[a-z0-9][a-z0-9-]{1,40}$' and id !~ '^school-'),
  name text not null check (char_length(name) between 2 and 60),
  description text not null default '' check (char_length(description) <= 200),
  sort integer not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  room_id text not null check (room_id ~ '^[a-z0-9][a-z0-9-]{1,120}$'),
  author_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  body text not null check (char_length(btrim(body)) between 1 and 1000),
  link_url text check (public.link_ok(link_url)),
  report_count integer not null default 0,
  hidden boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists chat_messages_room_idx on public.chat_messages (room_id, created_at desc);
create index if not exists chat_messages_author_idx on public.chat_messages (author_id, created_at desc);

-- Links and directories: videos, past questions, notes, portals and tools, as checked web links.
create table if not exists public.link_directory (
  id uuid primary key default gen_random_uuid(),
  submitted_by uuid default auth.uid() references public.profiles (id) on delete set null,
  -- Null means it is useful to every school.
  school_id text check (school_id ~ '^[a-z0-9][a-z0-9-]{1,99}$'),
  category text not null
    check (category in ('video', 'past_questions', 'notes', 'course_material', 'portal', 'scholarship', 'tutorial', 'tool', 'news', 'other')),
  title text not null check (char_length(btrim(title)) between 3 and 140),
  url text not null check (url is not null and public.link_ok(url)),
  description text not null default '' check (char_length(description) <= 500),
  course_code text check (char_length(course_code) <= 20),
  tags text[] not null default '{}' check (public.tags_ok(tags)),
  report_count integer not null default 0,
  hidden boolean not null default false,
  created_at timestamptz not null default now()
);
create unique index if not exists link_directory_url_school_key on public.link_directory (lower(url), coalesce(school_id, ''));
create index if not exists link_directory_category_idx on public.link_directory (category, created_at desc);
create index if not exists link_directory_school_idx on public.link_directory (school_id, created_at desc);

-- In-app notifications. Only the triggers below write them.
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  actor_id uuid references public.profiles (id) on delete cascade,
  type text not null check (type in ('like', 'comment', 'reply', 'system')),
  post_id uuid references public.posts (id) on delete cascade,
  comment_id uuid references public.post_comments (id) on delete cascade,
  body text not null default '' check (char_length(body) <= 200),
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists notifications_user_idx on public.notifications (user_id, created_at desc);
create index if not exists notifications_unread_idx on public.notifications (user_id) where read_at is null;
-- One "liked your post" per person per post, however often they unlike and like again.
create unique index if not exists notifications_one_like_key on public.notifications (user_id, actor_id, post_id) where type = 'like';

-- Optional: Expo push tokens, for remote push in a later development or store build.
-- Nothing sends pushes yet; see docs/social-setup.md ("Remote push, later").
create table if not exists public.push_tokens (
  token text primary key check (char_length(token) <= 200),
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  platform text check (platform in ('ios', 'android')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists push_tokens_user_idx on public.push_tokens (user_id);

-- Keyword search indexes (pg_trgm), created where the extension is available.
do $$
declare
  ext_schema text;
begin
  select n.nspname into ext_schema
  from pg_extension e join pg_namespace n on n.oid = e.extnamespace
  where e.extname = 'pg_trgm';
  if ext_schema is not null then
    execute format('create index if not exists posts_body_trgm_idx on public.posts using gin (body %I.gin_trgm_ops)', ext_schema);
    execute format('create index if not exists link_directory_title_trgm_idx on public.link_directory using gin (title %I.gin_trgm_ops)', ext_schema);
  end if;
end $$;

-- ---------------------------------------------------------------------------------------
-- Functions the policies and triggers use
-- ---------------------------------------------------------------------------------------

-- True when the signed-in student and `other` have blocked each other in either direction.
create or replace function public.is_blocked(other uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select other is not null and exists (
    select 1 from public.blocks b
    where (b.blocker_id = (select auth.uid()) and b.blocked_id = other)
       or (b.blocker_id = other and b.blocked_id = (select auth.uid()))
  )
$$;

-- Topic rooms are open to everyone signed in; "school-<id>" rooms only to that school.
create or replace function public.can_use_room(room text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when room like 'school-%' then exists (
      select 1 from public.profiles p
      where p.id = (select auth.uid()) and p.school_id is not null and room = 'school-' || p.school_id
    )
    else exists (select 1 from public.chat_rooms r where r.id = room)
  end
$$;

-- Live "username taken" feedback: 'ok', 'taken', 'reserved' or 'invalid'. The signed-in
-- student's own current username counts as 'ok'.
create or replace function public.username_available(name text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when name is null or not public.username_format_ok(name) then 'invalid'
    when public.username_reserved(name) then 'reserved'
    when exists (select 1 from public.profiles p where p.username = name and p.id <> coalesce((select auth.uid()), '00000000-0000-0000-0000-000000000000'::uuid)) then 'taken'
    else 'ok'
  end
$$;

-- Deletes the signed-in student's account and, through the foreign keys, everything they
-- posted. The app first removes their files from Storage, which SQL is not allowed to do.
create or replace function public.delete_my_account()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  delete from auth.users where id = auth.uid();
end $$;

-- Stops floods: at most `max_rows` rows by the same author in `window` in one table.
create or replace function public.check_rate(tbl text, author_column text, author uuid, max_rows integer, win interval)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  recent integer;
begin
  if author is null then
    return;
  end if;
  execute format('select count(*) from public.%I where %I = $1 and created_at > now() - $2', tbl, author_column)
    into recent using author, win;
  if recent >= max_rows then
    raise exception 'You are going a little fast. Wait a moment and try again.' using errcode = 'P0001', hint = 'rate_limited';
  end if;
end $$;

-- A notification for `recipient`, unless it is their own action or either side blocked the other.
create or replace function public.notify(recipient uuid, actor uuid, kind text, post uuid, comment uuid, preview text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if recipient is null or actor is null or recipient = actor then
    return;
  end if;
  if exists (
    select 1 from public.blocks b
    where (b.blocker_id = recipient and b.blocked_id = actor) or (b.blocker_id = actor and b.blocked_id = recipient)
  ) then
    return;
  end if;
  insert into public.notifications (user_id, actor_id, type, post_id, comment_id, body)
  values (recipient, actor, kind, post, comment, left(coalesce(preview, ''), 200))
  on conflict do nothing;
end $$;

-- ---------------------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------------------

drop trigger if exists profiles_updated_at on public.profiles;
create trigger profiles_updated_at before update on public.profiles
  for each row execute function public.set_updated_at();

drop trigger if exists posts_updated_at on public.posts;
create trigger posts_updated_at before update on public.posts
  for each row execute function public.set_updated_at();

drop trigger if exists push_tokens_updated_at on public.push_tokens;
create trigger push_tokens_updated_at before update on public.push_tokens
  for each row execute function public.set_updated_at();

-- A new post: the author is whoever is signed in, and the post belongs to their school.
create or replace function public.posts_before_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.author_id := coalesce(auth.uid(), new.author_id);
  new.school_id := (select p.school_id from public.profiles p where p.id = new.author_id);
  new.like_count := 0;
  new.comment_count := 0;
  new.report_count := 0;
  new.hidden := false;
  perform public.check_rate('posts', 'author_id', new.author_id, 8, interval '10 minutes');
  return new;
end $$;

drop trigger if exists posts_before_insert on public.posts;
create trigger posts_before_insert before insert on public.posts
  for each row execute function public.posts_before_insert();

-- Likes keep the post's count and tell its author (once per person per post).
create or replace function public.post_likes_after_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  post_author uuid;
  preview text;
begin
  if tg_op = 'INSERT' then
    update public.posts set like_count = like_count + 1 where id = new.post_id
      returning author_id, body into post_author, preview;
    perform public.notify(post_author, new.user_id, 'like', new.post_id, null, preview);
    return new;
  end if;
  update public.posts set like_count = greatest(like_count - 1, 0) where id = old.post_id;
  return old;
end $$;

drop trigger if exists post_likes_after_change on public.post_likes;
create trigger post_likes_after_change after insert or delete on public.post_likes
  for each row execute function public.post_likes_after_change();

-- A comment is by whoever is signed in; a reply must answer a comment on the same post.
create or replace function public.post_comments_before_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.author_id := coalesce(auth.uid(), new.author_id);
  new.report_count := 0;
  new.hidden := false;
  if new.parent_id is not null and not exists (
    select 1 from public.post_comments c where c.id = new.parent_id and c.post_id = new.post_id
  ) then
    raise exception 'That reply belongs to another post.' using errcode = '23514';
  end if;
  if exists (select 1 from public.posts p where p.id = new.post_id and public.is_blocked(p.author_id)) then
    raise exception 'You can''t comment on this post.' using errcode = '42501';
  end if;
  perform public.check_rate('post_comments', 'author_id', new.author_id, 20, interval '10 minutes');
  return new;
end $$;

drop trigger if exists post_comments_before_insert on public.post_comments;
create trigger post_comments_before_insert before insert on public.post_comments
  for each row execute function public.post_comments_before_insert();

-- Comments keep the post's count and tell the post's author, or the comment's author for a reply.
create or replace function public.post_comments_after_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  post_author uuid;
  parent_author uuid;
begin
  if tg_op = 'INSERT' then
    update public.posts set comment_count = comment_count + 1 where id = new.post_id
      returning author_id into post_author;
    if new.parent_id is not null then
      select c.author_id into parent_author from public.post_comments c where c.id = new.parent_id;
      perform public.notify(parent_author, new.author_id, 'reply', new.post_id, new.id, new.body);
    end if;
    if post_author is distinct from parent_author then
      perform public.notify(post_author, new.author_id, 'comment', new.post_id, new.id, new.body);
    end if;
    return new;
  end if;
  update public.posts set comment_count = greatest(comment_count - 1, 0) where id = old.post_id;
  return old;
end $$;

drop trigger if exists post_comments_after_change on public.post_comments;
create trigger post_comments_after_change after insert or delete on public.post_comments
  for each row execute function public.post_comments_after_change();

create or replace function public.chat_messages_before_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.author_id := coalesce(auth.uid(), new.author_id);
  new.report_count := 0;
  new.hidden := false;
  perform public.check_rate('chat_messages', 'author_id', new.author_id, 15, interval '1 minute');
  return new;
end $$;

drop trigger if exists chat_messages_before_insert on public.chat_messages;
create trigger chat_messages_before_insert before insert on public.chat_messages
  for each row execute function public.chat_messages_before_insert();

create or replace function public.link_directory_before_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.submitted_by := coalesce(auth.uid(), new.submitted_by);
  new.report_count := 0;
  new.hidden := false;
  perform public.check_rate('link_directory', 'submitted_by', new.submitted_by, 10, interval '10 minutes');
  return new;
end $$;

drop trigger if exists link_directory_before_insert on public.link_directory;
create trigger link_directory_before_insert before insert on public.link_directory
  for each row execute function public.link_directory_before_insert();

-- Reports: a post, comment, message or link reported by 3 different students is hidden until
-- someone reviews it in the dashboard (Table Editor -> the table -> set hidden to false).
create or replace function public.reports_after_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  threshold constant integer := 3;
begin
  if new.target_type = 'post' then
    update public.posts set report_count = report_count + 1, hidden = hidden or report_count + 1 >= threshold where id = new.target_id;
  elsif new.target_type = 'comment' then
    update public.post_comments set report_count = report_count + 1, hidden = hidden or report_count + 1 >= threshold where id = new.target_id;
  elsif new.target_type = 'message' then
    update public.chat_messages set report_count = report_count + 1, hidden = hidden or report_count + 1 >= threshold where id = new.target_id;
  elsif new.target_type = 'link' then
    update public.link_directory set report_count = report_count + 1, hidden = hidden or report_count + 1 >= threshold where id = new.target_id;
  end if;
  return new;
end $$;

create or replace function public.reports_before_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.reporter_id := coalesce(auth.uid(), new.reporter_id);
  perform public.check_rate('reports', 'reporter_id', new.reporter_id, 20, interval '1 hour');
  return new;
end $$;

drop trigger if exists reports_before_insert on public.reports;
create trigger reports_before_insert before insert on public.reports
  for each row execute function public.reports_before_insert();

drop trigger if exists reports_after_insert on public.reports;
create trigger reports_after_insert after insert on public.reports
  for each row execute function public.reports_after_insert();

-- ---------------------------------------------------------------------------------------
-- The feed view: posts with their author's public profile and whether you liked them.
-- security_invoker makes it obey the posts and profiles policies of whoever reads it.
-- ---------------------------------------------------------------------------------------
create or replace view public.feed_posts with (security_invoker = on) as
select
  p.id, p.author_id, p.school_id, p.topic, p.tags, p.body, p.link_url, p.link_title,
  p.media_url, p.media_type, p.media_width, p.media_height,
  p.file_url, p.file_name, p.file_size, p.file_mime,
  p.like_count, p.comment_count, p.hidden, p.created_at, p.updated_at,
  a.username as author_username,
  a.display_name as author_name,
  a.avatar_url as author_avatar_url,
  a.school_name as author_school_name,
  a.department as author_department,
  a.level as author_level,
  a.role as author_role,
  exists (select 1 from public.post_likes l where l.post_id = p.id and l.user_id = (select auth.uid())) as liked_by_me
from public.posts p
join public.profiles a on a.id = p.author_id;

-- ---------------------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.posts enable row level security;
alter table public.post_likes enable row level security;
alter table public.post_comments enable row level security;
alter table public.reports enable row level security;
alter table public.blocks enable row level security;
alter table public.chat_rooms enable row level security;
alter table public.chat_messages enable row level security;
alter table public.link_directory enable row level security;
alter table public.notifications enable row level security;
alter table public.push_tokens enable row level security;

-- profiles
drop policy if exists "Signed-in students can see profiles" on public.profiles;
create policy "Signed-in students can see profiles" on public.profiles
  for select to authenticated using (true);
drop policy if exists "Students create their own profile" on public.profiles;
create policy "Students create their own profile" on public.profiles
  for insert to authenticated with check (id = (select auth.uid()));
drop policy if exists "Students edit their own profile" on public.profiles;
create policy "Students edit their own profile" on public.profiles
  for update to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- posts
drop policy if exists "Posts are visible unless hidden or blocked" on public.posts;
create policy "Posts are visible unless hidden or blocked" on public.posts
  for select to authenticated
  using ((not hidden or author_id = (select auth.uid())) and not public.is_blocked(author_id));
drop policy if exists "Students post as themselves" on public.posts;
create policy "Students post as themselves" on public.posts
  for insert to authenticated with check (author_id = (select auth.uid()));
drop policy if exists "Authors edit their posts" on public.posts;
create policy "Authors edit their posts" on public.posts
  for update to authenticated using (author_id = (select auth.uid())) with check (author_id = (select auth.uid()));
drop policy if exists "Authors delete their posts" on public.posts;
create policy "Authors delete their posts" on public.posts
  for delete to authenticated using (author_id = (select auth.uid()));

-- post_likes: each student sees and changes only their own likes; posts carry the counts.
drop policy if exists "Students see their own likes" on public.post_likes;
create policy "Students see their own likes" on public.post_likes
  for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "Students like as themselves" on public.post_likes;
create policy "Students like as themselves" on public.post_likes
  for insert to authenticated
  with check (user_id = (select auth.uid()) and exists (select 1 from public.posts p where p.id = post_id));
drop policy if exists "Students unlike their own likes" on public.post_likes;
create policy "Students unlike their own likes" on public.post_likes
  for delete to authenticated using (user_id = (select auth.uid()));

-- post_comments: visible with their post; the post's author may remove comments under it.
drop policy if exists "Comments are visible unless hidden or blocked" on public.post_comments;
create policy "Comments are visible unless hidden or blocked" on public.post_comments
  for select to authenticated
  using (
    (not hidden or author_id = (select auth.uid()))
    and not public.is_blocked(author_id)
    and exists (select 1 from public.posts p where p.id = post_id)
  );
drop policy if exists "Students comment as themselves" on public.post_comments;
create policy "Students comment as themselves" on public.post_comments
  for insert to authenticated
  with check (author_id = (select auth.uid()) and exists (select 1 from public.posts p where p.id = post_id));
drop policy if exists "Authors edit their comments" on public.post_comments;
create policy "Authors edit their comments" on public.post_comments
  for update to authenticated using (author_id = (select auth.uid())) with check (author_id = (select auth.uid()));
drop policy if exists "Authors or the post's author delete comments" on public.post_comments;
create policy "Authors or the post's author delete comments" on public.post_comments
  for delete to authenticated
  using (
    author_id = (select auth.uid())
    or exists (select 1 from public.posts p where p.id = post_id and p.author_id = (select auth.uid()))
  );

-- reports: write-only for students; reviewers read them in the dashboard.
drop policy if exists "Students report as themselves" on public.reports;
create policy "Students report as themselves" on public.reports
  for insert to authenticated with check (reporter_id = (select auth.uid()));
drop policy if exists "Students see their own reports" on public.reports;
create policy "Students see their own reports" on public.reports
  for select to authenticated using (reporter_id = (select auth.uid()));

-- blocks
drop policy if exists "Students see who they blocked" on public.blocks;
create policy "Students see who they blocked" on public.blocks
  for select to authenticated using (blocker_id = (select auth.uid()));
drop policy if exists "Students block as themselves" on public.blocks;
create policy "Students block as themselves" on public.blocks
  for insert to authenticated with check (blocker_id = (select auth.uid()));
drop policy if exists "Students unblock" on public.blocks;
create policy "Students unblock" on public.blocks
  for delete to authenticated using (blocker_id = (select auth.uid()));

-- chat_rooms: read-only for students.
drop policy if exists "Signed-in students can see rooms" on public.chat_rooms;
create policy "Signed-in students can see rooms" on public.chat_rooms
  for select to authenticated using (true);

-- chat_messages
drop policy if exists "Messages are visible to the room" on public.chat_messages;
create policy "Messages are visible to the room" on public.chat_messages
  for select to authenticated
  using (
    (not hidden or author_id = (select auth.uid()))
    and not public.is_blocked(author_id)
    and public.can_use_room(room_id)
  );
drop policy if exists "Students write in rooms they can use" on public.chat_messages;
create policy "Students write in rooms they can use" on public.chat_messages
  for insert to authenticated
  with check (author_id = (select auth.uid()) and public.can_use_room(room_id));
drop policy if exists "Authors delete their messages" on public.chat_messages;
create policy "Authors delete their messages" on public.chat_messages
  for delete to authenticated using (author_id = (select auth.uid()));

-- link_directory
drop policy if exists "Links are visible unless hidden or blocked" on public.link_directory;
create policy "Links are visible unless hidden or blocked" on public.link_directory
  for select to authenticated
  using ((not hidden or submitted_by = (select auth.uid())) and not public.is_blocked(submitted_by));
drop policy if exists "Students add links as themselves" on public.link_directory;
create policy "Students add links as themselves" on public.link_directory
  for insert to authenticated with check (submitted_by = (select auth.uid()));
drop policy if exists "Submitters edit their links" on public.link_directory;
create policy "Submitters edit their links" on public.link_directory
  for update to authenticated using (submitted_by = (select auth.uid())) with check (submitted_by = (select auth.uid()));
drop policy if exists "Submitters delete their links" on public.link_directory;
create policy "Submitters delete their links" on public.link_directory
  for delete to authenticated using (submitted_by = (select auth.uid()));

-- notifications: each student reads, marks read and clears their own.
drop policy if exists "Students see their notifications" on public.notifications;
create policy "Students see their notifications" on public.notifications
  for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "Students mark their notifications read" on public.notifications;
create policy "Students mark their notifications read" on public.notifications
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop policy if exists "Students clear their notifications" on public.notifications;
create policy "Students clear their notifications" on public.notifications
  for delete to authenticated using (user_id = (select auth.uid()));

-- push_tokens
drop policy if exists "Students manage their push tokens" on public.push_tokens;
create policy "Students manage their push tokens" on public.push_tokens
  for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------------------
-- Privileges: signed-out visitors get nothing; students get only the columns they may set.
-- ---------------------------------------------------------------------------------------
revoke all on public.profiles, public.posts, public.post_likes, public.post_comments, public.reports,
  public.blocks, public.chat_rooms, public.chat_messages, public.link_directory, public.notifications,
  public.push_tokens, public.feed_posts
  from anon, authenticated;

grant select on public.profiles to authenticated;
grant insert (id, username, display_name, bio, role, school_id, school_name, faculty, department, level, avatar_url)
  on public.profiles to authenticated;
grant update (username, display_name, bio, role, school_id, school_name, faculty, department, level, avatar_url)
  on public.profiles to authenticated;

grant select, delete on public.posts to authenticated;
grant insert (id, author_id, topic, tags, body, link_url, link_title, media_url, media_type, media_width, media_height,
  file_url, file_name, file_size, file_mime) on public.posts to authenticated;
grant update (topic, tags, body, link_url, link_title) on public.posts to authenticated;

grant select, delete on public.post_likes to authenticated;
grant insert (post_id, user_id) on public.post_likes to authenticated;

grant select, delete on public.post_comments to authenticated;
grant insert (id, post_id, author_id, parent_id, body) on public.post_comments to authenticated;
grant update (body) on public.post_comments to authenticated;

grant select on public.reports to authenticated;
grant insert (reporter_id, target_type, target_id, reason, details) on public.reports to authenticated;

grant select, delete on public.blocks to authenticated;
grant insert (blocker_id, blocked_id) on public.blocks to authenticated;

grant select on public.chat_rooms to authenticated;

grant select, delete on public.chat_messages to authenticated;
grant insert (id, room_id, author_id, body, link_url) on public.chat_messages to authenticated;

grant select, delete on public.link_directory to authenticated;
grant insert (id, submitted_by, school_id, category, title, url, description, course_code, tags)
  on public.link_directory to authenticated;
grant update (category, title, url, description, course_code, tags) on public.link_directory to authenticated;

grant select, delete on public.notifications to authenticated;
grant update (read_at) on public.notifications to authenticated;

grant select, insert, update, delete on public.push_tokens to authenticated;

grant select on public.feed_posts to authenticated;

-- Functions: Supabase lets every role call new functions, so take that back first. Students
-- may call the helpers below; notify(), check_rate() and the trigger functions run only from
-- triggers, so nobody can create notifications or skip the limits by calling them directly.
revoke execute on function
  public.username_format_ok(text), public.username_reserved(text), public.tags_ok(text[]), public.link_ok(text),
  public.set_updated_at(), public.is_blocked(uuid), public.can_use_room(text), public.username_available(text),
  public.delete_my_account(), public.check_rate(text, text, uuid, integer, interval),
  public.notify(uuid, uuid, text, uuid, uuid, text), public.posts_before_insert(), public.post_likes_after_change(),
  public.post_comments_before_insert(), public.post_comments_after_change(), public.chat_messages_before_insert(),
  public.link_directory_before_insert(), public.reports_before_insert(), public.reports_after_insert()
  from public, anon, authenticated;
grant execute on function public.username_available(text) to authenticated;
grant execute on function public.delete_my_account() to authenticated;
grant execute on function public.is_blocked(uuid) to authenticated;
grant execute on function public.can_use_room(text) to authenticated;
grant execute on function public.username_format_ok(text) to authenticated;
grant execute on function public.username_reserved(text) to authenticated;
grant execute on function public.tags_ok(text[]) to authenticated;
grant execute on function public.link_ok(text) to authenticated;

-- ---------------------------------------------------------------------------------------
-- Realtime: new chat messages and notifications arrive live.
-- ---------------------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'chat_messages'
    ) then
      alter publication supabase_realtime add table public.chat_messages;
    end if;
    if not exists (
      select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'notifications'
    ) then
      alter publication supabase_realtime add table public.notifications;
    end if;
  end if;
end $$;

-- ---------------------------------------------------------------------------------------
-- Storage: the "campus-files" bucket for avatars and small files (10 MB each, no video).
-- Files go in a folder named after the student's user id: <user id>/<file>.
-- ---------------------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'campus-files', 'campus-files', true, 10485760,
  array[
    'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif',
    'application/pdf', 'text/plain', 'text/markdown', 'text/csv', 'application/json',
    'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-powerpoint', 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/rtf', 'application/epub+zip', 'application/zip'
  ]
)
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "campus-files: students read files" on storage.objects;
create policy "campus-files: students read files" on storage.objects
  for select to authenticated using (bucket_id = 'campus-files');
drop policy if exists "campus-files: students upload to their own folder" on storage.objects;
create policy "campus-files: students upload to their own folder" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'campus-files' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists "campus-files: students replace their own files" on storage.objects;
create policy "campus-files: students replace their own files" on storage.objects
  for update to authenticated
  using (bucket_id = 'campus-files' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'campus-files' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists "campus-files: students delete their own files" on storage.objects;
create policy "campus-files: students delete their own files" on storage.objects
  for delete to authenticated
  using (bucket_id = 'campus-files' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- ---------------------------------------------------------------------------------------
-- Starter rooms (edit freely; the app lists whatever is here, sorted by "sort").
-- ---------------------------------------------------------------------------------------
insert into public.chat_rooms (id, name, description, sort) values
  ('lounge', 'Campus Lounge', 'Say hello to students from every school.', 0),
  ('study-help', 'Study Help', 'Stuck on a topic or a past question? Ask here.', 1),
  ('jamb-utme', 'JAMB & UTME', 'Preparation, CBT practice and exam-day tips.', 2),
  ('waec-neco', 'WAEC & NECO', 'O-level subjects, timetables and revision.', 3),
  ('admissions', 'Post-UTME & Admissions', 'Screening, cut-off marks and admission lists.', 4),
  ('tech-ict', 'Tech & ICT', 'Coding, gadgets, data plans and portals that misbehave.', 5),
  ('opportunities', 'Scholarships & Opportunities', 'Scholarships, internships, competitions and events.', 6)
on conflict (id) do update
set name = excluded.name, description = excluded.description, sort = excluded.sort;
