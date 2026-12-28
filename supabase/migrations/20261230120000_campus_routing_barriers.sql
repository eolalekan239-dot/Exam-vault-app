-- School Vault: walls, fences and water on the campus map, and paths admins draw, so walking
-- directions never send a student through a wall or across a stream to reach a path.
--
-- Run after 20261220120000_campus_mapping.sql: the Supabase deploy workflow runs it
-- (GitHub → Actions → Supabase deploy), or paste this whole file into the SQL Editor and press
-- Run. It is safe to run again. It changes no saved place, path or rating.
--
-- What it adds:
-- * campus_barriers       Walls and fences (lines), water (a stream as a line, a pond as an
--                         area), buildings and private areas (areas) that admins draw on a
--                         campus.
-- * campus_paths.source   'walked' (a student recorded it on foot) or 'drawn' (an admin drew it
--                         point by point). Every path saved before this file is 'walked'.
-- * campus_route()        The same answers as before, and: each end joins the nearest of its 8
--                         nearest paths that it can reach without crossing a wall, fence or
--                         water, or passing through a building or private area (the one the
--                         student or the place is in doesn't count; the student's first 15 m
--                         aren't checked, for GPS error). When every path within 75 m is behind
--                         one, it says start_blocked or end_blocked.
-- * campus_path_draw()    Admins draw a path on the map (walkway, footpath, road, stairs or
--                         bridge). It joins the map like a walked path, must touch the map at an
--                         end or where it crosses a path, and can't cross a wall or fence, or
--                         water unless it is a bridge.
-- * campus_barrier_add() and campus_barrier_hide()   Admins add and remove barriers.
-- * campus_map_data()     Also returns the campus's barriers.
--
-- Student walks are checked exactly as before (campus_path_submit isn't changed).
-- Rolling back: see the end of this file.

do $$
begin
  if to_regclass('public.campus_paths') is null
    or to_regprocedure('public.campus_route(text, double precision, double precision, double precision, double precision)') is null then
    raise exception 'Run 20261220120000_campus_mapping.sql first, then this file.';
  end if;
  if to_regprocedure('public.is_app_admin()') is null then
    raise exception 'Run 20261214120000_school_photos.sql first, then this file.';
  end if;
end $$;

-- The geometry type and PostGIS functions, wherever of the two they are.
set search_path = public, extensions;

-- ---------------------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------------------

create table if not exists public.campus_barriers (
  id bigint generated always as identity primary key,
  school_id text not null check (school_id ~ '^[a-z0-9][a-z0-9-]{1,80}$'),
  kind text not null check (kind in ('wall', 'fence', 'water', 'building', 'private')),
  geom geometry(Geometry, 4326) not null check (geometrytype(geom) in ('LINESTRING', 'POLYGON') and st_isvalid(geom)),
  note text not null default '' check (char_length(note) <= 120),
  added_by uuid default auth.uid() references public.profiles (id) on delete set null,
  hidden boolean not null default false,
  created_at timestamptz not null default now(),
  -- Walls and fences are lines (leave a gap where a gate is); buildings and private areas are
  -- areas; water is either.
  check (
    (kind in ('wall', 'fence') and geometrytype(geom) = 'LINESTRING')
    or (kind in ('building', 'private') and geometrytype(geom) = 'POLYGON')
    or kind = 'water'
  )
);
create index if not exists campus_barriers_geom_idx on public.campus_barriers using gist (geom);
create index if not exists campus_barriers_school_idx on public.campus_barriers (school_id) where not hidden;

alter table public.campus_paths add column if not exists source text not null default 'walked';
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'campus_paths_source_check' and conrelid = 'public.campus_paths'::regclass
  ) then
    alter table public.campus_paths add constraint campus_paths_source_check check (source in ('walked', 'drawn'));
  end if;
end $$;

-- ---------------------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------------------

-- Whether the straight walk from `here` to `onto` (the nearest point of a path) is clear: it
-- crosses no wall, fence or stream, and passes through no pond, building or private area. An
-- area that `here` or `onto` is inside doesn't count (the student or the place is in it, or the
-- path itself runs into it).
create or replace function public.campus_clear_line(school text, here geometry, onto geometry)
returns boolean
language sql
stable
security definer
set search_path = extensions, public, pg_temp
as $$
  select st_dwithin(here::geography, onto::geography, 0.5) or not exists (
    select 1
    from public.campus_barriers x
    where x.school_id = school
      and not x.hidden
      and st_intersects(x.geom, st_makeline(here, onto))
      and case
        when geometrytype(x.geom) = 'LINESTRING' then st_crosses(st_makeline(here, onto), x.geom)
        else st_relate(st_makeline(here, onto), x.geom, 'T********')
          and not st_contains(x.geom, here)
          and not st_contains(x.geom, onto)
      end
  )
$$;

create or replace function public.campus_barrier_json(x public.campus_barriers)
returns jsonb
language sql
stable
security definer
set search_path = extensions, public, pg_temp
as $$
  select jsonb_build_object(
    'id', x.id,
    'kind', x.kind,
    'area', geometrytype(x.geom) = 'POLYGON',
    'note', x.note,
    -- [[lat, lon], …]; an area's outline without its closing point.
    'coords', (
      select jsonb_agg(jsonb_build_array(round(st_y(d.geom)::numeric, 6), round(st_x(d.geom)::numeric, 6)) order by d.path)
      from st_dumppoints(case when geometrytype(x.geom) = 'POLYGON' then st_removepoint(st_exteriorring(x.geom), st_npoints(st_exteriorring(x.geom)) - 1) else x.geom end) d
    )
  )
$$;

-- Cuts a path in two at a junction on it. The first piece keeps the path's id; the second is a
-- new path with the same details and a copy of its ratings. Null when the junction is at one
-- of its ends (nothing to cut). (As in 20261220120000_campus_mapping.sql, and the second piece
-- keeps the path's source.)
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
    confirmed_by_admin, needs_review, hidden, created_at, source
  ) values (
    p.school_id, node, p.target_node, second, greatest(st_length(second::geography), 0.01), p.path_type,
    p.is_restricted, p.restriction_note, p.recorded_by, p.gps_accuracy, coalesce(p.split_from, p.id),
    p.accurate_count, p.inaccurate_count, p.accuracy_score, p.verified, p.confirmed_by_admin,
    p.needs_review, p.hidden, p.created_at, p.source
  ) returning id into added;
  insert into public.map_reviews (user_id, school_id, path_id, accurate, note, created_at, updated_at)
  select r.user_id, r.school_id, added, r.accurate, r.note, r.created_at, r.updated_at
  from public.map_reviews r where r.path_id = p.id;
  return added;
end $$;

-- A path as the app reads it (as before, with where it came from: walked or drawn).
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
    'updated_at', p.updated_at,
    'source', p.source
  )
$$;

-- ---------------------------------------------------------------------------------------
-- Reading the map (signed out too)
-- ---------------------------------------------------------------------------------------

-- Everything the app shows for a campus: its places, paths, barriers, open requests and how
-- complete the map is, with the signed-in student's own entries and ratings marked.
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
    'barriers', coalesce((
      select jsonb_agg(public.campus_barrier_json(x) order by x.id)
      from (select * from public.campus_barriers where school_id = school and not hidden order by id limit 2000) x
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
-- within 75 m that it can reach in a straight line without crossing a barrier (see
-- campus_clear_line; the start's first 15 m aren't checked, for GPS error), part way along it.
-- Returns {status: 'ok', meters, start_gap, end_gap, edges: [{path_id, type, flagged, meters,
-- coords}]} in walking order, or {status: 'no_path', reason}: no_paths (nothing mapped yet),
-- start_far or end_far (no mapped path within 75 m), start_blocked or end_blocked (every path
-- within 75 m is across a wall, fence or water), not_connected.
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
  start_slack constant double precision := 15;
  a geometry;
  b geometry;
  sa record;
  sb record;
  nearest double precision;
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

  -- The start on the nearest of its 8 nearest walkable paths that it can walk to.
  select q.* into sa from (
    select p.id, p.source_node, p.target_node, p.geom, p.path_type, p.needs_review,
      st_linelocatepoint(p.geom, a) as f, st_distance(p.geom::geography, a::geography) as gap,
      st_closestpoint(p.geom, a) as at
    from public.campus_paths p
    where p.school_id = school and not p.hidden and not p.is_restricted
    order by p.geom <-> a
    limit 8
  ) q
  where q.gap <= max_gap and (q.gap <= start_slack or public.campus_clear_line(school, a, q.at))
  order by q.gap
  limit 1;
  if not found then
    select min(st_distance(p.geom::geography, a::geography)) into nearest from (
      select p.geom from public.campus_paths p
      where p.school_id = school and not p.hidden and not p.is_restricted
      order by p.geom <-> a limit 8
    ) p;
    return jsonb_build_object(
      'status', 'no_path', 'reason', case when nearest <= max_gap then 'start_blocked' else 'start_far' end,
      'gap', round(nearest::numeric, 1), 'straight', round(straight::numeric, 1)
    );
  end if;

  -- The place on the nearest of its 8 nearest walkable paths that can be walked to from it.
  select q.* into sb from (
    select p.id, p.source_node, p.target_node, p.geom, p.path_type, p.needs_review,
      st_linelocatepoint(p.geom, b) as f, st_distance(p.geom::geography, b::geography) as gap,
      st_closestpoint(p.geom, b) as at
    from public.campus_paths p
    where p.school_id = school and not p.hidden and not p.is_restricted
    order by p.geom <-> b
    limit 8
  ) q
  where q.gap <= max_gap and public.campus_clear_line(school, b, q.at)
  order by q.gap
  limit 1;
  if not found then
    select min(st_distance(p.geom::geography, b::geography)) into nearest from (
      select p.geom from public.campus_paths p
      where p.school_id = school and not p.hidden and not p.is_restricted
      order by p.geom <-> b limit 8
    ) p;
    return jsonb_build_object(
      'status', 'no_path', 'reason', case when nearest <= max_gap then 'end_blocked' else 'end_far' end,
      'gap', round(nearest::numeric, 1), 'straight', round(straight::numeric, 1)
    );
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
-- Admin map tools (signed in, School Vault admins only)
-- ---------------------------------------------------------------------------------------

-- [[lat, lon], …] → points, or the reason it can't be read.
create or replace function public.campus_points(points jsonb, least_points integer, most_points integer)
returns geometry[]
language plpgsql
immutable
set search_path = extensions, public, pg_temp
as $$
declare
  item jsonb;
  pts geometry[] := '{}';
begin
  if points is null or jsonb_typeof(points) <> 'array' or jsonb_array_length(points) < least_points or jsonb_array_length(points) > most_points then
    raise exception 'Tap at least % points on the map (and no more than %).', least_points, most_points using errcode = '22023', hint = 'points';
  end if;
  for item in select value from jsonb_array_elements(points) loop
    if jsonb_typeof(item) <> 'array' or jsonb_typeof(item -> 0) <> 'number' or jsonb_typeof(item -> 1) <> 'number'
      or abs((item ->> 0)::double precision) > 90 or abs((item ->> 1)::double precision) > 180 then
      raise exception 'Some of the points aren''t on the map.' using errcode = '22023', hint = 'points';
    end if;
    pts := pts || st_setsrid(st_makepoint((item ->> 1)::double precision, (item ->> 0)::double precision), 4326);
  end loop;
  return pts;
end $$;

-- The admin, or why not.
create or replace function public.campus_map_admin()
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  uid uuid := public.campus_contributor();
begin
  if not public.is_app_admin() then
    raise exception 'Only School Vault admins can draw on the campus map. Record the path on foot instead.' using errcode = '42501', hint = 'not_admin';
  end if;
  return uid;
end $$;

-- Draws a path on the map point by point (an admin, from the satellite view or knowing the
-- campus). `points` is [[lat, lon], …] in order, a point at least every 150 m. Like a walked
-- path, its ends join a junction or path within 10 m and it joins the paths it crosses (not at a
-- bridge). It must touch the map (an end, or a path it crosses) unless the campus has no paths
-- yet, and it can't cross a wall or fence, or water unless it is a bridge.
create or replace function public.campus_path_draw(
  school text,
  points jsonb,
  path_type text,
  restricted boolean default false,
  restriction_note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = extensions, public, pg_temp
as $$
declare
  uid uuid := public.campus_map_admin();
  snap constant double precision := 10;
  pts geometry[];
  line geometry;
  total double precision;
  i integer;
  blocker text;
  had_paths boolean;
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
  n bigint;
begin
  perform public.campus_check_school(school);
  if path_type is null or path_type not in ('walkway', 'footpath', 'road', 'stairs', 'bridge') then
    raise exception 'Pick what kind of path it is.' using errcode = '22023', hint = 'path_type';
  end if;
  if char_length(why) > 120 then
    raise exception 'Keep the note under 120 letters.' using errcode = '22023', hint = 'note';
  end if;
  pts := public.campus_points(points, 2, 500);
  for i in 2 .. array_length(pts, 1) loop
    if st_distance(pts[i - 1]::geography, pts[i]::geography) > 150 then
      raise exception 'Add a point at least every 150 m, at each bend, so the path follows the ground.' using errcode = '22023', hint = 'long_stretch';
    end if;
  end loop;
  line := st_removerepeatedpoints(st_makeline(pts), 0.000001);
  total := case when st_npoints(line) < 2 then 0 else st_length(line::geography) end;
  if total < 10 then
    raise exception 'Draw at least 10 m of path.' using errcode = '22023', hint = 'length';
  end if;
  if total > 5000 then
    raise exception 'That path is over 5 km. Draw it in shorter parts.' using errcode = '22023', hint = 'length';
  end if;
  if not st_issimple(line) then
    raise exception 'The path crosses itself. Draw it again without looping back.' using errcode = '22023', hint = 'self_cross';
  end if;
  select x.kind into blocker
  from public.campus_barriers x
  where x.school_id = school and not x.hidden and st_intersects(x.geom, line)
    and (
      (x.kind in ('wall', 'fence') and st_crosses(line, x.geom))
      or (x.kind = 'water' and path_type <> 'bridge' and (
        (geometrytype(x.geom) = 'LINESTRING' and st_crosses(line, x.geom))
        or (geometrytype(x.geom) = 'POLYGON' and st_relate(line, x.geom, 'T********'))
      ))
    )
  order by x.id
  limit 1;
  if blocker = 'water' then
    raise exception 'The path crosses water. Draw the crossing as a Bridge path of its own.' using errcode = '22023', hint = 'crosses_barrier';
  elsif blocker is not null then
    raise exception 'The path crosses a %. Draw it through the gate, or leave a gap in the % where the gate is.', blocker, blocker
      using errcode = '22023', hint = 'crosses_barrier';
  end if;

  -- One change to a campus's network at a time.
  perform pg_advisory_xact_lock(hashtext('campus_paths:' || school));
  had_paths := exists (select 1 from public.campus_paths p where p.school_id = school and not p.hidden);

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
    raise exception 'A path has to lead from one place to another: end it away from where it starts.' using errcode = '22023', hint = 'loop';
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

  -- Directions can only use it if it touches the map.
  if had_paths and start_how = 'new' and end_how = 'new' and joined = 0 then
    raise exception 'Start or end the path on a mapped path (within 10 m), or cross one, so directions can use it.' using errcode = '22023', hint = 'not_joined';
  end if;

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
      school_id, source_node, target_node, geom, cost_meters, path_type, is_restricted, restriction_note, recorded_by, source
    ) values (
      school, nodes[i], nodes[i + 1], piece, greatest(st_length(piece::geography), 0.01), path_type,
      coalesce(restricted, false), why, uid, 'drawn'
    ) returning id into added;
    ids := ids || added;
  end loop;
  if array_length(ids, 1) is null then
    raise exception 'Draw at least 10 m of path.' using errcode = '22023', hint = 'length';
  end if;
  perform public.campus_log(uid, school, 'admin', 'path:' || array_to_string(ids, ','));
  return jsonb_build_object(
    'ids', to_jsonb(ids),
    'meters', round(total::numeric, 1),
    'start', start_how,
    'end', end_how,
    'joined', joined,
    'report_mapped', false,
    'paths', (select jsonb_agg(public.campus_path_json(p, uid) order by p.id) from public.campus_paths p where p.id = any(ids))
  );
end $$;

-- Adds a wall, fence, water, building or private area an admin drew. `points` is [[lat, lon], …];
-- `area` closes it into an outline (buildings and private areas always are; walls and fences
-- never: leave a gap where a gate is).
create or replace function public.campus_barrier_add(
  school text,
  kind text,
  points jsonb,
  area boolean default false,
  note text default ''
)
returns jsonb
language plpgsql
security definer
set search_path = extensions, public, pg_temp
as $$
declare
  uid uuid := public.campus_map_admin();
  pts geometry[];
  line geometry;
  shape geometry;
  i integer;
  why text := btrim(coalesce(note, ''));
  is_area boolean := coalesce(area, false);
  added public.campus_barriers;
begin
  perform public.campus_check_school(school);
  if kind is null or kind not in ('wall', 'fence', 'water', 'building', 'private') then
    raise exception 'Pick what it is: wall, fence, water, building or private area.' using errcode = '22023', hint = 'kind';
  end if;
  if kind in ('building', 'private') then
    is_area := true;
  elsif kind in ('wall', 'fence') then
    is_area := false;
  end if;
  if char_length(why) > 120 then
    raise exception 'Keep the note under 120 letters.' using errcode = '22023', hint = 'note';
  end if;
  pts := public.campus_points(points, case when is_area then 3 else 2 end, 500);
  for i in 2 .. array_length(pts, 1) loop
    if st_distance(pts[i - 1]::geography, pts[i]::geography) > 1000 then
      raise exception 'Two of the points are over 1 km apart. Add points in between.' using errcode = '22023', hint = 'long_stretch';
    end if;
  end loop;
  line := st_removerepeatedpoints(st_makeline(pts), 0.000001);
  if is_area then
    if st_npoints(line) < 3 then
      raise exception 'An area needs at least 3 corners.' using errcode = '22023', hint = 'points';
    end if;
    if not st_equals(st_startpoint(line), st_endpoint(line)) then
      line := st_addpoint(line, st_startpoint(line));
    end if;
    if st_npoints(line) < 4 then
      raise exception 'An area needs at least 3 corners.' using errcode = '22023', hint = 'points';
    end if;
    shape := st_makepolygon(line);
    if not st_isvalid(shape) then
      raise exception 'The outline crosses itself. Tap the corners in order around the edge.' using errcode = '22023', hint = 'self_cross';
    end if;
    if st_area(shape::geography) < 4 then
      raise exception 'That area is too small. Zoom in and tap its corners.' using errcode = '22023', hint = 'size';
    end if;
    if st_area(shape::geography) > 4000000 then
      raise exception 'That area is over 4 km². Draw smaller areas.' using errcode = '22023', hint = 'size';
    end if;
  else
    if st_npoints(line) < 2 or st_length(line::geography) < 2 then
      raise exception 'Draw at least 2 m of it.' using errcode = '22023', hint = 'size';
    end if;
    if st_length(line::geography) > 10000 then
      raise exception 'That line is over 10 km. Draw it in shorter parts.' using errcode = '22023', hint = 'size';
    end if;
    if not st_issimple(line) then
      raise exception 'The line crosses itself. Draw it again without looping back.' using errcode = '22023', hint = 'self_cross';
    end if;
    shape := line;
  end if;
  insert into public.campus_barriers (school_id, kind, geom, note, added_by)
  values (school, kind, shape, why, uid)
  returning * into added;
  perform public.campus_log(uid, school, 'admin', 'barrier:' || added.id);
  return public.campus_barrier_json(added);
end $$;

-- Takes a barrier off the map (an admin).
create or replace function public.campus_barrier_hide(barrier bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := public.campus_map_admin();
  old public.campus_barriers;
begin
  select * into old from public.campus_barriers x where x.id = barrier for update;
  if old.id is null or old.hidden then
    return;
  end if;
  update public.campus_barriers x set hidden = true where x.id = barrier;
  perform public.campus_log(uid, old.school_id, 'admin', 'barrier_hide:' || old.id);
end $$;

-- ---------------------------------------------------------------------------------------
-- Row level security and grants
-- ---------------------------------------------------------------------------------------

alter table public.campus_barriers enable row level security;
drop policy if exists "Campus barriers are public" on public.campus_barriers;
create policy "Campus barriers are public" on public.campus_barriers
  for select to anon, authenticated using (not hidden);

-- The app changes barriers only through the functions above.
revoke insert, update, delete, truncate on public.campus_barriers from anon, authenticated;
grant select on public.campus_barriers to anon, authenticated;

revoke execute on function
  public.campus_clear_line(text, geometry, geometry),
  public.campus_barrier_json(public.campus_barriers),
  public.campus_split_path(bigint, bigint),
  public.campus_path_json(public.campus_paths, uuid),
  public.campus_points(jsonb, integer, integer),
  public.campus_map_admin()
from public, anon, authenticated;

revoke execute on function
  public.campus_map_data(text),
  public.campus_route(text, double precision, double precision, double precision, double precision)
from public;
grant execute on function
  public.campus_map_data(text),
  public.campus_route(text, double precision, double precision, double precision, double precision)
to anon, authenticated;

revoke execute on function
  public.campus_path_draw(text, jsonb, text, boolean, text),
  public.campus_barrier_add(text, text, jsonb, boolean, text),
  public.campus_barrier_hide(bigint)
from public, anon;
grant execute on function
  public.campus_path_draw(text, jsonb, text, boolean, text),
  public.campus_barrier_add(text, text, jsonb, boolean, text),
  public.campus_barrier_hide(bigint)
to authenticated;

notify pgrst, 'reload schema';

-- ---------------------------------------------------------------------------------------
-- Rolling back (only if needed: the app reads the map and routes without this file)
-- ---------------------------------------------------------------------------------------
-- 1. Run the campus_split_path, campus_path_json, campus_map_data and campus_route parts of
--    20261220120000_campus_mapping.sql again in the SQL Editor (they replace the ones above).
-- 2. Then run:
--      drop function if exists public.campus_path_draw(text, jsonb, text, boolean, text);
--      drop function if exists public.campus_barrier_add(text, text, jsonb, boolean, text);
--      drop function if exists public.campus_barrier_hide(bigint);
--      drop function if exists public.campus_map_admin();
--      drop function if exists public.campus_points(jsonb, integer, integer);
--      drop function if exists public.campus_barrier_json(public.campus_barriers);
--      drop function if exists public.campus_clear_line(text, geometry, geometry);
--      drop table if exists public.campus_barriers;
--      alter table public.campus_paths drop constraint if exists campus_paths_source_check;
--      alter table public.campus_paths drop column if exists source;
--    Paths admins drew stay on the map, as ordinary paths.
