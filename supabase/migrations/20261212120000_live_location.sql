-- SchoolVault live location: the moving point behind a "live_location" share.
--
-- Run after 20261211120000_sharing.sql, the same way (Supabase dashboard → SQL Editor → paste
-- → Run). Safe to run again.
--
-- How it works:
-- * A student chooses "Share live location" in one chat, for 15 minutes, 1 hour or 8 hours.
--   The app saves a live_location share (expires_at = when it stops) and sends it in that chat.
-- * While it lasts, the phone calls put_live_location() about every 15 seconds or 25 metres.
--   One row per share holds the latest point; nothing keeps a history of where anyone went.
-- * Only the sender and the people in that chat can read the point (the same rule as opening
--   the share), and Realtime checks that rule too before it sends a change.
-- * Pause keeps the last point and marks it paused. Stop deletes the point at once and ends
--   the share. When the time is up, the point can no longer be read, and old points are
--   cleared out.

-- ---------------------------------------------------------------------------------------
-- A live share lives in a chat, with an end within 8 hours.
-- ---------------------------------------------------------------------------------------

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
  if new.type = 'live_location' then
    if new.visibility <> 'chat' then
      raise exception 'Live location is shared in a chat.' using errcode = '22023';
    end if;
    if new.expires_at is null or new.expires_at > now() + interval '8 hours 5 minutes' then
      raise exception 'Live location is shared for 8 hours at most.' using errcode = '22023';
    end if;
  end if;
  perform public.check_rate('shares', 'owner_id', new.owner_id, 40, interval '10 minutes');
  return new;
end $$;

-- ---------------------------------------------------------------------------------------
-- The point
-- ---------------------------------------------------------------------------------------

create table if not exists public.live_locations (
  share_id uuid primary key references public.shares (id) on delete cascade,
  owner_id uuid not null references public.profiles (id) on delete cascade,
  lat double precision not null check (lat between -90 and 90),
  lon double precision not null check (lon between -180 and 180),
  -- How sure the phone was, in metres.
  accuracy real check (accuracy is null or (accuracy >= 0 and accuracy <= 100000)),
  -- 'user': the sender paused it. 'background': the app went to the background, where Expo Go
  -- can't follow the phone (a development build could).
  paused_reason text check (paused_reason is null or paused_reason in ('user', 'background')),
  updated_at timestamptz not null default now(),
  -- Copied from the share: after this the point can't be read.
  expires_at timestamptz not null
);
create index if not exists live_locations_expires_idx on public.live_locations (expires_at);
create index if not exists live_locations_owner_idx on public.live_locations (owner_id);

-- Whether the signed-in student may see a share right now: its owner, or someone it was sent to
-- (the same rule as open_share), while it isn't deleted or over.
create or replace function public.can_see_share(target uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.shares s
    where s.id = target
      and s.deleted_at is null
      and (s.expires_at is null or s.expires_at > now())
      and (
        s.owner_id = (select auth.uid())
        or (
          (select auth.uid()) is not null
          and not public.is_blocked(s.owner_id)
          and (
            s.visibility = 'link'
            or exists (
              select 1 from public.chat_messages m
              where m.share_id = target and not m.hidden and public.can_use_room(m.room_id)
            )
            or exists (
              select 1 from public.direct_messages d
              where d.share_id = target and (select auth.uid()) in (d.sender_id, d.recipient_id)
            )
            or exists (select 1 from public.posts p where p.share_id = target and not p.hidden)
          )
        )
      )
  )
$$;

-- The sender's phone puts its latest point (or pauses it). Only for their own live share that
-- is still running. A point sent less than a second after the last one, with nothing new to
-- say, is ignored, so a phone stuck in a loop can't flood the table.
create or replace function public.put_live_location(
  target uuid,
  at_lat double precision,
  at_lon double precision,
  at_accuracy real default null,
  pause text default null
)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  s public.shares;
  last public.live_locations;
begin
  if me is null then
    raise exception 'Sign in to share your location.' using errcode = '42501';
  end if;
  if at_lat is null or at_lon is null or at_lat not between -90 and 90 or at_lon not between -180 and 180 then
    raise exception 'That location isn''t valid.' using errcode = '22023';
  end if;
  if pause is not null and pause not in ('user', 'background') then
    raise exception 'Unknown pause reason.' using errcode = '22023';
  end if;
  select * into s from public.shares where id = target;
  if not found or s.owner_id <> me or s.type <> 'live_location' then
    raise exception 'That live location isn''t yours.' using errcode = '42501';
  end if;
  if s.deleted_at is not null or s.expires_at is null or s.expires_at <= now() then
    raise exception 'This live location has ended.' using errcode = '22023';
  end if;

  select * into last from public.live_locations where share_id = target;
  if found
    and last.updated_at > now() - interval '1 second'
    and last.paused_reason is not distinct from pause
    and last.lat = at_lat and last.lon = at_lon then
    return last.updated_at;
  end if;

  -- Points whose share ended a while ago go now (nobody can read them anyway).
  delete from public.live_locations where expires_at < now() - interval '10 minutes';

  insert into public.live_locations (share_id, owner_id, lat, lon, accuracy, paused_reason, updated_at, expires_at)
  values (target, me, at_lat, at_lon, at_accuracy, pause, now(), s.expires_at)
  on conflict (share_id) do update
  set lat = excluded.lat, lon = excluded.lon, accuracy = excluded.accuracy,
      paused_reason = excluded.paused_reason, updated_at = excluded.updated_at, expires_at = excluded.expires_at;
  return now();
end $$;

-- The sender stops: the point is deleted at once and the share ends, so its card says so.
create or replace function public.stop_live_location(target uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
begin
  if me is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  delete from public.live_locations where share_id = target and owner_id = me;
  update public.shares
  set expires_at = now()
  where id = target and owner_id = me and type = 'live_location'
    and (expires_at is null or expires_at > now());
end $$;

-- ---------------------------------------------------------------------------------------
-- Row level security: the sender, and the people in the chat while it runs, can read the
-- point. Nobody writes the table directly: the two functions above do.
-- ---------------------------------------------------------------------------------------

alter table public.live_locations enable row level security;

drop policy if exists "Senders and their chat see a live point" on public.live_locations;
create policy "Senders and their chat see a live point" on public.live_locations
  for select to authenticated
  using (
    owner_id = (select auth.uid())
    or (expires_at > now() and public.can_see_share(share_id))
  );

revoke all on public.live_locations from anon, authenticated;
grant select on public.live_locations to authenticated;

revoke execute on function
  public.can_see_share(uuid), public.put_live_location(uuid, double precision, double precision, real, text),
  public.stop_live_location(uuid)
  from public, anon, authenticated;
grant execute on function
  public.can_see_share(uuid), public.put_live_location(uuid, double precision, double precision, real, text),
  public.stop_live_location(uuid)
  to authenticated;

-- ---------------------------------------------------------------------------------------
-- Realtime: changes to a point reach the chat's phones as they happen (Realtime applies the
-- select rule above before sending each one).
-- ---------------------------------------------------------------------------------------

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'live_locations'
     ) then
    alter publication supabase_realtime add table public.live_locations;
  end if;
end $$;
