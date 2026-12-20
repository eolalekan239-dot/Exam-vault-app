-- School Vault: student-made campus maps, with walking directions along the mapped paths.
--
-- Run after 20261218120000_suggestions_and_reports.sql: the Supabase deploy workflow runs it
-- (GitHub → Actions → Supabase deploy), or paste this whole file into the SQL Editor and press
-- Run. It is safe to run again.
--
-- What it adds:
-- * PostGIS and pgRouting, in the "extensions" schema (Supabase's default).
-- * campus_places   Pins students drop on their campus: gates, faculties, departments, lecture
--                   theatres, exam halls, the library, hostels, admin offices, medical, banks
--                   and ATMs, food, security, parking and other places.
-- * campus_nodes    The junctions of a campus's walking network.
-- * campus_paths    Walking paths students recorded on foot (walkway, footpath, road, stairs
--                   or bridge): a line between two junctions, its length in metres
--                   (cost_meters), and whether it is restricted (staff only, closed at night).
--                   A new path's ends join a junction or a path within 10 m, and it joins any
--                   path it crosses, unless one of the two is a bridge.
-- * map_reviews     One rating per student per place or path: accurate or not, with a note.
--                   Ratings set accuracy_score. Two confirmations from other students verify
--                   an entry; low ratings flag it for an admin (needs_review).
-- * map_reports     Missing or wrong places and paths. Each report is posted in the
--                   Suggestions & App Reports room with its coordinates (tag "map"), so other
--                   students can claim it and map it.
-- * campus_route()  Walking directions along the mapped, unrestricted paths with pgRouting's
--                   pgr_dijkstra. When no mapped path joins the two points it says so: it
--                   never returns a straight line instead.
-- * campus_map_status()  How complete a campus's map is: verified places, how much of the path
--                   network joins up, and the community's accuracy ratings.
--
-- Nothing in it is made up: places and paths come only from students on the campus, and the
-- app sends a path only from the phone's GPS, recorded while the student walks it.
--
-- The app reads with campus_map_data() and campus_route() (signed out too) and writes only
-- through the functions below (signed in, with a profile). Admins (public.app_admins) clear or
-- hide flagged entries with map_admin_action().

do $$
begin
  if not exists (
    select 1 from pg_attribute
    where attrelid = to_regclass('public.chat_messages') and attname = 'area' and not attisdropped
  ) then
    raise exception 'Run 20261218120000_suggestions_and_reports.sql first, then this file.';
  end if;
  if to_regprocedure('public.is_app_admin()') is null then
    raise exception 'Run 20261214120000_school_photos.sql first, then this file.';
  end if;
end $$;

-- ---------------------------------------------------------------------------------------
-- PostGIS and pgRouting
-- ---------------------------------------------------------------------------------------

create schema if not exists extensions;
create extension if not exists postgis with schema extensions;
create extension if not exists pgrouting with schema extensions;

-- A project that enabled PostGIS earlier may have put it in "public". Anywhere else, stop.
do $$
declare
  gis text;
  pgr text;
begin
  select n.nspname into gis from pg_extension e join pg_namespace n on n.oid = e.extnamespace where e.extname = 'postgis';
  select n.nspname into pgr from pg_extension e join pg_namespace n on n.oid = e.extnamespace where e.extname = 'pgrouting';
  if gis not in ('extensions', 'public') or pgr not in ('extensions', 'public') then
    raise exception 'PostGIS (in "%") and pgRouting (in "%") must be in the "extensions" or "public" schema.', gis, pgr;
  end if;
end $$;

-- The geometry type and PostGIS functions, wherever of the two they are.
set search_path = public, extensions;

-- ---------------------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------------------

create table if not exists public.campus_places (
  id uuid primary key default gen_random_uuid(),
  school_id text not null check (school_id ~ '^[a-z0-9][a-z0-9-]{1,80}$'),
  name text not null check (char_length(btrim(name)) between 2 and 80),
  kind text not null check (kind in (
    'gate', 'faculty', 'department', 'lecture_theatre', 'exam', 'library', 'hostel', 'admin',
    'medical', 'bank_atm', 'food', 'security', 'parking', 'other'
  )),
  note text not null default '' check (char_length(note) <= 300),
  lat double precision not null check (lat between -90 and 90),
  lon double precision not null check (lon between -180 and 180),
  geom geometry(Point, 4326) generated always as (st_setsrid(st_makepoint(lon, lat), 4326)) stored,
  created_by uuid default auth.uid() references public.profiles (id) on delete set null,
  updated_by uuid references public.profiles (id) on delete set null,
  accurate_count integer not null default 0,
  inaccurate_count integer not null default 0,
  -- (accurate + 1) / (ratings + 2): 0.5 with no ratings, towards 1 or 0 as ratings come in.
  accuracy_score real not null default 0.5,
  verified boolean not null default false,
  confirmed_by_admin boolean not null default false,
  needs_review boolean not null default false,
  hidden boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists campus_places_geom_idx on public.campus_places using gist (geom);
create index if not exists campus_places_school_idx on public.campus_places (school_id) where not hidden;
create index if not exists campus_places_creator_idx on public.campus_places (created_by, created_at desc);
create index if not exists campus_places_review_idx on public.campus_places (school_id) where needs_review and not hidden;

create table if not exists public.campus_nodes (
  id bigint generated always as identity primary key,
  school_id text not null check (school_id ~ '^[a-z0-9][a-z0-9-]{1,80}$'),
  geom geometry(Point, 4326) not null,
  created_at timestamptz not null default now()
);
create index if not exists campus_nodes_geom_idx on public.campus_nodes using gist (geom);
create index if not exists campus_nodes_school_idx on public.campus_nodes (school_id);

create table if not exists public.campus_paths (
  id bigint generated always as identity primary key,
  school_id text not null check (school_id ~ '^[a-z0-9][a-z0-9-]{1,80}$'),
  source_node bigint not null references public.campus_nodes (id),
  target_node bigint not null references public.campus_nodes (id),
  geom geometry(LineString, 4326) not null,
  cost_meters double precision not null check (cost_meters > 0),
  path_type text not null check (path_type in ('walkway', 'footpath', 'road', 'stairs', 'bridge')),
  is_restricted boolean not null default false,
  restriction_note text not null default '' check (char_length(restriction_note) <= 120),
  recorded_by uuid default auth.uid() references public.profiles (id) on delete set null,
  -- The recording's typical GPS accuracy (metres).
  gps_accuracy real check (gps_accuracy is null or gps_accuracy between 0 and 100),
  -- A piece of a longer path that a later path joined in the middle.
  split_from bigint,
  accurate_count integer not null default 0,
  inaccurate_count integer not null default 0,
  accuracy_score real not null default 0.5,
  verified boolean not null default false,
  confirmed_by_admin boolean not null default false,
  needs_review boolean not null default false,
  hidden boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (source_node <> target_node)
);
create index if not exists campus_paths_geom_idx on public.campus_paths using gist (geom);
create index if not exists campus_paths_school_idx on public.campus_paths (school_id) where not hidden;
create index if not exists campus_paths_source_idx on public.campus_paths (source_node);
create index if not exists campus_paths_target_idx on public.campus_paths (target_node);
create index if not exists campus_paths_recorder_idx on public.campus_paths (recorded_by, created_at desc);
create index if not exists campus_paths_review_idx on public.campus_paths (school_id) where needs_review and not hidden;

create table if not exists public.map_reviews (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  school_id text not null check (school_id ~ '^[a-z0-9][a-z0-9-]{1,80}$'),
  place_id uuid references public.campus_places (id) on delete cascade,
  path_id bigint references public.campus_paths (id) on delete cascade,
  accurate boolean not null,
  note text not null default '' check (char_length(note) <= 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (num_nonnulls(place_id, path_id) = 1)
);
create unique index if not exists map_reviews_place_user_idx on public.map_reviews (place_id, user_id) where place_id is not null;
create unique index if not exists map_reviews_path_user_idx on public.map_reviews (path_id, user_id) where path_id is not null;
create index if not exists map_reviews_user_idx on public.map_reviews (user_id, created_at desc);

create table if not exists public.map_reports (
  id uuid primary key default gen_random_uuid(),
  school_id text not null check (school_id ~ '^[a-z0-9][a-z0-9-]{1,80}$'),
  reporter_id uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  kind text not null check (kind in ('missing_place', 'missing_path', 'wrong_place', 'wrong_path', 'blocked_path')),
  name text not null default '' check (char_length(name) <= 80),
  note text not null default '' check (char_length(note) <= 300),
  lat double precision not null check (lat between -90 and 90),
  lon double precision not null check (lon between -180 and 180),
  -- The other end of a missing path.
  to_lat double precision check (to_lat is null or to_lat between -90 and 90),
  to_lon double precision check (to_lon is null or to_lon between -180 and 180),
  place_id uuid references public.campus_places (id) on delete set null,
  path_id bigint references public.campus_paths (id) on delete set null,
  status text not null default 'open' check (status in ('open', 'claimed', 'mapped', 'closed')),
  claimed_by uuid references public.profiles (id) on delete set null,
  claimed_at timestamptz,
  resolved_by uuid references public.profiles (id) on delete set null,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((to_lat is null) = (to_lon is null))
);
create index if not exists map_reports_school_idx on public.map_reports (school_id, status, created_at desc);
create index if not exists map_reports_reporter_idx on public.map_reports (reporter_id, created_at desc);

-- Who changed the map, and when: for rate limits and for tracing vandalism.
create table if not exists public.campus_map_edits (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  school_id text not null,
  action text not null check (action in (
    'place_add', 'place_edit', 'place_delete', 'path_add', 'path_delete', 'review', 'report', 'claim', 'resolve', 'admin'
  )),
  target text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists campus_map_edits_user_idx on public.campus_map_edits (user_id, action, created_at desc);

-- Map reports appear in the Suggestions & App Reports room as messages tagged "map".
alter table public.chat_messages add column if not exists map_report_id uuid references public.map_reports (id) on delete set null;
create index if not exists chat_messages_map_report_idx on public.chat_messages (map_report_id) where map_report_id is not null;
alter table public.chat_messages drop constraint if exists chat_messages_tag_check;
alter table public.chat_messages add constraint chat_messages_tag_check
  check (tag is null or tag in ('feature', 'bug', 'portal', 'study', 'map'));

insert into public.chat_rooms (id, name, description, sort) values
  ('suggestions', 'Suggestions & App Reports', 'Suggest a feature or report a bug in School Vault. The team reads every message.', -10)
on conflict (id) do nothing;

-- ---------------------------------------------------------------------------------------
-- Helpers (not callable by the app)
-- ---------------------------------------------------------------------------------------

drop trigger if exists campus_places_updated_at on public.campus_places;
create trigger campus_places_updated_at before update on public.campus_places
  for each row execute function public.set_updated_at();
drop trigger if exists campus_paths_updated_at on public.campus_paths;
create trigger campus_paths_updated_at before update on public.campus_paths
  for each row execute function public.set_updated_at();
drop trigger if exists map_reports_updated_at on public.map_reports;
create trigger map_reports_updated_at before update on public.map_reports
  for each row execute function public.set_updated_at();

-- The signed-in student, who needs a campus profile to change the map.
create or replace function public.campus_contributor()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'Sign in to add to the campus map.' using errcode = '42501', hint = 'signed_out';
  end if;
  if not exists (select 1 from public.profiles p where p.id = uid) then
    raise exception 'Finish setting up your campus account first.' using errcode = '42501', hint = 'no_profile';
  end if;
  return uid;
end $$;

create or replace function public.campus_check_school(school text)
returns void
language plpgsql
immutable
set search_path = ''
as $$
begin
  if school is null or school !~ '^[a-z0-9][a-z0-9-]{1,80}$' then
    raise exception 'Pick your school first.' using errcode = '22023', hint = 'school';
  end if;
end $$;

create or replace function public.campus_check_rate(uid uuid, act text, max_rows integer, win interval)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (
    select count(*) from public.campus_map_edits e
    where e.user_id = uid and e.action = act and e.created_at > now() - win
  ) >= max_rows then
    raise exception 'You are going a little fast. Wait a while and try again.' using errcode = 'P0001', hint = 'rate_limited';
  end if;
end $$;

create or replace function public.campus_log(uid uuid, school text, act text, what text)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.campus_map_edits (user_id, school_id, action, target) values (uid, school, act, coalesce(what, ''));
$$;

-- Ratings → counts, score, verified and the review flag. A flag is only cleared by an admin.
create or replace function public.campus_rescore(place uuid, path bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  good integer;
  bad integer;
  score real;
  low boolean;
begin
  if place is not null then
    select count(*) filter (where r.accurate), count(*) filter (where not r.accurate) into good, bad
    from public.map_reviews r where r.place_id = place;
  else
    select count(*) filter (where r.accurate), count(*) filter (where not r.accurate) into good, bad
    from public.map_reviews r where r.path_id = path;
  end if;
  score := (good + 1.0) / (good + bad + 2.0);
  low := bad >= 2 and score < 0.5;
  if place is not null then
    update public.campus_places c set
      accurate_count = good,
      inaccurate_count = bad,
      accuracy_score = score,
      needs_review = c.needs_review or low,
      verified = (c.confirmed_by_admin or (good >= 2 and score >= 0.7)) and not (c.needs_review or low)
    where c.id = place;
  else
    update public.campus_paths p set
      accurate_count = good,
      inaccurate_count = bad,
      accuracy_score = score,
      needs_review = p.needs_review or low,
      verified = (p.confirmed_by_admin or (good >= 2 and score >= 0.7)) and not (p.needs_review or low)
    where p.id = path;
  end if;
end $$;

create or replace function public.map_reviews_after_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    perform public.campus_rescore(old.place_id, old.path_id);
    return old;
  end if;
  perform public.campus_rescore(new.place_id, new.path_id);
  return new;
end $$;

drop trigger if exists map_reviews_after_change on public.map_reviews;
create trigger map_reviews_after_change after insert or update or delete on public.map_reviews
  for each row execute function public.map_reviews_after_change();

-- A junction with a visible path within `meters` of a point, nearest first.
create or replace function public.campus_node_near(school text, point geometry, meters double precision)
returns bigint
language sql
stable
security definer
set search_path = extensions, public, pg_temp
as $$
  select n.id
  from public.campus_nodes n
  where n.school_id = school
    and st_dwithin(n.geom, point, 0.0005)
    and st_distance(n.geom::geography, point::geography) <= meters
    and exists (
      select 1 from public.campus_paths p
      where not p.hidden and (p.source_node = n.id or p.target_node = n.id)
    )
  order by st_distance(n.geom::geography, point::geography)
  limit 1
$$;

create or replace function public.campus_new_node(school text, point geometry)
returns bigint
language sql
security definer
set search_path = extensions, public, pg_temp
as $$
  insert into public.campus_nodes (school_id, geom) values (school, st_setsrid(st_force2d(point), 4326)) returning id
$$;

-- Cuts a path in two at a junction on it. The first piece keeps the path's id; the second is a
-- new path with the same details and a copy of its ratings. Null when the junction is at one
-- of its ends (nothing to cut).
create or replace function public.campus_split_path(path bigint, node bigint)
returns bigint
language plpgsql
security definer
set search_path = extensions, public, pg_temp
as $$
declare
  p public.campus_paths;
  at geometry;
  f double precision;
  total double precision;
  first geometry;
  second geometry;
  added bigint;
begin
  select * into p from public.campus_paths where id = path for update;
  select geom into at from public.campus_nodes where id = node;
  if p.id is null or at is null then
    return null;
  end if;
  total := st_length(p.geom::geography);
  f := st_linelocatepoint(p.geom, at);
  if f * total < 0.5 or (1 - f) * total < 0.5 then
    return null;
  end if;
  first := st_linesubstring(p.geom, 0, f);
  second := st_linesubstring(p.geom, f, 1);
  first := st_setpoint(first, st_npoints(first) - 1, at);
  second := st_setpoint(second, 0, at);
  update public.campus_paths
  set geom = first, target_node = node, cost_meters = greatest(st_length(first::geography), 0.01)
  where id = p.id;
  insert into public.campus_paths (
    school_id, source_node, target_node, geom, cost_meters, path_type, is_restricted, restriction_note,
    recorded_by, gps_accuracy, split_from, accurate_count, inaccurate_count, accuracy_score, verified,
    confirmed_by_admin, needs_review, hidden, created_at
  ) values (
    p.school_id, node, p.target_node, second, greatest(st_length(second::geography), 0.01), p.path_type,
    p.is_restricted, p.restriction_note, p.recorded_by, p.gps_accuracy, coalesce(p.split_from, p.id),
    p.accurate_count, p.inaccurate_count, p.accuracy_score, p.verified, p.confirmed_by_admin,
    p.needs_review, p.hidden, p.created_at
  ) returning id into added;
  insert into public.map_reviews (user_id, school_id, path_id, accurate, note, created_at, updated_at)
  select r.user_id, r.school_id, added, r.accurate, r.note, r.created_at, r.updated_at
  from public.map_reviews r where r.path_id = p.id;
  return added;
end $$;

-- The junction for one end of a new path: an existing junction within `meters`, else a point
-- on an existing path within `meters` (cut there), else a new junction. `how` says which.
create or replace function public.campus_attach(school text, point geometry, meters double precision, out node bigint, out how text)
language plpgsql
security definer
set search_path = extensions, public, pg_temp
as $$
declare
  near record;
begin
  node := public.campus_node_near(school, point, meters);
  if node is not null then
    how := 'joined';
    return;
  end if;
  select p.id, st_closestpoint(p.geom, point) as at, p.source_node, p.target_node, s.geom as s_geom, t.geom as t_geom
  into near
  from public.campus_paths p
  join public.campus_nodes s on s.id = p.source_node
  join public.campus_nodes t on t.id = p.target_node
  where p.school_id = school and not p.hidden and st_dwithin(p.geom, point, 0.0005)
  order by st_distance(p.geom::geography, point::geography)
  limit 1;
  if near.id is not null and st_distance(near.at::geography, point::geography) <= meters then
    how := 'joined';
    if st_distance(near.at::geography, near.s_geom::geography) <= meters then
      node := near.source_node;
    elsif st_distance(near.at::geography, near.t_geom::geography) <= meters then
      node := near.target_node;
    else
      node := public.campus_new_node(school, near.at);
      if public.campus_split_path(near.id, node) is null then
        -- Too close to an end to cut after all: use that end.
        delete from public.campus_nodes where id = node;
        node := case
          when st_distance(near.at::geography, near.s_geom::geography) <= st_distance(near.at::geography, near.t_geom::geography)
          then near.source_node else near.target_node end;
      end if;
    end if;
    return;
  end if;
  node := public.campus_new_node(school, point);
  how := 'new';
end $$;

-- A report marked as mapped by the place or path that answers it (within 150 m of it).
create or replace function public.campus_resolve_report(uid uuid, report uuid, place uuid, path bigint)
returns boolean
language plpgsql
security definer
set search_path = extensions, public, pg_temp
as $$
declare
  rep public.map_reports;
  spot geometry;
  near boolean := false;
begin
  select * into rep from public.map_reports where id = report for update;
  if rep.id is null or rep.status in ('mapped', 'closed') then
    return false;
  end if;
  spot := st_setsrid(st_makepoint(rep.lon, rep.lat), 4326);
  if place is not null then
    select st_distance(c.geom::geography, spot::geography) <= 150 into near
    from public.campus_places c where c.id = place and c.school_id = rep.school_id and not c.hidden;
  elsif path is not null then
    select st_distance(p.geom::geography, spot::geography) <= 150 into near
    from public.campus_paths p where p.id = path and p.school_id = rep.school_id and not p.hidden;
  end if;
  if not coalesce(near, false) then
    return false;
  end if;
  update public.map_reports
  set status = 'mapped', resolved_by = uid, resolved_at = now(),
      place_id = coalesce(place, place_id), path_id = coalesce(path, path_id)
  where id = rep.id;
  perform public.campus_log(uid, rep.school_id, 'resolve', rep.id::text);
  return true;
end $$;

create or replace function public.campus_place_json(c public.campus_places, uid uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', c.id, 'name', c.name, 'kind', c.kind, 'note', c.note,
    'lat', round(c.lat::numeric, 6), 'lon', round(c.lon::numeric, 6),
    'verified', c.verified, 'needs_review', c.needs_review,
    'accuracy', round(c.accuracy_score::numeric, 2), 'reviews', c.accurate_count + c.inaccurate_count,
    'mine', uid is not null and c.created_by is not distinct from uid,
    'my_review', (select r.accurate from public.map_reviews r where r.place_id = c.id and r.user_id = uid),
    'updated_at', c.updated_at
  )
$$;

create or replace function public.campus_path_json(p public.campus_paths, uid uuid)
returns jsonb
language sql
stable
security definer
set search_path = extensions, public, pg_temp
as $$
  select jsonb_build_object(
    'id', p.id, 'type', p.path_type, 'restricted', p.is_restricted, 'restriction', p.restriction_note,
    'meters', round(p.cost_meters::numeric, 1), 'from', p.source_node, 'to', p.target_node,
    'coords', (
      select jsonb_agg(jsonb_build_array(round(st_y(d.geom)::numeric, 6), round(st_x(d.geom)::numeric, 6)) order by d.path)
      from st_dumppoints(p.geom) d
    ),
    'verified', p.verified, 'needs_review', p.needs_review,
    'accuracy', round(p.accuracy_score::numeric, 2), 'reviews', p.accurate_count + p.inaccurate_count,
    'mine', uid is not null and p.recorded_by is not distinct from uid,
    'my_review', (select r.accurate from public.map_reviews r where r.path_id = p.id and r.user_id = uid),
    'updated_at', p.updated_at
  )
$$;

create or replace function public.campus_report_json(r public.map_reports, uid uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', r.id, 'school_id', r.school_id, 'kind', r.kind, 'name', r.name, 'note', r.note,
    'lat', round(r.lat::numeric, 6), 'lon', round(r.lon::numeric, 6),
    'to_lat', round(r.to_lat::numeric, 6), 'to_lon', round(r.to_lon::numeric, 6),
    'place_id', r.place_id, 'path_id', r.path_id, 'status', r.status,
    'mine', uid is not null and r.reporter_id = uid,
    'claimed_by_me', uid is not null and r.claimed_by is not distinct from uid,
    'claimed_at', r.claimed_at, 'resolved_at', r.resolved_at, 'created_at', r.created_at
  )
$$;

-- ---------------------------------------------------------------------------------------
-- Reading the map (signed out too)
-- ---------------------------------------------------------------------------------------

-- How complete a campus's map is. score (0-100) = verified places (35) + mapped path length
-- times the share of junctions in its largest connected piece (35) + community accuracy (30).
create or replace function public.campus_map_status(school text)
returns jsonb
language plpgsql
stable
security definer
set search_path = extensions, public, pg_temp
as $$
declare
  places_total integer;
  places_verified integer;
  paths_total integer;
  paths_verified integer;
  km double precision;
  nodes_total integer := 0;
  largest integer := 0;
  pieces integer := 0;
  joined double precision := 0;
  rated integer;
  accuracy double precision;
  ratings integer;
  requests integer;
  score double precision;
  label text;
begin
  perform public.campus_check_school(school);
  select count(*), count(*) filter (where c.verified) into places_total, places_verified
  from public.campus_places c where c.school_id = school and not c.hidden;
  select count(*), count(*) filter (where p.verified), coalesce(sum(p.cost_meters), 0) / 1000.0
  into paths_total, paths_verified, km
  from public.campus_paths p where p.school_id = school and not p.hidden;
  if exists (select 1 from public.campus_paths p where p.school_id = school and not p.hidden and not p.is_restricted) then
    select coalesce(sum(n), 0), coalesce(max(n), 0), count(*) into nodes_total, largest, pieces
    from (
      select count(*) as n
      from pgr_connectedComponents(format(
        'select id, source_node as source, target_node as target, cost_meters as cost, cost_meters as reverse_cost
         from public.campus_paths where school_id = %L and not hidden and not is_restricted', school
      )) c
      group by c.component
    ) parts;
    joined := case when nodes_total > 0 then largest::double precision / nodes_total else 0 end;
  end if;
  select count(*), avg(x.score), coalesce(sum(x.n), 0) into rated, accuracy, ratings
  from (
    select c.accuracy_score as score, c.accurate_count + c.inaccurate_count as n
    from public.campus_places c where c.school_id = school and not c.hidden and c.accurate_count + c.inaccurate_count > 0
    union all
    select p.accuracy_score, p.accurate_count + p.inaccurate_count
    from public.campus_paths p where p.school_id = school and not p.hidden and p.accurate_count + p.inaccurate_count > 0
  ) x;
  select count(*) into requests from public.map_reports r where r.school_id = school and r.status in ('open', 'claimed');
  score := least(places_verified / 15.0, 1) * 35
    + least(km / 2.0, 1) * joined * 35
    + case when rated > 0 then coalesce(accuracy, 0) * least(ratings / 10.0, 1) * 30 else 0 end;
  label := case
    when places_total = 0 and paths_total = 0 then 'not_started'
    when score < 35 then 'getting_started'
    when score < 65 then 'partly_mapped'
    when score < 90 then 'well_mapped'
    else 'complete'
  end;
  return jsonb_build_object(
    'school_id', school,
    'status', label,
    'score', round(score::numeric),
    'places', places_total,
    'verified_places', places_verified,
    'paths', paths_total,
    'verified_paths', paths_verified,
    'path_km', round(km::numeric, 2),
    'junctions', nodes_total,
    'pieces', pieces,
    'connected_share', round(joined::numeric, 2),
    'accuracy', case when rated > 0 then round(accuracy::numeric, 2) end,
    'ratings', ratings,
    'open_requests', requests,
    'targets', jsonb_build_object('verified_places', 15, 'path_km', 2, 'ratings', 10)
  );
end $$;

-- Everything the app shows for a campus: its places, paths, open requests and how complete
-- the map is, with the signed-in student's own entries and ratings marked.
create or replace function public.campus_map_data(school text)
returns jsonb
language plpgsql
stable
security definer
set search_path = extensions, public, pg_temp
as $$
declare
  uid uuid := auth.uid();
begin
  perform public.campus_check_school(school);
  return jsonb_build_object(
    'school_id', school,
    'places', coalesce((
      select jsonb_agg(public.campus_place_json(c, uid) order by c.name)
      from (select * from public.campus_places where school_id = school and not hidden order by created_at limit 3000) c
    ), '[]'::jsonb),
    'paths', coalesce((
      select jsonb_agg(public.campus_path_json(p, uid) order by p.id)
      from (select * from public.campus_paths where school_id = school and not hidden order by id limit 6000) p
    ), '[]'::jsonb),
    'requests', coalesce((
      select jsonb_agg(public.campus_report_json(r, uid) order by r.created_at desc)
      from (
        select * from public.map_reports
        where school_id = school and status in ('open', 'claimed')
        order by created_at desc limit 200
      ) r
    ), '[]'::jsonb),
    'status', public.campus_map_status(school),
    'signed_in', uid is not null
  );
end $$;

-- Walking directions from one point to another along the campus's mapped paths (restricted
-- and hidden paths left out), with pgRouting's pgr_dijkstra. Each end joins the nearest path
-- within 75 m, part way along it. Returns {status: 'ok', meters, start_gap, end_gap, edges:
-- [{path_id, type, flagged, meters, coords}]} in walking order, or {status: 'no_path', reason}: no_paths
-- (nothing mapped yet), start_far or end_far (no mapped path within 75 m), not_connected.
create or replace function public.campus_route(
  school text,
  from_lat double precision,
  from_lon double precision,
  to_lat double precision,
  to_lon double precision
)
returns jsonb
language plpgsql
security definer
set search_path = extensions, public, pg_temp
as $$
declare
  max_gap constant double precision := 75;
  a geometry;
  b geometry;
  sa record;
  sb record;
  edges_sql text;
  step record;
  piece geometry;
  kind text;
  owner bigint;
  flagged boolean;
  out_edges jsonb := '[]'::jsonb;
  total double precision := 0;
  straight double precision;
  found_any boolean := false;
begin
  perform public.campus_check_school(school);
  if from_lat is null or from_lon is null or to_lat is null or to_lon is null
    or abs(from_lat) > 90 or abs(to_lat) > 90 or abs(from_lon) > 180 or abs(to_lon) > 180 then
    raise exception 'Those points aren''t on the map.' using errcode = '22023';
  end if;
  a := st_setsrid(st_makepoint(from_lon, from_lat), 4326);
  b := st_setsrid(st_makepoint(to_lon, to_lat), 4326);
  straight := st_distance(a::geography, b::geography);
  if not exists (select 1 from public.campus_paths p where p.school_id = school and not p.hidden and not p.is_restricted) then
    return jsonb_build_object('status', 'no_path', 'reason', 'no_paths', 'straight', round(straight::numeric, 1));
  end if;

  -- Each end on its nearest walkable path: which path, how far along it, and how far away.
  select q.* into sa from (
    select p.id, p.source_node, p.target_node, p.geom, p.path_type, p.needs_review,
      st_linelocatepoint(p.geom, a) as f, st_distance(p.geom::geography, a::geography) as gap
    from public.campus_paths p
    where p.school_id = school and not p.hidden and not p.is_restricted
    order by p.geom <-> a
    limit 8
  ) q order by q.gap limit 1;
  select q.* into sb from (
    select p.id, p.source_node, p.target_node, p.geom, p.path_type, p.needs_review,
      st_linelocatepoint(p.geom, b) as f, st_distance(p.geom::geography, b::geography) as gap
    from public.campus_paths p
    where p.school_id = school and not p.hidden and not p.is_restricted
    order by p.geom <-> b
    limit 8
  ) q order by q.gap limit 1;
  if sa.gap > max_gap then
    return jsonb_build_object('status', 'no_path', 'reason', 'start_far', 'gap', round(sa.gap::numeric, 1), 'straight', round(straight::numeric, 1));
  end if;
  if sb.gap > max_gap then
    return jsonb_build_object('status', 'no_path', 'reason', 'end_far', 'gap', round(sb.gap::numeric, 1), 'straight', round(straight::numeric, 1));
  end if;

  -- The network plus the two ends as junctions -1 and -2 part way along their paths, joined to
  -- it by edges -11 to -15 (pgr_dijkstra marks the end of a route with edge -1).
  edges_sql := format(
    'select id, source_node as source, target_node as target, cost_meters as cost, cost_meters as reverse_cost
       from public.campus_paths where school_id = %L and not hidden and not is_restricted
     union all select -11, -1, %s, %s::float8, %s::float8
     union all select -12, -1, %s, %s::float8, %s::float8
     union all select -13, %s, -2, %s::float8, %s::float8
     union all select -14, %s, -2, %s::float8, %s::float8',
    school,
    sa.source_node, greatest(sa.f * st_length(sa.geom::geography), 0.01), greatest(sa.f * st_length(sa.geom::geography), 0.01),
    sa.target_node, greatest((1 - sa.f) * st_length(sa.geom::geography), 0.01), greatest((1 - sa.f) * st_length(sa.geom::geography), 0.01),
    sb.source_node, greatest(sb.f * st_length(sb.geom::geography), 0.01), greatest(sb.f * st_length(sb.geom::geography), 0.01),
    sb.target_node, greatest((1 - sb.f) * st_length(sb.geom::geography), 0.01), greatest((1 - sb.f) * st_length(sb.geom::geography), 0.01)
  );
  if sa.id = sb.id then
    edges_sql := edges_sql || format(
      ' union all select -15, -1, -2, %s::float8, %s::float8',
      greatest(abs(sb.f - sa.f) * st_length(sa.geom::geography), 0.01), greatest(abs(sb.f - sa.f) * st_length(sa.geom::geography), 0.01)
    );
  end if;

  for step in
    select d.seq, d.node, d.edge from pgr_dijkstra(edges_sql, -1, -2, true) d where d.edge <> -1 order by d.seq
  loop
    found_any := true;
    if step.edge = -11 then
      piece := st_reverse(st_linesubstring(sa.geom, 0, sa.f)); owner := sa.id; kind := sa.path_type; flagged := sa.needs_review;
    elsif step.edge = -12 then
      piece := st_linesubstring(sa.geom, sa.f, 1); owner := sa.id; kind := sa.path_type; flagged := sa.needs_review;
    elsif step.edge = -13 then
      piece := st_linesubstring(sb.geom, 0, sb.f); owner := sb.id; kind := sb.path_type; flagged := sb.needs_review;
    elsif step.edge = -14 then
      piece := st_reverse(st_linesubstring(sb.geom, sb.f, 1)); owner := sb.id; kind := sb.path_type; flagged := sb.needs_review;
    elsif step.edge = -15 then
      piece := case when sa.f <= sb.f then st_linesubstring(sa.geom, sa.f, sb.f) else st_reverse(st_linesubstring(sa.geom, sb.f, sa.f)) end;
      owner := sa.id; kind := sa.path_type; flagged := sa.needs_review;
    else
      select case when p.source_node = step.node then p.geom else st_reverse(p.geom) end, p.id, p.path_type, p.needs_review
      into piece, owner, kind, flagged
      from public.campus_paths p where p.id = step.edge;
    end if;
    continue when piece is null or geometrytype(piece) <> 'LINESTRING';
    total := total + st_length(piece::geography);
    out_edges := out_edges || jsonb_build_array(jsonb_build_object(
      'path_id', owner,
      'type', kind,
      'flagged', flagged,
      'meters', round(st_length(piece::geography)::numeric, 1),
      'coords', (
        select jsonb_agg(jsonb_build_array(round(st_y(d.geom)::numeric, 6), round(st_x(d.geom)::numeric, 6)) order by d.path)
        from st_dumppoints(piece) d
      )
    ));
  end loop;

  if not found_any then
    return jsonb_build_object('status', 'no_path', 'reason', 'not_connected', 'straight', round(straight::numeric, 1));
  end if;
  return jsonb_build_object(
    'status', 'ok',
    'meters', round(total::numeric, 1),
    'start_gap', round(sa.gap::numeric, 1),
    'end_gap', round(sb.gap::numeric, 1),
    'straight', round(straight::numeric, 1),
    'edges', out_edges
  );
end $$;

-- ---------------------------------------------------------------------------------------
-- Changing the map (signed in)
-- ---------------------------------------------------------------------------------------

-- Adds a place, or changes one the student added (admins can change any). Moving a place more
-- than 25 m or renaming it clears its ratings, which were about the old one. `report` marks a
-- map request as mapped when the place answers it.
create or replace function public.campus_place_save(
  school text,
  name text,
  kind text,
  lat double precision,
  lon double precision,
  note text default '',
  place uuid default null,
  report uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = extensions, public, pg_temp
as $$
declare
  uid uuid := public.campus_contributor();
  clean text := regexp_replace(btrim(coalesce(name, '')), '\s+', ' ', 'g');
  about text := btrim(coalesce(note, ''));
  spot geometry;
  old public.campus_places;
  saved public.campus_places;
  changed boolean;
begin
  perform public.campus_check_school(school);
  if char_length(clean) < 2 or char_length(clean) > 80 then
    raise exception 'Give the place a name (2 to 80 letters).' using errcode = '22023', hint = 'name';
  end if;
  if kind is null or kind not in (
    'gate', 'faculty', 'department', 'lecture_theatre', 'exam', 'library', 'hostel', 'admin',
    'medical', 'bank_atm', 'food', 'security', 'parking', 'other'
  ) then
    raise exception 'Pick what kind of place it is.' using errcode = '22023', hint = 'kind';
  end if;
  if char_length(about) > 300 then
    raise exception 'Keep the note under 300 letters.' using errcode = '22023', hint = 'note';
  end if;
  if lat is null or lon is null or abs(lat) > 90 or abs(lon) > 180 or (lat = 0 and lon = 0) then
    raise exception 'That spot isn''t on the map.' using errcode = '22023', hint = 'point';
  end if;
  spot := st_setsrid(st_makepoint(lon, lat), 4326);
  if exists (
    select 1 from public.campus_places c
    where c.school_id = school and not c.hidden and lower(c.name) = lower(clean)
      and (place is null or c.id <> place)
      and st_dwithin(c.geom, spot, 0.001) and st_distance(c.geom::geography, spot::geography) <= 30
  ) then
    raise exception 'That place is already on the map.' using errcode = '23505', hint = 'already_mapped';
  end if;

  if place is null then
    perform public.campus_check_rate(uid, 'place_add', 40, interval '1 day');
    insert into public.campus_places (school_id, name, kind, note, lat, lon, created_by, updated_by)
    values (school, clean, kind, about, lat, lon, uid, uid)
    returning * into saved;
    perform public.campus_log(uid, school, 'place_add', saved.id::text);
  else
    select * into old from public.campus_places c where c.id = place for update;
    if old.id is null or old.hidden then
      raise exception 'That place is no longer on the map.' using errcode = 'P0002', hint = 'gone';
    end if;
    if old.school_id <> school then
      raise exception 'That place belongs to another campus.' using errcode = '22023', hint = 'school';
    end if;
    if old.created_by is distinct from uid and not public.is_app_admin() then
      raise exception 'Only the student who added this place can change it. Rate it or report it instead.' using errcode = '42501', hint = 'not_owner';
    end if;
    perform public.campus_check_rate(uid, 'place_edit', 60, interval '1 day');
    changed := lower(old.name) <> lower(clean) or st_distance(old.geom::geography, spot::geography) > 25;
    update public.campus_places c
    set name = clean, kind = campus_place_save.kind, note = about, lat = campus_place_save.lat, lon = campus_place_save.lon, updated_by = uid
    where c.id = place
    returning * into saved;
    if changed then
      delete from public.map_reviews r where r.place_id = place;
      update public.campus_places c set needs_review = false, confirmed_by_admin = false, verified = false where c.id = place
      returning * into saved;
    end if;
    perform public.campus_log(uid, school, 'place_edit', saved.id::text);
  end if;
  if report is not null then
    perform public.campus_resolve_report(uid, report, saved.id, null);
  end if;
  return public.campus_place_json(saved, uid);
end $$;

-- Takes a place off the map: the student who added it, or an admin.
create or replace function public.campus_place_delete(place uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := public.campus_contributor();
  old public.campus_places;
begin
  select * into old from public.campus_places c where c.id = place for update;
  if old.id is null or old.hidden then
    return;
  end if;
  if old.created_by is distinct from uid and not public.is_app_admin() then
    raise exception 'Only the student who added this place can remove it. Report it instead.' using errcode = '42501', hint = 'not_owner';
  end if;
  update public.campus_places c set hidden = true where c.id = place;
  perform public.campus_log(uid, old.school_id, 'place_delete', old.id::text);
end $$;

-- Adds a walking path the student recorded on foot. `points` is [[lat, lon], …] in walking
-- order (the phone's GPS track, simplified); `seconds`, `fixes` and `gps_accuracy` describe the
-- recording. Its ends join a junction or path within 10 m; it joins the paths it crosses
-- (not at a bridge); it is cut into one path per stretch between junctions.
create or replace function public.campus_path_submit(
  school text,
  points jsonb,
  path_type text,
  restricted boolean default false,
  restriction_note text default '',
  gps_accuracy real default null,
  seconds integer default null,
  fixes integer default null,
  report uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = extensions, public, pg_temp
as $$
declare
  uid uuid := public.campus_contributor();
  snap constant double precision := 10;
  item jsonb;
  pts geometry[] := '{}';
  line geometry;
  total double precision;
  i integer;
  cover geometry;
  start_node bigint;
  end_node bigint;
  start_how text;
  end_how text;
  start_geom geometry;
  end_geom geometry;
  hit record;
  cut record;
  cut_at double precision[] := '{}';
  cut_node bigint[] := '{}';
  cut_points geometry[] := '{}';
  joined integer := 0;
  bounds double precision[];
  nodes bigint[];
  piece geometry;
  piece_from geometry;
  piece_to geometry;
  ids bigint[] := '{}';
  added bigint;
  why text := btrim(coalesce(restriction_note, ''));
  mapped boolean := false;
  n bigint;
begin
  perform public.campus_check_school(school);
  if path_type is null or path_type not in ('walkway', 'footpath', 'road', 'stairs', 'bridge') then
    raise exception 'Pick what kind of path it is.' using errcode = '22023', hint = 'path_type';
  end if;
  if char_length(why) > 120 then
    raise exception 'Keep the note under 120 letters.' using errcode = '22023', hint = 'note';
  end if;
  if points is null or jsonb_typeof(points) <> 'array' or jsonb_array_length(points) < 2 or jsonb_array_length(points) > 2000 then
    raise exception 'A path needs at least 2 points from your walk.' using errcode = '22023', hint = 'points';
  end if;
  for item in select value from jsonb_array_elements(points) loop
    if jsonb_typeof(item) <> 'array' or jsonb_typeof(item -> 0) <> 'number' or jsonb_typeof(item -> 1) <> 'number'
      or abs((item ->> 0)::double precision) > 90 or abs((item ->> 1)::double precision) > 180 then
      raise exception 'Some of the path''s points aren''t on the map.' using errcode = '22023', hint = 'points';
    end if;
    pts := pts || st_setsrid(st_makepoint((item ->> 1)::double precision, (item ->> 0)::double precision), 4326);
  end loop;
  for i in 2 .. array_length(pts, 1) loop
    if st_distance(pts[i - 1]::geography, pts[i]::geography) > 400 then
      raise exception 'The GPS lost you part of the way. Record that stretch again.' using errcode = '22023', hint = 'gps_gap';
    end if;
  end loop;
  line := st_removerepeatedpoints(st_makeline(pts), 0.000001);
  if st_npoints(line) < 2 then
    raise exception 'That path is too short to add. Walk at least 10 m.' using errcode = '22023', hint = 'too_short';
  end if;
  total := st_length(line::geography);
  if total < 8 then
    raise exception 'That path is too short to add. Walk at least 10 m.' using errcode = '22023', hint = 'too_short';
  end if;
  if total > 5000 then
    raise exception 'That path is over 5 km. Record it in shorter parts.' using errcode = '22023', hint = 'too_long';
  end if;
  -- Recorded on foot: no faster than a jog, and GPS fixes all along the way.
  if seconds is null or fixes is null or seconds < total / 3.5 or fixes < greatest(3, ceil(total / 40)) then
    raise exception 'This path doesn''t look like it was recorded on foot, so it can''t be added.' using errcode = '22023', hint = 'not_walked';
  end if;
  if gps_accuracy is null or gps_accuracy > 35 then
    raise exception 'The GPS was too rough on this walk. Record it again in the open.' using errcode = '22023', hint = 'gps_rough';
  end if;
  perform public.campus_check_rate(uid, 'path_add', 40, interval '1 day');

  -- One change to a campus's network at a time.
  perform pg_advisory_xact_lock(hashtext('campus_paths:' || school));

  -- Already mapped: nearly all of it runs along mapped paths.
  select st_union(st_buffer(p.geom::geography, 6)::geometry) into cover
  from public.campus_paths p
  where p.school_id = school and not p.hidden and st_dwithin(p.geom, line, 0.0003);
  if cover is not null and st_length(st_intersection(line, cover)::geography) >= 0.85 * total then
    raise exception 'This path is already on the map.' using errcode = '23505', hint = 'already_mapped';
  end if;

  -- Its ends.
  select x.node, x.how into start_node, start_how from public.campus_attach(school, st_startpoint(line), snap) x;
  select x.node, x.how into end_node, end_how from public.campus_attach(school, st_endpoint(line), snap) x;
  if start_node = end_node then
    raise exception 'A path has to lead from one place to another. Stop recording at the far end next time.' using errcode = '22023', hint = 'loop';
  end if;
  select geom into start_geom from public.campus_nodes where id = start_node;
  select geom into end_geom from public.campus_nodes where id = end_node;
  line := st_setpoint(line, 0, start_geom);
  line := st_setpoint(line, st_npoints(line) - 1, end_geom);
  total := st_length(line::geography);

  -- Where it crosses mapped paths (away from its ends), unless one of the two is a bridge.
  if path_type <> 'bridge' then
    for hit in
      select (st_dump(st_intersection(line, p.geom))).geom as g
      from public.campus_paths p
      where p.school_id = school and not p.hidden and p.path_type <> 'bridge' and st_intersects(line, p.geom)
    loop
      continue when geometrytype(hit.g) <> 'POINT';
      continue when st_linelocatepoint(line, hit.g) * total < snap or (1 - st_linelocatepoint(line, hit.g)) * total < snap;
      cut_points := cut_points || hit.g;
    end loop;
  end if;
  for cut in
    select g, st_linelocatepoint(line, g) as f from unnest(cut_points) g order by 2
  loop
    -- Two crossings closer than 3 m are one junction.
    continue when array_length(cut_at, 1) is not null and (cut.f - cut_at[array_length(cut_at, 1)]) * total < 3;
    select x.node into n from public.campus_attach(school, cut.g, 3) x;
    continue when n = start_node or n = end_node or n = any(cut_node);
    cut_at := cut_at || cut.f;
    cut_node := cut_node || n;
    joined := joined + 1;
  end loop;

  -- One path per stretch between junctions.
  bounds := array[0::double precision] || cut_at || array[1::double precision];
  nodes := array[start_node] || cut_node || array[end_node];
  for i in 1 .. array_length(bounds, 1) - 1 loop
    continue when nodes[i] = nodes[i + 1];
    piece := st_linesubstring(line, bounds[i], bounds[i + 1]);
    continue when geometrytype(piece) <> 'LINESTRING' or st_length(piece::geography) < 1;
    select geom into piece_from from public.campus_nodes where id = nodes[i];
    select geom into piece_to from public.campus_nodes where id = nodes[i + 1];
    piece := st_setpoint(piece, 0, piece_from);
    piece := st_setpoint(piece, st_npoints(piece) - 1, piece_to);
    insert into public.campus_paths (
      school_id, source_node, target_node, geom, cost_meters, path_type, is_restricted, restriction_note, recorded_by, gps_accuracy
    ) values (
      school, nodes[i], nodes[i + 1], piece, greatest(st_length(piece::geography), 0.01), path_type,
      coalesce(restricted, false), why, uid, campus_path_submit.gps_accuracy
    ) returning id into added;
    ids := ids || added;
  end loop;
  if array_length(ids, 1) is null then
    raise exception 'That path is too short to add. Walk at least 10 m.' using errcode = '22023', hint = 'too_short';
  end if;
  perform public.campus_log(uid, school, 'path_add', array_to_string(ids, ','));
  if report is not null then
    mapped := public.campus_resolve_report(uid, report, null, ids[1]);
  end if;
  return jsonb_build_object(
    'ids', to_jsonb(ids),
    'meters', round(total::numeric, 1),
    'start', start_how,
    'end', end_how,
    'joined', joined,
    'report_mapped', mapped,
    'paths', (select jsonb_agg(public.campus_path_json(p, uid) order by p.id) from public.campus_paths p where p.id = any(ids))
  );
end $$;

-- Takes a path off the map: the student who recorded it, or an admin.
create or replace function public.campus_path_hide(path bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := public.campus_contributor();
  old public.campus_paths;
begin
  select * into old from public.campus_paths p where p.id = path for update;
  if old.id is null or old.hidden then
    return;
  end if;
  if old.recorded_by is distinct from uid and not public.is_app_admin() then
    raise exception 'Only the student who recorded this path can remove it. Report it instead.' using errcode = '42501', hint = 'not_owner';
  end if;
  update public.campus_paths p set hidden = true where p.id = path;
  perform public.campus_log(uid, old.school_id, 'path_delete', old.id::text);
end $$;

-- Rates places and paths as accurate or not (one rating each per student; rating again changes
-- it). Students can't rate what they added. Returns the new ratings of what was rated.
create or replace function public.map_review_submit(
  school text,
  accurate boolean,
  place_ids uuid[] default '{}',
  path_ids bigint[] default '{}',
  note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = extensions, public, pg_temp
as $$
declare
  uid uuid := public.campus_contributor();
  about text := left(btrim(coalesce(note, '')), 200);
  place_list uuid[] := array(select distinct x from unnest(coalesce(place_ids, '{}')) x where x is not null);
  path_list bigint[] := array(select distinct x from unnest(coalesce(path_ids, '{}')) x where x is not null);
  saved integer := 0;
  own integer := 0;
  c public.campus_places;
  p public.campus_paths;
begin
  perform public.campus_check_school(school);
  if accurate is null then
    raise exception 'Say whether it was right.' using errcode = '22023';
  end if;
  if coalesce(array_length(place_list, 1), 0) + coalesce(array_length(path_list, 1), 0) = 0
    or coalesce(array_length(place_list, 1), 0) + coalesce(array_length(path_list, 1), 0) > 80 then
    raise exception 'Nothing to rate.' using errcode = '22023';
  end if;
  perform public.campus_check_rate(uid, 'review', 300, interval '1 day');
  for c in select * from public.campus_places where id = any(place_list) and school_id = school and not hidden loop
    if c.created_by is not distinct from uid then
      own := own + 1;
      continue;
    end if;
    insert into public.map_reviews (user_id, school_id, place_id, accurate, note)
    values (uid, school, c.id, map_review_submit.accurate, about)
    on conflict (place_id, user_id) where place_id is not null
    do update set accurate = excluded.accurate, note = excluded.note, updated_at = now();
    saved := saved + 1;
  end loop;
  for p in select * from public.campus_paths where id = any(path_list) and school_id = school and not hidden loop
    if p.recorded_by is not distinct from uid then
      own := own + 1;
      continue;
    end if;
    insert into public.map_reviews (user_id, school_id, path_id, accurate, note)
    values (uid, school, p.id, map_review_submit.accurate, about)
    on conflict (path_id, user_id) where path_id is not null
    do update set accurate = excluded.accurate, note = excluded.note, updated_at = now();
    saved := saved + 1;
  end loop;
  if saved = 0 and own > 0 then
    raise exception 'You can''t rate what you added yourself. Ask a classmate to check it.' using errcode = '42501', hint = 'own_entry';
  end if;
  if saved > 0 then
    perform public.campus_log(uid, school, 'review', saved::text);
  end if;
  return jsonb_build_object(
    'saved', saved,
    'skipped_own', own,
    'places', coalesce((select jsonb_agg(public.campus_place_json(x, uid)) from public.campus_places x where x.id = any(place_list)), '[]'::jsonb),
    'paths', coalesce((select jsonb_agg(public.campus_path_json(x, uid)) from public.campus_paths x where x.id = any(path_list)), '[]'::jsonb)
  );
end $$;

-- Reports a missing or wrong place or path, and posts it in the Suggestions & App Reports room
-- (tag "map", area "campus_map") with its coordinates, so other students can claim and map it.
-- A wrong or blocked report flags its place or path for review. `label` names the campus in
-- the message, like "FUL Lokoja".
create or replace function public.map_report_create(
  school text,
  kind text,
  lat double precision,
  lon double precision,
  name text default '',
  note text default '',
  to_lat double precision default null,
  to_lon double precision default null,
  place uuid default null,
  path bigint default null,
  label text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = extensions, public, pg_temp
as $$
declare
  uid uuid := public.campus_contributor();
  what text := regexp_replace(btrim(coalesce(name, '')), '\s+', ' ', 'g');
  about text := btrim(coalesce(note, ''));
  campus text := left(regexp_replace(btrim(coalesce(label, '')), '\s+', ' ', 'g'), 60);
  rep public.map_reports;
  title text;
  body text;
  message uuid;
  coords text;
begin
  perform public.campus_check_school(school);
  if kind is null or kind not in ('missing_place', 'missing_path', 'wrong_place', 'wrong_path', 'blocked_path') then
    raise exception 'Pick what is missing or wrong.' using errcode = '22023', hint = 'kind';
  end if;
  if lat is null or lon is null or abs(lat) > 90 or abs(lon) > 180 or (lat = 0 and lon = 0) then
    raise exception 'That spot isn''t on the map.' using errcode = '22023', hint = 'point';
  end if;
  if (to_lat is null) <> (to_lon is null) or abs(coalesce(to_lat, 0)) > 90 or abs(coalesce(to_lon, 0)) > 180 then
    raise exception 'The other end isn''t on the map.' using errcode = '22023', hint = 'point';
  end if;
  if char_length(what) > 80 or char_length(about) > 300 then
    raise exception 'Keep the name under 80 letters and the note under 300.' using errcode = '22023', hint = 'note';
  end if;
  if kind = 'missing_place' and char_length(what) < 2 then
    raise exception 'Name the place that is missing.' using errcode = '22023', hint = 'name';
  end if;
  if place is not null and not exists (select 1 from public.campus_places c where c.id = place and c.school_id = school) then
    place := null;
  end if;
  if path is not null and not exists (select 1 from public.campus_paths p where p.id = path and p.school_id = school) then
    path := null;
  end if;
  perform public.campus_check_rate(uid, 'report', 12, interval '1 hour');

  insert into public.map_reports (school_id, reporter_id, kind, name, note, lat, lon, to_lat, to_lon, place_id, path_id)
  values (school, uid, kind, what, about, lat, lon, to_lat, to_lon, place, path)
  returning * into rep;
  if kind = 'wrong_place' and place is not null then
    update public.campus_places c set needs_review = true, verified = false where c.id = place;
  elsif kind in ('wrong_path', 'blocked_path') and path is not null then
    update public.campus_paths p set needs_review = true, verified = false where p.id = path;
  end if;

  title := case kind
    when 'missing_place' then 'Missing place'
    when 'missing_path' then 'Missing walking path'
    when 'wrong_place' then 'Place in the wrong spot'
    when 'wrong_path' then 'Wrong walking path'
    else 'Blocked path'
  end;
  coords := case
    when to_lat is not null then format('From %s, %s to %s, %s', round(lat::numeric, 5), round(lon::numeric, 5), round(to_lat::numeric, 5), round(to_lon::numeric, 5))
    else format('Near %s, %s', round(lat::numeric, 5), round(lon::numeric, 5))
  end;
  body := 'Map request · ' || title || case when what <> '' then ': ' || what else '' end
    || E'\n' || case when campus <> '' then campus || ' campus · ' else '' end || coords
    || case when about <> '' then E'\n' || about else '' end
    || E'\nOpen it on the campus map in School Vault to claim it and map it.';
  insert into public.chat_messages (room_id, author_id, body, link_url, tag, area, map_report_id)
  values (
    'suggestions', uid, body,
    format('https://www.openstreetmap.org/?mlat=%s&mlon=%s#map=19/%s/%s', round(lat::numeric, 6), round(lon::numeric, 6), round(lat::numeric, 6), round(lon::numeric, 6)),
    'map', 'campus_map', rep.id
  )
  returning id into message;
  perform public.campus_log(uid, school, 'report', rep.id::text);
  return public.campus_report_json(rep, uid) || jsonb_build_object('message_id', message);
end $$;

-- Claims a map request ("I'll map it"). A claim left for 3 days can be taken over.
create or replace function public.map_report_claim(report uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := public.campus_contributor();
  rep public.map_reports;
begin
  select * into rep from public.map_reports r where r.id = report for update;
  if rep.id is null then
    raise exception 'That request is no longer there.' using errcode = 'P0002', hint = 'gone';
  end if;
  if rep.status in ('mapped', 'closed') then
    raise exception 'That request is already done.' using errcode = '22023', hint = 'done';
  end if;
  if rep.status = 'claimed' and rep.claimed_by is distinct from uid and rep.claimed_at > now() - interval '3 days' then
    raise exception 'Someone is already mapping this.' using errcode = '22023', hint = 'taken';
  end if;
  perform public.campus_check_rate(uid, 'claim', 30, interval '1 day');
  update public.map_reports r set status = 'claimed', claimed_by = uid, claimed_at = now() where r.id = report
  returning * into rep;
  perform public.campus_log(uid, rep.school_id, 'claim', rep.id::text);
  return public.campus_report_json(rep, uid);
end $$;

-- Finishes a map request: 'mapped' with the place or path that answers it (within 150 m),
-- 'release' to hand back a claim, or 'close' (the reporter or an admin) when it isn't needed.
create or replace function public.map_report_resolve(report uuid, outcome text, place uuid default null, path bigint default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := public.campus_contributor();
  rep public.map_reports;
begin
  select * into rep from public.map_reports r where r.id = report;
  if rep.id is null then
    raise exception 'That request is no longer there.' using errcode = 'P0002', hint = 'gone';
  end if;
  if outcome = 'mapped' then
    if not public.campus_resolve_report(uid, report, place, path) then
      raise exception 'Add the place or path near the request first.' using errcode = '22023', hint = 'not_near';
    end if;
  elsif outcome = 'release' then
    if rep.claimed_by is distinct from uid or rep.status <> 'claimed' then
      raise exception 'You haven''t claimed this request.' using errcode = '42501', hint = 'not_claimer';
    end if;
    update public.map_reports r set status = 'open', claimed_by = null, claimed_at = null where r.id = report;
  elsif outcome = 'close' then
    if rep.reporter_id is distinct from uid and not public.is_app_admin() then
      raise exception 'Only the student who asked, or an admin, can close this request.' using errcode = '42501', hint = 'not_reporter';
    end if;
    update public.map_reports r set status = 'closed', resolved_by = uid, resolved_at = now() where r.id = report;
    perform public.campus_log(uid, rep.school_id, 'resolve', rep.id::text);
  else
    raise exception 'Unknown outcome.' using errcode = '22023';
  end if;
  select * into rep from public.map_reports r where r.id = report;
  return public.campus_report_json(rep, uid);
end $$;

-- ---------------------------------------------------------------------------------------
-- Admin review of flagged entries
-- ---------------------------------------------------------------------------------------

-- Flagged places and paths (low ratings or a wrong/blocked report), with the notes from
-- inaccurate ratings and open reports. Admins only.
create or replace function public.map_review_queue(school text default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = extensions, public, pg_temp
as $$
begin
  if not public.is_app_admin() then
    raise exception 'Only School Vault admins can review the campus maps.' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'places', coalesce((
      select jsonb_agg(public.campus_place_json(c, null) || jsonb_build_object(
        'school_id', c.school_id,
        'notes', coalesce((
          select jsonb_agg(n.note order by n.at desc) from (
            select r.note, r.updated_at as at from public.map_reviews r where r.place_id = c.id and not r.accurate and r.note <> ''
            union all
            select coalesce(nullif(m.note, ''), m.kind), m.created_at from public.map_reports m where m.place_id = c.id and m.status in ('open', 'claimed')
            order by 2 desc limit 6
          ) n
        ), '[]'::jsonb)
      ) order by c.updated_at desc)
      from public.campus_places c
      where c.needs_review and not c.hidden and (school is null or c.school_id = school)
    ), '[]'::jsonb),
    'paths', coalesce((
      select jsonb_agg(public.campus_path_json(p, null) || jsonb_build_object(
        'school_id', p.school_id,
        'notes', coalesce((
          select jsonb_agg(n.note order by n.at desc) from (
            select r.note, r.updated_at as at from public.map_reviews r where r.path_id = p.id and not r.accurate and r.note <> ''
            union all
            select coalesce(nullif(m.note, ''), m.kind), m.created_at from public.map_reports m where m.path_id = p.id and m.status in ('open', 'claimed')
            order by 2 desc limit 6
          ) n
        ), '[]'::jsonb)
      ) order by p.updated_at desc)
      from public.campus_paths p
      where p.needs_review and not p.hidden and (school is null or p.school_id = school)
    ), '[]'::jsonb)
  );
end $$;

-- 'keep' (it is right: clears the flag and confirms it), 'hide' (takes it off the map) or
-- 'restore'. Open wrong/blocked reports about it are closed. Admins only.
create or replace function public.map_admin_action(action text, place uuid default null, path bigint default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  school text;
begin
  if not public.is_app_admin() then
    raise exception 'Only School Vault admins can review the campus maps.' using errcode = '42501';
  end if;
  if action not in ('keep', 'hide', 'restore') or num_nonnulls(place, path) <> 1 then
    raise exception 'Unknown review action.' using errcode = '22023';
  end if;
  if place is not null then
    update public.campus_places c set
      needs_review = case when action = 'keep' then false else c.needs_review end,
      confirmed_by_admin = case when action = 'keep' then true else c.confirmed_by_admin end,
      verified = case when action = 'keep' then true else c.verified end,
      hidden = case when action = 'hide' then true when action = 'restore' then false else c.hidden end
    where c.id = place
    returning c.school_id into school;
    update public.map_reports m set status = 'closed', resolved_by = uid, resolved_at = now()
    where m.place_id = place and m.kind = 'wrong_place' and m.status in ('open', 'claimed') and action <> 'restore';
  else
    update public.campus_paths p set
      needs_review = case when action = 'keep' then false else p.needs_review end,
      confirmed_by_admin = case when action = 'keep' then true else p.confirmed_by_admin end,
      verified = case when action = 'keep' then true else p.verified end,
      hidden = case when action = 'hide' then true when action = 'restore' then false else p.hidden end
    where p.id = path
    returning p.school_id into school;
    update public.map_reports m set status = 'closed', resolved_by = uid, resolved_at = now()
    where m.path_id = path and m.kind in ('wrong_path', 'blocked_path') and m.status in ('open', 'claimed') and action <> 'restore';
  end if;
  if school is not null and uid is not null and exists (select 1 from public.profiles pr where pr.id = uid) then
    perform public.campus_log(uid, school, 'admin', coalesce(place::text, path::text));
  end if;
end $$;

-- ---------------------------------------------------------------------------------------
-- Row level security and grants
-- ---------------------------------------------------------------------------------------

alter table public.campus_places enable row level security;
alter table public.campus_nodes enable row level security;
alter table public.campus_paths enable row level security;
alter table public.map_reviews enable row level security;
alter table public.map_reports enable row level security;
alter table public.campus_map_edits enable row level security;

drop policy if exists "Campus places are public" on public.campus_places;
create policy "Campus places are public" on public.campus_places
  for select to anon, authenticated using (not hidden);
drop policy if exists "Campus junctions are public" on public.campus_nodes;
create policy "Campus junctions are public" on public.campus_nodes
  for select to anon, authenticated using (true);
drop policy if exists "Campus paths are public" on public.campus_paths;
create policy "Campus paths are public" on public.campus_paths
  for select to anon, authenticated using (not hidden);
drop policy if exists "Students see their own map ratings" on public.map_reviews;
create policy "Students see their own map ratings" on public.map_reviews
  for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "Signed-in students see map requests" on public.map_reports;
create policy "Signed-in students see map requests" on public.map_reports
  for select to authenticated using (true);
-- campus_map_edits: no policies. Only the functions above write it.

-- The app changes the map only through the functions above.
revoke insert, update, delete, truncate on public.campus_places, public.campus_nodes, public.campus_paths,
  public.map_reviews, public.map_reports from anon, authenticated;
revoke all on public.campus_map_edits from anon, authenticated;
revoke all on public.map_reviews, public.map_reports from anon;
grant select on public.campus_places, public.campus_nodes, public.campus_paths to anon, authenticated;
grant select on public.map_reviews, public.map_reports to authenticated;

revoke execute on function
  public.campus_contributor(),
  public.campus_check_school(text),
  public.campus_check_rate(uuid, text, integer, interval),
  public.campus_log(uuid, text, text, text),
  public.campus_rescore(uuid, bigint),
  public.map_reviews_after_change(),
  public.campus_node_near(text, geometry, double precision),
  public.campus_new_node(text, geometry),
  public.campus_split_path(bigint, bigint),
  public.campus_attach(text, geometry, double precision),
  public.campus_resolve_report(uuid, uuid, uuid, bigint),
  public.campus_place_json(public.campus_places, uuid),
  public.campus_path_json(public.campus_paths, uuid),
  public.campus_report_json(public.map_reports, uuid)
from public, anon, authenticated;

revoke execute on function
  public.campus_map_status(text),
  public.campus_map_data(text),
  public.campus_route(text, double precision, double precision, double precision, double precision)
from public;
grant execute on function
  public.campus_map_status(text),
  public.campus_map_data(text),
  public.campus_route(text, double precision, double precision, double precision, double precision)
to anon, authenticated;

revoke execute on function
  public.campus_place_save(text, text, text, double precision, double precision, text, uuid, uuid),
  public.campus_place_delete(uuid),
  public.campus_path_submit(text, jsonb, text, boolean, text, real, integer, integer, uuid),
  public.campus_path_hide(bigint),
  public.map_review_submit(text, boolean, uuid[], bigint[], text),
  public.map_report_create(text, text, double precision, double precision, text, text, double precision, double precision, uuid, bigint, text),
  public.map_report_claim(uuid),
  public.map_report_resolve(uuid, text, uuid, bigint),
  public.map_review_queue(text),
  public.map_admin_action(text, uuid, bigint)
from public, anon;
grant execute on function
  public.campus_place_save(text, text, text, double precision, double precision, text, uuid, uuid),
  public.campus_place_delete(uuid),
  public.campus_path_submit(text, jsonb, text, boolean, text, real, integer, integer, uuid),
  public.campus_path_hide(bigint),
  public.map_review_submit(text, boolean, uuid[], bigint[], text),
  public.map_report_create(text, text, double precision, double precision, text, text, double precision, double precision, uuid, bigint, text),
  public.map_report_claim(uuid),
  public.map_report_resolve(uuid, text, uuid, bigint),
  public.map_review_queue(text),
  public.map_admin_action(text, uuid, bigint)
to authenticated;

notify pgrst, 'reload schema';
