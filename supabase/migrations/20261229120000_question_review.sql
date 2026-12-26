-- Reviewing questions in the app (Settings → Review questions), for School Vault admins.
--
-- 1. Questions and explanations from students (applicant_question_submissions) already have their
--    review functions (Step 2): applicant_submissions_for_review and review_applicant_submission.
--    An explanation is stored with only its question's hash, and students can't read
--    applicant_questions since Step 2, so admins get the questions behind a page of explanations
--    from applicant_review_questions.
-- 2. Questions lecturers send to question_bank waited as 'pending' until someone ran an UPDATE in
--    the SQL Editor. lecturer_questions_for_review lists them and review_lecturer_question approves
--    or rejects one. A rejected question keeps the reviewer's note (review_note), which only its
--    author can read (question_bank's select policy shows other people approved questions only).
--    Who decided is kept in question_bank_reviews, which only these functions write and nobody
--    reads through the API, so an admin's account id never shows on a public question.
--
-- Additive: two new columns, one new table and four new functions. Safe to run again.
-- Rollback (in the SQL Editor):
--   drop function if exists public.review_lecturer_question(uuid, boolean, text);
--   drop function if exists public.lecturer_questions_for_review(integer);
--   drop function if exists public.applicant_review_questions(text[]);
--   drop table if exists public.question_bank_reviews;
--   alter table public.question_bank drop column if exists review_note, drop column if exists reviewed_at;

-- ---------------------------------------------------------------------------------------------
-- 1. The questions behind explanations waiting for review (admins only)

create or replace function public.applicant_review_questions(p_hashes text[])
returns table (
  question_hash text,
  exam_type text,
  subject text,
  year integer,
  question_text text,
  option_a text,
  option_b text,
  option_c text,
  option_d text,
  option_e text,
  correct_option text,
  explanation text,
  passage text,
  image_url text
)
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
    select q.question_hash, q.exam_type, q.subject, q.year, q.question_text, q.option_a, q.option_b, q.option_c,
           q.option_d, q.option_e, q.correct_option, q.explanation, q.passage, q.image_url
      from public.applicant_questions q
     where q.question_hash = any ((coalesce(p_hashes, '{}'::text[]))[1:200]);
end
$$;

-- ---------------------------------------------------------------------------------------------
-- 2. Lecturers' questions

alter table public.question_bank add column if not exists review_note text;
alter table public.question_bank add column if not exists reviewed_at timestamptz;
alter table public.question_bank drop constraint if exists question_bank_review_note_check;
alter table public.question_bank add constraint question_bank_review_note_check
  check (review_note is null or char_length(review_note) <= 500);

-- Who approved or rejected each question, and when. Read only through the SQL Editor.
create table if not exists public.question_bank_reviews (
  id bigint generated always as identity primary key,
  question_id uuid not null references public.question_bank (id) on delete cascade,
  approved boolean not null,
  note text check (note is null or char_length(note) <= 500),
  reviewed_by uuid references auth.users (id) on delete set null,
  reviewed_at timestamptz not null default now()
);
create index if not exists question_bank_reviews_question on public.question_bank_reviews (question_id, reviewed_at desc);
alter table public.question_bank_reviews enable row level security;
revoke all on public.question_bank_reviews from public, anon, authenticated;

-- The questions waiting for review, oldest first (admins only).
create or replace function public.lecturer_questions_for_review(p_limit integer default 50)
returns setof public.question_bank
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
    select * from public.question_bank b
     where b.status = 'pending'
     order by b.created_at
     limit least(greatest(coalesce(p_limit, 50), 1), 200);
end
$$;

-- Approves a question (it shows in practice and past questions) or rejects it, with an optional
-- note for its author (admins only). A question that was already decided is left as it is.
create or replace function public.review_lecturer_question(p_id uuid, p_approve boolean, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_approve boolean := coalesce(p_approve, false);
  v_note text := left(nullif(btrim(coalesce(p_note, '')), ''), 500);
  v_status text;
begin
  if not public.is_app_admin() then
    raise exception 'Only SchoolVault admins review questions.' using errcode = '42501';
  end if;
  select b.status into v_status from public.question_bank b where b.id = p_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  if v_status <> 'pending' then
    return jsonb_build_object('ok', true, 'already', true, 'status', v_status);
  end if;
  update public.question_bank b
     set status = case when v_approve then 'approved' else 'rejected' end,
         -- Only a rejection keeps its note: an approved question is public, and so is its row.
         review_note = case when v_approve then null else v_note end,
         reviewed_at = now()
   where b.id = p_id;
  insert into public.question_bank_reviews (question_id, approved, note, reviewed_by)
  values (p_id, v_approve, v_note, auth.uid());
  return jsonb_build_object('ok', true, 'status', case when v_approve then 'approved' else 'rejected' end);
end
$$;

revoke execute on function
  public.applicant_review_questions(text[]),
  public.lecturer_questions_for_review(integer),
  public.review_lecturer_question(uuid, boolean, text)
from public, anon;
grant execute on function
  public.applicant_review_questions(text[]),
  public.lecturer_questions_for_review(integer),
  public.review_lecturer_question(uuid, boolean, text)
to authenticated;

notify pgrst, 'reload schema';
