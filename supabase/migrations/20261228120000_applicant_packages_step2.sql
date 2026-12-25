-- Step 2 of the packages upgrade: the shared question bank is read only through checked server
-- calls, the server copies ALOC papers into it (one fetch per paper, locked, retried with
-- backoff), what a package covers is checked against the course and track rules, and Verified
-- User and Verified Institution can be bought like the packages.
--
-- 1. The bank closes to direct reads and writes. Until now any signed-in student could read every
--    question and its answer straight from applicant_questions, add questions to it
--    (bank_applicant_questions) and start a free drill with questions they chose themselves
--    (claim_free_drill). Now the only ways in are applicant_pack (a pack or an old pass: the exact
--    exam, subject and owned years), applicant_free_drill (one 10-question drill a day, chosen by
--    the server) and applicant_utme_mock (the Complete package's 180-question mock).
-- 2. Questions and AI explanations from students wait in applicant_question_submissions until an
--    admin approves them; only approved ones enter the bank. A rejected one is never shown.
-- 3. aloc_fetch_jobs: one row per ALOC paper (and per exam's catalogue). The question-bank Edge
--    Function claims a paper before fetching it, so ALOC is asked for a paper once, however many
--    students want it; a failure is retried later with backoff, from the page it stopped at.
--    sv_bank_provider_rows saves what ALOC sent as checked questions (verified_at), and corrects
--    an earlier unchecked copy of the same question.
-- 4. JAMB packages check the course's subject combination (applicant_jamb_courses, the same rules
--    as the app's Subject Combination screen); WAEC and NECO check the track's subjects
--    (applicant_track_subjects). Both are tables an admin can edit.
-- 5. Verified User (₦30,000) and Verified Institution (₦50,000) are bought through
--    applicant_orders: the payment files the review request, or renews an approval by 365 days.
-- 6. payment_transactions.authorization_url: a second tap on Pay reopens the same Paystack page.
--
-- Nothing here puts anything on sale: the new products stay off (sv_products_new_plans_off_sale).
-- Safe to run more than once. Runs after 20261226130000.

-- ---------------------------------------------------------------------------------------------
-- 1. The bank: no direct reads or writes from the app

drop policy if exists "applicant_questions: signed-in students read" on public.applicant_questions;
revoke all on public.applicant_questions from public, anon, authenticated;

-- Students no longer add to the bank or choose their free drill's questions.
revoke execute on function public.bank_applicant_questions(jsonb) from public, anon, authenticated;
revoke execute on function public.claim_free_drill(text[]) from public, anon, authenticated;

-- The day's usage is written only by the functions below.
revoke insert, update, delete on public.applicant_daily_usage from public, anon, authenticated;
alter table public.applicant_daily_usage
  add column if not exists free_drill_exam text check (free_drill_exam is null or free_drill_exam in ('JAMB', 'WAEC', 'NECO', 'POST_UTME', 'IJMB', 'JUPEB', 'NCE', 'PRE_DEGREE'));
alter table public.applicant_daily_usage
  add column if not exists free_drill_subject text check (free_drill_subject is null or free_drill_subject ~ '^[a-z0-9][a-z0-9-]{1,39}$');
alter table public.applicant_daily_usage
  add column if not exists submissions integer not null default 0 check (submissions >= 0);

-- A question a student may be shown: a past-paper question checked by the server or an admin, or
-- one a lecturer or an import added. Unchecked copies (from before Step 2) wait for a check.
create or replace function public.sv_servable_question(p_source text, p_ai boolean, p_verified_at timestamptz, p_exam text)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select public.sv_pack_question(p_source, p_ai, p_verified_at)
      or (coalesce(p_ai, false) and p_verified_at is not null and p_exam in ('IJMB', 'JUPEB', 'NCE', 'PRE_DEGREE'))
$$;

-- ---------------------------------------------------------------------------------------------
-- 2. Submissions: questions and explanations from students, reviewed before they enter the bank

create table if not exists public.applicant_question_submissions (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('question', 'explanation')),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  submitted_by uuid references auth.users (id) on delete set null,
  exam_type text not null check (exam_type in ('JAMB', 'WAEC', 'NECO', 'POST_UTME', 'IJMB', 'JUPEB', 'NCE', 'PRE_DEGREE')),
  subject text not null check (subject ~ '^[a-z0-9][a-z0-9-]{1,39}$'),
  year integer check (year is null or year between 1978 and 2100),
  topic text check (topic is null or char_length(topic) between 1 and 120),
  question_hash text not null check (question_hash ~ '^[0-9a-f]{64}$'),
  question_text text check (question_text is null or char_length(question_text) between 2 and 2500),
  option_a text check (option_a is null or char_length(option_a) between 1 and 400),
  option_b text check (option_b is null or char_length(option_b) between 1 and 400),
  option_c text check (option_c is null or char_length(option_c) between 1 and 400),
  option_d text check (option_d is null or char_length(option_d) between 1 and 400),
  option_e text check (option_e is null or char_length(option_e) between 1 and 400),
  correct_option text check (correct_option is null or correct_option in ('a', 'b', 'c', 'd', 'e')),
  explanation text check (explanation is null or char_length(explanation) between 20 and 4000),
  passage text check (passage is null or char_length(passage) between 1 and 6000),
  image_url text check (image_url is null or (char_length(image_url) <= 500 and image_url ~ '^https://[^[:space:]"''<>]+$')),
  -- ai: written by SchoolVault AI. aloc: a past question the student's app says came from ALOC.
  source text not null check (source in ('aloc', 'ai')),
  review_note text check (review_note is null or char_length(review_note) <= 500),
  reviewed_by uuid references auth.users (id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint applicant_question_submissions_whole check (
    (kind = 'question' and question_text is not null and option_a is not null and option_b is not null
       and option_c is not null and option_d is not null and correct_option is not null
       and (correct_option <> 'e' or option_e is not null))
    or (kind = 'explanation' and explanation is not null)
  ),
  constraint applicant_question_submissions_reviewed check (status = 'pending' or reviewed_at is not null)
);
-- One waiting submission per question and kind: the review queue holds no repeats.
create unique index if not exists applicant_question_submissions_once
  on public.applicant_question_submissions (question_hash, kind) where status = 'pending';
create index if not exists applicant_question_submissions_queue
  on public.applicant_question_submissions (created_at) where status = 'pending';
create index if not exists applicant_question_submissions_mine
  on public.applicant_question_submissions (submitted_by, created_at desc);

-- Sends questions for review (up to 60 at a time, 300 a day per student), in the row shape the
-- app used for bank_applicant_questions. A question the bank already has is not sent again.
create or replace function public.submit_applicant_questions(p_exam text, p_rows jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_exam text := upper(btrim(coalesce(p_exam, '')));
  v_today date := (now() at time zone 'utc')::date;
  v_used integer;
  v_row jsonb;
  v_subject text;
  v_hash text;
  v_queued integer := 0;
  v_known integer := 0;
  v_skipped integer := 0;
  v_room integer;
begin
  if v_user is null then
    return jsonb_build_object('ok', false, 'reason', 'signed_out');
  end if;
  if v_exam not in ('JAMB', 'WAEC', 'NECO', 'POST_UTME', 'IJMB', 'JUPEB', 'NCE', 'PRE_DEGREE') then
    return jsonb_build_object('ok', false, 'reason', 'bad_exam');
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then
    return jsonb_build_object('ok', false, 'reason', 'no_rows');
  end if;
  insert into public.applicant_daily_usage (user_id, usage_date) values (v_user, v_today)
  on conflict (user_id, usage_date) do nothing;
  select u.submissions into v_used from public.applicant_daily_usage u
   where u.user_id = v_user and u.usage_date = v_today for update;
  v_room := greatest(300 - coalesce(v_used, 0), 0);

  for v_row in select value from jsonb_array_elements(p_rows) with ordinality as t(value, n) where t.n <= 60 loop
    if v_queued >= v_room then
      v_skipped := v_skipped + 1;
      continue;
    end if;
    v_subject := lower(btrim(coalesce(v_row ->> 'subject', '')));
    v_hash := public.sv_question_hash(v_exam, v_subject, btrim(v_row ->> 'question_text'), btrim(v_row ->> 'option_a'),
      btrim(v_row ->> 'option_b'), btrim(v_row ->> 'option_c'), btrim(v_row ->> 'option_d'), nullif(btrim(v_row ->> 'option_e'), ''));
    if exists (select 1 from public.applicant_questions q where q.question_hash = v_hash) then
      v_known := v_known + 1;
      continue;
    end if;
    begin
      insert into public.applicant_question_submissions
        (kind, submitted_by, exam_type, subject, year, topic, question_hash, question_text,
         option_a, option_b, option_c, option_d, option_e, correct_option, explanation, passage, image_url, source)
      values
        ('question', v_user, v_exam, v_subject,
         case when (v_row ->> 'year') ~ '^[0-9]{4}$' then (v_row ->> 'year')::integer end,
         nullif(btrim(coalesce(v_row ->> 'topic', '')), ''), v_hash, btrim(v_row ->> 'question_text'),
         btrim(v_row ->> 'option_a'), btrim(v_row ->> 'option_b'), btrim(v_row ->> 'option_c'), btrim(v_row ->> 'option_d'),
         nullif(btrim(coalesce(v_row ->> 'option_e', '')), ''), lower(btrim(coalesce(v_row ->> 'correct_option', ''))),
         nullif(btrim(coalesce(v_row ->> 'explanation', '')), ''), nullif(btrim(coalesce(v_row ->> 'passage', '')), ''),
         nullif(btrim(coalesce(v_row ->> 'image_url', '')), ''),
         case when v_row ->> 'source' = 'aloc' then 'aloc' else 'ai' end)
      on conflict do nothing;
      if found then
        v_queued := v_queued + 1;
      else
        v_known := v_known + 1;
      end if;
    exception when check_violation or not_null_violation or invalid_text_representation or numeric_value_out_of_range then
      v_skipped := v_skipped + 1;
    end;
  end loop;

  update public.applicant_daily_usage u set submissions = u.submissions + v_queued
   where u.user_id = v_user and u.usage_date = v_today;
  return jsonb_build_object('ok', true, 'queued', v_queued, 'known', v_known, 'skipped', v_skipped);
end
$$;

-- A worked explanation SchoolVault AI wrote for a question that had none. Replaces Step 1's,
-- which wrote it straight into the bank: it now waits for review. Who may send one is unchanged
-- (an old pass, a pack covering the question with explanations, or the first two questions of
-- today's free drill), up to 200 a day.
create or replace function public.fill_applicant_explanation(p_hash text, p_explanation text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_today date := (now() at time zone 'utc')::date;
  v_text text := btrim(coalesce(p_explanation, ''));
  v_q public.applicant_questions%rowtype;
begin
  if v_user is null or char_length(v_text) < 20 or char_length(v_text) > 4000 then
    return false;
  end if;
  select * into v_q from public.applicant_questions q where q.question_hash = p_hash and q.explanation is null and not q.hidden;
  if not found then
    return false;
  end if;
  if not public.sv_entitled(v_user, 'aloc_full_access') and not (
    v_q.year is not null
    and public.sv_pack_question(v_q.source, v_q.is_ai_generated, v_q.verified_at)
    and public.sv_has_feature(v_user, 'explanations', v_q.exam_type, v_q.subject, v_q.year)
  ) and not exists (
    select 1 from public.applicant_daily_usage u
     where u.user_id = v_user and u.usage_date = v_today and p_hash = any (u.free_drill_hashes[1:2])
  ) then
    return false;
  end if;
  insert into public.applicant_daily_usage (user_id, usage_date) values (v_user, v_today)
  on conflict (user_id, usage_date) do nothing;
  update public.applicant_daily_usage u
     set explanations_written = u.explanations_written + 1
   where u.user_id = v_user and u.usage_date = v_today and u.explanations_written < 200;
  if not found then
    return false;
  end if;
  insert into public.applicant_question_submissions
    (kind, submitted_by, exam_type, subject, year, topic, question_hash, explanation, source)
  values
    ('explanation', v_user, v_q.exam_type, v_q.subject, v_q.year, v_q.topic, v_q.question_hash, v_text, 'ai')
  on conflict do nothing;
  return found;
end
$$;

-- The review queue, oldest first (admins only).
create or replace function public.applicant_submissions_for_review(p_limit integer default 50)
returns setof public.applicant_question_submissions
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_app_admin() then
    raise exception 'Only SchoolVault admins review questions.' using errcode = '42501';
  end if;
  return query
    select * from public.applicant_question_submissions s
     where s.status = 'pending'
     order by s.created_at
     limit least(greatest(coalesce(p_limit, 50), 1), 200);
end
$$;

-- Approves (it enters the bank) or rejects a submission (admins only). An approved question is
-- marked checked, so packs and free drills can use it; an approved explanation fills the
-- question's empty explanation.
create or replace function public.review_applicant_submission(p_id uuid, p_approve boolean, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_admin uuid := auth.uid();
  v_s public.applicant_question_submissions%rowtype;
  v_added boolean := false;
begin
  if not public.is_app_admin() then
    raise exception 'Only SchoolVault admins review questions.' using errcode = '42501';
  end if;
  select * into v_s from public.applicant_question_submissions s where s.id = p_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  if v_s.status <> 'pending' then
    return jsonb_build_object('ok', true, 'already', true, 'status', v_s.status);
  end if;
  if coalesce(p_approve, false) then
    if v_s.kind = 'question' then
      insert into public.applicant_questions
        (exam_type, subject, year, topic, question_hash, question_text, option_a, option_b, option_c, option_d, option_e,
         correct_option, explanation, passage, image_url, source, is_ai_generated, contributed_by, explanation_by, verified_at)
      values
        (v_s.exam_type, v_s.subject, v_s.year, v_s.topic, v_s.question_hash, v_s.question_text, v_s.option_a, v_s.option_b,
         v_s.option_c, v_s.option_d, v_s.option_e, v_s.correct_option, v_s.explanation, v_s.passage, v_s.image_url,
         v_s.source, v_s.source = 'ai', v_s.submitted_by, case when v_s.explanation is not null then v_s.submitted_by end, now())
      on conflict (question_hash) do nothing;
      v_added := found;
    else
      update public.applicant_questions q
         set explanation = v_s.explanation, explanation_by = v_s.submitted_by
       where q.question_hash = v_s.question_hash and q.explanation is null;
      v_added := found;
    end if;
  end if;
  update public.applicant_question_submissions s
     set status = case when coalesce(p_approve, false) then 'approved' else 'rejected' end,
         review_note = coalesce(left(nullif(btrim(coalesce(p_note, '')), ''), 500),
                                case when coalesce(p_approve, false) and not v_added then 'Already in the bank.' end),
         reviewed_by = v_admin,
         reviewed_at = now()
   where s.id = v_s.id;
  return jsonb_build_object('ok', true, 'status', case when coalesce(p_approve, false) then 'approved' else 'rejected' end, 'in_bank', v_added);
end
$$;

-- ---------------------------------------------------------------------------------------------
-- 3. Course and track rules for what a package covers

-- The UTME subjects and their groups, as src/utils/utme.ts has them.
create table if not exists public.applicant_subject_groups (
  subject text primary key check (subject ~ '^[a-z0-9][a-z0-9-]{1,39}$'),
  name text not null check (char_length(name) between 1 and 60),
  groups text[] not null default '{}' check (groups <@ array['science', 'art', 'social', 'vocational'])
);
insert into public.applicant_subject_groups (subject, name, groups) values
  ('english', 'Use of English', '{}'),
  ('mathematics', 'Mathematics', '{science}'),
  ('physics', 'Physics', '{science}'),
  ('chemistry', 'Chemistry', '{science}'),
  ('biology', 'Biology', '{science}'),
  ('agriculture', 'Agricultural Science', '{science}'),
  ('geography', 'Geography', '{science,social}'),
  ('economics', 'Economics', '{social}'),
  ('government', 'Government', '{social}'),
  ('commerce', 'Commerce', '{social}'),
  ('accounting', 'Principles of Accounts', '{social}'),
  ('literature', 'Literature in English', '{art}'),
  ('crs', 'Christian Religious Studies', '{art}'),
  ('irs', 'Islamic Studies', '{art}'),
  ('history', 'History', '{art,social}'),
  ('art', 'Fine Art', '{art}'),
  ('music', 'Music', '{art}'),
  ('french', 'French', '{art}'),
  ('arabic', 'Arabic', '{art}'),
  ('yoruba', 'Yoruba', '{art}'),
  ('igbo', 'Igbo', '{art}'),
  ('hausa', 'Hausa', '{art}'),
  ('home-economics', 'Home Economics', '{vocational}'),
  ('civic-education', 'Civic Education', '{social}'),
  ('further-mathematics', 'Further Mathematics', '{science}'),
  ('computer-studies', 'Computer Studies', '{science}')
on conflict (subject) do nothing;

-- JAMB course rules (the same as COURSES in src/utils/utme.ts): required subjects besides Use of
-- English; slots, each needing one subject from its list; and the groups the other subjects may
-- come from (empty: any). "other" is any course not listed: any three subjects.
create table if not exists public.applicant_jamb_courses (
  course text primary key check (course ~ '^[a-z0-9][a-z0-9_-]{1,59}$'),
  name text not null check (char_length(name) between 1 and 80),
  field text not null check (char_length(field) between 1 and 60),
  required text[] not null default '{}',
  slots jsonb not null default '[]' check (jsonb_typeof(slots) = 'array'),
  rest text[] check (rest is null or rest <@ array['science', 'art', 'social', 'vocational']),
  active boolean not null default true,
  sort smallint not null default 0
);
insert into public.applicant_jamb_courses (course, name, field, required, slots, rest, sort) values
  ('medicine', 'Medicine and Surgery', 'Health sciences', '{biology,chemistry,physics}', '[]', null, 1),
  ('dentistry', 'Dentistry', 'Health sciences', '{biology,chemistry,physics}', '[]', null, 2),
  ('nursing', 'Nursing Science', 'Health sciences', '{biology,chemistry,physics}', '[]', null, 3),
  ('mls', 'Medical Laboratory Science', 'Health sciences', '{biology,chemistry,physics}', '[]', null, 4),
  ('physiotherapy', 'Physiotherapy', 'Health sciences', '{biology,chemistry,physics}', '[]', null, 5),
  ('pharmacy', 'Pharmacy', 'Health sciences', '{biology,chemistry}', '[["physics","mathematics"]]', null, 6),
  ('engineering', 'Engineering (all branches)', 'Engineering', '{mathematics,physics,chemistry}', '[]', null, 7),
  ('computer-science', 'Computer Science', 'Sciences', '{mathematics,physics}', '[["biology","chemistry","agriculture","economics","geography"]]', null, 8),
  ('microbiology', 'Microbiology', 'Sciences', '{biology,chemistry}', '[["physics","mathematics"]]', null, 9),
  ('biochemistry', 'Biochemistry', 'Sciences', '{biology,chemistry}', '[["physics","mathematics"]]', null, 10),
  ('architecture', 'Architecture', 'Environmental sciences', '{mathematics,physics}', '[["chemistry","geography","art","biology","economics"]]', null, 11),
  ('agriculture', 'Agriculture', 'Agriculture', '{chemistry}', '[["biology","agriculture"],["physics","mathematics"]]', null, 12),
  ('accounting', 'Accounting', 'Management sciences', '{mathematics,economics}', '[]', null, 13),
  ('business-admin', 'Business Administration', 'Management sciences', '{mathematics,economics}', '[]', null, 14),
  ('banking-finance', 'Banking and Finance', 'Management sciences', '{mathematics,economics}', '[]', null, 15),
  ('economics', 'Economics', 'Social sciences', '{mathematics,economics}', '[]', '{art,social}', 16),
  ('political-science', 'Political Science', 'Social sciences', '{}', '[["government","history"]]', '{art,social}', 17),
  ('law', 'Law', 'Law', '{literature}', '[]', '{art,social}', 18),
  ('mass-communication', 'Mass Communication', 'Arts and social sciences', '{literature}', '[]', '{art,social}', 19),
  ('english', 'English and Literary Studies', 'Arts', '{literature}', '[]', '{art,social}', 20),
  ('other', 'Another course', 'Any', '{}', '[]', null, 99)
on conflict (course) do nothing;

-- WAEC and NECO subjects by track. Use of English, Mathematics and Civic Education are in every
-- track, with the subjects most schools offer across tracks. An admin can add or remove rows.
create table if not exists public.applicant_track_subjects (
  track text not null check (track in ('science', 'arts', 'commercial')),
  subject text not null check (subject ~ '^[a-z0-9][a-z0-9-]{1,39}$'),
  primary key (track, subject)
);
insert into public.applicant_track_subjects (track, subject)
select t.track, s.subject
  from (values ('science'), ('arts'), ('commercial')) t(track)
 cross join (values ('english'), ('mathematics'), ('civic-education'), ('economics'), ('biology'), ('agriculture'),
                    ('geography'), ('computer-studies')) s(subject)
union all
select 'science', s from unnest(array['physics', 'chemistry', 'further-mathematics']) s
union all
select 'arts', s from unnest(array['literature', 'crs', 'irs', 'history', 'government', 'french', 'music', 'art',
                                   'yoruba', 'igbo', 'hausa', 'arabic']) s
union all
select 'commercial', s from unnest(array['commerce', 'accounting', 'government']) s
on conflict (track, subject) do nothing;

-- Raises when JAMB subjects don't fit the course (Use of English is left out of the check).
create or replace function public.sv_check_jamb_course(p_course text, p_subjects text[])
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_rule public.applicant_jamb_courses%rowtype;
  v_subjects text[];
  v_others text[];
  v_slots integer;
  v_used text[];
  v_missing integer[];
  v_need text;
  v_bad text;
  v_groups text;
begin
  select * into v_rule from public.applicant_jamb_courses c where c.course = p_course and c.active;
  if not found then
    raise exception 'Choose your course from the list, or "Another course".' using errcode = 'P0001', hint = 'course_unknown';
  end if;
  v_subjects := array(select distinct s from unnest(coalesce(p_subjects, '{}'::text[])) s where s <> 'english');
  if cardinality(v_subjects) <> 3 then
    raise exception 'JAMB: choose Use of English and three other subjects.' using errcode = 'P0001', hint = 'subject_count';
  end if;
  select string_agg(coalesce(g.name, r), ', ' order by r) into v_need
    from unnest(v_rule.required) r
    left join public.applicant_subject_groups g on g.subject = r
   where not (r = any (v_subjects));
  if v_need is not null then
    raise exception '% needs %.', v_rule.name, v_need using errcode = 'P0001', hint = 'course_needs_subject';
  end if;

  v_others := array(select s from unnest(v_subjects) s where not (s = any (v_rule.required)) order by s);
  v_slots := jsonb_array_length(v_rule.slots);
  -- The way of filling the slots that leaves the fewest empty, as checkCombination does.
  with recursive walk(i, used, missing) as (
    select 0, '{}'::text[], '{}'::integer[]
    union all
    select w.i + 1,
           case when c.s is null then w.used else w.used || c.s end,
           case when c.s is null then w.missing || w.i else w.missing end
      from walk w
     cross join lateral (
       select o.s from unnest(v_others) o(s)
        where not (o.s = any (w.used)) and (v_rule.slots -> w.i) ? o.s
       union all
       select null::text
     ) c
     where w.i < v_slots
  )
  select w.used, w.missing into v_used, v_missing
    from walk w
   where w.i = v_slots
   order by cardinality(w.missing), cardinality(w.used) desc
   limit 1;
  if cardinality(v_missing) > 0 then
    select string_agg(coalesce(g.name, x.s), ' or ' order by x.n) into v_need
      from jsonb_array_elements_text(v_rule.slots -> v_missing[1]) with ordinality x(s, n)
      left join public.applicant_subject_groups g on g.subject = x.s;
    raise exception '% needs one of %.', v_rule.name, v_need using errcode = 'P0001', hint = 'course_needs_subject';
  end if;

  if v_rule.rest is not null then
    select coalesce(g.name, o.s) into v_bad
      from unnest(v_others) o(s)
      left join public.applicant_subject_groups g on g.subject = o.s
     where not (o.s = any (coalesce(v_used, '{}'::text[])))
       and not (coalesce(g.groups, '{}'::text[]) && v_rule.rest)
     order by o.s
     limit 1;
    if v_bad is not null then
      select string_agg(case x when 'art' then 'Arts' when 'social' then 'Social Science' when 'science' then 'Science' else 'Vocational' end,
                        ' or ' order by x) into v_groups
        from unnest(v_rule.rest) x;
      raise exception '% isn''t usually accepted for %: choose a % subject instead.', v_bad, v_rule.name, v_groups
        using errcode = 'P0001', hint = 'course_subject_not_accepted';
    end if;
  end if;
end
$$;

-- Raises when a WAEC or NECO subject isn't in the chosen track.
create or replace function public.sv_check_track(p_exam_title text, p_track text, p_subjects text[])
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_bad text;
begin
  select coalesce(g.name, s) into v_bad
    from unnest(coalesce(p_subjects, '{}'::text[])) s
    left join public.applicant_subject_groups g on g.subject = s
   where not exists (select 1 from public.applicant_track_subjects t where t.track = p_track and t.subject = s)
   order by s
   limit 1;
  if v_bad is not null then
    raise exception '% %: % isn''t a % subject. Choose % subjects, or another track.', p_exam_title,
      initcap(p_track), v_bad, initcap(p_track), initcap(p_track)
      using errcode = 'P0001', hint = 'subject_not_in_track';
  end if;
end
$$;

-- What a package choice covers, checked. Replaces Step 1's with the course and track checks
-- added; everything else is unchanged.
create or replace function public.sv_scope_snapshot(p_terms jsonb, p_config jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_exam_types text[];
  v_max_years integer;
  v_rule public.applicant_package_exams%rowtype;
  v_entry jsonb;
  v_subject jsonb;
  v_year_value jsonb;
  v_exam text;
  v_slug text;
  v_choice text;
  v_year numeric;
  v_years integer[];
  v_seen_exams text[] := '{}';
  v_seen_subjects text[];
  v_count integer;
  v_subjects jsonb;
  v_out jsonb;
  v_exams jsonb := '[]'::jsonb;
  v_this_year integer := extract(year from now())::integer;
begin
  if jsonb_typeof(p_terms) is distinct from 'object' or jsonb_typeof(p_terms -> 'exam_types') is distinct from 'array'
     or jsonb_typeof(p_terms -> 'max_years_per_subject') is distinct from 'number' then
    raise exception 'That isn''t a question package.' using errcode = 'P0001', hint = 'unknown_package';
  end if;
  v_exam_types := array(select jsonb_array_elements_text(p_terms -> 'exam_types'));
  v_max_years := (p_terms ->> 'max_years_per_subject')::integer;
  if jsonb_typeof(p_config) is distinct from 'object' or jsonb_typeof(p_config -> 'exams') is distinct from 'array' then
    raise exception 'Choose at least one exam.' using errcode = 'P0001', hint = 'no_exams';
  end if;
  if jsonb_array_length(p_config -> 'exams') = 0 then
    raise exception 'Choose at least one exam.' using errcode = 'P0001', hint = 'no_exams';
  end if;
  if cardinality(v_exam_types) = 1 and jsonb_array_length(p_config -> 'exams') <> 1 then
    raise exception 'This package covers one exam.' using errcode = 'P0001', hint = 'one_exam_only';
  end if;

  for v_entry in select value from jsonb_array_elements(p_config -> 'exams') loop
    v_exam := upper(coalesce(v_entry ->> 'exam', ''));
    if not (v_exam = any (v_exam_types)) then
      raise exception 'This package doesn''t cover %.', coalesce(nullif(v_entry ->> 'exam', ''), 'that exam')
        using errcode = 'P0001', hint = 'exam_not_in_package';
    end if;
    if v_exam = any (v_seen_exams) then
      raise exception 'Each exam goes in once.' using errcode = 'P0001', hint = 'duplicate_exam';
    end if;
    v_seen_exams := v_seen_exams || v_exam;
    select * into v_rule from public.applicant_package_exams e where e.exam = v_exam;
    if not found or not v_rule.available or v_rule.bank_exam_type is null then
      raise exception '% packages aren''t available yet.', coalesce(v_rule.title, v_exam)
        using errcode = 'P0001', hint = 'exam_not_available';
    end if;

    v_count := case when jsonb_typeof(v_entry -> 'subjects') = 'array' then jsonb_array_length(v_entry -> 'subjects') else 0 end;
    if v_count < v_rule.min_subjects or v_count > v_rule.max_subjects then
      raise exception '%: choose % subjects.', v_rule.title,
        case when v_rule.min_subjects = v_rule.max_subjects then v_rule.min_subjects::text
             else v_rule.min_subjects || ' to ' || v_rule.max_subjects end
        using errcode = 'P0001', hint = 'subject_count';
    end if;

    v_seen_subjects := '{}';
    v_subjects := '[]'::jsonb;
    for v_subject in select value from jsonb_array_elements(v_entry -> 'subjects') loop
      v_slug := lower(coalesce(v_subject ->> 'subject', ''));
      if v_slug !~ '^[a-z0-9][a-z0-9-]{1,39}$' then
        raise exception 'That subject isn''t one School Vault knows.' using errcode = 'P0001', hint = 'bad_subject';
      end if;
      if v_slug = any (v_seen_subjects) then
        raise exception 'Each subject goes in once.' using errcode = 'P0001', hint = 'duplicate_subject';
      end if;
      v_seen_subjects := v_seen_subjects || v_slug;
      v_count := case when jsonb_typeof(v_subject -> 'years') = 'array' then jsonb_array_length(v_subject -> 'years') else 0 end;
      if v_count = 0 then
        raise exception 'Choose at least one year for each subject.' using errcode = 'P0001', hint = 'no_years';
      end if;
      if v_count > v_max_years then
        raise exception 'Choose up to % years for each subject.', v_max_years
          using errcode = 'P0001', hint = 'too_many_years';
      end if;
      v_years := '{}';
      for v_year_value in select value from jsonb_array_elements(v_subject -> 'years') loop
        if jsonb_typeof(v_year_value) <> 'number' then
          raise exception 'Years are written as numbers, like 2021.' using errcode = 'P0001', hint = 'bad_year';
        end if;
        v_year := (v_year_value #>> '{}')::numeric;
        if v_year <> trunc(v_year) or v_year < 1978 or v_year > v_this_year then
          raise exception 'Years run from 1978 to %.', v_this_year using errcode = 'P0001', hint = 'bad_year';
        end if;
        if v_year::integer = any (v_years) then
          raise exception 'Each year goes in once.' using errcode = 'P0001', hint = 'duplicate_year';
        end if;
        v_years := v_years || v_year::integer;
      end loop;
      select min(y) into v_year
        from unnest(v_years) y
       where not exists (
         select 1 from public.applicant_papers p
          where p.exam_type = v_rule.bank_exam_type and p.subject = v_slug and p.year = y and p.withdrawn_at is null
       );
      if v_year is not null then
        raise exception '% % % isn''t a verified past paper yet. Choose one of the verified years.', v_rule.title, v_slug, v_year
          using errcode = 'P0001', hint = 'year_not_verified';
      end if;
      v_subjects := v_subjects || jsonb_build_array(jsonb_build_object(
        'subject', v_slug,
        'years', (select jsonb_agg(y order by y) from unnest(v_years) y)
      ));
    end loop;
    if not (v_rule.required_subjects <@ v_seen_subjects) then
      raise exception '% includes %.', v_rule.title, array_to_string(v_rule.required_subjects, ', ')
        using errcode = 'P0001', hint = 'missing_required_subject';
    end if;

    v_out := jsonb_build_object(
      'exam', v_exam,
      'bank_exam_type', v_rule.bank_exam_type,
      'subjects', (select jsonb_agg(s order by s ->> 'subject') from jsonb_array_elements(v_subjects) s)
    );
    if v_rule.subject_rule = 'jamb_course' then
      v_choice := lower(coalesce(v_entry ->> 'course', ''));
      if v_choice !~ '^[a-z0-9][a-z0-9_-]{1,59}$' then
        raise exception 'Choose the course you''re applying for.' using errcode = 'P0001', hint = 'course_required';
      end if;
      perform public.sv_check_jamb_course(v_choice, v_seen_subjects);
      v_out := v_out || jsonb_build_object('course', v_choice);
    elsif v_rule.subject_rule = 'track' then
      v_choice := lower(coalesce(v_entry ->> 'track', ''));
      if v_choice not in ('science', 'arts', 'commercial') then
        raise exception 'Choose Science, Arts or Commercial.' using errcode = 'P0001', hint = 'track_required';
      end if;
      perform public.sv_check_track(v_rule.title, v_choice, v_seen_subjects);
      v_out := v_out || jsonb_build_object('track', v_choice);
    end if;
    v_exams := v_exams || jsonb_build_array(v_out);
  end loop;

  return jsonb_build_object(
    'v', 1,
    'product', p_terms,
    'exams', (
      select jsonb_agg(e order by x.sort, e ->> 'exam')
        from jsonb_array_elements(v_exams) e
        join public.applicant_package_exams x on x.exam = e ->> 'exam'
    )
  );
end
$$;

-- ---------------------------------------------------------------------------------------------
-- 4. ALOC fetches: one job per paper, locked while it runs, retried with backoff

create table if not exists public.aloc_fetch_jobs (
  id uuid primary key default gen_random_uuid(),
  -- paper: one exam's subject and year, page by page. catalogue: an exam's list of papers.
  kind text not null check (kind in ('paper', 'catalogue')),
  exam_type text not null check (exam_type in ('JAMB', 'WAEC', 'NECO', 'POST_UTME')),
  subject text not null default '' check (subject = '' or subject ~ '^[a-z0-9][a-z0-9-]{1,39}$'),
  year integer not null default 0 check (year = 0 or year between 1978 and 2100),
  status text not null default 'queued' check (status in ('queued', 'running', 'done', 'failed')),
  lease_id uuid,
  lease_until timestamptz,
  attempts integer not null default 0 check (attempts >= 0),
  next_attempt_at timestamptz not null default now(),
  -- ALOC's cursor for the next page, so a retry carries on where the last try stopped.
  next_cursor text check (next_cursor is null or char_length(next_cursor) <= 300),
  pages integer not null default 0 check (pages >= 0),
  questions_seen integer not null default 0 check (questions_seen >= 0),
  questions_new integer not null default 0 check (questions_new >= 0),
  provider_questions integer check (provider_questions is null or provider_questions >= 0),
  credits_remaining integer,
  last_http_status integer,
  last_error text check (last_error is null or char_length(last_error) <= 500),
  -- What first asked for it: a paid order, a redeemed code, a student's set, a free drill, an admin.
  first_reason text check (first_reason is null or first_reason in ('order', 'code', 'student', 'free', 'admin')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  constraint aloc_fetch_jobs_one unique (kind, exam_type, subject, year),
  constraint aloc_fetch_jobs_shape check (
    (kind = 'paper' and subject <> '' and year > 0) or (kind = 'catalogue' and subject = '' and year = 0)
  ),
  constraint aloc_fetch_jobs_leased check (status <> 'running' or (lease_id is not null and lease_until is not null))
);
create index if not exists aloc_fetch_jobs_due on public.aloc_fetch_jobs (next_attempt_at) where status in ('queued', 'failed');

-- Claims a paper (or an exam's catalogue) for one fetch. Answers:
--   claimed  fetch it now, with this lease (and ALOC's cursor to carry on from, if any);
--   done     the bank already holds the paper;
--   busy     another request is fetching it (retry_after seconds);
--   backoff  the last try failed; it's tried again after retry_after seconds;
--   unverified  not a verified paper: never fetched.
create or replace function public.sv_aloc_job_claim(
  p_kind text,
  p_exam text,
  p_subject text default '',
  p_year integer default 0,
  p_reason text default null,
  p_lease_seconds integer default 120
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_kind text := lower(btrim(coalesce(p_kind, '')));
  v_exam text := upper(btrim(coalesce(p_exam, '')));
  v_subject text := lower(btrim(coalesce(p_subject, '')));
  v_year integer := coalesce(p_year, 0);
  v_lease uuid := gen_random_uuid();
  v_seconds integer := least(greatest(coalesce(p_lease_seconds, 120), 15), 900);
  v_job public.aloc_fetch_jobs%rowtype;
  v_paper public.applicant_papers%rowtype;
begin
  if v_kind not in ('paper', 'catalogue') or v_exam not in ('JAMB', 'WAEC', 'NECO', 'POST_UTME') then
    return jsonb_build_object('ok', false, 'state', 'bad_request');
  end if;
  if v_kind = 'catalogue' then
    v_subject := '';
    v_year := 0;
  else
    select * into v_paper from public.applicant_papers p
     where p.exam_type = v_exam and p.subject = v_subject and p.year = v_year;
    if not found or v_paper.withdrawn_at is not null then
      return jsonb_build_object('ok', false, 'state', 'unverified');
    end if;
    if v_paper.filled_at is not null then
      return jsonb_build_object('ok', true, 'state', 'done', 'bank_questions', v_paper.bank_questions);
    end if;
  end if;

  insert into public.aloc_fetch_jobs (kind, exam_type, subject, year, first_reason, provider_questions)
  values (v_kind, v_exam, v_subject, v_year,
          case when p_reason in ('order', 'code', 'student', 'free', 'admin') then p_reason end,
          v_paper.provider_questions)
  on conflict (kind, exam_type, subject, year) do nothing;

  update public.aloc_fetch_jobs j
     set status = 'running',
         lease_id = v_lease,
         lease_until = now() + make_interval(secs => v_seconds),
         attempts = j.attempts + 1,
         started_at = coalesce(j.started_at, now()),
         provider_questions = coalesce(v_paper.provider_questions, j.provider_questions),
         updated_at = now()
   where j.kind = v_kind and j.exam_type = v_exam and j.subject = v_subject and j.year = v_year
     and (
       (j.status in ('queued', 'failed') and j.next_attempt_at <= now())
       or (j.status = 'running' and j.lease_until <= now())
       -- A paper marked done whose bank copy was cleared, or a catalogue an admin refreshes.
       or (j.status = 'done' and (v_kind = 'paper' or p_reason = 'admin'))
     )
  returning * into v_job;
  if found then
    return jsonb_build_object(
      'ok', true, 'state', 'claimed', 'job_id', v_job.id, 'lease_id', v_lease, 'lease_until', v_job.lease_until,
      'cursor', v_job.next_cursor, 'pages', v_job.pages, 'attempts', v_job.attempts,
      'provider_questions', v_job.provider_questions
    );
  end if;

  select * into v_job from public.aloc_fetch_jobs j
   where j.kind = v_kind and j.exam_type = v_exam and j.subject = v_subject and j.year = v_year;
  if v_job.status = 'done' then
    return jsonb_build_object('ok', true, 'state', 'done', 'job_id', v_job.id, 'finished_at', v_job.finished_at);
  end if;
  if v_job.status = 'running' then
    return jsonb_build_object('ok', false, 'state', 'busy', 'job_id', v_job.id,
      'retry_after', greatest(ceil(extract(epoch from v_job.lease_until - now()))::integer, 1));
  end if;
  return jsonb_build_object('ok', false, 'state', 'backoff', 'job_id', v_job.id, 'attempts', v_job.attempts,
    'last_error', v_job.last_error, 'last_http_status', v_job.last_http_status,
    'retry_after', greatest(ceil(extract(epoch from v_job.next_attempt_at - now()))::integer, 1));
end
$$;

-- Keeps a running fetch's place after each page (and its lease alive). Refused once the lease
-- ran out and another request took the job.
create or replace function public.sv_aloc_job_progress(
  p_job uuid,
  p_lease_id uuid,
  p_cursor text,
  p_pages integer default 1,
  p_seen integer default 0,
  p_new integer default 0,
  p_credits integer default null,
  p_lease_seconds integer default 120
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.aloc_fetch_jobs j
     set next_cursor = left(nullif(p_cursor, ''), 300),
         pages = j.pages + greatest(coalesce(p_pages, 0), 0),
         questions_seen = j.questions_seen + greatest(coalesce(p_seen, 0), 0),
         questions_new = j.questions_new + greatest(coalesce(p_new, 0), 0),
         credits_remaining = coalesce(p_credits, j.credits_remaining),
         lease_until = now() + make_interval(secs => least(greatest(coalesce(p_lease_seconds, 120), 15), 900)),
         updated_at = now()
   where j.id = p_job and j.lease_id = p_lease_id and j.status = 'running';
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'lease_lost');
  end if;
  return jsonb_build_object('ok', true);
end
$$;

-- Ends a fetch.
--   done    the whole paper is in the bank (applicant_papers.filled_at is set, with how many checked
--           questions it holds).
--   paused  the request ran out of time between pages: the job waits, keeping ALOC's cursor, for
--           the next request to carry on from the same page (not counted as a try).
--   failed  tried again later, after 2, 4, 8 … minutes up to 6 hours; at least 30 minutes when
--           ALOC was busy or out of credits, 6 hours when it refused the key or plan.
--   none    ALOC had no questions: tried again in a day.
-- A paper that only ALOC's catalogue verified is taken off sale (withdrawn_at) when the fetch
-- brings no usable question, so nobody buys an empty paper. Packs already bought keep it.
create or replace function public.sv_aloc_job_finish(
  p_job uuid,
  p_lease_id uuid,
  p_outcome text,
  p_http_status integer default null,
  p_error text default null,
  p_provider_questions integer default null,
  p_credits integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job public.aloc_fetch_jobs%rowtype;
  v_wait interval;
  v_bank integer;
  v_withdrawn integer := 0;
begin
  if coalesce(p_outcome, '') not in ('done', 'paused', 'failed', 'none') then
    return jsonb_build_object('ok', false, 'reason', 'bad_outcome');
  end if;
  select * into v_job from public.aloc_fetch_jobs j where j.id = p_job and j.lease_id = p_lease_id and j.status = 'running' for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'lease_lost');
  end if;

  if p_outcome = 'paused' then
    update public.aloc_fetch_jobs j
       set status = 'queued', lease_id = null, lease_until = null, next_attempt_at = now(),
           attempts = greatest(j.attempts - 1, 0), credits_remaining = coalesce(p_credits, j.credits_remaining),
           updated_at = now()
     where j.id = v_job.id;
    return jsonb_build_object('ok', true, 'status', 'paused', 'cursor', v_job.next_cursor);
  end if;

  if p_outcome = 'done' then
    update public.aloc_fetch_jobs j
       set status = 'done', lease_id = null, lease_until = null, next_cursor = null, last_error = null,
           last_http_status = p_http_status, provider_questions = coalesce(p_provider_questions, j.provider_questions),
           credits_remaining = coalesce(p_credits, j.credits_remaining), finished_at = now(), updated_at = now()
     where j.id = v_job.id;
    if v_job.kind = 'paper' then
      select count(*) into v_bank
        from public.applicant_questions q
       where q.exam_type = v_job.exam_type and q.subject = v_job.subject and q.year = v_job.year and not q.hidden
         and public.sv_pack_question(q.source, q.is_ai_generated, q.verified_at);
      update public.applicant_papers p
         set filled_at = now(), bank_questions = v_bank, fill_error = null, fill_attempts = v_job.attempts,
             provider_questions = coalesce(p_provider_questions, p.provider_questions),
             withdrawn_at = case when v_bank = 0 and p.verified_by = 'aloc' then coalesce(p.withdrawn_at, now()) else p.withdrawn_at end,
             note = case when v_bank = 0 and p.verified_by = 'aloc' and p.withdrawn_at is null
                         then 'Taken off sale: ALOC sent no usable question for it.' else p.note end
       where p.exam_type = v_job.exam_type and p.subject = v_job.subject and p.year = v_job.year;
      v_withdrawn := case when v_bank = 0 then 1 else 0 end;
    end if;
    return jsonb_build_object('ok', true, 'status', 'done', 'bank_questions', v_bank, 'empty', v_withdrawn = 1);
  end if;

  if p_outcome = 'none' and v_job.kind = 'paper' and v_job.questions_seen = 0 then
    update public.applicant_papers p
       set withdrawn_at = now(), note = 'Taken off sale: ALOC had no questions for it.'
     where p.exam_type = v_job.exam_type and p.subject = v_job.subject and p.year = v_job.year
       and p.verified_by = 'aloc' and p.withdrawn_at is null;
    get diagnostics v_withdrawn = row_count;
  end if;

  v_wait := least(interval '6 hours', make_interval(mins => power(2, least(v_job.attempts, 9))::integer));
  if p_outcome = 'none' then
    v_wait := interval '1 day';
  elsif p_http_status in (401, 403) then
    v_wait := interval '6 hours';
  elsif p_http_status = 429 then
    v_wait := greatest(v_wait, interval '30 minutes');
  end if;
  update public.aloc_fetch_jobs j
     set status = 'failed', lease_id = null, lease_until = null, next_attempt_at = now() + v_wait,
         last_http_status = p_http_status, last_error = left(coalesce(nullif(p_error, ''), p_outcome), 500),
         credits_remaining = coalesce(p_credits, j.credits_remaining), updated_at = now()
     where j.id = v_job.id;
  if v_job.kind = 'paper' then
    update public.applicant_papers p
       set fill_error = left(coalesce(nullif(p_error, ''), p_outcome), 500), fill_attempts = v_job.attempts
     where p.exam_type = v_job.exam_type and p.subject = v_job.subject and p.year = v_job.year;
  end if;
  return jsonb_build_object('ok', true, 'status', 'failed', 'next_attempt_at', now() + v_wait);
end
$$;

-- Saves what ALOC sent for one paper into the shared bank, as checked questions (up to 100 at a
-- time). An unchecked copy of the same question (saved by a student's app before Step 2) takes
-- ALOC's answer, year and details, and its explanation goes if the answer changed. A checked
-- question, or one from a lecturer or an import, is left as it is.
create or replace function public.sv_bank_provider_rows(p_exam text, p_subject text, p_year integer, p_rows jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_exam text := upper(btrim(coalesce(p_exam, '')));
  v_subject text := lower(btrim(coalesce(p_subject, '')));
  v_row jsonb;
  v_q text;
  v_a text;
  v_b text;
  v_c text;
  v_d text;
  v_e text;
  v_k text;
  v_hash text;
  v_inserted boolean;
  v_added integer := 0;
  v_confirmed integer := 0;
  v_kept integer := 0;
  v_skipped integer := 0;
  v_bank integer;
begin
  if v_exam not in ('JAMB', 'WAEC', 'NECO', 'POST_UTME') or v_subject !~ '^[a-z0-9][a-z0-9-]{1,39}$'
     or p_year is null or p_year < 1978 or p_year > 2100 then
    return jsonb_build_object('ok', false, 'reason', 'bad_paper');
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then
    return jsonb_build_object('ok', false, 'reason', 'no_rows');
  end if;
  for v_row in select value from jsonb_array_elements(p_rows) with ordinality as t(value, n) where t.n <= 100 loop
    v_q := nullif(btrim(coalesce(v_row ->> 'question_text', '')), '');
    v_a := nullif(btrim(coalesce(v_row ->> 'option_a', '')), '');
    v_b := nullif(btrim(coalesce(v_row ->> 'option_b', '')), '');
    v_c := nullif(btrim(coalesce(v_row ->> 'option_c', '')), '');
    v_d := nullif(btrim(coalesce(v_row ->> 'option_d', '')), '');
    v_e := nullif(btrim(coalesce(v_row ->> 'option_e', '')), '');
    v_k := lower(btrim(coalesce(v_row ->> 'correct_option', '')));
    if v_q is null or v_a is null or v_b is null or v_c is null or v_d is null
       or v_k not in ('a', 'b', 'c', 'd', 'e') or (v_k = 'e' and v_e is null) then
      v_skipped := v_skipped + 1;
      continue;
    end if;
    v_hash := public.sv_question_hash(v_exam, v_subject, v_q, v_a, v_b, v_c, v_d, v_e);
    begin
      insert into public.applicant_questions as q
        (exam_type, subject, year, topic, question_hash, question_text, option_a, option_b, option_c, option_d, option_e,
         correct_option, passage, image_url, source, source_ref, is_ai_generated, verified_at)
      values
        (v_exam, v_subject, p_year, left(nullif(btrim(coalesce(v_row ->> 'topic', '')), ''), 120), v_hash, v_q,
         v_a, v_b, v_c, v_d, v_e, v_k, nullif(btrim(coalesce(v_row ->> 'passage', '')), ''),
         nullif(btrim(coalesce(v_row ->> 'image_url', '')), ''), 'aloc', left(nullif(v_row ->> 'source_ref', ''), 80), false, now())
      on conflict (question_hash) do update
         set year = excluded.year,
             topic = coalesce(excluded.topic, q.topic),
             correct_option = excluded.correct_option,
             explanation = case when q.correct_option = excluded.correct_option then q.explanation end,
             explanation_by = case when q.correct_option = excluded.correct_option then q.explanation_by end,
             passage = excluded.passage,
             image_url = excluded.image_url,
             source = 'aloc',
             source_ref = coalesce(excluded.source_ref, q.source_ref),
             is_ai_generated = false,
             verified_at = now()
       where q.verified_at is null and q.source in ('aloc', 'ai')
      returning (xmax = 0) into v_inserted;
      if not found then
        v_kept := v_kept + 1;
      elsif v_inserted then
        v_added := v_added + 1;
      else
        v_confirmed := v_confirmed + 1;
      end if;
    exception when check_violation or not_null_violation or string_data_right_truncation then
      v_skipped := v_skipped + 1;
    end;
  end loop;
  select count(*) into v_bank
    from public.applicant_questions q
   where q.exam_type = v_exam and q.subject = v_subject and q.year = p_year and not q.hidden
     and public.sv_pack_question(q.source, q.is_ai_generated, q.verified_at);
  return jsonb_build_object('ok', true, 'added', v_added, 'confirmed', v_confirmed, 'kept', v_kept,
    'skipped', v_skipped, 'bank_questions', v_bank);
end
$$;

-- Records the papers ALOC's catalogue lists for an exam ([{subject, year, questions}]) as
-- verified papers, when it lists at least p_min_questions for that year. An admin's paper and a
-- withdrawn paper are never changed. Post-UTME is never added this way: Post-UTME papers belong
-- to one school each, so an admin checks and adds them.
create or replace function public.sv_record_aloc_catalogue(p_exam text, p_papers jsonb, p_min_questions integer default 20)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_exam text := upper(btrim(coalesce(p_exam, '')));
  v_item jsonb;
  v_subject text;
  v_year integer;
  v_count integer;
  v_inserted boolean;
  v_added integer := 0;
  v_updated integer := 0;
  v_small integer := 0;
  v_skipped integer := 0;
  v_min integer := greatest(coalesce(p_min_questions, 20), 1);
begin
  if v_exam = 'POST_UTME' then
    return jsonb_build_object('ok', false, 'reason', 'post_utme_needs_admin');
  end if;
  if v_exam not in ('JAMB', 'WAEC', 'NECO') or jsonb_typeof(p_papers) is distinct from 'array' then
    return jsonb_build_object('ok', false, 'reason', 'bad_request');
  end if;
  for v_item in select value from jsonb_array_elements(p_papers) with ordinality as t(value, n) where t.n <= 2000 loop
    v_subject := lower(btrim(coalesce(v_item ->> 'subject', '')));
    v_year := case when (v_item ->> 'year') ~ '^[0-9]{4}$' then (v_item ->> 'year')::integer end;
    v_count := case when (v_item ->> 'questions') ~ '^[0-9]{1,6}$' then (v_item ->> 'questions')::integer end;
    if v_subject !~ '^[a-z0-9][a-z0-9-]{1,39}$' or v_year is null or v_year < 1978
       or v_year > extract(year from now())::integer or v_count is null then
      v_skipped := v_skipped + 1;
      continue;
    end if;
    if v_count < v_min then
      v_small := v_small + 1;
      continue;
    end if;
    insert into public.applicant_papers as p (exam_type, subject, year, verified_by, provider_questions, note, verified_at)
    values (v_exam, v_subject, v_year, 'aloc', v_count, 'Listed in ALOC''s catalogue', now())
    on conflict (exam_type, subject, year) do update
       set provider_questions = excluded.provider_questions
     where p.verified_by = 'aloc' and p.withdrawn_at is null
       and p.provider_questions is distinct from excluded.provider_questions
    returning (xmax = 0) into v_inserted;
    if found and v_inserted then
      v_added := v_added + 1;
    elsif found then
      v_updated := v_updated + 1;
    end if;
  end loop;
  return jsonb_build_object('ok', true, 'added', v_added, 'updated', v_updated, 'too_small', v_small, 'skipped', v_skipped);
end
$$;

-- The verified papers not yet in the bank that a request may fetch: the student's own (their
-- packs' years, or any year on an old pass) or, for a free drill that found too few questions,
-- any one. Papers being fetched or waiting to be retried are left out. Newest first, the asked
-- year before the others.
create or replace function public.sv_fill_candidates(
  p_user uuid,
  p_exam text,
  p_subject text,
  p_year integer default null,
  p_mode text default 'owned',
  p_limit integer default 2
)
returns table (exam_type text, subject text, year integer, provider_questions integer)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_exam text := upper(btrim(coalesce(p_exam, '')));
  v_subject text := lower(btrim(coalesce(p_subject, '')));
  v_owned integer[];
begin
  if p_user is null or v_exam not in ('JAMB', 'WAEC', 'NECO', 'POST_UTME') then
    return;
  end if;
  if coalesce(p_mode, 'owned') = 'owned' then
    v_owned := public.sv_owned_years(p_user, v_exam, v_subject, 'questions');
    if v_owned is not null and cardinality(v_owned) = 0 then
      return;
    end if;
  elsif p_mode <> 'free' then
    return;
  end if;
  return query
    select p.exam_type, p.subject, p.year, p.provider_questions
      from public.applicant_papers p
      left join public.aloc_fetch_jobs j
        on j.kind = 'paper' and j.exam_type = p.exam_type and j.subject = p.subject and j.year = p.year
     where p.exam_type = v_exam and p.subject = v_subject and p.withdrawn_at is null and p.filled_at is null
       and (p_year is null or p.year = p_year)
       and (v_owned is null or p.year = any (v_owned))
       and (j.id is null
            or (j.status in ('queued', 'failed') and j.next_attempt_at <= now())
            or (j.status = 'running' and j.lease_until <= now())
            or j.status = 'done')
     order by (p.year = p_year) desc nulls last, p.year desc
     limit least(greatest(coalesce(p_limit, 2), 1), case when p_mode = 'free' then 1 else 10 end);
end
$$;

-- A pack's papers and how far each is (service role: the Edge Functions). For a student's own
-- pack only: p_user must own it, or own the order it came from.
create or replace function public.sv_pack_papers(p_user uuid, p_pack uuid default null, p_order uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_pack public.applicant_pack_entitlements%rowtype;
begin
  if p_user is null then
    return jsonb_build_object('ok', false, 'reason', 'signed_out');
  end if;
  if p_pack is not null then
    select * into v_pack from public.applicant_pack_entitlements e where e.id = p_pack and e.user_id = p_user;
  elsif p_order is not null then
    select e.* into v_pack
      from public.applicant_pack_entitlements e
      join public.applicant_orders o on o.id = e.order_id
     where e.order_id = p_order and e.source = 'order' and o.user_id = p_user and e.user_id = p_user;
  end if;
  if v_pack.id is null then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  return jsonb_build_object(
    'ok', true,
    'pack_id', v_pack.id,
    'source', v_pack.source,
    'order_id', case when v_pack.source = 'order' then v_pack.order_id end,
    'active', v_pack.status = 'active' and v_pack.starts_at <= now() and (v_pack.expires_at is null or v_pack.expires_at > now()),
    'papers', coalesce((
      select jsonb_agg(jsonb_build_object(
               'exam_type', s.exam_type, 'subject', s.subject, 'year', s.year,
               'ready', p.filled_at is not null, 'bank_questions', coalesce(p.bank_questions, 0),
               'state', case
                 when p.filled_at is not null then 'ready'
                 when p.exam_type is null or p.withdrawn_at is not null then 'withdrawn'
                 when j.status = 'running' and j.lease_until > now() then 'preparing'
                 when j.status = 'failed' then 'retrying'
                 else 'waiting' end,
               'retry_at', case when j.status = 'failed' then j.next_attempt_at end,
               'error', case when j.status = 'failed' then j.last_error end)
             order by s.exam_type, s.subject, s.year)
        from public.applicant_pack_scope s
        left join public.applicant_papers p on p.exam_type = s.exam_type and p.subject = s.subject and p.year = s.year
        left join public.aloc_fetch_jobs j on j.kind = 'paper' and j.exam_type = s.exam_type and j.subject = s.subject and j.year = s.year
       where s.entitlement_id = v_pack.id
    ), '[]'::jsonb)
  );
end
$$;

-- After a pack's papers were fetched (or tried): moves its order along (all ready: active; some:
-- partially_fulfilled; none and failing: fulfilment_failed; still to do: fulfilment_pending) and
-- says how far it is. A pack from a code has no order of its own to move.
create or replace function public.sv_pack_settle(p_pack uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_pack public.applicant_pack_entitlements%rowtype;
  v_order public.applicant_orders%rowtype;
  v_total integer;
  v_ready integer;
  v_failed integer;
  v_next timestamptz;
  v_error text;
  v_outcome text;
  v_result jsonb := null;
begin
  select * into v_pack from public.applicant_pack_entitlements e where e.id = p_pack;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  select count(*),
         count(*) filter (where p.filled_at is not null or p.withdrawn_at is not null or p.exam_type is null),
         count(*) filter (where p.filled_at is null and j.status = 'failed'),
         min(j.next_attempt_at) filter (where p.filled_at is null and j.status = 'failed'),
         max(j.last_error) filter (where p.filled_at is null and j.status = 'failed')
    into v_total, v_ready, v_failed, v_next, v_error
    from public.applicant_pack_scope s
    left join public.applicant_papers p on p.exam_type = s.exam_type and p.subject = s.subject and p.year = s.year
    left join public.aloc_fetch_jobs j on j.kind = 'paper' and j.exam_type = s.exam_type and j.subject = s.subject and j.year = s.year
   where s.entitlement_id = v_pack.id;
  v_outcome := case
    when v_ready >= v_total then 'ready'
    when v_ready > 0 and v_failed > 0 then 'partial'
    when v_failed > 0 then 'failed'
    else 'retrying' end;
  if v_pack.source = 'order' then
    select * into v_order from public.applicant_orders o where o.id = v_pack.order_id;
    if found and v_order.kind = 'pack' and v_order.status in ('paid', 'fulfilment_pending', 'partially_fulfilled', 'fulfilment_failed') then
      v_result := public.sv_order_fulfilment_result(v_order.id, v_outcome, v_error,
        greatest(coalesce(v_next - now(), interval '15 minutes'), interval '1 minute'));
    end if;
  end if;
  return jsonb_build_object('ok', true, 'outcome', v_outcome, 'papers', v_total, 'ready', v_ready, 'failed', v_failed,
    'order_status', coalesce(v_result ->> 'status', v_order.status));
end
$$;

-- The old one-at-a-time fill lease is replaced by aloc_fetch_jobs.
revoke execute on function public.sv_paper_fill_claim(text, text, integer, integer) from service_role;
revoke execute on function public.sv_paper_fill_done(text, text, integer, uuid, integer, text) from service_role;

-- ---------------------------------------------------------------------------------------------
-- 5. Reading the bank

-- A set from the bank for a pack or an old pass. Replaces Step 1's: the free path is gone (the
-- free drill is applicant_free_drill), and an old pass gets checked questions only, like a pack.
-- A pack gets up to 100 from the years it covers (only the year asked, if it is one of them),
-- with explanations where the pack includes them; a year none of the student's packs covers is
-- refused, and without a year only the covered years are used.
create or replace function public.applicant_pack(
  p_exam text,
  p_subject text,
  p_year integer default null,
  p_topic text default null,
  p_count integer default 10,
  p_free boolean default false
)
returns table (
  question_hash text, exam_type text, subject text, year integer, topic text, question_text text,
  option_a text, option_b text, option_c text, option_d text, option_e text, correct_option text,
  explanation text, has_explanation boolean, passage text, image_url text, is_ai_generated boolean, source text
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_exam text := upper(btrim(coalesce(p_exam, '')));
  v_subject text := lower(btrim(coalesce(p_subject, '')));
  v_legacy boolean;
  v_years integer[] := '{}';
  v_explained integer[] := '{}';
  v_limit integer;
  v_topic text := nullif(btrim(coalesce(p_topic, '')), '');
begin
  if v_user is null then
    raise exception 'Sign in to use the question bank' using errcode = '42501';
  end if;
  v_legacy := public.sv_entitled(v_user, 'aloc_full_access');
  if not v_legacy then
    v_years := coalesce(public.sv_owned_years(v_user, v_exam, v_subject, 'questions'), '{}');
    if p_year is not null then
      v_years := case when p_year = any (v_years) then array[p_year] else '{}'::integer[] end;
    end if;
    if cardinality(v_years) = 0 then
      raise exception 'Your packages don''t cover this exam, subject or year.' using errcode = '42501', hint = 'not_covered';
    end if;
    v_explained := array(
      select y from unnest(coalesce(public.sv_owned_years(v_user, v_exam, v_subject, 'explanations'), '{}')) y
       where y = any (v_years)
    );
  end if;
  v_limit := least(greatest(coalesce(p_count, 10), 1), 100);
  if v_topic is not null then
    v_topic := '%' || replace(replace(replace(v_topic, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  end if;
  return query
    select q.question_hash, q.exam_type, q.subject, q.year, q.topic, q.question_text,
           q.option_a, q.option_b, q.option_c, q.option_d, q.option_e, q.correct_option,
           case when v_legacy or q.year = any (v_explained) then q.explanation end, q.explanation is not null,
           q.passage, q.image_url, q.is_ai_generated, q.source
      from public.applicant_questions q
     where not q.hidden
       and q.exam_type = v_exam
       and q.subject = v_subject
       and (p_year is null or q.year = p_year)
       and (v_topic is null or q.topic ilike v_topic)
       and public.sv_pack_question(q.source, q.is_ai_generated, q.verified_at)
       and (v_legacy or q.year = any (v_years))
     order by random()
     limit v_limit;
end
$$;

-- Today's free drill: ten questions the server picks for one exam and subject, once a day (UTC)
-- across every subject, with the first two questions' explanations. Asked again the same day for
-- the same exam and subject, it gives the same questions (a reload); for anything else, "used".
-- With fewer than five questions in the bank it says too_few and doesn't count the drill, so the
-- server can fetch a paper first; for IJMB, JUPEB, NCE and Pre-Degree (no past papers) the app may
-- ask with p_allow_short and top the drill up with SchoolVault AI questions.
create or replace function public.applicant_free_drill(p_exam text, p_subject text, p_allow_short boolean default false)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_exam text := upper(btrim(coalesce(p_exam, '')));
  v_subject text := lower(btrim(coalesce(p_subject, '')));
  v_today date := (now() at time zone 'utc')::date;
  v_resets timestamptz := ((now() at time zone 'utc')::date + 1)::timestamp at time zone 'utc';
  v_usage public.applicant_daily_usage%rowtype;
  v_hashes text[];
  v_repeat boolean := false;
begin
  if v_user is null then
    return jsonb_build_object('ok', false, 'reason', 'signed_out');
  end if;
  if v_exam not in ('JAMB', 'WAEC', 'NECO', 'POST_UTME', 'IJMB', 'JUPEB', 'NCE', 'PRE_DEGREE')
     or v_subject !~ '^[a-z0-9][a-z0-9-]{1,39}$' then
    return jsonb_build_object('ok', false, 'reason', 'bad_request');
  end if;
  insert into public.applicant_daily_usage (user_id, usage_date) values (v_user, v_today)
  on conflict (user_id, usage_date) do nothing;
  select * into v_usage from public.applicant_daily_usage u
   where u.user_id = v_user and u.usage_date = v_today for update;

  if v_usage.free_drills_used >= 1 then
    if v_usage.free_drill_exam = v_exam and v_usage.free_drill_subject = v_subject then
      v_hashes := coalesce(v_usage.free_drill_hashes, '{}');
      v_repeat := true;
    else
      return jsonb_build_object('ok', false, 'reason', 'used', 'resets_at', v_resets,
        'exam', v_usage.free_drill_exam, 'subject', v_usage.free_drill_subject);
    end if;
  else
    v_hashes := array(
      select q.question_hash
        from public.applicant_questions q
       where not q.hidden and q.exam_type = v_exam and q.subject = v_subject
         and public.sv_servable_question(q.source, q.is_ai_generated, q.verified_at, q.exam_type)
       order by random()
       limit 10
    );
    if cardinality(v_hashes) < 5 and not (coalesce(p_allow_short, false) and v_exam in ('IJMB', 'JUPEB', 'NCE', 'PRE_DEGREE')) then
      return jsonb_build_object('ok', false, 'reason', 'too_few', 'have', cardinality(v_hashes), 'resets_at', v_resets);
    end if;
    update public.applicant_daily_usage u
       set free_drills_used = u.free_drills_used + 1, free_drill_hashes = v_hashes, free_drill_at = now(),
           free_drill_exam = v_exam, free_drill_subject = v_subject
     where u.id = v_usage.id;
  end if;

  return jsonb_build_object(
    'ok', true,
    'repeat', v_repeat,
    'resets_at', v_resets,
    'need_ai', greatest(10 - cardinality(v_hashes), 0),
    'questions', coalesce((
      select jsonb_agg(jsonb_build_object(
               'question_hash', q.question_hash, 'exam_type', q.exam_type, 'subject', q.subject, 'year', q.year,
               'topic', q.topic, 'question_text', q.question_text, 'option_a', q.option_a, 'option_b', q.option_b,
               'option_c', q.option_c, 'option_d', q.option_d, 'option_e', q.option_e, 'correct_option', q.correct_option,
               'explanation', case when t.n <= 2 then q.explanation end, 'has_explanation', q.explanation is not null,
               'passage', q.passage, 'image_url', q.image_url, 'is_ai_generated', q.is_ai_generated, 'source', q.source)
             order by t.n)
        from unnest(v_hashes) with ordinality t(h, n)
        join public.applicant_questions q on q.question_hash = t.h
    ), '[]'::jsonb)
  );
end
$$;

-- The Complete package's UTME mock: 60 Use of English questions and 40 for each of three other
-- subjects, all from the JAMB years the student's packs cover (any year on an old pass). Needs the
-- utme_mock feature; refused for a subject no pack covers. Fewer come back when the bank holds
-- fewer (the Edge Function fetches the owned papers first).
create or replace function public.applicant_utme_mock(p_subjects text[])
returns table (
  question_hash text, exam_type text, subject text, year integer, topic text, question_text text,
  option_a text, option_b text, option_c text, option_d text, option_e text, correct_option text,
  explanation text, has_explanation boolean, passage text, image_url text, is_ai_generated boolean, source text
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_subjects text[];
  v_subject text;
  v_years integer[];
  v_explained integer[];
  v_name text;
begin
  if v_user is null then
    raise exception 'Sign in to take the UTME mock' using errcode = '42501';
  end if;
  if not public.sv_has_feature(v_user, 'utme_mock', 'JAMB') then
    raise exception 'The 180-question UTME mock comes with the Complete Applicant Package.' using errcode = '42501', hint = 'needs_complete';
  end if;
  v_subjects := array(
    select distinct lower(btrim(s)) from unnest(coalesce(p_subjects, '{}'::text[])) s
     where lower(btrim(s)) <> 'english' and lower(btrim(s)) ~ '^[a-z0-9][a-z0-9-]{1,39}$'
  );
  if cardinality(v_subjects) <> 3 then
    raise exception 'Choose three subjects besides Use of English.' using errcode = 'P0001', hint = 'mock_subjects';
  end if;
  v_subjects := array['english'] || v_subjects;
  foreach v_subject in array v_subjects loop
    v_years := public.sv_owned_years(v_user, 'JAMB', v_subject, 'questions');
    if v_years is not null and cardinality(v_years) = 0 then
      select coalesce(g.name, v_subject) into v_name from (select 1) x
        left join public.applicant_subject_groups g on g.subject = v_subject;
      raise exception 'Your package doesn''t cover JAMB %.', v_name using errcode = '42501', hint = 'subject_not_owned';
    end if;
  end loop;
  foreach v_subject in array v_subjects loop
    v_years := public.sv_owned_years(v_user, 'JAMB', v_subject, 'questions');
    v_explained := public.sv_owned_years(v_user, 'JAMB', v_subject, 'explanations');
    return query
      select q.question_hash, q.exam_type, q.subject, q.year, q.topic, q.question_text,
             q.option_a, q.option_b, q.option_c, q.option_d, q.option_e, q.correct_option,
             case when v_explained is null or q.year = any (v_explained) then q.explanation end, q.explanation is not null,
             q.passage, q.image_url, q.is_ai_generated, q.source
        from public.applicant_questions q
       where not q.hidden and q.exam_type = 'JAMB' and q.subject = v_subject
         and public.sv_pack_question(q.source, q.is_ai_generated, q.verified_at)
         and (v_years is null or q.year = any (v_years))
       order by random()
       limit case when v_subject = 'english' then 60 else 40 end;
  end loop;
end
$$;

-- How many questions a student can be shown for each subject of an exam, and which years.
-- Replaces 20261216's, which counted unchecked questions too.
create or replace function public.applicant_bank_subjects(p_exam text)
returns table (subject text, questions integer, ai_questions integer, years integer[])
language sql
stable
security definer
set search_path = ''
as $$
  select q.subject,
         count(*)::integer,
         count(*) filter (where q.is_ai_generated)::integer,
         coalesce(array_agg(distinct q.year order by q.year desc) filter (where q.year is not null), '{}')
    from public.applicant_questions q
   where not q.hidden and q.exam_type = upper(btrim(p_exam)) and auth.uid() is not null
     and public.sv_servable_question(q.source, q.is_ai_generated, q.verified_at, q.exam_type)
   group by q.subject
   order by count(*) desc
$$;

-- Today's free drill. Replaces 20261216's with the drill's exam and subject added.
create or replace function public.free_drill_status()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_today date := (now() at time zone 'utc')::date;
  v_usage public.applicant_daily_usage%rowtype;
begin
  if v_user is null then
    return jsonb_build_object('signed_in', false);
  end if;
  select * into v_usage from public.applicant_daily_usage u where u.user_id = v_user and u.usage_date = v_today;
  return jsonb_build_object(
    'signed_in', true,
    'entitled', public.sv_entitled(v_user, 'aloc_full_access'),
    'used', coalesce(v_usage.free_drills_used, 0),
    'limit', 1,
    'exam', v_usage.free_drill_exam,
    'subject', v_usage.free_drill_subject,
    'resets_at', ((v_today + 1)::timestamp at time zone 'utc')
  );
end
$$;

-- The student's packs, each with what it covers and how ready each paper is.
create or replace function public.my_applicant_packs()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', e.id,
           'product_key', e.product_key,
           'title', coalesce(e.purchase_config #>> '{product,title}', e.product_key),
           'source', e.source,
           'status', e.status,
           'features', to_jsonb(e.features),
           'starts_at', e.starts_at,
           'expires_at', e.expires_at,
           'active', e.status = 'active' and e.starts_at <= now() and (e.expires_at is null or e.expires_at > now()),
           'order_id', case when e.source = 'order' then e.order_id end,
           'order_status', case when e.source = 'order' then (select o.status from public.applicant_orders o where o.id = e.order_id) end,
           'exams', coalesce(e.purchase_config -> 'exams', '[]'::jsonb),
           'papers', public.sv_pack_papers(e.user_id, e.id) -> 'papers'
         ) order by e.created_at desc), '[]'::jsonb)
    from public.applicant_pack_entitlements e
   where e.user_id = auth.uid()
$$;

-- ---------------------------------------------------------------------------------------------
-- 6. Verified User and Verified Institution through orders; the Paystack page kept for a retry

alter table public.payment_transactions add column if not exists authorization_url text;
alter table public.payment_transactions drop constraint if exists payment_transactions_authorization_url_check;
alter table public.payment_transactions add constraint payment_transactions_authorization_url_check
  check (authorization_url is null or (char_length(authorization_url) <= 500 and authorization_url ~ '^https://[^[:space:]]+$'));

alter table public.applicant_orders drop constraint if exists applicant_orders_kind_check;
alter table public.applicant_orders add constraint applicant_orders_kind_check check (kind in ('pack', 'codes', 'verification'));
alter table public.applicant_orders drop constraint if exists applicant_orders_verification_is_one;
alter table public.applicant_orders add constraint applicant_orders_verification_is_one check (kind <> 'verification' or quantity = 1);

-- The payments that renewed an approval (each added the tier's 365 days).
alter table public.account_verifications add column if not exists renewal_references text[] not null default '{}';

-- A verification request as bought: the tier's terms and what the badge shows. Raises with a hint
-- when it can't be bought: the institution's name is missing, a paid request is already waiting,
-- or the account holds the other tier's approval.
create or replace function public.sv_verification_request(p_user uuid, p_product_key text, p_config jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_product public.sv_products%rowtype;
  v_tier text;
  v_name text := nullif(btrim(coalesce(p_config ->> 'display_name', '')), '');
  v_school text := nullif(lower(btrim(coalesce(p_config ->> 'school_id', ''))), '');
  v_note text := nullif(btrim(coalesce(p_config ->> 'evidence_note', '')), '');
  v_open public.account_verifications%rowtype;
begin
  select * into v_product from public.sv_products p where p.product_key = p_product_key and p.product_type = 'verification';
  if not found or p_product_key not in ('verified_user', 'verified_institution') then
    raise exception 'That isn''t a verification.' using errcode = 'P0001', hint = 'unknown_product';
  end if;
  v_tier := substr(p_product_key, 10);
  if p_config is not null and jsonb_typeof(p_config) not in ('object', 'null') then
    raise exception 'Fill in the verification form.' using errcode = 'P0001', hint = 'bad_config';
  end if;
  if v_tier = 'institution' and v_name is null then
    raise exception 'Write the institution''s name as it should show with the badge.' using errcode = 'P0001', hint = 'display_name_required';
  end if;
  if char_length(v_name) > 120 then
    raise exception 'The name can be up to 120 characters.' using errcode = 'P0001', hint = 'display_name_too_long';
  end if;
  if v_school is not null and v_school !~ '^[a-z0-9][a-z0-9-]{1,99}$' then
    raise exception 'Choose the school from School Hub.' using errcode = 'P0001', hint = 'bad_school';
  end if;
  if char_length(v_note) > 1000 then
    raise exception 'The note can be up to 1,000 characters.' using errcode = 'P0001', hint = 'evidence_too_long';
  end if;
  select * into v_open from public.account_verifications v
   where v.user_id = p_user and v.status in ('pending', 'approved')
   order by v.created_at desc limit 1;
  if found and v_open.status = 'pending' and v_open.payment_reference is not null then
    raise exception 'Your verification request is paid for and waiting for review.' using errcode = 'P0001', hint = 'verification_pending';
  end if;
  if found and v_open.status = 'approved' and v_open.tier <> v_tier and (v_open.expires_at is null or v_open.expires_at > now()) then
    raise exception 'Your account is already verified as a %. Contact support to change it.',
      case v_open.tier when 'institution' then 'Verified Institution' else 'Verified User' end
      using errcode = 'P0001', hint = 'verified_other_tier';
  end if;
  return jsonb_build_object(
    'v', 1,
    'product', jsonb_build_object('key', v_product.product_key, 'title', v_product.title, 'tier', v_tier,
                                  'validity_days', v_product.validity_days),
    'request', jsonb_build_object('display_name', v_name, 'school_id', v_school, 'evidence_note', v_note)
  );
end
$$;

-- Opens an order. Replaces Step 1's with verification orders added (kind verification, one at a
-- time, the request's details in the snapshot); packs and codes are unchanged.
create or replace function public.sv_open_order(
  p_user uuid,
  p_product_key text,
  p_kind text,
  p_quantity integer,
  p_config jsonb,
  p_idempotency_key text,
  p_channel text default 'app'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing public.applicant_orders%rowtype;
  v_product public.sv_products%rowtype;
  v_order public.applicant_orders%rowtype;
  v_snapshot jsonb;
  v_quote jsonb;
  v_qty integer;
  v_hash text;
  v_email text;
  v_reference text;
  v_hint text;
  v_message text;
begin
  if p_user is null then
    return jsonb_build_object('ok', false, 'reason', 'no_user');
  end if;
  select u.email into v_email from auth.users u where u.id = p_user;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'no_user');
  end if;
  if coalesce(p_idempotency_key, '') !~ '^[A-Za-z0-9_-]{8,80}$' then
    return jsonb_build_object('ok', false, 'reason', 'bad_idempotency_key');
  end if;
  if coalesce(p_kind, '') not in ('pack', 'codes', 'verification') then
    return jsonb_build_object('ok', false, 'reason', 'bad_kind');
  end if;
  if coalesce(p_channel, '') not in ('app', 'web', 'store', 'admin') then
    return jsonb_build_object('ok', false, 'reason', 'bad_channel');
  end if;
  if p_kind in ('pack', 'verification') and coalesce(p_quantity, 1) <> 1 then
    return jsonb_build_object('ok', false, 'reason', 'bad_quantity', 'max_quantity', 1);
  end if;
  if p_kind = 'codes' and p_config is not null and jsonb_typeof(p_config) <> 'null' and p_config <> '{}'::jsonb then
    return jsonb_build_object('ok', false, 'reason', 'scope_chosen_at_redemption');
  end if;
  v_qty := case when p_kind = 'codes' then coalesce(p_quantity, 0) else 1 end;
  v_hash := md5(jsonb_build_object('product_key', p_product_key, 'kind', p_kind, 'quantity', v_qty,
    'config', case when p_kind in ('pack', 'verification') then p_config end)::text);

  -- One request per key at a time; a repeat gets the order the first one made.
  perform pg_advisory_xact_lock(hashtext('sv_order:' || p_user::text || ':' || p_idempotency_key));
  select * into v_existing from public.applicant_orders o
   where o.user_id = p_user and o.idempotency_key = p_idempotency_key;
  if found then
    if v_existing.request_hash <> v_hash then
      return jsonb_build_object('ok', false, 'reason', 'idempotency_conflict', 'order_id', v_existing.id);
    end if;
    return jsonb_build_object(
      'ok', true, 'already', true, 'order_id', v_existing.id, 'status', v_existing.status,
      'reference', v_existing.payment_reference, 'kind', v_existing.kind, 'quantity', v_existing.quantity,
      'unit_price_kobo', v_existing.unit_price_kobo, 'discount_kobo', v_existing.discount_kobo,
      'total_kobo', v_existing.total_kobo, 'email', v_email
    );
  end if;

  select * into v_product from public.sv_products p where p.product_key = p_product_key;
  if not found or v_product.product_type <> (case when p_kind = 'verification' then 'verification' else 'applicant_package' end) then
    return jsonb_build_object('ok', false, 'reason', 'unknown_product');
  end if;
  if not v_product.active then
    return jsonb_build_object('ok', false, 'reason', 'not_on_sale');
  end if;
  if v_email is null or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+$' then
    return jsonb_build_object('ok', false, 'reason', 'no_email');
  end if;

  begin
    v_snapshot := case
      when p_kind = 'pack' then public.sv_purchase_snapshot(p_product_key, p_config)
      when p_kind = 'verification' then public.sv_verification_request(p_user, p_product_key, p_config)
      else jsonb_build_object('v', 1, 'product', public.sv_package_terms(p_product_key)) end;
  exception when sqlstate 'P0001' then
    get stacked diagnostics v_message = message_text, v_hint = pg_exception_hint;
    return jsonb_build_object('ok', false, 'reason', coalesce(nullif(v_hint, ''), 'bad_config'), 'message', v_message);
  end;

  v_quote := public.sv_quote(p_product_key, v_qty);
  if not coalesce((v_quote ->> 'ok')::boolean, false) then
    return jsonb_build_object('ok', false, 'reason', v_quote ->> 'reason', 'max_quantity', v_quote -> 'max_quantity');
  end if;

  v_reference := 'sv_' || lower(to_hex((extract(epoch from clock_timestamp()) * 1000)::bigint))
    || '_' || substr(md5(gen_random_uuid()::text), 1, 16);
  insert into public.payment_transactions
    (user_id, reference, amount_kobo, currency, status, product_type, entitlement_key, product_key, quantity, email)
  values
    (p_user, v_reference, (v_quote ->> 'total_kobo')::bigint, 'NGN', 'pending', v_product.product_type,
     v_product.entitlement_key, v_product.product_key, v_qty, v_email);
  insert into public.applicant_orders
    (user_id, kind, product_key, quantity, base_price_kobo, discount_kobo, unit_price_kobo, total_kobo,
     purchase_config, channel, idempotency_key, request_hash, payment_reference, status)
  values
    (p_user, p_kind, p_product_key, v_qty, (v_quote ->> 'base_price_kobo')::integer, (v_quote ->> 'discount_kobo')::integer,
     (v_quote ->> 'unit_price_kobo')::integer, (v_quote ->> 'total_kobo')::bigint, v_snapshot, p_channel,
     p_idempotency_key, v_hash, v_reference, 'pending_payment')
  returning * into v_order;

  return jsonb_build_object(
    'ok', true, 'order_id', v_order.id, 'status', v_order.status, 'reference', v_reference,
    'kind', v_order.kind, 'quantity', v_order.quantity, 'unit_price_kobo', v_order.unit_price_kobo,
    'discount_kobo', v_order.discount_kobo, 'total_kobo', v_order.total_kobo, 'email', v_email
  );
end
$$;

-- Gives a paid order what it bought, exactly once. Replaces Step 1's with verification added:
-- a paid verification files a pending review request (or attaches the payment to an unpaid one),
-- or renews the same tier's approval by its validity (365 days) from when it ends. Packs and codes
-- are unchanged.
create or replace function public.sv_fulfill_order(p_order uuid, p_paid_kobo bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.applicant_orders%rowtype;
  v_snapshot jsonb;
  v_days integer;
  v_until timestamptz;
  v_pack uuid;
  v_have integer := 0;
  v_made integer := 0;
  v_tries integer;
  v_status text;
  v_label text;
  v_tier text;
  v_ver public.account_verifications%rowtype;
  v_ver_id uuid;
  v_renewed boolean := false;
  v_error text;
begin
  select * into v_order from public.applicant_orders o where o.id = p_order for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'unknown_order');
  end if;
  if v_order.status in ('fulfilment_pending', 'active', 'partially_fulfilled') then
    return jsonb_build_object('ok', true, 'already', true, 'order_id', v_order.id, 'kind', v_order.kind, 'status', v_order.status);
  end if;
  if v_order.status not in ('pending_payment', 'payment_failed', 'cancelled', 'paid', 'fulfilment_failed') then
    return jsonb_build_object('ok', false, 'reason', 'order_' || v_order.status, 'order_id', v_order.id);
  end if;
  if v_order.user_id is null then
    return jsonb_build_object('ok', false, 'reason', 'no_user', 'order_id', v_order.id);
  end if;
  if v_order.status in ('pending_payment', 'payment_failed', 'cancelled') then
    update public.applicant_orders o
       set status = 'paid', paid_kobo = p_paid_kobo, status_reason = null
     where o.id = v_order.id;
  end if;

  v_snapshot := v_order.purchase_config;
  v_days := nullif(v_snapshot #>> '{product,validity_days}', '')::integer;
  v_until := case when v_days is null then null else now() + make_interval(days => v_days) end;

  if v_order.kind = 'pack' then
    select e.id, e.expires_at into v_pack, v_until
      from public.applicant_pack_entitlements e
     where e.order_id = v_order.id and e.source = 'order';
    if not found then
      v_until := case when v_days is null then null else now() + make_interval(days => v_days) end;
      insert into public.applicant_pack_entitlements
        (user_id, product_key, source, order_id, purchase_config, features, starts_at, expires_at)
      values
        (v_order.user_id, v_order.product_key, 'order', v_order.id, v_snapshot,
         array(select jsonb_array_elements_text(v_snapshot #> '{product,features}')), now(), v_until)
      returning id into v_pack;
      perform public.sv_add_pack_scope(v_pack, v_snapshot);
    end if;
    v_status := 'fulfilment_pending';
  elsif v_order.kind = 'codes' then
    select count(*) into v_have from public.access_codes c where c.order_id = v_order.id;
    v_label := left(coalesce(v_snapshot #>> '{product,title}', v_order.product_key) || ' × ' || v_order.quantity, 80);
    for i in 1 .. greatest(v_order.quantity - v_have, 0) loop
      v_tries := 0;
      loop
        begin
          insert into public.access_codes
            (code, status, entitlement_key, product_type, transaction_reference, created_by_user_id,
             purchase_config, order_id, batch_label)
          values
            (public.sv_new_access_code(), 'unused', v_order.product_key, 'applicant_package', v_order.payment_reference,
             v_order.user_id, null, v_order.id, v_label);
          v_made := v_made + 1;
          exit;
        exception when unique_violation then
          v_tries := v_tries + 1;
          if v_tries >= 5 then
            raise;
          end if;
        end;
      end loop;
    end loop;
    v_until := null;
    v_status := 'active';
  else
    -- A verification. Already done for this payment (a retry): nothing more.
    v_tier := v_snapshot #>> '{product,tier}';
    v_days := coalesce(v_days, 365);
    v_status := 'active';
    select * into v_ver from public.account_verifications v
     where v.payment_reference = v_order.payment_reference or v_order.payment_reference = any (v.renewal_references)
     limit 1;
    if found then
      v_ver_id := v_ver.id;
    else
      select * into v_ver from public.account_verifications v
       where v.user_id = v_order.user_id and v.status in ('pending', 'approved')
       order by v.created_at desc limit 1
       for update;
      if found and v_ver.status = 'approved' and v_ver.tier = v_tier then
        update public.account_verifications v
           set expires_at = greatest(coalesce(v.expires_at, now()), now()) + make_interval(days => v_days),
               renewal_references = v.renewal_references || v_order.payment_reference
         where v.id = v_ver.id;
        v_ver_id := v_ver.id;
        v_renewed := true;
      elsif found and v_ver.status = 'approved' and v_ver.expires_at is not null and v_ver.expires_at <= now() then
        -- An ended approval of the other tier gives way to the new request.
        update public.account_verifications v
           set status = 'revoked', review_note = left('Ended; replaced by a new request.', 500)
         where v.id = v_ver.id;
        v_ver.id := null;
      elsif found and v_ver.status = 'approved' then
        v_status := 'fulfilment_failed';
        v_error := 'verified_other_tier';
      elsif found and v_ver.status = 'pending' and v_ver.payment_reference is null then
        update public.account_verifications v
           set tier = v_tier,
               payment_reference = v_order.payment_reference,
               display_name = coalesce(v_snapshot #>> '{request,display_name}', v.display_name),
               school_id = coalesce(v_snapshot #>> '{request,school_id}', v.school_id),
               evidence_note = coalesce(v_snapshot #>> '{request,evidence_note}', v.evidence_note)
         where v.id = v_ver.id;
        v_ver_id := v_ver.id;
      elsif found and v_ver.status = 'pending' then
        v_status := 'fulfilment_failed';
        v_error := 'verification_already_paid';
      end if;
      if v_ver_id is null and v_status = 'active' then
        insert into public.account_verifications (user_id, tier, status, display_name, school_id, evidence_note, payment_reference)
        values (v_order.user_id, v_tier, 'pending', v_snapshot #>> '{request,display_name}', v_snapshot #>> '{request,school_id}',
                v_snapshot #>> '{request,evidence_note}', v_order.payment_reference)
        returning id into v_ver_id;
      end if;
    end if;
    v_until := null;
  end if;

  update public.applicant_orders o
     set status = v_status, fulfilment_error = v_error, next_retry_at = null
   where o.id = v_order.id;
  return jsonb_build_object(
    'ok', true, 'order_id', v_order.id, 'kind', v_order.kind, 'status', v_status,
    'product_key', v_order.product_key, 'pack_id', v_pack, 'expires_at', v_until,
    'codes', v_have + v_made, 'codes_made', v_made, 'verification_id', v_ver_id, 'renewed', v_renewed,
    'error', v_error
  );
end
$$;

-- A refund from Paystack. Replaces Step 1's with verification added: a full refund turns down the
-- request it paid for (or revokes the approval), or takes a renewal's days back off the end date.
-- Packs and codes are unchanged.
create or replace function public.sv_refund_order(p_reference text, p_refunded_kobo bigint, p_refund_id text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.applicant_orders%rowtype;
  v_amount bigint;
  v_total_refunded bigint;
  v_full boolean;
  v_count integer;
  v_packs integer := 0;
  v_codes integer := 0;
  v_kept integer := 0;
  v_verifications integer := 0;
  v_days integer;
begin
  if coalesce(p_refund_id, '') = '' then
    return jsonb_build_object('ok', false, 'reason', 'no_refund_id');
  end if;
  select * into v_order from public.applicant_orders o where o.payment_reference = p_reference for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'unknown_order');
  end if;
  if p_refund_id = any (v_order.refund_ids) then
    return jsonb_build_object('ok', true, 'already', true, 'status', v_order.status);
  end if;
  if v_order.status not in ('paid', 'fulfilment_pending', 'active', 'partially_fulfilled', 'fulfilment_failed', 'refunded') then
    return jsonb_build_object('ok', false, 'reason', 'not_paid', 'status', v_order.status);
  end if;
  v_amount := coalesce(p_refunded_kobo, v_order.total_kobo - v_order.refunded_kobo);
  if v_amount <= 0 then
    return jsonb_build_object('ok', false, 'reason', 'bad_amount');
  end if;
  v_total_refunded := v_order.refunded_kobo + v_amount;
  v_full := v_total_refunded >= v_order.total_kobo;

  if v_order.kind = 'pack' then
    if v_full then
      update public.applicant_pack_entitlements e
         set status = 'revoked', revoked_at = now(), revoke_reason = 'refund'
       where e.order_id = v_order.id and e.source = 'order' and e.status = 'active';
      get diagnostics v_packs = row_count;
    end if;
  elsif v_order.kind = 'codes' then
    v_count := case when v_full then v_order.quantity else ceil(v_amount::numeric / v_order.unit_price_kobo)::integer end;
    with pick as (
      select c.id from public.access_codes c
       where c.order_id = v_order.id and c.status = 'unused'
       order by c.created_at desc, c.id
       limit v_count
       for update
    )
    update public.access_codes c set status = 'revoked' from pick where c.id = pick.id;
    get diagnostics v_codes = row_count;
    select count(*) into v_kept from public.access_codes c where c.order_id = v_order.id and c.status = 'redeemed';
  elsif v_full then
    v_days := coalesce(nullif(v_order.purchase_config #>> '{product,validity_days}', '')::integer, 365);
    update public.account_verifications v
       set status = case when v.status = 'pending' then 'rejected' else 'revoked' end,
           review_note = 'Refunded.',
           reviewed_at = coalesce(v.reviewed_at, now())
     where v.payment_reference = v_order.payment_reference and v.status in ('pending', 'approved');
    get diagnostics v_verifications = row_count;
    update public.account_verifications v
       set expires_at = greatest(v.expires_at - make_interval(days => v_days), now()),
           renewal_references = array_remove(v.renewal_references, v_order.payment_reference)
     where v_order.payment_reference = any (v.renewal_references) and v.status = 'approved';
    get diagnostics v_count = row_count;
    v_verifications := v_verifications + v_count;
  end if;

  update public.applicant_orders o
     set refunded_kobo = v_total_refunded,
         refund_ids = o.refund_ids || p_refund_id,
         status = case when v_full then 'refunded' else o.status end,
         status_reason = case when v_full then 'refund' else 'partial_refund' end
   where o.id = v_order.id;
  return jsonb_build_object(
    'ok', true, 'full', v_full, 'refunded_kobo', v_total_refunded,
    'packs_revoked', v_packs, 'codes_revoked', v_codes, 'codes_kept_by_students', v_kept,
    'verifications_changed', v_verifications
  );
end
$$;

-- Approves or turns down a verification request (admins only). Approval starts the badge's 365
-- days (account_verifications_dates).
create or replace function public.review_account_verification(p_id uuid, p_approve boolean, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.account_verifications%rowtype;
begin
  if not public.is_app_admin() then
    raise exception 'Only SchoolVault admins review verifications.' using errcode = '42501';
  end if;
  update public.account_verifications v
     set status = case when coalesce(p_approve, false) then 'approved' else 'rejected' end,
         review_note = left(nullif(btrim(coalesce(p_note, '')), ''), 500),
         reviewed_by = auth.uid(),
         reviewed_at = now()
   where v.id = p_id and v.status = 'pending'
  returning * into v_row;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_pending');
  end if;
  return jsonb_build_object('ok', true, 'status', v_row.status, 'expires_at', v_row.expires_at);
end
$$;

-- ---------------------------------------------------------------------------------------------
-- 7. Who reads what

alter table public.applicant_question_submissions enable row level security;
alter table public.applicant_subject_groups enable row level security;
alter table public.applicant_jamb_courses enable row level security;
alter table public.applicant_track_subjects enable row level security;
alter table public.aloc_fetch_jobs enable row level security;

drop policy if exists "sv: students read their own submissions" on public.applicant_question_submissions;
create policy "sv: students read their own submissions"
  on public.applicant_question_submissions for select to authenticated
  using (submitted_by = (select auth.uid()) or public.is_app_admin());
drop policy if exists "sv: anyone reads the subject groups" on public.applicant_subject_groups;
create policy "sv: anyone reads the subject groups"
  on public.applicant_subject_groups for select to anon, authenticated using (true);
drop policy if exists "sv: anyone reads the course rules" on public.applicant_jamb_courses;
create policy "sv: anyone reads the course rules"
  on public.applicant_jamb_courses for select to anon, authenticated using (true);
drop policy if exists "sv: anyone reads the track subjects" on public.applicant_track_subjects;
create policy "sv: anyone reads the track subjects"
  on public.applicant_track_subjects for select to anon, authenticated using (true);
-- aloc_fetch_jobs has no policy: only the service role (the Edge Functions) reads it.

revoke all on public.applicant_question_submissions, public.applicant_subject_groups, public.applicant_jamb_courses,
  public.applicant_track_subjects, public.aloc_fetch_jobs from public, anon, authenticated;
grant select on public.applicant_question_submissions to authenticated;
grant select on public.applicant_subject_groups, public.applicant_jamb_courses, public.applicant_track_subjects to anon, authenticated;

revoke execute on function
  public.sv_servable_question(text, boolean, timestamptz, text),
  public.sv_check_jamb_course(text, text[]),
  public.sv_check_track(text, text, text[]),
  public.sv_aloc_job_claim(text, text, text, integer, text, integer),
  public.sv_aloc_job_progress(uuid, uuid, text, integer, integer, integer, integer, integer),
  public.sv_aloc_job_finish(uuid, uuid, text, integer, text, integer, integer),
  public.sv_bank_provider_rows(text, text, integer, jsonb),
  public.sv_record_aloc_catalogue(text, jsonb, integer),
  public.sv_fill_candidates(uuid, text, text, integer, text, integer),
  public.sv_pack_papers(uuid, uuid, uuid),
  public.sv_pack_settle(uuid),
  public.sv_verification_request(uuid, text, jsonb),
  public.sv_open_order(uuid, text, text, integer, jsonb, text, text),
  public.sv_fulfill_order(uuid, bigint),
  public.sv_refund_order(text, bigint, text)
from public, anon, authenticated;
grant execute on function
  public.sv_check_jamb_course(text, text[]),
  public.sv_check_track(text, text, text[]),
  public.sv_aloc_job_claim(text, text, text, integer, text, integer),
  public.sv_aloc_job_progress(uuid, uuid, text, integer, integer, integer, integer, integer),
  public.sv_aloc_job_finish(uuid, uuid, text, integer, text, integer, integer),
  public.sv_bank_provider_rows(text, text, integer, jsonb),
  public.sv_record_aloc_catalogue(text, jsonb, integer),
  public.sv_fill_candidates(uuid, text, text, integer, text, integer),
  public.sv_pack_papers(uuid, uuid, uuid),
  public.sv_pack_settle(uuid),
  public.sv_verification_request(uuid, text, jsonb),
  public.sv_open_order(uuid, text, text, integer, jsonb, text, text),
  public.sv_fulfill_order(uuid, bigint),
  public.sv_refund_order(text, bigint, text)
to service_role;

-- What signed-in students (and admins, checked inside) call.
revoke execute on function
  public.submit_applicant_questions(text, jsonb),
  public.applicant_submissions_for_review(integer),
  public.review_applicant_submission(uuid, boolean, text),
  public.applicant_free_drill(text, text, boolean),
  public.applicant_utme_mock(text[]),
  public.my_applicant_packs(),
  public.review_account_verification(uuid, boolean, text),
  public.applicant_pack(text, text, integer, text, integer, boolean),
  public.applicant_bank_subjects(text),
  public.free_drill_status(),
  public.fill_applicant_explanation(text, text)
from public, anon;
grant execute on function
  public.submit_applicant_questions(text, jsonb),
  public.applicant_submissions_for_review(integer),
  public.review_applicant_submission(uuid, boolean, text),
  public.applicant_free_drill(text, text, boolean),
  public.applicant_utme_mock(text[]),
  public.my_applicant_packs(),
  public.review_account_verification(uuid, boolean, text),
  public.applicant_pack(text, text, integer, text, integer, boolean),
  public.applicant_bank_subjects(text),
  public.free_drill_status(),
  public.fill_applicant_explanation(text, text)
to authenticated;

notify pgrst, 'reload schema';
