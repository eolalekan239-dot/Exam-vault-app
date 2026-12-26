-- SchoolVault chat photos, videos and link cards.
--
-- Run after 20261229120000_question_review.sql. On GitHub: Actions → Supabase deploy, which runs
-- the files still to run, in order. It is safe to run again.
--
-- shares.type   gains 'photo', 'video' and 'link'. Photos and videos go to chats only (rooms and
--               private chats); a link card can go to chats and the feed, like a PDF.
-- chat-media    A private Storage bucket for chat photos and videos: 20 MB a file at most,
--               photos as JPEG, PNG or WebP, videos as MP4, MOV, M4V, 3GP or WebM. The sender
--               uploads to their own folder as "<their id>/<share id>.<ext>". Nobody is given a
--               lasting link: each phone asks Storage for a short-lived one when it shows the
--               photo, and Storage gives one only to the sender or to someone who can see a
--               message carrying it: a member of the room while the message isn't hidden (three
--               reports hide it), or the other student in the private chat. A block either way,
--               or the sender deleting the share, stops it opening.
-- Link cards    The address must be a full http(s) link, and the card passes the same rules as
--               links in messages: no payment, checkout or shortened links.
-- Snapshots     A message's snapshot of a photo, video or link takes its file path or address
--               from the share itself, never from the app, so a card can't show something else.
--
-- Rollback, by hand in the SQL Editor (newest first). Storage files can't be deleted with SQL:
-- empty the bucket first in Storage → chat-media (select all → Delete).
--   drop policy if exists "chat-media: the sender and their chat read files" on storage.objects;
--   drop policy if exists "chat-media: students upload to their own folder" on storage.objects;
--   drop policy if exists "chat-media: students delete their own files" on storage.objects;
--   delete from storage.buckets where id = 'chat-media';
--   drop function if exists public.can_open_chat_media(text);
--   drop trigger if exists shares_before_update on public.shares;
--   drop function if exists public.shares_before_update();
--   Then run the shares_before_insert function from 20261212120000_live_location.sql and the
--   share_ref_before_insert function from 20261211120000_sharing.sql again, and
--   drop function if exists public.share_media_problem(public.shares);
--   delete from public.shares where type in ('photo', 'video', 'link');
--   alter table public.shares drop constraint shares_type_check;
--   alter table public.shares add constraint shares_type_check
--     check (type in ('location', 'live_location', 'schedule', 'task_list', 'pdf'));

do $$
begin
  if to_regclass('public.shares') is null or to_regclass('public.live_locations') is null then
    raise exception 'Run 20261211120000_sharing.sql and 20261212120000_live_location.sql first, then this file.';
  end if;
  if to_regprocedure('public.link_rule_of(text)') is null or to_regprocedure('public.link_rule_refuse(text, text)') is null then
    raise exception 'Run 20261222120000_post_and_chat_link_rules.sql first, then this file.';
  end if;
end $$;

-- ---------------------------------------------------------------------------------------
-- The new types
-- ---------------------------------------------------------------------------------------

alter table public.shares drop constraint if exists shares_type_check;
alter table public.shares add constraint shares_type_check
  check (type in ('location', 'live_location', 'schedule', 'task_list', 'pdf', 'photo', 'video', 'link'));

-- What's wrong with a photo, video or link card, or null when nothing is. A photo or video
-- names one file in its sender's folder, named after the share, of a kind its type allows,
-- with a size within the limit (Storage refuses files over 20 MB whatever the app says).
create or replace function public.share_media_problem(s public.shares)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  path text := s.payload ->> 'path';
  bytes numeric;
begin
  if s.type in ('photo', 'video') then
    if s.visibility <> 'chat' then
      return 'Photos and videos are sent to chats only.';
    end if;
    if path is null or path !~ ('^' || s.owner_id::text || '/' || s.id::text || '\.'
      || case when s.type = 'photo' then '(jpg|jpeg|png|webp)' else '(mp4|mov|m4v|3gp|webm)' end || '$') then
      return 'That photo or video isn''t in your folder. Pick it again.';
    end if;
    if jsonb_typeof(s.payload -> 'bytes') is distinct from 'number' then
      return 'That photo or video has no size. Pick it again.';
    end if;
    bytes := (s.payload ->> 'bytes')::numeric;
    if s.type = 'photo' and (bytes <= 0 or bytes > 5242880) then
      return 'Photos can be at most 5 MB.';
    end if;
    if s.type = 'video' and (bytes <= 0 or bytes > 20971520) then
      return 'Videos can be at most 20 MB.';
    end if;
  elsif s.type = 'link' then
    if coalesce(s.payload ->> 'url', '') !~* '^https?://' or not public.link_ok(s.payload ->> 'url') then
      return 'A link card needs a full web address, starting with https://';
    end if;
  end if;
  return null;
end $$;

-- A new share belongs to whoever is signed in, starts undeleted, and comes at a sane pace. As in
-- 20261212120000_live_location.sql, with the photo, video and link checks added.
create or replace function public.shares_before_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  problem text;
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
  if new.type = 'live_location' then
    if new.visibility <> 'chat' then
      raise exception 'Live location is shared in a chat.' using errcode = '22023';
    end if;
    if new.expires_at is null or new.expires_at > now() + interval '8 hours 5 minutes' then
      raise exception 'Live location is shared for 8 hours at most.' using errcode = '22023';
    end if;
  end if;
  problem := public.share_media_problem(new);
  if problem is not null then
    raise exception '%', problem using errcode = '22023';
  end if;
  if new.type = 'link' then
    perform public.link_rule_refuse(public.content_link_rule(new.payload ->> 'url', array[new.title, new.summary]), 'posts');
  end if;
  perform public.check_rate('shares', 'owner_id', new.owner_id, 40, interval '10 minutes');
  return new;
end $$;

-- After it's sent, a photo or video keeps its file, and a link card keeps to the link rules.
-- Deleting a share (delete_share) clears its content, and that is always allowed.
create or replace function public.shares_before_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.deleted_at is not null or new.type not in ('photo', 'video', 'link') then
    return new;
  end if;
  if new.type in ('photo', 'video') and new.payload is distinct from old.payload then
    raise exception 'A photo or video can''t be changed after it''s sent. Delete it and send another.' using errcode = '22023';
  end if;
  if new.type = 'link' then
    if public.share_media_problem(new) is not null then
      raise exception '%', public.share_media_problem(new) using errcode = '22023';
    end if;
    perform public.link_rule_refuse(public.content_link_rule(new.payload ->> 'url', array[new.title, new.summary]), 'posts');
  end if;
  return new;
end $$;

drop trigger if exists shares_before_update on public.shares;
create trigger shares_before_update before update on public.shares
  for each row execute function public.shares_before_update();

-- A message or post can only carry its own author's share. As in 20261211120000_sharing.sql,
-- with two additions: photos and videos stay out of the feed, and a photo's, video's or link's
-- snapshot takes its file path or address from the share, never from the app.
create or replace function public.share_ref_before_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.shares;
  author uuid;
  peek jsonb;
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
  if tg_table_name = 'posts' and s.type in ('photo', 'video') then
    raise exception 'Photos and videos are sent to chats only. To post a photo, use the photo button in New post.' using errcode = '22023';
  end if;
  peek := coalesce(new.share_preview -> 'peek', '{}'::jsonb);
  if jsonb_typeof(peek) is distinct from 'object' then
    peek := '{}'::jsonb;
  end if;
  if s.type in ('photo', 'video') then
    peek := (peek - 'path') || jsonb_build_object('path', s.payload ->> 'path');
  elsif s.type = 'link' then
    peek := (peek - 'url') || jsonb_build_object('url', s.payload ->> 'url');
  end if;
  new.share_preview := jsonb_build_object(
    'v', s.v, 'id', s.id, 'type', s.type, 'title', s.title, 'summary', s.summary,
    'expires_at', s.expires_at, 'peek', peek
  );
  return new;
end $$;

-- ---------------------------------------------------------------------------------------
-- Storage: chat photos and videos, private
-- ---------------------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'chat-media', 'chat-media', false, 20971520,
  array['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/quicktime', 'video/x-m4v', 'video/3gpp', 'video/webm']
)
on conflict (id) do update
set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

-- Whether the signed-in student may open a chat photo or video file: its sender, or someone who
-- can see a message carrying it (a member of the room while the message isn't hidden, or the
-- other student in the private chat), unless either has blocked the other. Once the share is
-- deleted or has expired, it opens for nobody but the sender.
create or replace function public.can_open_chat_media(object_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  parts text[];
  s public.shares;
begin
  if me is null or object_name is null then
    return false;
  end if;
  parts := regexp_match(
    object_name,
    '^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.[a-z0-9]{3,4}$'
  );
  if parts is null then
    return false;
  end if;
  select * into s from public.shares where id = parts[2]::uuid;
  if not found or s.type not in ('photo', 'video') or s.owner_id <> parts[1]::uuid
    or (s.payload ->> 'path') is distinct from object_name then
    return false;
  end if;
  if s.owner_id = me then
    return true;
  end if;
  if s.deleted_at is not null or (s.expires_at is not null and s.expires_at <= now()) or public.is_blocked(s.owner_id) then
    return false;
  end if;
  return exists (
      select 1 from public.chat_messages m
      where m.share_id = s.id and m.author_id = s.owner_id and not m.hidden and public.can_use_room(m.room_id)
    )
    or exists (
      select 1 from public.direct_messages d
      where d.share_id = s.id and d.sender_id = s.owner_id and d.recipient_id = me
    );
end $$;

drop policy if exists "chat-media: the sender and their chat read files" on storage.objects;
create policy "chat-media: the sender and their chat read files" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'chat-media'
    and ((storage.foldername(name))[1] = (select auth.uid())::text or public.can_open_chat_media(name))
  );
drop policy if exists "chat-media: students upload to their own folder" on storage.objects;
create policy "chat-media: students upload to their own folder" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'chat-media' and (storage.foldername(name))[1] = (select auth.uid())::text);
drop policy if exists "chat-media: students delete their own files" on storage.objects;
create policy "chat-media: students delete their own files" on storage.objects
  for delete to authenticated
  using (bucket_id = 'chat-media' and (storage.foldername(name))[1] = (select auth.uid())::text);

-- ---------------------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------------------

revoke execute on function
  public.share_media_problem(public.shares), public.shares_before_insert(), public.shares_before_update(),
  public.share_ref_before_insert(), public.can_open_chat_media(text)
  from public, anon, authenticated;
-- Storage's read rule runs as the student, so it needs this one.
grant execute on function public.can_open_chat_media(text) to authenticated;

notify pgrst, 'reload schema';
