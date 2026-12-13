-- School photos: one approved photo of each school's gate, main building or landmark, shown
-- behind the school card in School Hub and the welcome card on Home.
--
-- Run after 20261213120000_roles_and_suggestions.sql, the same way (Supabase dashboard → SQL
-- Editor → paste → Run). Safe to run again.
--
-- What it adds:
-- * school_photos: the approved photo for each school, with its credit (author, licence, source
--   and link). Anyone can read it, signed in or not.
-- * school_photo_candidates: photos waiting for review, from
--     wikimedia / openverse / flickr / mapillary  free licences (CC0, CC BY, CC BY-SA)
--     official   the school's own website. Usually copyrighted, so these are always
--                'needs_permission' and are only shown once someone records who gave
--                permission and when ('approved_with_permission').
--     user       "Suggest a photo of your campus" in the app: 'pending' until reviewed.
--   The collector in scripts/school-images adds the first five with the service role key,
--   which is never in the app.
-- * app_admins: who may review. Add yourself once in the SQL Editor:
--     insert into public.app_admins (user_id, note)
--     select id, 'owner' from auth.users where email = 'you@example.com';
--   Admins see "Review school photos" in Settings.

-- ---------------------------------------------------------------------------------------
-- Admins.
-- ---------------------------------------------------------------------------------------

create table if not exists public.app_admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  note text check (char_length(note) <= 200),
  added_at timestamptz not null default now()
);

alter table public.app_admins enable row level security;
-- No policies: only the SQL Editor (and the service role) can list or change admins.

create or replace function public.is_app_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.app_admins a where a.user_id = (select auth.uid()));
$$;

-- ---------------------------------------------------------------------------------------
-- Candidates.
-- ---------------------------------------------------------------------------------------

create table if not exists public.school_photo_candidates (
  id uuid primary key default gen_random_uuid(),
  school_id text not null check (char_length(school_id) between 1 and 120),
  source text not null check (source in ('wikimedia', 'openverse', 'flickr', 'mapillary', 'official', 'user')),
  -- 'logo' is a school's crest from its website, kept for the badge, never shown as a photo.
  kind text not null default 'photo' check (kind in ('photo', 'logo')),
  url text not null check (url ~ '^https://\S+$' and char_length(url) <= 2000),
  thumb_url text check (thumb_url is null or (thumb_url ~ '^https://\S+$' and char_length(thumb_url) <= 2000)),
  width integer check (width is null or width > 0),
  height integer check (height is null or height > 0),
  -- What it shows, as the collector guessed it: 'main gate', 'senate building', 'library'…
  subject text check (char_length(subject) <= 80),
  title text check (char_length(title) <= 300),
  author text check (char_length(author) <= 200),
  licence text check (char_length(licence) <= 80),
  licence_url text check (licence_url is null or licence_url ~ '^https?://\S+$'),
  -- The page the photo comes from (its Commons or Flickr page, or the school's web page).
  source_link text check (source_link is null or source_link ~ '^https?://\S+$'),
  status text not null default 'candidate'
    check (status in ('candidate', 'needs_permission', 'pending', 'approved', 'approved_with_permission', 'rejected')),
  score real not null default 0,
  blurhash text check (char_length(blurhash) <= 120),
  permission_granted_by text check (char_length(permission_granted_by) <= 200),
  permission_date date,
  permission_note text check (char_length(permission_note) <= 1000),
  review_note text check (char_length(review_note) <= 500),
  submitted_by uuid references auth.users (id) on delete set null,
  reviewed_by uuid references auth.users (id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (school_id, url),
  -- A school's own photos and logos are never free to use without its permission.
  constraint official_needs_permission check (
    source <> 'official' or status in ('needs_permission', 'approved_with_permission', 'rejected')
  ),
  constraint permission_recorded check (
    status <> 'approved_with_permission' or (permission_granted_by is not null and permission_date is not null)
  ),
  constraint user_photos_reviewed check (source <> 'user' or status in ('pending', 'approved', 'rejected'))
);

create index if not exists school_photo_candidates_school_idx
  on public.school_photo_candidates (school_id, status, score desc);
create index if not exists school_photo_candidates_submitter_idx
  on public.school_photo_candidates (submitted_by, created_at desc) where submitted_by is not null;

-- Suggestions from the app are always a pending photo from the person signed in, under CC BY 4.0
-- (they agree to that when they send it). The collector, using the service role, sets its own.
-- At most 5 suggestions a day for each student (only ever their own count).
create or replace function public.check_photo_suggestion_rate()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.check_rate('school_photo_candidates', 'submitted_by', (select auth.uid()), 5, interval '1 day');
end $$;

-- Runs with the rights of whoever inserts, so current_user tells students (the API's anon and
-- authenticated roles) from the collector (service role), the SQL Editor and migrations (postgres).
create or replace function public.school_photo_candidates_before_insert()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if current_user not in ('anon', 'authenticated') then
    return new;
  end if;
  new.source := 'user';
  new.kind := 'photo';
  new.status := 'pending';
  new.score := 0;
  new.submitted_by := (select auth.uid());
  new.licence := 'CC BY 4.0';
  new.licence_url := 'https://creativecommons.org/licenses/by/4.0/';
  new.blurhash := null;
  new.permission_granted_by := null;
  new.permission_date := null;
  new.permission_note := null;
  new.review_note := null;
  new.reviewed_by := null;
  new.reviewed_at := null;
  new.created_at := now();
  perform public.check_photo_suggestion_rate();
  return new;
end $$;

drop trigger if exists school_photo_candidates_before_insert on public.school_photo_candidates;
create trigger school_photo_candidates_before_insert before insert on public.school_photo_candidates
  for each row execute function public.school_photo_candidates_before_insert();

alter table public.school_photo_candidates enable row level security;

drop policy if exists "Admins and submitters see candidates" on public.school_photo_candidates;
create policy "Admins and submitters see candidates" on public.school_photo_candidates
  for select to authenticated
  using ((select public.is_app_admin()) or submitted_by = (select auth.uid()));

-- Only a photo the student uploaded to their own folder in campus-files.
drop policy if exists "Students suggest a photo of their campus" on public.school_photo_candidates;
create policy "Students suggest a photo of their campus" on public.school_photo_candidates
  for insert to authenticated
  with check (
    submitted_by = (select auth.uid())
    and url ~ ('^https://[^/\s]+/storage/v1/object/public/campus-files/' || (select auth.uid())::text || '/campus-photos/[A-Za-z0-9._-]+$')
  );

drop policy if exists "Students withdraw a suggestion that waits; admins remove any" on public.school_photo_candidates;
create policy "Students withdraw a suggestion that waits; admins remove any" on public.school_photo_candidates
  for delete to authenticated
  using ((submitted_by = (select auth.uid()) and status = 'pending') or (select public.is_app_admin()));

-- ---------------------------------------------------------------------------------------
-- Approved photos: one per school, public.
-- ---------------------------------------------------------------------------------------

create table if not exists public.school_photos (
  school_id text primary key check (char_length(school_id) between 1 and 120),
  candidate_id uuid references public.school_photo_candidates (id) on delete set null,
  url text not null check (url ~ '^https://\S+$' and char_length(url) <= 2000),
  width integer,
  height integer,
  blurhash text,
  subject text,
  title text,
  author text not null,
  licence text not null,
  licence_url text,
  source text not null check (source in ('wikimedia', 'openverse', 'flickr', 'mapillary', 'official', 'user')),
  source_link text,
  permission_granted_by text,
  permission_date date,
  approved_by uuid references auth.users (id) on delete set null,
  approved_at timestamptz not null default now()
);

alter table public.school_photos enable row level security;

drop policy if exists "Approved school photos are public" on public.school_photos;
create policy "Approved school photos are public" on public.school_photos
  for select to anon, authenticated
  using (true);

-- ---------------------------------------------------------------------------------------
-- Review: approve or reject, admins only.
-- ---------------------------------------------------------------------------------------

-- Makes a candidate the school's photo. A photo from the school's website needs who gave
-- permission and when; it is then stored as 'approved_with_permission' with that reference.
create or replace function public.approve_school_photo(
  p_candidate uuid,
  p_blurhash text default null,
  p_granted_by text default null,
  p_granted_on date default null,
  p_note text default null
)
returns public.school_photos
language plpgsql
security definer
set search_path = ''
as $$
declare
  c public.school_photo_candidates;
  result public.school_photos;
  with_permission boolean;
begin
  if not public.is_app_admin() then
    raise exception 'Only School Vault admins can approve photos.' using errcode = '42501';
  end if;
  select * into c from public.school_photo_candidates where id = p_candidate for update;
  if not found then
    raise exception 'That photo is no longer in the list.' using errcode = 'P0002';
  end if;
  if c.kind <> 'photo' then
    raise exception 'A logo is kept for the badge and is never shown as the school photo.' using errcode = '22023';
  end if;
  with_permission := c.source = 'official';
  if with_permission and (nullif(btrim(coalesce(p_granted_by, '')), '') is null or p_granted_on is null) then
    raise exception 'A photo from the school''s website needs who gave permission and the date.' using errcode = '22023';
  end if;

  update public.school_photo_candidates
  set status = case when with_permission then 'approved_with_permission' else 'approved' end,
      permission_granted_by = case when with_permission then btrim(p_granted_by) else permission_granted_by end,
      permission_date = case when with_permission then p_granted_on else permission_date end,
      permission_note = coalesce(nullif(btrim(coalesce(p_note, '')), ''), permission_note),
      blurhash = coalesce(nullif(p_blurhash, ''), blurhash),
      reviewed_by = (select auth.uid()),
      reviewed_at = now()
  where id = c.id
  returning * into c;

  insert into public.school_photos as p (
    school_id, candidate_id, url, width, height, blurhash, subject, title, author, licence, licence_url,
    source, source_link, permission_granted_by, permission_date, approved_by, approved_at
  ) values (
    c.school_id, c.id, c.url, c.width, c.height, c.blurhash, c.subject, c.title,
    coalesce(nullif(c.author, ''), 'Unknown'), coalesce(nullif(c.licence, ''), 'See source'), c.licence_url,
    c.source, c.source_link, c.permission_granted_by, c.permission_date, (select auth.uid()), now()
  )
  on conflict (school_id) do update
  set candidate_id = excluded.candidate_id, url = excluded.url, width = excluded.width, height = excluded.height,
      blurhash = excluded.blurhash, subject = excluded.subject, title = excluded.title, author = excluded.author,
      licence = excluded.licence, licence_url = excluded.licence_url, source = excluded.source,
      source_link = excluded.source_link, permission_granted_by = excluded.permission_granted_by,
      permission_date = excluded.permission_date, approved_by = excluded.approved_by, approved_at = excluded.approved_at
  returning * into result;
  return result;
end $$;

-- Turns a candidate down; if it was the school's photo, the school goes back to its badge.
create or replace function public.reject_school_photo(p_candidate uuid, p_note text default null)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_app_admin() then
    raise exception 'Only School Vault admins can review photos.' using errcode = '42501';
  end if;
  update public.school_photo_candidates
  set status = 'rejected',
      review_note = nullif(btrim(coalesce(p_note, '')), ''),
      reviewed_by = (select auth.uid()),
      reviewed_at = now()
  where id = p_candidate;
  delete from public.school_photos where candidate_id = p_candidate;
end $$;

-- ---------------------------------------------------------------------------------------
-- Grants: only what the app does.
-- ---------------------------------------------------------------------------------------

revoke all on public.app_admins, public.school_photo_candidates, public.school_photos from anon, authenticated;

grant select on public.school_photos to anon, authenticated;
grant select, delete on public.school_photo_candidates to authenticated;
grant insert (school_id, url, thumb_url, width, height, subject, title, author)
  on public.school_photo_candidates to authenticated;

revoke execute on function public.school_photo_candidates_before_insert() from public, anon, authenticated;
revoke execute on function public.check_photo_suggestion_rate() from public, anon;
grant execute on function public.check_photo_suggestion_rate() to authenticated;
revoke execute on function public.approve_school_photo(uuid, text, text, date, text) from public, anon;
revoke execute on function public.reject_school_photo(uuid, text) from public, anon;
revoke execute on function public.is_app_admin() from public, anon;
grant execute on function public.approve_school_photo(uuid, text, text, date, text) to authenticated;
grant execute on function public.reject_school_photo(uuid, text) to authenticated;
grant execute on function public.is_app_admin() to authenticated;

-- ---------------------------------------------------------------------------------------
-- Starter photos: free-licence photos from Wikimedia Commons, each checked by eye (a gate or
-- landmark, landscape, sharp, no people in focus, no watermark). They are approved here so they
-- show at once, and the app also ships them (src/data/school-photos.json) for its first launch.
-- An admin can reject any of them in the app. Running this file again changes nothing.
-- ---------------------------------------------------------------------------------------

with seed (school_id, url, width, height, blurhash, subject, title, author, licence, licence_url, source_link) as (
  values
    ('admiralty-university-ibusa', 'https://thumb.wikimedia.org/wikipedia/commons/thumb/8/8a/Admiralty_University_of_Nigeria_%28ADUN%29_Main_Gate.jpg/1280px-Admiralty_University_of_Nigeria_%28ADUN%29_Main_Gate.jpg', 1280, 853, 'L#J+Aixaoet7?wofoLof$$s:WAax', 'main gate', 'Admiralty University of Nigeria (ADUN) Main Gate', 'SIEBHONU', 'CC BY-SA 4.0', 'https://creativecommons.org/licenses/by-sa/4.0/', 'https://commons.wikimedia.org/wiki/File%3AAdmiralty_University_of_Nigeria_%28ADUN%29_Main_Gate.jpg'),
    ('ui', 'https://thumb.wikimedia.org/wikipedia/commons/thumb/1/18/University_of_Ibadan_gate%2C_Ibadan4.jpg/1280px-University_of_Ibadan_gate%2C_Ibadan4.jpg', 1280, 853, 'LeDwjbtQRjWB*0t6ayj@o#WBkCof', 'main gate', 'University of Ibadan gate, Ibadan4', 'Eukoha', 'CC BY-SA 4.0', 'https://creativecommons.org/licenses/by-sa/4.0/', 'https://commons.wikimedia.org/wiki/File%3AUniversity_of_Ibadan_gate%2C_Ibadan4.jpg'),
    ('unilag', 'https://thumb.wikimedia.org/wikipedia/commons/thumb/8/8f/University_of_Lagos_Main_Gate.jpg/1280px-University_of_Lagos_Main_Gate.jpg', 1280, 960, 'LtGI$PogM{n$?wWWWAoetSa}oft7', 'main gate', 'University of Lagos Main Gate', 'Ei''eke', 'CC BY 4.0', 'https://creativecommons.org/licenses/by/4.0/', 'https://commons.wikimedia.org/wiki/File%3AUniversity_of_Lagos_Main_Gate.jpg'),
    ('uniben', 'https://thumb.wikimedia.org/wikipedia/commons/thumb/4/40/University_of_Benin_Main_Gate%2C_Benin_City%2C_Edo_State_04.jpg/1280px-University_of_Benin_Main_Gate%2C_Benin_City%2C_Edo_State_04.jpg', 1280, 853, 'L@IGG%IpI=so.TR-NHofVskCRkj@', 'main gate', 'University of Benin Main Gate, Benin City, Edo State 04', 'Ei''eke', 'CC BY-SA 4.0', 'https://creativecommons.org/licenses/by-sa/4.0/', 'https://commons.wikimedia.org/wiki/File%3AUniversity_of_Benin_Main_Gate%2C_Benin_City%2C_Edo_State_04.jpg'),
    ('unizik', 'https://thumb.wikimedia.org/wikipedia/commons/thumb/0/02/Nnamdi_Azikiwe_University_main_gate_Awka.jpg/1280px-Nnamdi_Azikiwe_University_main_gate_Awka.jpg', 1280, 854, 'LbI=GVRiM{t7_4ayWBofxbt8o2ja', 'main gate', 'Nnamdi Azikiwe University main gate Awka', 'MediaMOF', 'CC BY-SA 4.0', 'https://creativecommons.org/licenses/by-sa/4.0/', 'https://commons.wikimedia.org/wiki/File%3ANnamdi_Azikiwe_University_main_gate_Awka.jpg'),
    ('lasu', 'https://thumb.wikimedia.org/wikipedia/commons/thumb/c/c1/Lagos_state_university_gate.jpg/1280px-Lagos_state_university_gate.jpg', 1280, 960, 'LlGSfXg3s;tRyGxaWUog.9aeodWC', 'main gate', 'Lagos state university gate', 'Abiolakintrunde', 'CC BY-SA 4.0', 'https://creativecommons.org/licenses/by-sa/4.0/', 'https://commons.wikimedia.org/wiki/File%3ALagos_state_university_gate.jpg'),
    ('funaab', 'https://thumb.wikimedia.org/wikipedia/commons/thumb/7/77/Federal_University_of_Agriculture_Abeokuta_gate%2C_Abeokuta.jpg/1280px-Federal_University_of_Agriculture_Abeokuta_gate%2C_Abeokuta.jpg', 1280, 852, 'LpG8[%oIIURj?wocM{WB%2ofoJof', 'main gate', 'Federal University of Agriculture Abeokuta gate, Abeokuta', 'Kaizenify', 'CC BY-SA 4.0', 'https://creativecommons.org/licenses/by-sa/4.0/', 'https://commons.wikimedia.org/wiki/File%3AFederal_University_of_Agriculture_Abeokuta_gate%2C_Abeokuta.jpg'),
    ('usmanu-danfodiyo-university-sokoto', 'https://thumb.wikimedia.org/wikipedia/commons/thumb/0/0b/Usman_Danfodiyo_University_sokoto_Main_Gate_01.jpg/1280px-Usman_Danfodiyo_University_sokoto_Main_Gate_01.jpg', 1280, 857, 'L_MHfKWBWBWB_Noft6ofozofjZof', 'main gate', 'Usman Danfodiyo University sokoto Main Gate 01', 'Mr. Snatch', 'CC0 1.0', 'https://creativecommons.org/publicdomain/zero/1.0/', 'https://commons.wikimedia.org/wiki/File%3AUsman_Danfodiyo_University_sokoto_Main_Gate_01.jpg'),
    ('chukwuemeka-odumegwu-ojukwu-university-uli', 'https://thumb.wikimedia.org/wikipedia/commons/thumb/b/b1/Chukwuemeka_Odumegwu_Ojukwu_University_Gate.jpg/1280px-Chukwuemeka_Odumegwu_Ojukwu_University_Gate.jpg', 1280, 960, 'L^Kd;[Rjxuof~qWBt7oftRofWBof', 'main gate', 'Chukwuemeka Odumegwu Ojukwu University Gate', 'Obuezie', 'CC BY-SA 4.0', 'https://creativecommons.org/licenses/by-sa/4.0/', 'https://commons.wikimedia.org/wiki/File%3AChukwuemeka_Odumegwu_Ojukwu_University_Gate.jpg'),
    ('baze-university-abuja', 'https://thumb.wikimedia.org/wikipedia/commons/thumb/a/ab/Baze_University_Main_Gate.jpg/1280px-Baze_University_Main_Gate.jpg', 1280, 847, 'L;Lg;Iofayoe~qWBWBofRjWBjtoM', 'main gate', 'Baze University Main Gate', 'Amigoumar', 'CC BY-SA 4.0', 'https://creativecommons.org/licenses/by-sa/4.0/', 'https://commons.wikimedia.org/wiki/File%3ABaze_University_Main_Gate.jpg'),
    ('ekiti-state-university-ado-ekiti', 'https://thumb.wikimedia.org/wikipedia/commons/thumb/8/8f/Ekiti_state_University_gate%2C_Ado-ekiti3.jpg/1280px-Ekiti_state_University_gate%2C_Ado-ekiti3.jpg', 1280, 824, 'L|KnxYxtkCof_4t7j[oeWAWVaeja', 'main gate', 'Ekiti state University gate, Ado-ekiti3', 'Jesu-loba', 'CC BY-SA 4.0', 'https://creativecommons.org/licenses/by-sa/4.0/', 'https://commons.wikimedia.org/wiki/File%3AEkiti_state_University_gate%2C_Ado-ekiti3.jpg'),
    ('ebonyi-state-university-abakaliki', 'https://thumb.wikimedia.org/wikipedia/commons/thumb/3/37/Ebonyi_State_University%2C_Abakaliki%2C_Front_gate.jpg/1280px-Ebonyi_State_University%2C_Abakaliki%2C_Front_gate.jpg', 1280, 960, 'L%Hx{Noft7Rj_4bHkCoL?Hj[a#of', 'main gate', 'Ebonyi State University, Abakaliki, Front gate', 'King ChristLike', 'CC BY-SA 4.0', 'https://creativecommons.org/licenses/by-sa/4.0/', 'https://commons.wikimedia.org/wiki/File%3AEbonyi_State_University%2C_Abakaliki%2C_Front_gate.jpg'),
    ('adekunle-ajasin-university-akungba', 'https://thumb.wikimedia.org/wikipedia/commons/thumb/c/c1/Adekunle_Ajasin_University_Akugba_Akoko_main_gate4.jpg/1280px-Adekunle_Ajasin_University_Akugba_Akoko_main_gate4.jpg', 1280, 854, 'LvFGUmofV@j?%%azj[j]xtfiogof', 'main gate', 'Adekunle Ajasin University Akugba Akoko main gate4', 'Jesu-loba', 'CC BY-SA 4.0', 'https://creativecommons.org/licenses/by-sa/4.0/', 'https://commons.wikimedia.org/wiki/File%3AAdekunle_Ajasin_University_Akugba_Akoko_main_gate4.jpg'),
    ('edo-state-university-iyamho', 'https://thumb.wikimedia.org/wikipedia/commons/thumb/e/e9/Edo_University_Senate_Building.jpg/1280px-Edo_University_Senate_Building.jpg', 1280, 853, 'L;KnrUS6ozofyGNLt6j[pJWEaKWV', 'senate building', 'Edo University Senate Building', 'Omorodion1', 'CC BY-SA 4.0', 'https://creativecommons.org/licenses/by-sa/4.0/', 'https://commons.wikimedia.org/wiki/File%3AEdo_University_Senate_Building.jpg')
),
added as (
  insert into public.school_photo_candidates
    (school_id, source, kind, url, width, height, blurhash, subject, title, author, licence, licence_url, source_link, status, score, review_note, reviewed_at)
  select school_id, 'wikimedia', 'photo', url, width, height, blurhash, subject, title, author, licence, licence_url, source_link,
         'approved', 15, 'Starter set, checked by eye', now()
  from seed
  on conflict (school_id, url) do nothing
  returning id, school_id, url, width, height, blurhash, subject, title, author, licence, licence_url, source_link
)
insert into public.school_photos
  (school_id, candidate_id, url, width, height, blurhash, subject, title, author, licence, licence_url, source, source_link)
select school_id, id, url, width, height, blurhash, subject, title, author, licence, licence_url, 'wikimedia', source_link
from added
on conflict (school_id) do nothing;
