-- SchoolVault sharing: one share model for map locations, timetables, task lists and PDFs.
--
-- Run this after 20261210120000_friends_and_private_chat.sql: in the Supabase dashboard,
-- open SQL Editor, paste this whole file and press Run. It is safe to run again.
--
-- shares          One row per thing a student shares: its type, a title and summary, and the
--                 content itself (payload) in a versioned envelope, so old links keep working
--                 when the app changes. Only the owner reads the table directly; everyone else
--                 opens a share through open_share(), which checks who it was sent to.
-- share_id        Chat messages, private messages and feed posts that carry a share point to
-- share_preview   it, and keep a small snapshot of it so the card shows offline and in old
--                 app versions (whose students see the message text instead).
-- share-files     A private Storage bucket for shared PDFs. Students upload to their own
--                 folder and send a signed link that stops working when the share expires.
--
-- The app calls open_share(target) and delete_share(target).

do $$
begin
  if to_regclass('public.direct_messages') is null then
    raise exception 'Run 20261210120000_friends_and_private_chat.sql first, then this file.';
  end if;
end $$;

-- ---------------------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------------------

create table if not exists public.shares (
  -- Made on the phone, so a share created offline keeps its id when it is sent later.
  id uuid primary key,
  -- The envelope version the app wrote: newer apps still read older shares.
  v smallint not null default 1 check (v between 1 and 99),
  type text not null check (type in ('location', 'live_location', 'schedule', 'task_list', 'pdf')),
  owner_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  title text not null check (char_length(btrim(title)) between 1 and 140),
  summary text not null default '' check (char_length(summary) <= 300),
  payload jsonb not null default '{}'::jsonb
    check (jsonb_typeof(payload) = 'object' and pg_column_size(payload) <= 65536),
  -- 'chat': the chats it was sent to. 'feed': everyone who can see the post. 'link': anyone
  -- signed in who has the link.
  visibility text not null default 'link' check (visibility in ('link', 'chat', 'feed')),
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  deleted_at timestamptz
);
create index if not exists shares_owner_idx on public.shares (owner_id, created_at desc);

-- Messages and posts that carry a share. The snapshot is at most 2 KB.
alter table public.chat_messages add column if not exists share_id uuid references public.shares (id) on delete set null;
alter table public.chat_messages add column if not exists share_preview jsonb
  check (share_preview is null or (jsonb_typeof(share_preview) = 'object' and pg_column_size(share_preview) <= 2048));
alter table public.direct_messages add column if not exists share_id uuid references public.shares (id) on delete set null;
alter table public.direct_messages add column if not exists share_preview jsonb
  check (share_preview is null or (jsonb_typeof(share_preview) = 'object' and pg_column_size(share_preview) <= 2048));
alter table public.posts add column if not exists share_id uuid references public.shares (id) on delete set null;
alter table public.posts add column if not exists share_preview jsonb
  check (share_preview is null or (jsonb_typeof(share_preview) = 'object' and pg_column_size(share_preview) <= 2048));
create index if not exists chat_messages_share_idx on public.chat_messages (share_id) where share_id is not null;
create index if not exists direct_messages_share_idx on public.direct_messages (share_id) where share_id is not null;
create index if not exists posts_share_idx on public.posts (share_id) where share_id is not null;

-- ---------------------------------------------------------------------------------------
-- Functions and triggers
-- ---------------------------------------------------------------------------------------

-- A new share belongs to whoever is signed in, starts undeleted, and comes at a sane pace.
create or replace function public.shares_before_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.owner_id := coalesce(auth.uid(), new.owner_id);
  new.created_at := now();
  new.deleted_at := null;
  if new.expires_at is not null and new.expires_at <= now() then
    raise exception 'This share has already expired.' using errcode = '22023';
  end if;
  if new.type = 'pdf' and coalesce(new.payload ->> 'url', '') !~ '^https://' then
    raise exception 'A shared PDF needs a secure link.' using errcode = '22023';
  end if;
  perform public.check_rate('shares', 'owner_id', new.owner_id, 40, interval '10 minutes');
  return new;
end $$;

drop trigger if exists shares_before_insert on public.shares;
create trigger shares_before_insert before insert on public.shares
  for each row execute function public.shares_before_insert();

-- A message or post can only carry its own author's share (shares aren't forwarded, so a
-- share sent to one chat never reaches another). The snapshot's title, type and summary are
-- copied from the share itself; the app adds a few display details (`peek`).
create or replace function public.share_ref_before_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.shares;
  author uuid;
begin
  if new.share_id is null then
    new.share_preview := null;
    return new;
  end if;
  author := ((to_jsonb(new) ->> case when tg_table_name = 'direct_messages' then 'sender_id' else 'author_id' end))::uuid;
  select * into s from public.shares where id = new.share_id;
  if not found or s.owner_id is distinct from author or s.deleted_at is not null then
    raise exception 'That share could not be sent.' using errcode = '42501';
  end if;
  new.share_preview := jsonb_build_object(
    'v', s.v, 'id', s.id, 'type', s.type, 'title', s.title, 'summary', s.summary,
    'expires_at', s.expires_at, 'peek', coalesce(new.share_preview -> 'peek', '{}'::jsonb)
  );
  return new;
end $$;

drop trigger if exists share_ref_before_insert on public.chat_messages;
create trigger share_ref_before_insert before insert on public.chat_messages
  for each row execute function public.share_ref_before_insert();
drop trigger if exists share_ref_before_insert on public.direct_messages;
create trigger share_ref_before_insert before insert on public.direct_messages
  for each row execute function public.share_ref_before_insert();
drop trigger if exists share_ref_before_insert on public.posts;
create trigger share_ref_before_insert before insert on public.posts
  for each row execute function public.share_ref_before_insert();

-- Opens a share for whoever is signed in. Returns {status, share?}: 'ok' with the share;
-- 'signed_out'; 'missing'; 'deleted' or 'expired' (with its type and title, so the app can
-- say what it was); or 'forbidden' when it wasn't sent anywhere the student can see.
create or replace function public.open_share(target uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  s public.shares;
  me uuid := (select auth.uid());
  allowed boolean;
begin
  if me is null then
    return jsonb_build_object('status', 'signed_out');
  end if;
  select * into s from public.shares where id = target;
  if not found then
    return jsonb_build_object('status', 'missing');
  end if;
  if s.owner_id <> me and public.is_blocked(s.owner_id) then
    return jsonb_build_object('status', 'forbidden');
  end if;
  allowed := s.owner_id = me
    or s.visibility = 'link'
    or exists (
      select 1 from public.chat_messages m
      where m.share_id = target and not m.hidden and public.can_use_room(m.room_id)
    )
    or exists (
      select 1 from public.direct_messages d
      where d.share_id = target and me in (d.sender_id, d.recipient_id)
    )
    or exists (select 1 from public.posts p where p.share_id = target and not p.hidden);
  if not allowed then
    return jsonb_build_object('status', 'forbidden');
  end if;
  if s.deleted_at is not null then
    return jsonb_build_object('status', 'deleted', 'type', s.type, 'title', s.title);
  end if;
  if s.expires_at is not null and s.expires_at <= now() then
    return jsonb_build_object('status', 'expired', 'type', s.type, 'title', s.title, 'expires_at', s.expires_at);
  end if;
  return jsonb_build_object('status', 'ok', 'share', to_jsonb(s) - 'deleted_at');
end $$;

-- The owner deletes a share: its content is cleared at once, and anyone who opens it after
-- sees that it was deleted. Messages keep their snapshot, which only holds the title.
create or replace function public.delete_share(target uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.shares
  set deleted_at = now(), payload = '{}'::jsonb, summary = ''
  where id = target and owner_id = (select auth.uid()) and deleted_at is null;
end $$;

-- ---------------------------------------------------------------------------------------
-- Row level security: the owner sees and manages their shares; everyone else goes through
-- open_share(), so shares can't be listed or searched.
-- ---------------------------------------------------------------------------------------

alter table public.shares enable row level security;

drop policy if exists "Owners see their shares" on public.shares;
create policy "Owners see their shares" on public.shares
  for select to authenticated using (owner_id = (select auth.uid()));
drop policy if exists "Students share as themselves" on public.shares;
create policy "Students share as themselves" on public.shares
  for insert to authenticated with check (owner_id = (select auth.uid()));
drop policy if exists "Owners update their shares" on public.shares;
create policy "Owners update their shares" on public.shares
  for update to authenticated using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
drop policy if exists "Owners delete their shares" on public.shares;
create policy "Owners delete their shares" on public.shares
  for delete to authenticated using (owner_id = (select auth.uid()));

-- ---------------------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------------------

revoke all on public.shares from anon, authenticated;
grant select, delete on public.shares to authenticated;
grant insert (id, v, type, owner_id, title, summary, payload, visibility, expires_at) on public.shares to authenticated;
grant update (title, summary, payload, expires_at) on public.shares to authenticated;

grant insert (share_id, share_preview) on public.chat_messages to authenticated;
grant insert (share_id, share_preview) on public.direct_messages to authenticated;
grant insert (share_id, share_preview) on public.posts to authenticated;

revoke execute on function
  public.shares_before_insert(), public.share_ref_before_insert(), public.open_share(uuid), public.delete_share(uuid)
  from public, anon, authenticated;
grant execute on function public.open_share(uuid), public.delete_share(uuid) to authenticated;

-- ---------------------------------------------------------------------------------------
-- Feed: the same view as before, with the post's share and its snapshot added at the end.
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
  (select count(distinct c.author_id)::integer from public.post_comments c where c.post_id = p.id and not c.hidden) as commenter_count,
  p.share_id,
  p.share_preview
from public.posts p
join public.profiles a on a.id = p.author_id;

grant select on public.feed_posts to authenticated;

-- ---------------------------------------------------------------------------------------
-- Storage: shared PDFs, private. A student uploads to their own folder ("<their id>/…") and
-- sends a signed link; nobody can list or read the bucket directly.
-- ---------------------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('share-files', 'share-files', false, 10485760, array['application/pdf'])
on conflict (id) do update
set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "share-files: students read their own files" on storage.objects;
create policy "share-files: students read their own files" on storage.objects
  for select to authenticated
  using (bucket_id = 'share-files' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists "share-files: students upload to their own folder" on storage.objects;
create policy "share-files: students upload to their own folder" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'share-files' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists "share-files: students delete their own files" on storage.objects;
create policy "share-files: students delete their own files" on storage.objects
  for delete to authenticated
  using (bucket_id = 'share-files' and (storage.foldername(name))[1] = (select auth.uid())::text);
