-- School media: each school's shortlist of photos for the review screen, the photo checks the
-- collector measures, and the Google Places live fallback's monthly budget.
--
-- Run it once in the Supabase SQL Editor, after 20261214120000_school_photos.sql. It is safe to
-- run again.
--
-- Nothing here makes a photo live. An admin's approval (approve_school_photo) copies a photo into
-- school_photos, which is the only table the app shows photos from.

-- ---------------------------------------------------------------------------------------------
-- 1. The photo checks: brightness, contrast and sharpness, with notes ("bright", "blurry").

alter table public.school_photo_candidates
  add column if not exists checks jsonb
    check (checks is null or (jsonb_typeof(checks) = 'object' and pg_column_size(checks) <= 2000));

-- ---------------------------------------------------------------------------------------------
-- 2. school_media: the top 3 photos of each school and its best crest or logo (the last fallback),
-- with source, author, licence, status and checks. Turned-down candidates drop out, so the next
-- best moves up. It reads through the candidates' own rules: admins see every school's shortlist,
-- a student sees only photos they suggested.

create or replace view public.school_media
with (security_invoker = true) as
select
  ranked.id,
  ranked.school_id,
  ranked.kind,
  ranked.rank,
  ranked.subject as landmark,
  ranked.url,
  ranked.thumb_url,
  ranked.width,
  ranked.height,
  ranked.source,
  ranked.title,
  ranked.author,
  ranked.licence,
  ranked.licence_url,
  ranked.source_link,
  ranked.status,
  ranked.score,
  ranked.checks,
  ranked.permission_granted_by,
  ranked.permission_date,
  ranked.created_at
from (
  select
    c.*,
    row_number() over (partition by c.school_id, c.kind order by c.score desc, c.created_at, c.id)::integer as rank
  from public.school_photo_candidates c
  where c.status <> 'rejected'
) ranked
where (ranked.kind = 'photo' and ranked.rank <= 3) or (ranked.kind = 'logo' and ranked.rank = 1);

revoke all on public.school_media from anon;
grant select on public.school_media to authenticated;

-- ---------------------------------------------------------------------------------------------
-- 3. Google Places live fallback (off unless the places-photo Edge Function is deployed and
-- switched on). Google's terms allow keeping place IDs, so the function remembers each school's;
-- photos, photo names and photo links are never stored. Only the function (secret key) reads or
-- writes these tables: they have no policies for students.

create table if not exists public.places_place_ids (
  school_id text primary key check (char_length(school_id) between 1 and 120),
  -- null: Google found no place for this school (looked up again after 30 days).
  place_id text check (place_id is null or char_length(place_id) <= 300),
  looked_up_at timestamptz not null default now()
);
alter table public.places_place_ids enable row level security;
revoke all on public.places_place_ids from anon, authenticated;

create table if not exists public.places_photo_usage (
  month date primary key,
  photo_loads integer not null default 0 check (photo_loads >= 0),
  google_calls integer not null default 0 check (google_calls >= 0),
  updated_at timestamptz not null default now()
);
alter table public.places_photo_usage enable row level security;
revoke all on public.places_photo_usage from anon, authenticated;

-- Takes `p_calls` Google requests (and one photo load, if `p_photo`) from this month's budget, all
-- at once or not at all. False when that would pass either monthly cap.
create or replace function public.take_places_budget(p_calls integer, p_photo boolean, p_max_calls integer, p_max_photos integer)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  this_month date := date_trunc('month', now() at time zone 'utc')::date;
  taken boolean;
begin
  if p_calls < 0 or p_calls > 10 then
    raise exception 'Between 0 and 10 calls at a time';
  end if;
  insert into public.places_photo_usage (month) values (this_month) on conflict (month) do nothing;
  update public.places_photo_usage
     set google_calls = google_calls + p_calls,
         photo_loads = photo_loads + case when p_photo then 1 else 0 end,
         updated_at = now()
   where month = this_month
     and google_calls + p_calls <= p_max_calls
     and (not p_photo or photo_loads + 1 <= p_max_photos)
  returning true into taken;
  return coalesce(taken, false);
end;
$$;

revoke all on function public.take_places_budget(integer, boolean, integer, integer) from public, anon, authenticated;
grant execute on function public.take_places_budget(integer, boolean, integer, integer) to service_role;
