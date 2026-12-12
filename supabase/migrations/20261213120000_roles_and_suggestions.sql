-- SchoolVault workspaces: the Suggestions room, a shared question bank and lecturer cards.
--
-- Run after 20261212120000_live_location.sql, the same way (Supabase dashboard → SQL Editor →
-- paste → Run). Safe to run again.
--
-- What it adds:
-- * The Suggestions room: ideas, feature requests, bug reports and feedback for SchoolVault.
--   Messages in any room can carry an optional tag (feature, bug, portal or study). Reports
--   and auto-hide work as in the other rooms (3 reports hide a message).
-- * question_bank: practice questions in ALOC's shape (subject, exam type, year, question,
--   options a–e, answer, solution) for the packs ALOC doesn't cover (IJMB, JUPEB, NCE,
--   Pre-Degree, Direct Entry, PG entrance), and papers lecturers publish for undergraduates.
--   Anyone can read approved questions, signed in or not. Signed-in lecturers can submit
--   questions; each waits as 'pending' until someone approves it in the SQL Editor:
--     update public.question_bank set status = 'approved' where id = '<question id>';
--   (the SQL Editor runs as the database owner, so this needs no extra rule).
-- * lecturer_cards: a lecturer's campus-visible card (office hours, office, research
--   interests, Google Scholar and ORCID). Signed-in students and staff can read them; each
--   lecturer writes only their own.

-- ---------------------------------------------------------------------------------------
-- The Suggestions room, and tags on room messages.
-- ---------------------------------------------------------------------------------------

insert into public.chat_rooms (id, name, description, sort) values
  ('suggestions', 'Suggestions', 'Ideas, feature requests, bug reports and feedback for School Vault.', 7)
on conflict (id) do update
set name = excluded.name, description = excluded.description, sort = excluded.sort;

alter table public.chat_messages add column if not exists tag text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.chat_messages'::regclass and conname = 'chat_messages_tag_check'
  ) then
    alter table public.chat_messages
      add constraint chat_messages_tag_check check (tag is null or tag in ('feature', 'bug', 'portal', 'study'));
  end if;
end $$;

create index if not exists chat_messages_tag_idx on public.chat_messages (room_id, tag, created_at desc) where tag is not null;

grant insert (tag) on public.chat_messages to authenticated;

-- ---------------------------------------------------------------------------------------
-- The question bank.
-- ---------------------------------------------------------------------------------------

create table if not exists public.question_bank (
  id uuid primary key default gen_random_uuid(),
  author_id uuid default auth.uid() references public.profiles (id) on delete set null,
  -- ALOC's fields.
  subject text not null check (subject ~ '^[a-z0-9][a-z0-9_-]{1,40}$'),
  exam_type text not null check (
    exam_type in ('utme', 'waec', 'neco', 'post_utme', 'ijmb', 'jupeb', 'nce', 'predegree', 'direct_entry', 'pg_entrance', 'undergraduate')
  ),
  exam_year integer check (exam_year is null or exam_year between 1970 and 2100),
  section text check (section is null or char_length(section) <= 2000),
  question text not null check (char_length(btrim(question)) between 3 and 4000),
  option_a text check (option_a is null or char_length(option_a) <= 1000),
  option_b text check (option_b is null or char_length(option_b) <= 1000),
  option_c text check (option_c is null or char_length(option_c) <= 1000),
  option_d text check (option_d is null or char_length(option_d) <= 1000),
  option_e text check (option_e is null or char_length(option_e) <= 1000),
  answer text check (answer is null or answer in ('a', 'b', 'c', 'd', 'e')),
  solution text check (solution is null or char_length(solution) <= 6000),
  image text check (public.link_ok(image)),
  -- What SchoolVault adds: theory questions with marks and a marking scheme, and where a
  -- lecturer's question belongs.
  kind text not null default 'mcq' check (kind in ('mcq', 'theory')),
  marks numeric(5, 1) check (marks is null or (marks > 0 and marks <= 100)),
  marking_scheme text check (marking_scheme is null or char_length(marking_scheme) <= 6000),
  topic text check (topic is null or char_length(topic) <= 120),
  course_code text check (course_code is null or course_code ~ '^[A-Za-z]{2,5} ?[0-9]{3}[A-Za-z]?$'),
  school_id text check (school_id is null or school_id ~ '^[a-z0-9][a-z0-9-]{1,120}$'),
  level text check (level is null or char_length(level) <= 20),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  report_count integer not null default 0,
  hidden boolean not null default false,
  created_at timestamptz not null default now(),
  -- A multiple-choice question has at least options a and b and an answer among them.
  constraint question_bank_mcq_check check (
    kind <> 'mcq' or (option_a is not null and option_b is not null and answer is not null)
  )
);

create index if not exists question_bank_pick_idx on public.question_bank (exam_type, subject, status, created_at desc);
create index if not exists question_bank_course_idx on public.question_bank (course_code, status) where course_code is not null;
create index if not exists question_bank_author_idx on public.question_bank (author_id, created_at desc);

create or replace function public.question_bank_before_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.author_id := coalesce(auth.uid(), new.author_id);
  -- Everything sent from the app waits for someone to approve it.
  if auth.uid() is not null then
    new.status := 'pending';
  end if;
  new.report_count := 0;
  new.hidden := false;
  new.created_at := now();
  perform public.check_rate('question_bank', 'author_id', new.author_id, 200, interval '1 hour');
  return new;
end $$;

drop trigger if exists question_bank_before_insert on public.question_bank;
create trigger question_bank_before_insert before insert on public.question_bank
  for each row execute function public.question_bank_before_insert();

alter table public.question_bank enable row level security;

drop policy if exists "Approved questions are public" on public.question_bank;
create policy "Approved questions are public" on public.question_bank
  for select to anon, authenticated
  using (
    (status = 'approved' and not hidden)
    or author_id = (select auth.uid())
  );

drop policy if exists "Lecturers submit questions" on public.question_bank;
create policy "Lecturers submit questions" on public.question_bank
  for insert to authenticated
  with check (
    author_id = (select auth.uid())
    and exists (select 1 from public.profiles p where p.id = (select auth.uid()) and p.role = 'lecturer')
  );

drop policy if exists "Authors withdraw questions that wait" on public.question_bank;
create policy "Authors withdraw questions that wait" on public.question_bank
  for delete to authenticated
  using (author_id = (select auth.uid()) and status = 'pending');

-- ---------------------------------------------------------------------------------------
-- Lecturer cards.
-- ---------------------------------------------------------------------------------------

create table if not exists public.lecturer_cards (
  user_id uuid primary key default auth.uid() references public.profiles (id) on delete cascade,
  school_id text check (school_id is null or school_id ~ '^[a-z0-9][a-z0-9-]{1,120}$'),
  title text check (title is null or char_length(title) <= 60),
  department text check (department is null or char_length(department) <= 120),
  office text check (office is null or char_length(office) <= 160),
  office_hours text check (office_hours is null or char_length(office_hours) <= 300),
  research_interests text check (research_interests is null or char_length(research_interests) <= 600),
  scholar_url text check (
    scholar_url is null or (public.link_ok(scholar_url) and scholar_url ~* '^https://scholar\.google\.[a-z.]+/')
  ),
  orcid text check (orcid is null or orcid ~ '^[0-9]{4}-[0-9]{4}-[0-9]{4}-[0-9]{3}[0-9X]$'),
  website_url text check (public.link_ok(website_url)),
  updated_at timestamptz not null default now()
);

create index if not exists lecturer_cards_school_idx on public.lecturer_cards (school_id);

create or replace function public.lecturer_cards_before_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.user_id := coalesce(auth.uid(), new.user_id);
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists lecturer_cards_before_write on public.lecturer_cards;
create trigger lecturer_cards_before_write before insert or update on public.lecturer_cards
  for each row execute function public.lecturer_cards_before_write();

alter table public.lecturer_cards enable row level security;

drop policy if exists "Signed-in people see lecturer cards" on public.lecturer_cards;
create policy "Signed-in people see lecturer cards" on public.lecturer_cards
  for select to authenticated
  using (user_id = (select auth.uid()) or not public.is_blocked(user_id));

drop policy if exists "Lecturers write their own card" on public.lecturer_cards;
create policy "Lecturers write their own card" on public.lecturer_cards
  for insert to authenticated
  with check (user_id = (select auth.uid()));

drop policy if exists "Lecturers change their own card" on public.lecturer_cards;
create policy "Lecturers change their own card" on public.lecturer_cards
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists "Lecturers remove their own card" on public.lecturer_cards;
create policy "Lecturers remove their own card" on public.lecturer_cards
  for delete to authenticated
  using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------------------
-- Grants: only what the app does, column by column for writes.
-- ---------------------------------------------------------------------------------------

revoke all on public.question_bank, public.lecturer_cards from anon, authenticated;

grant select on public.question_bank to anon, authenticated;
grant insert (
  id, subject, exam_type, exam_year, section, question, option_a, option_b, option_c, option_d, option_e,
  answer, solution, image, kind, marks, marking_scheme, topic, course_code, school_id, level
) on public.question_bank to authenticated;
grant delete on public.question_bank to authenticated;

grant select, delete on public.lecturer_cards to authenticated;
grant insert (school_id, title, department, office, office_hours, research_interests, scholar_url, orcid, website_url)
  on public.lecturer_cards to authenticated;
grant update (school_id, title, department, office, office_hours, research_interests, scholar_url, orcid, website_url)
  on public.lecturer_cards to authenticated;

revoke execute on function public.question_bank_before_insert(), public.lecturer_cards_before_write()
  from public, anon, authenticated;

