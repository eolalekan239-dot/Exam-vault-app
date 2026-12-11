-- SchoolVault campus social: friends and private chat.
--
-- Run this after 20261209120000_campus_social.sql: in the Supabase dashboard, open
-- SQL Editor, paste this whole file and press Run. It is safe to run again.
--
-- friendships       One row per pair of students: 'pending' until the other student
--                   accepts, then 'accepted'. Either student can end it; blocking ends it.
-- direct_messages   Private messages between two friends. Only those two can read them,
--                   and only friends can send them.
--
-- The app calls these functions: request_friend, respond_friend, remove_friend,
-- my_conversations and mark_conversation_read.
--
-- It also adds the faces of up to three students who recently commented to each post in the
-- feed (feed_posts.recent_commenters and commenter_count).

-- ---------------------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------------------

create table if not exists public.friendships (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references public.profiles (id) on delete cascade,
  addressee_id uuid not null references public.profiles (id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted')),
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  check (requester_id <> addressee_id)
);
-- One row per pair, whoever asked first.
create unique index if not exists friendships_pair_key
  on public.friendships (least(requester_id, addressee_id), greatest(requester_id, addressee_id));
create index if not exists friendships_requester_idx on public.friendships (requester_id, status);
create index if not exists friendships_addressee_idx on public.friendships (addressee_id, status);

create table if not exists public.direct_messages (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  recipient_id uuid not null references public.profiles (id) on delete cascade,
  body text not null check (char_length(btrim(body)) between 1 and 2000),
  link_url text check (public.link_ok(link_url)),
  read_at timestamptz,
  created_at timestamptz not null default now(),
  check (sender_id <> recipient_id)
);
-- A chat between two students is read as (me → friend) or (friend → me), newest first.
create index if not exists direct_messages_sender_idx
  on public.direct_messages (sender_id, recipient_id, created_at desc);
create index if not exists direct_messages_recipient_idx
  on public.direct_messages (recipient_id, sender_id, created_at desc);
create index if not exists direct_messages_unread_idx
  on public.direct_messages (recipient_id, sender_id) where read_at is null;

-- New alerts: a friend request, an accepted request and a private message.
alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications add constraint notifications_type_check
  check (type in ('like', 'comment', 'reply', 'system', 'friend_request', 'friend_accept', 'message'));
-- One friend alert of each kind per pair. Asking again raises it again, at most once an hour.
create unique index if not exists notifications_one_friend_key
  on public.notifications (user_id, actor_id, type) where type in ('friend_request', 'friend_accept');
-- One unread "new message" alert per friend, kept up to date with the latest message.
create unique index if not exists notifications_one_unread_message_key
  on public.notifications (user_id, actor_id) where type = 'message' and read_at is null;

-- ---------------------------------------------------------------------------------------
-- Functions
-- ---------------------------------------------------------------------------------------

-- True when the two students are friends (an accepted request either way).
create or replace function public.are_friends(a uuid, b uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select a is not null and b is not null and exists (
    select 1 from public.friendships f
    where f.status = 'accepted'
      and least(f.requester_id, f.addressee_id) = least(a, b)
      and greatest(f.requester_id, f.addressee_id) = greatest(a, b)
  )
$$;

-- A friend alert for `recipient`, raised again if the same thing happens more than an hour later.
create or replace function public.notify_friend(recipient uuid, actor uuid, kind text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.notifications (user_id, actor_id, type)
  values (recipient, actor, kind)
  on conflict (user_id, actor_id, type) where type in ('friend_request', 'friend_accept')
  do update set read_at = null, created_at = now()
    where public.notifications.created_at < now() - interval '1 hour';
end $$;

-- Ask `other` to be friends. If they already asked, this accepts their request instead.
-- Returns the pair's status afterwards: 'pending' or 'accepted'.
create or replace function public.request_friend(other uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  existing public.friendships;
begin
  if me is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  if other is null or other = me or not exists (select 1 from public.profiles p where p.id = other) then
    raise exception 'That student could not be found.' using errcode = 'P0002';
  end if;
  if exists (
    select 1 from public.blocks b
    where (b.blocker_id = me and b.blocked_id = other) or (b.blocker_id = other and b.blocked_id = me)
  ) then
    raise exception 'You can''t add this student.' using errcode = 'P0001';
  end if;
  select * into existing from public.friendships f
  where least(f.requester_id, f.addressee_id) = least(me, other)
    and greatest(f.requester_id, f.addressee_id) = greatest(me, other)
  for update;
  if found then
    if existing.status = 'pending' and existing.addressee_id = me then
      update public.friendships set status = 'accepted', accepted_at = now() where id = existing.id;
      update public.notifications set read_at = coalesce(read_at, now())
      where user_id = me and actor_id = other and type = 'friend_request';
      perform public.notify_friend(other, me, 'friend_accept');
      return 'accepted';
    end if;
    return existing.status;
  end if;
  perform public.check_rate('friendships', 'requester_id', me, 30, interval '1 hour');
  insert into public.friendships (requester_id, addressee_id) values (me, other);
  perform public.notify_friend(other, me, 'friend_request');
  return 'pending';
end $$;

-- Accept or decline the request `other` sent. Returns 'accepted' or 'none'.
create or replace function public.respond_friend(other uuid, accept boolean)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  request public.friendships;
begin
  if me is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  select * into request from public.friendships f
  where f.requester_id = other and f.addressee_id = me and f.status = 'pending'
  for update;
  if not found then
    raise exception 'That friend request is no longer there.' using errcode = 'P0002';
  end if;
  -- Either way, the request's alert has been dealt with.
  update public.notifications set read_at = coalesce(read_at, now())
  where user_id = me and actor_id = other and type = 'friend_request';
  if accept then
    update public.friendships set status = 'accepted', accepted_at = now() where id = request.id;
    perform public.notify_friend(other, me, 'friend_accept');
    return 'accepted';
  end if;
  delete from public.friendships where id = request.id;
  return 'none';
end $$;

-- Cancel a request you sent, or unfriend. Messages already sent stay with both students.
create or replace function public.remove_friend(other uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  delete from public.friendships f
  where least(f.requester_id, f.addressee_id) = least(me, other)
    and greatest(f.requester_id, f.addressee_id) = greatest(me, other);
  -- A cancelled request no longer counts as unread. Its alert stays, so asking again
  -- straight away doesn't raise another one.
  update public.notifications set read_at = coalesce(read_at, now())
  where user_id = other and actor_id = me and type = 'friend_request';
end $$;

-- The signed-in student's private chats, newest first: the friend, the last message and
-- how many of the friend's messages are unread.
create or replace function public.my_conversations()
returns table (friend_id uuid, last_body text, last_at timestamptz, last_from_me boolean, unread integer)
language sql
stable
security definer
set search_path = ''
as $$
  with mine as (
    select
      case when m.sender_id = (select auth.uid()) then m.recipient_id else m.sender_id end as friend,
      m.sender_id, m.recipient_id, m.body, m.read_at, m.created_at
    from public.direct_messages m
    where (select auth.uid()) in (m.sender_id, m.recipient_id)
  ),
  latest as (
    select distinct on (friend) friend, body, created_at, sender_id = (select auth.uid()) as from_me
    from mine
    order by friend, created_at desc
  )
  select
    l.friend,
    l.body,
    l.created_at,
    l.from_me,
    (select count(*)::integer from mine u where u.friend = l.friend and u.recipient_id = (select auth.uid()) and u.read_at is null)
  from latest l
  where not public.is_blocked(l.friend)
  order by l.created_at desc
  limit 200
$$;

-- Marks the friend's messages, and the alert for them, as read.
create or replace function public.mark_conversation_read(friend uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    return;
  end if;
  update public.direct_messages set read_at = now()
  where recipient_id = me and sender_id = friend and read_at is null;
  update public.notifications set read_at = now()
  where user_id = me and actor_id = friend and type = 'message' and read_at is null;
end $$;

-- ---------------------------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------------------------

create or replace function public.direct_messages_before_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.sender_id := coalesce(auth.uid(), new.sender_id);
  new.read_at := null;
  new.created_at := now();
  perform public.check_rate('direct_messages', 'sender_id', new.sender_id, 20, interval '1 minute');
  return new;
end $$;

drop trigger if exists direct_messages_before_insert on public.direct_messages;
create trigger direct_messages_before_insert before insert on public.direct_messages
  for each row execute function public.direct_messages_before_insert();

-- One unread alert per friend, updated with the newest message.
create or replace function public.direct_messages_after_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.notifications (user_id, actor_id, type, body)
  values (new.recipient_id, new.sender_id, 'message', left(new.body, 200))
  on conflict (user_id, actor_id) where type = 'message' and read_at is null
  do update set body = excluded.body, created_at = now();
  return null;
end $$;

drop trigger if exists direct_messages_after_insert on public.direct_messages;
create trigger direct_messages_after_insert after insert on public.direct_messages
  for each row execute function public.direct_messages_after_insert();

-- Blocking someone ends the friendship (and any request) between the two.
create or replace function public.blocks_after_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.friendships f
  where least(f.requester_id, f.addressee_id) = least(new.blocker_id, new.blocked_id)
    and greatest(f.requester_id, f.addressee_id) = greatest(new.blocker_id, new.blocked_id);
  return null;
end $$;

drop trigger if exists blocks_after_insert on public.blocks;
create trigger blocks_after_insert after insert on public.blocks
  for each row execute function public.blocks_after_insert();

-- ---------------------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------------------

alter table public.friendships enable row level security;
alter table public.direct_messages enable row level security;

-- Friendships change only through the functions above.
drop policy if exists "Students see their own friendships" on public.friendships;
create policy "Students see their own friendships" on public.friendships
  for select to authenticated
  using ((select auth.uid()) in (requester_id, addressee_id));

drop policy if exists "Only the two students see a private message" on public.direct_messages;
create policy "Only the two students see a private message" on public.direct_messages
  for select to authenticated
  using (
    (select auth.uid()) in (sender_id, recipient_id)
    and not public.is_blocked(case when sender_id = (select auth.uid()) then recipient_id else sender_id end)
  );
drop policy if exists "Friends message each other" on public.direct_messages;
create policy "Friends message each other" on public.direct_messages
  for insert to authenticated
  with check (
    sender_id = (select auth.uid())
    and public.are_friends(sender_id, recipient_id)
    and not public.is_blocked(recipient_id)
  );
drop policy if exists "Senders delete their messages" on public.direct_messages;
create policy "Senders delete their messages" on public.direct_messages
  for delete to authenticated using (sender_id = (select auth.uid()));

-- ---------------------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------------------

revoke all on public.friendships, public.direct_messages from anon, authenticated;
grant select on public.friendships to authenticated;
grant select, delete on public.direct_messages to authenticated;
grant insert (id, sender_id, recipient_id, body, link_url) on public.direct_messages to authenticated;

revoke execute on function
  public.are_friends(uuid, uuid), public.notify_friend(uuid, uuid, text), public.request_friend(uuid),
  public.respond_friend(uuid, boolean), public.remove_friend(uuid), public.my_conversations(),
  public.mark_conversation_read(uuid), public.direct_messages_before_insert(),
  public.direct_messages_after_insert(), public.blocks_after_insert()
  from public, anon, authenticated;
grant execute on function
  public.are_friends(uuid, uuid), public.request_friend(uuid), public.respond_friend(uuid, boolean),
  public.remove_friend(uuid), public.my_conversations(), public.mark_conversation_read(uuid)
  to authenticated;

-- ---------------------------------------------------------------------------------------
-- Realtime: new private messages and friend requests arrive live.
-- ---------------------------------------------------------------------------------------

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'direct_messages'
    ) then
      alter publication supabase_realtime add table public.direct_messages;
    end if;
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'friendships'
    ) then
      alter publication supabase_realtime add table public.friendships;
    end if;
  end if;
end $$;

-- ---------------------------------------------------------------------------------------
-- Feed: the faces of students who recently commented on each post. Same view as before,
-- with two columns added at the end.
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
  exists (select 1 from public.post_likes l where l.post_id = p.id and l.user_id = (select auth.uid())) as liked_by_me,
  coalesce((
    select jsonb_agg(jsonb_build_object('id', r.author_id, 'name', r.name, 'avatar_url', r.avatar_url) order by r.last_at desc)
    from (
      select c.author_id, coalesce(nullif(pr.display_name, ''), '@' || pr.username) as name, pr.avatar_url, max(c.created_at) as last_at
      from public.post_comments c
      join public.profiles pr on pr.id = c.author_id
      where c.post_id = p.id and not c.hidden
      group by c.author_id, pr.display_name, pr.username, pr.avatar_url
      order by max(c.created_at) desc
      limit 3
    ) r
  ), '[]'::jsonb) as recent_commenters,
  (select count(distinct c.author_id)::integer from public.post_comments c where c.post_id = p.id and not c.hidden) as commenter_count
from public.posts p
join public.profiles a on a.id = p.author_id;

grant select on public.feed_posts to authenticated;
