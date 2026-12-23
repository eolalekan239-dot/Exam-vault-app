-- School Vault: applicant packages, orders and packs that stack (Step 1 of the packages upgrade).
--
-- Run after 20261225120000_keep_payments_on_account_delete.sql: the Supabase deploy workflow runs
-- it (GitHub → Actions → Supabase deploy), or paste this whole file into the SQL Editor and press
-- Run. It is safe to run again.
--
-- Nothing goes on sale and nothing changes for students yet. The new packages are added switched
-- off, and a rule keeps them off until the checkout for them is deployed (Step 3 lifts it). The
-- Paystack Edge Functions and the app don't call anything new until Steps 2 and 3.
--
-- What it adds:
-- 1. Prices and plans in one place.
--    * sv_products gets plan columns (exams covered, years per subject, what the package unlocks,
--      most codes per order) and these rows, all off sale:
--        applicant_complete         Complete Applicant Package   ₦2,500  up to 3 years a subject
--        exam_package_<exam>        <Exam> Exam Package          ₦1,150  up to 4 years a subject
--          (jamb, waec, neco, post_utme, ijmb, jupeb, direct_entry)
--        verified_user              Verified User                ₦30,000
--        verified_institution       Verified Institution         ₦50,000
--      A package lasts 365 days from the day it starts. None of them includes offline packs.
--    * sv_bulk_tiers: money off each code when codes are bought together. 1–9 codes: none,
--      10–19: ₦100, 20–49: ₦200, 50 or more: ₦250 (the floor: ₦2,250 and ₦900 a code).
--    * applicant_package_exams: which exams a package can cover, how many subjects each takes, and
--      which are "not available yet": IJMB, JUPEB and Direct Entry (no dated past questions), and
--      Post-UTME until its past papers are verified. An exam can only be switched on once at least
--      one of its papers is in applicant_papers.
--    * applicant_papers: the past papers (exam, subject and year) checked to be real and dated, by
--      the server against ALOC's catalogue or by an admin. Only these years can be chosen. Each
--      paper also has a lease, so the shared bank is filled from ALOC once, by one request at a
--      time, and then reused by every student.
--    * sv_quote(product, quantity): the price, worked out here and never sent by the app.
-- 2. applicant_orders: one row per purchase, a pack for yourself or codes to share. It keeps the
--    payment reference, the price in kobo, where it was made, the student's idempotency key and
--    a status that only moves along the order's path (draft → pending_payment → paid →
--    fulfilment_pending → active, and payment_failed, fulfilment_failed, partially_fulfilled,
--    refunded, cancelled). From pending_payment on, what was bought (purchase_config) and its
--    price can't change. A pack order keeps the exams, subjects and years chosen with the
--    package's terms; a codes order keeps only the package and its terms, because each student
--    who redeems one of its codes chooses their own exams, subjects and years.
-- 3. applicant_pack_entitlements and applicant_pack_scope: one pack per paid order or redeemed
--    code, with the exams, subjects and years it covers. Packs stack: a second purchase adds a
--    pack and never changes one already there. Each pack ends on its own date, set when it starts
--    and separate from how many years were chosen. A refund ends only the refunded order's pack.
-- 4. access_codes: purchase_config and order_id. A code names nobody (issued_to_user_id empty), so
--    any one student can redeem it, unless its buyer reserves it for one student
--    (reserve_access_code). One student claims each code, once, and chooses its exams, subjects
--    and verified years as they redeem it; that choice is then kept on the code and on their pack.
-- 5. Reading the bank: applicant_pack, applicant_explanations and fill_applicant_explanation check
--    every request against the student's packs. The exam, subject and year must be ones an active
--    pack of theirs covers, and a pack is only served questions checked against ALOC (or approved
--    lecturer and admin questions). Old passes and the free drill work as before.
-- 6. Old passes and codes stay exactly as they are (see "Old passes" below).
--
-- Old passes (user_entitlements) and the codes sold before this file are left as they are: no row
-- is copied, converted or ended here. sv_legacy_pass_features says what each old pass unlocks, so
-- nobody is moved onto a new package by mistake:
--   applicant_all_access  Complete Applicant Pass (₦2,500)   everything, any exam, subject and year
--   aloc_full_access      Exam & CBT Pack (₦2,000)           questions, explanations, timed CBT,
--                                                            UTME mock, offline; any exam and year
--   mistake_de_bundle     Mistake Vault & DE Points (₦1,300) Mistake Vault and the Points calculator
-- Unused old codes still redeem into the pass they were sold as. The old products stay on sale
-- until the new packages go on sale (Step 3), so there is always something to buy.
-- Rollback: supabase/rollback/20261226_applicant_packages_step1.sql (see docs/applicant-packages.md).

set local lock_timeout = '15s';

do $$
begin
  if to_regclass('public.sv_products') is null or to_regclass('public.access_codes') is null
     or to_regclass('public.payment_transactions') is null or to_regclass('public.user_entitlements') is null
     or to_regclass('public.applicant_questions') is null then
    raise exception 'Run 20261216120000_applicant_workspace.sql first: this file builds on its payment tables.';
  end if;
end $$;

-- ---------------------------------------------------------------------------------------------
-- 1. Prices and plans

alter table public.sv_products add column if not exists exam_types text[];
alter table public.sv_products add column if not exists max_years_per_subject smallint;
alter table public.sv_products add column if not exists features text[];
alter table public.sv_products add column if not exists max_order_quantity integer;

alter table public.sv_products drop constraint if exists sv_products_plan_check;
alter table public.sv_products add constraint sv_products_plan_check check (
  (exam_types is null or (cardinality(exam_types) between 1 and 7
    and exam_types <@ array['JAMB', 'WAEC', 'NECO', 'POST_UTME', 'IJMB', 'JUPEB', 'DIRECT_ENTRY']))
  and (max_years_per_subject is null or max_years_per_subject between 1 and 10)
  and (features is null or features <@ array['questions', 'explanations', 'cbt', 'utme_mock', 'aggregate_calculator', 'mistake_vault', 'offline'])
  and (max_order_quantity is null or max_order_quantity between 1 and 1000)
);

-- A package says which exams, how many years and what it unlocks, and is bought one pack at a time.
alter table public.sv_products drop constraint if exists sv_products_package_plan_check;
alter table public.sv_products add constraint sv_products_package_plan_check check (
  product_type <> 'applicant_package'
  or (exam_types is not null and max_years_per_subject is not null and features is not null
      and max_order_quantity is not null and quantity = 1)
);

-- The new packages and verification tiers stay off sale until their checkout is deployed (Step 3
-- drops this rule as it puts them on sale). Added only while none of them is on sale, so running
-- this file again after Step 3 leaves the sale alone.
do $$
begin
  if not exists (select 1 from pg_catalog.pg_constraint c
                  where c.conrelid = 'public.sv_products'::regclass and c.conname = 'sv_products_new_plans_off_sale')
     and not exists (select 1 from public.sv_products p
                      where p.active and p.product_type in ('applicant_package', 'verification')) then
    alter table public.sv_products add constraint sv_products_new_plans_off_sale check (
      not active or product_type not in ('applicant_package', 'verification')
    );
  end if;
end $$;

insert into public.sv_products (
  product_key, title, product_type, entitlement_key, price_kobo, quantity, validity_days, active, sort,
  exam_types, max_years_per_subject, features, max_order_quantity
) values
  ('applicant_complete', 'Complete Applicant Package', 'applicant_package', 'applicant_complete', 250000, 1, 365, false, 21,
    array['JAMB', 'WAEC', 'NECO', 'POST_UTME', 'IJMB', 'JUPEB', 'DIRECT_ENTRY'], 3,
    array['questions', 'explanations', 'cbt', 'utme_mock', 'aggregate_calculator', 'mistake_vault'], 200),
  ('exam_package_jamb', 'JAMB/UTME Exam Package', 'applicant_package', 'exam_package_jamb', 115000, 1, 365, false, 31,
    array['JAMB'], 4, array['questions', 'explanations'], 200),
  ('exam_package_waec', 'WAEC Exam Package', 'applicant_package', 'exam_package_waec', 115000, 1, 365, false, 32,
    array['WAEC'], 4, array['questions', 'explanations'], 200),
  ('exam_package_neco', 'NECO Exam Package', 'applicant_package', 'exam_package_neco', 115000, 1, 365, false, 33,
    array['NECO'], 4, array['questions', 'explanations'], 200),
  ('exam_package_post_utme', 'Post-UTME Exam Package', 'applicant_package', 'exam_package_post_utme', 115000, 1, 365, false, 34,
    array['POST_UTME'], 4, array['questions', 'explanations'], 200),
  ('exam_package_ijmb', 'IJMB Exam Package', 'applicant_package', 'exam_package_ijmb', 115000, 1, 365, false, 35,
    array['IJMB'], 4, array['questions', 'explanations'], 200),
  ('exam_package_jupeb', 'JUPEB Exam Package', 'applicant_package', 'exam_package_jupeb', 115000, 1, 365, false, 36,
    array['JUPEB'], 4, array['questions', 'explanations'], 200),
  ('exam_package_direct_entry', 'Direct Entry Exam Package', 'applicant_package', 'exam_package_direct_entry', 115000, 1, 365, false, 37,
    array['DIRECT_ENTRY'], 4, array['questions', 'explanations'], 200),
  ('verified_user', 'Verified User', 'verification', 'verified_user', 3000000, 1, 365, false, 51,
    null, null, null, 1),
  ('verified_institution', 'Verified Institution', 'verification', 'verified_institution', 5000000, 1, 365, false, 52,
    null, null, null, 1)
on conflict (product_key) do nothing;

-- Money off each code, by how many codes are bought in one order. The highest row at or below the
-- quantity applies. Edit discounts here (Table Editor); a paid order keeps the price it was paid.
create table if not exists public.sv_bulk_tiers (
  min_quantity integer primary key check (min_quantity between 1 and 1000),
  discount_kobo integer not null check (discount_kobo between 0 and 1000000)
);
insert into public.sv_bulk_tiers (min_quantity, discount_kobo) values
  (1, 0), (10, 10000), (20, 20000), (50, 25000)
on conflict (min_quantity) do nothing;

-- The exams a package can cover. bank_exam_type is the exam's name in applicant_questions (empty:
-- no question bank). Which years are real is applicant_papers (below); course and track rules
-- are checked in Step 2.
create table if not exists public.applicant_package_exams (
  exam text primary key check (exam in ('JAMB', 'WAEC', 'NECO', 'POST_UTME', 'IJMB', 'JUPEB', 'DIRECT_ENTRY')),
  title text not null check (char_length(title) between 1 and 40),
  bank_exam_type text check (bank_exam_type in ('JAMB', 'WAEC', 'NECO', 'POST_UTME', 'IJMB', 'JUPEB')),
  available boolean not null default false,
  unavailable_reason text check (char_length(unavailable_reason) <= 200),
  min_subjects smallint not null check (min_subjects between 1 and 9),
  max_subjects smallint not null check (max_subjects between 1 and 9),
  required_subjects text[] not null default '{}',
  -- jamb_course: Use of English and three subjects that fit the course; track: Science, Arts or
  -- Commercial subjects; any: any subjects with past questions.
  subject_rule text not null check (subject_rule in ('jamb_course', 'track', 'any')),
  sort smallint not null default 0,
  constraint applicant_package_exams_subject_range check (min_subjects <= max_subjects),
  constraint applicant_package_exams_available_has_bank check (not available or bank_exam_type is not null)
);
insert into public.applicant_package_exams
  (exam, title, bank_exam_type, available, unavailable_reason, min_subjects, max_subjects, required_subjects, subject_rule, sort)
values
  ('JAMB', 'JAMB/UTME', 'JAMB', true, null, 4, 4, array['english'], 'jamb_course', 1),
  ('WAEC', 'WAEC', 'WAEC', true, null, 1, 9, '{}', 'track', 2),
  ('NECO', 'NECO', 'NECO', true, null, 1, 9, '{}', 'track', 3),
  ('POST_UTME', 'Post-UTME', 'POST_UTME', false, 'Not available yet: Post-UTME past papers haven''t been verified.', 1, 4, '{}', 'any', 4),
  ('IJMB', 'IJMB', 'IJMB', false, 'Not available yet: there are no dated IJMB past questions.', 1, 3, '{}', 'any', 5),
  ('JUPEB', 'JUPEB', 'JUPEB', false, 'Not available yet: there are no dated JUPEB past questions.', 1, 3, '{}', 'any', 6),
  ('DIRECT_ENTRY', 'Direct Entry', null, false, 'Not available yet: there are no Direct Entry past questions.', 1, 3, '{}', 'any', 7)
on conflict (exam) do nothing;

-- The past papers (exam, subject and year) checked to be real and dated: by the server against
-- ALOC's catalogue (verified_by aloc, with how many questions ALOC lists for it) or by an admin.
-- A package can only be bought or redeemed for these. Nothing is added here: the bank's rows
-- haven't been checked yet. To stop selling a paper, set withdrawn_at; packs already bought keep it.
-- The fill columns let one request at a time copy a paper from ALOC into the shared bank
-- (sv_paper_fill_claim and sv_paper_fill_done); every student then reads the bank's copy.
create table if not exists public.applicant_papers (
  exam_type text not null check (exam_type in ('JAMB', 'WAEC', 'NECO', 'POST_UTME', 'IJMB', 'JUPEB')),
  subject text not null check (subject ~ '^[a-z0-9][a-z0-9-]{1,39}$'),
  year integer not null check (year between 1978 and 2100),
  verified_by text not null check (verified_by in ('aloc', 'admin')),
  provider_questions integer check (provider_questions >= 0),
  note text check (char_length(note) <= 200),
  verified_at timestamptz not null default now(),
  withdrawn_at timestamptz,
  bank_questions integer not null default 0 check (bank_questions >= 0),
  filled_at timestamptz,
  fill_lease_id uuid,
  fill_lease_until timestamptz,
  fill_attempts integer not null default 0 check (fill_attempts >= 0),
  fill_error text check (char_length(fill_error) <= 500),
  primary key (exam_type, subject, year),
  constraint applicant_papers_lease check ((fill_lease_id is null) = (fill_lease_until is null))
);

-- An exam goes on sale (available) only once at least one of its papers is verified.
create or replace function public.applicant_package_exams_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.available and not old.available and not exists (
    select 1 from public.applicant_papers p
     where p.exam_type = new.bank_exam_type and p.withdrawn_at is null
  ) then
    raise exception 'Verify at least one % past paper (applicant_papers) before making % available.', new.title, new.title
      using errcode = 'P0001';
  end if;
  return new;
end
$$;

drop trigger if exists applicant_package_exams_guard on public.applicant_package_exams;
create trigger applicant_package_exams_guard
  before update of available on public.applicant_package_exams
  for each row execute function public.applicant_package_exams_guard();

-- Takes the lease to copy one paper from ALOC into the bank (Step 2's server fetch). claimed: go
-- ahead, then report with sv_paper_fill_done and the lease id. filled: the bank has it already.
-- busy: another request is copying it (try again after retry_after seconds). unverified: not a
-- verified paper, so nothing is fetched.
create or replace function public.sv_paper_fill_claim(p_exam text, p_subject text, p_year integer, p_lease_seconds integer default 120)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_paper public.applicant_papers%rowtype;
  v_lease uuid := gen_random_uuid();
  v_seconds integer := least(greatest(coalesce(p_lease_seconds, 120), 10), 900);
begin
  update public.applicant_papers p
     set fill_lease_id = v_lease,
         fill_lease_until = now() + make_interval(secs => v_seconds),
         fill_attempts = p.fill_attempts + 1
   where p.exam_type = upper(btrim(p_exam)) and p.subject = lower(btrim(p_subject)) and p.year = p_year
     and p.withdrawn_at is null and p.filled_at is null
     and (p.fill_lease_until is null or p.fill_lease_until <= now())
  returning * into v_paper;
  if found then
    return jsonb_build_object('ok', true, 'state', 'claimed', 'lease_id', v_lease, 'lease_until', v_paper.fill_lease_until);
  end if;
  select * into v_paper from public.applicant_papers p
   where p.exam_type = upper(btrim(p_exam)) and p.subject = lower(btrim(p_subject)) and p.year = p_year;
  if not found or v_paper.withdrawn_at is not null then
    return jsonb_build_object('ok', false, 'state', 'unverified');
  end if;
  if v_paper.filled_at is not null then
    return jsonb_build_object('ok', true, 'state', 'filled', 'bank_questions', v_paper.bank_questions);
  end if;
  return jsonb_build_object('ok', false, 'state', 'busy',
    'retry_after', greatest(ceil(extract(epoch from v_paper.fill_lease_until - now()))::integer, 1));
end
$$;

-- Ends a lease: filled (with how many of the paper's questions the bank now holds) or, with an
-- error, open again for the next request. Refused when the lease ran out and someone else took it.
create or replace function public.sv_paper_fill_done(
  p_exam text,
  p_subject text,
  p_year integer,
  p_lease_id uuid,
  p_bank_questions integer,
  p_error text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.applicant_papers p
     set filled_at = case when p_error is null then now() end,
         bank_questions = greatest(coalesce(p_bank_questions, p.bank_questions), 0),
         fill_error = left(p_error, 500),
         fill_lease_id = null,
         fill_lease_until = null
   where p.exam_type = upper(btrim(p_exam)) and p.subject = lower(btrim(p_subject)) and p.year = p_year
     and p.fill_lease_id = p_lease_id;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'lease_lost');
  end if;
  return jsonb_build_object('ok', true, 'state', case when p_error is null then 'filled' else 'open' end);
end
$$;

-- What each old pass unlocks. Read when checking a student's access; nothing here changes a pass.
create table if not exists public.sv_legacy_pass_features (
  entitlement_key text primary key,
  features text[] not null check (features <@ array['questions', 'explanations', 'cbt', 'utme_mock', 'aggregate_calculator', 'mistake_vault', 'offline']),
  note text
);
insert into public.sv_legacy_pass_features (entitlement_key, features, note) values
  ('applicant_all_access', array['questions', 'explanations', 'cbt', 'utme_mock', 'offline', 'mistake_vault', 'aggregate_calculator'],
    'Complete Applicant Pass (₦2,500): everything, for any exam, subject and year.'),
  ('aloc_full_access', array['questions', 'explanations', 'cbt', 'utme_mock', 'offline'],
    'Exam & CBT Pack (₦2,000): past questions, solutions, timed CBT, the UTME mock and offline packs, any exam and year. No Mistake Vault or Points calculator.'),
  ('mistake_de_bundle', array['mistake_vault', 'aggregate_calculator'],
    'Mistake Vault & Direct Entry Points Pack (₦1,300): the Mistake Vault and the Points calculator only.')
on conflict (entitlement_key) do nothing;

-- The price of `quantity` packs or codes of a product: its price less the bulk discount for that
-- many codes. Packages only (the old products keep their fixed prices).
create or replace function public.sv_quote(p_product_key text, p_quantity integer default 1)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v public.sv_products%rowtype;
  v_qty integer := coalesce(p_quantity, 1);
  v_discount integer := 0;
  v_unit integer;
begin
  select * into v from public.sv_products p where p.product_key = p_product_key;
  if not found or v.product_type not in ('applicant_package', 'verification') then
    return jsonb_build_object('ok', false, 'reason', 'unknown_product');
  end if;
  if v_qty < 1 or v_qty > coalesce(v.max_order_quantity, 1) then
    return jsonb_build_object('ok', false, 'reason', 'bad_quantity', 'max_quantity', coalesce(v.max_order_quantity, 1));
  end if;
  if v.product_type = 'applicant_package' then
    select t.discount_kobo into v_discount
      from public.sv_bulk_tiers t
     where t.min_quantity <= v_qty
     order by t.min_quantity desc
     limit 1;
    v_discount := coalesce(v_discount, 0);
  end if;
  v_unit := v.price_kobo - v_discount;
  if v_unit < 100 then
    return jsonb_build_object('ok', false, 'reason', 'bad_price');
  end if;
  return jsonb_build_object(
    'ok', true,
    'product_key', v.product_key,
    'title', v.title,
    'quantity', v_qty,
    'base_price_kobo', v.price_kobo,
    'discount_kobo', v_discount,
    'unit_price_kobo', v_unit,
    'total_kobo', v_unit::bigint * v_qty,
    'on_sale', v.active
  );
end
$$;

-- A package's terms as they are now: its key, title, exams, most years per subject, what it
-- unlocks and how many days it lasts. An order keeps them as they were when it was paid for.
create or replace function public.sv_package_terms(p_product_key text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v public.sv_products%rowtype;
begin
  select * into v from public.sv_products p where p.product_key = p_product_key;
  if not found or v.product_type <> 'applicant_package' then
    raise exception 'That isn''t a question package.' using errcode = 'P0001', hint = 'unknown_package';
  end if;
  return jsonb_build_object(
    'key', v.product_key,
    'title', v.title,
    'exam_types', to_jsonb(v.exam_types),
    'max_years_per_subject', v.max_years_per_subject,
    'features', to_jsonb(v.features),
    'validity_days', v.validity_days
  );
end
$$;

-- What a pack covers, checked and written out the same way every time: a package's terms and
-- the exams, subjects and years chosen, sorted. This is the snapshot a pack order, a redeemed
-- code and the pack keep.
-- Checked here: the package covers the exam and the exam is available; the number of subjects;
-- required subjects (Use of English for JAMB); 1 to the package's most years per subject; years
-- from 1978 to this year, no repeats, and each one a verified paper (applicant_papers); a course
-- for JAMB and a track for WAEC and NECO.
-- Checked in Step 2: that the course fits the subjects and the subjects fit the track.
-- Refusals are raised with a hint naming the reason.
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
  -- Each shape is checked before its length is read: a length of something that isn't a list is
  -- an error, and Postgres doesn't promise to stop at the first true part of an "or".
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
      -- Only papers checked to be real and dated.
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
      v_out := v_out || jsonb_build_object('course', v_choice);
    elsif v_rule.subject_rule = 'track' then
      v_choice := lower(coalesce(v_entry ->> 'track', ''));
      if v_choice not in ('science', 'arts', 'commercial') then
        raise exception 'Choose Science, Arts or Commercial.' using errcode = 'P0001', hint = 'track_required';
      end if;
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

-- The snapshot for a package bought today: its terms as they are now, and the choice.
create or replace function public.sv_purchase_snapshot(p_product_key text, p_config jsonb)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select public.sv_scope_snapshot(public.sv_package_terms(p_product_key), p_config)
$$;

-- ---------------------------------------------------------------------------------------------
-- 2. Orders

create table if not exists public.applicant_orders (
  id uuid primary key default gen_random_uuid(),
  -- Kept, with the student removed, when an account is deleted: receipts and refunds need it.
  user_id uuid references auth.users (id) on delete set null,
  -- pack: one pack for the buyer. codes: access codes to hand out.
  kind text not null check (kind in ('pack', 'codes')),
  product_key text not null references public.sv_products (product_key) on update cascade,
  quantity integer not null default 1 check (quantity between 1 and 1000),
  base_price_kobo integer not null check (base_price_kobo > 0),
  discount_kobo integer not null default 0 check (discount_kobo >= 0),
  unit_price_kobo integer not null check (unit_price_kobo > 0),
  total_kobo bigint not null check (total_kobo > 0),
  currency text not null default 'NGN' check (currency = 'NGN'),
  purchase_config jsonb not null check (jsonb_typeof(purchase_config) = 'object'),
  -- Where the order was made: app, web, store (a store build, drafts only) or admin. Recorded for
  -- reports; access is decided by the payment and the student's account, never by this.
  channel text not null default 'app' check (channel in ('app', 'web', 'store', 'admin')),
  -- The app's key for one tap on Pay: asking again with it returns the same order, never a second.
  idempotency_key text not null check (idempotency_key ~ '^[A-Za-z0-9_-]{8,80}$'),
  request_hash text not null check (request_hash ~ '^[0-9a-f]{32}$'),
  payment_reference text,
  status text not null default 'draft' check (status in (
    'draft', 'pending_payment', 'paid', 'fulfilment_pending', 'active',
    'payment_failed', 'fulfilment_failed', 'partially_fulfilled', 'refunded', 'cancelled'
  )),
  status_reason text check (char_length(status_reason) <= 200),
  paid_kobo bigint,
  paid_at timestamptz,
  fulfilment_attempts integer not null default 0 check (fulfilment_attempts >= 0),
  fulfilment_error text check (char_length(fulfilment_error) <= 500),
  next_retry_at timestamptz,
  activated_at timestamptz,
  refunded_kobo bigint not null default 0 check (refunded_kobo >= 0),
  refund_ids text[] not null default '{}',
  refunded_at timestamptz,
  locked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint applicant_orders_pack_is_one check (kind <> 'pack' or quantity = 1),
  constraint applicant_orders_price_adds_up check (
    unit_price_kobo = base_price_kobo - discount_kobo and total_kobo = unit_price_kobo::bigint * quantity
  ),
  constraint applicant_orders_reference_when_paying check (
    (status = 'draft' and payment_reference is null)
    or status = 'cancelled'
    or (status not in ('draft', 'cancelled') and payment_reference is not null)
  )
);
create unique index if not exists applicant_orders_idempotency_key on public.applicant_orders (user_id, idempotency_key);
create unique index if not exists applicant_orders_payment_reference_key on public.applicant_orders (payment_reference);
create index if not exists applicant_orders_user on public.applicant_orders (user_id, created_at desc);
create index if not exists applicant_orders_retry on public.applicant_orders (next_retry_at)
  where status in ('fulfilment_pending', 'partially_fulfilled', 'fulfilment_failed');

-- The order's payment row. Checked at the end of the transaction that makes both.
do $$
declare
  v_attnum smallint;
begin
  select a.attnum into v_attnum from pg_catalog.pg_attribute a
   where a.attrelid = 'public.payment_transactions'::regclass and a.attname = 'reference';
  if exists (select 1 from pg_catalog.pg_constraint c
              where c.conrelid = 'public.applicant_orders'::regclass and c.conname = 'applicant_orders_payment_fkey') then
    return;
  end if;
  if exists (select 1 from pg_catalog.pg_index i
              where i.indrelid = 'public.payment_transactions'::regclass and i.indisunique and i.indpred is null
                and i.indexprs is null and i.indnatts = 1 and i.indkey[0] = v_attnum) then
    alter table public.applicant_orders add constraint applicant_orders_payment_fkey
      foreign key (payment_reference) references public.payment_transactions (reference) deferrable initially deferred;
  else
    raise notice 'payment_transactions.reference has no unique index, so orders aren''t linked to their payment rows by a foreign key. Orders still find their payments by reference.';
  end if;
end $$;

-- An order's status only moves along its path, and from pending_payment on, what was bought and
-- its price stay as they were. Only a draft can be deleted.
create or replace function public.applicant_orders_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_next text[];
begin
  if tg_op = 'DELETE' then
    if old.status = 'draft' then
      return old;
    end if;
    raise exception 'An order that went to payment is kept for receipts and refunds.' using errcode = 'P0001';
  end if;

  if tg_op = 'INSERT' then
    if new.status not in ('draft', 'pending_payment') then
      raise exception 'A new order starts as draft or pending_payment, not %.', new.status using errcode = 'P0001';
    end if;
    new.locked_at := case when new.status = 'pending_payment' then now() end;
    new.created_at := now();
    new.updated_at := now();
    return new;
  end if;

  -- An account deletion empties user_id; nothing else moves an order to someone else.
  if new.user_id is distinct from old.user_id and new.user_id is not null then
    raise exception 'An order stays with the student who made it.' using errcode = 'P0001';
  end if;
  if new.id <> old.id or new.created_at <> old.created_at then
    raise exception 'An order keeps its id and the time it was made.' using errcode = 'P0001';
  end if;
  if old.status <> 'draft' and (
       new.kind, new.product_key, new.quantity, new.base_price_kobo, new.discount_kobo, new.unit_price_kobo,
       new.total_kobo, new.currency, new.purchase_config, new.channel, new.idempotency_key, new.request_hash,
       new.payment_reference, new.locked_at
     ) is distinct from (
       old.kind, old.product_key, old.quantity, old.base_price_kobo, old.discount_kobo, old.unit_price_kobo,
       old.total_kobo, old.currency, old.purchase_config, old.channel, old.idempotency_key, old.request_hash,
       old.payment_reference, old.locked_at
     ) then
    raise exception 'What an order bought and its price can''t change once it goes to payment.' using errcode = 'P0001';
  end if;

  if new.status <> old.status then
    v_next := case old.status
      when 'draft' then array['pending_payment', 'cancelled']
      when 'pending_payment' then array['paid', 'payment_failed', 'cancelled']
      -- A payment reported as failed or abandoned can still succeed later: it's honoured.
      when 'payment_failed' then array['paid', 'cancelled']
      when 'cancelled' then array['paid']
      when 'paid' then array['fulfilment_pending', 'active', 'fulfilment_failed', 'partially_fulfilled', 'refunded']
      when 'fulfilment_pending' then array['active', 'partially_fulfilled', 'fulfilment_failed', 'refunded']
      when 'partially_fulfilled' then array['fulfilment_pending', 'active', 'refunded']
      when 'fulfilment_failed' then array['fulfilment_pending', 'active', 'partially_fulfilled', 'refunded']
      when 'active' then array['refunded']
      else array[]::text[]
    end;
    if not (new.status = any (v_next)) then
      raise exception 'An order can''t go from % to %.', old.status, new.status using errcode = 'P0001';
    end if;
    if old.status = 'draft' then
      new.locked_at := now();
    end if;
    if new.status = 'paid' then
      new.paid_at := coalesce(new.paid_at, now());
    elsif new.status = 'active' then
      new.activated_at := coalesce(new.activated_at, now());
    elsif new.status = 'refunded' then
      new.refunded_at := coalesce(new.refunded_at, now());
    end if;
  end if;
  new.updated_at := now();
  return new;
end
$$;

drop trigger if exists applicant_orders_guard on public.applicant_orders;
create trigger applicant_orders_guard
  before insert or update or delete on public.applicant_orders
  for each row execute function public.applicant_orders_guard();

-- ---------------------------------------------------------------------------------------------
-- 3. Packs that stack

create table if not exists public.applicant_pack_entitlements (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  product_key text not null,
  -- order: the buyer's own pack. code: a pack from a redeemed access code.
  source text not null check (source in ('order', 'code')),
  order_id uuid references public.applicant_orders (id),
  access_code_id uuid references public.access_codes (id),
  -- The snapshot the pack was granted from, as the order or code kept it.
  purchase_config jsonb not null check (jsonb_typeof(purchase_config) = 'object'),
  features text[] not null check (features <@ array['questions', 'explanations', 'cbt', 'utme_mock', 'aggregate_calculator', 'mistake_vault', 'offline']),
  status text not null default 'active' check (status in ('active', 'revoked')),
  starts_at timestamptz not null default now(),
  -- When this pack ends (empty: no end). Set when it starts; not tied to how many years it covers.
  expires_at timestamptz,
  revoked_at timestamptz,
  revoke_reason text check (revoke_reason in ('refund', 'chargeback', 'admin')),
  created_at timestamptz not null default now(),
  constraint applicant_pack_entitlements_source_link check (
    (source = 'order' and order_id is not null) or (source = 'code' and access_code_id is not null)
  ),
  constraint applicant_pack_entitlements_dates check (expires_at is null or expires_at > starts_at),
  constraint applicant_pack_entitlements_revoked check ((status = 'revoked') = (revoked_at is not null))
);
create unique index if not exists applicant_pack_entitlements_one_per_order
  on public.applicant_pack_entitlements (order_id) where source = 'order';
create unique index if not exists applicant_pack_entitlements_one_per_code
  on public.applicant_pack_entitlements (access_code_id) where source = 'code';
create index if not exists applicant_pack_entitlements_user on public.applicant_pack_entitlements (user_id, status);
create index if not exists applicant_pack_entitlements_order on public.applicant_pack_entitlements (order_id) where order_id is not null;

-- The exams (as applicant_questions names them), subjects and years a pack covers.
create table if not exists public.applicant_pack_scope (
  entitlement_id uuid not null references public.applicant_pack_entitlements (id) on delete cascade,
  exam_type text not null check (exam_type in ('JAMB', 'WAEC', 'NECO', 'POST_UTME', 'IJMB', 'JUPEB')),
  subject text not null check (subject ~ '^[a-z0-9][a-z0-9-]{1,39}$'),
  year integer not null check (year between 1978 and 2100),
  primary key (entitlement_id, exam_type, subject, year)
);
create index if not exists applicant_pack_scope_lookup on public.applicant_pack_scope (exam_type, subject, year);

-- A pack keeps what it was granted with. It can be revoked (a refund) or given a new end date by
-- support, and a revoked pack stays revoked.
create or replace function public.applicant_pack_entitlements_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.id, new.user_id, new.product_key, new.source, new.order_id, new.access_code_id,
      new.purchase_config, new.features, new.starts_at, new.created_at)
     is distinct from
     (old.id, old.user_id, old.product_key, old.source, old.order_id, old.access_code_id,
      old.purchase_config, old.features, old.starts_at, old.created_at) then
    raise exception 'A pack keeps what it was bought with.' using errcode = 'P0001';
  end if;
  if old.status = 'revoked' and new.status <> 'revoked' then
    raise exception 'A revoked pack stays revoked.' using errcode = 'P0001';
  end if;
  return new;
end
$$;

drop trigger if exists applicant_pack_entitlements_guard on public.applicant_pack_entitlements;
create trigger applicant_pack_entitlements_guard
  before update on public.applicant_pack_entitlements
  for each row execute function public.applicant_pack_entitlements_guard();

-- Adds a pack's exams, subjects and years from its snapshot.
create or replace function public.sv_add_pack_scope(p_entitlement uuid, p_snapshot jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rows integer;
begin
  insert into public.applicant_pack_scope (entitlement_id, exam_type, subject, year)
  select p_entitlement, e ->> 'bank_exam_type', s ->> 'subject', y::integer
    from jsonb_array_elements(p_snapshot -> 'exams') e
    cross join jsonb_array_elements(e -> 'subjects') s
    cross join jsonb_array_elements_text(s -> 'years') y
   where e ->> 'bank_exam_type' is not null
  on conflict do nothing;
  get diagnostics v_rows = row_count;
  return v_rows;
end
$$;

-- ---------------------------------------------------------------------------------------------
-- 4. Codes that carry a pack

alter table public.access_codes add column if not exists purchase_config jsonb
  constraint access_codes_purchase_config_object check (purchase_config is null or jsonb_typeof(purchase_config) = 'object');
alter table public.access_codes add column if not exists order_id uuid;
-- Live projects already have these two; a fresh install gets them here.
alter table public.access_codes add column if not exists batch_label text;
alter table public.access_codes add column if not exists issued_to_user_id uuid references auth.users (id) on delete set null;
-- Codes bought together are for anyone the buyer gives them to, so nobody is named on them,
-- unless the buyer reserves one for a student (reserve_access_code): then only they can redeem it.
alter table public.access_codes alter column issued_to_user_id drop not null;
create index if not exists access_codes_order on public.access_codes (order_id) where order_id is not null;

do $$
begin
  if not exists (select 1 from pg_catalog.pg_constraint c
                  where c.conrelid = 'public.access_codes'::regclass and c.conname = 'access_codes_order_fkey') then
    alter table public.access_codes add constraint access_codes_order_fkey
      foreign key (order_id) references public.applicant_orders (id);
  end if;
end $$;

-- A package code keeps the package it was bought as. Its exams, subjects and years
-- (purchase_config) are written once, by redeem_access_code as one student claims it, and never
-- change after that. Older codes never get one.
create or replace function public.access_codes_keep_snapshot()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (old.order_id is not null or old.purchase_config is not null or old.product_type = 'applicant_package') and (
       new.order_id, new.entitlement_key, new.product_type, new.code, new.transaction_reference
     ) is distinct from (
       old.order_id, old.entitlement_key, old.product_type, old.code, old.transaction_reference
     ) then
    raise exception 'A code keeps the package it was bought with.' using errcode = 'P0001';
  end if;
  if new.purchase_config is distinct from old.purchase_config and not (
       old.purchase_config is null and old.product_type = 'applicant_package'
       and lower(coalesce(old.status, '')) = 'unused' and new.status = 'redeemed' and new.redeemed_by_user_id is not null
     ) then
    raise exception 'A code''s exams, subjects and years are chosen once, by the student who redeems it.' using errcode = 'P0001';
  end if;
  return new;
end
$$;

drop trigger if exists access_codes_keep_snapshot on public.access_codes;
create trigger access_codes_keep_snapshot
  before update of purchase_config, order_id, entitlement_key, product_type, code, transaction_reference
  on public.access_codes
  for each row execute function public.access_codes_keep_snapshot();

-- The buyer of an unused code reserves it for one student (p_student), or frees it again (null),
-- so nobody else can redeem it. Only codes the signed-in student bought; one update that only
-- matches while the code is unused, so a reservation and a redemption at the same moment can't
-- both happen.
create or replace function public.reserve_access_code(p_code_id uuid, p_student uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_row public.access_codes%rowtype;
begin
  if v_user is null then
    return jsonb_build_object('ok', false, 'reason', 'signed_out');
  end if;
  if p_student is not null and not exists (select 1 from auth.users u where u.id = p_student) then
    return jsonb_build_object('ok', false, 'reason', 'no_student');
  end if;
  update public.access_codes c
     set issued_to_user_id = p_student
   where c.id = p_code_id
     and c.created_by_user_id::text = v_user::text
     and c.product_type = 'applicant_package'
     and lower(coalesce(c.status, '')) = 'unused'
     and (c.expires_at is null or c.expires_at > now())
  returning * into v_row;
  if found then
    return jsonb_build_object('ok', true, 'code_id', v_row.id, 'issued_to_user_id', v_row.issued_to_user_id);
  end if;
  select * into v_row from public.access_codes c where c.id = p_code_id and c.created_by_user_id::text = v_user::text;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  -- Old codes work as they always did: nobody reserves them.
  if v_row.product_type is distinct from 'applicant_package' then
    return jsonb_build_object('ok', false, 'reason', 'not_a_package_code');
  end if;
  if lower(coalesce(v_row.status, '')) <> 'unused' then
    return jsonb_build_object('ok', false, 'reason', 'already_used');
  end if;
  return jsonb_build_object('ok', false, 'reason', 'expired');
end
$$;

-- Unused codes a buyer reserved for the signed-in student, newest first: they can redeem these.
create or replace function public.my_reserved_codes()
returns table (code_id uuid, code text, product_key text, title text, batch_label text, expires_at timestamptz, reserved_by uuid)
language sql
stable
security definer
set search_path = ''
as $$
  select c.id, c.code, c.entitlement_key,
         coalesce(o.purchase_config #>> '{product,title}', p.title, c.entitlement_key),
         c.batch_label, c.expires_at, c.created_by_user_id::text::uuid
    from public.access_codes c
    left join public.applicant_orders o on o.id = c.order_id
    left join public.sv_products p on p.product_key = c.entitlement_key
   where auth.uid() is not null
     and c.issued_to_user_id::text = auth.uid()::text
     and lower(coalesce(c.status, '')) = 'unused'
     and (c.expires_at is null or c.expires_at > now())
   order by c.created_at desc
   limit 100
$$;

-- ---------------------------------------------------------------------------------------------
-- 5. Opening, fulfilling and refunding an order (service role: the payment Edge Functions)

-- Opens an order and its pending payment row in one go, at the price worked out here. The same
-- student and idempotency key return the same order (a retry never makes a second payment); the
-- same key with a different request is refused. A pack order needs the exams, subjects and years
-- (p_config); a codes order takes none, since each student chooses their own as they redeem.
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
  if coalesce(p_kind, '') not in ('pack', 'codes') then
    return jsonb_build_object('ok', false, 'reason', 'bad_kind');
  end if;
  if coalesce(p_channel, '') not in ('app', 'web', 'store', 'admin') then
    return jsonb_build_object('ok', false, 'reason', 'bad_channel');
  end if;
  if p_kind = 'pack' and coalesce(p_quantity, 1) <> 1 then
    return jsonb_build_object('ok', false, 'reason', 'bad_quantity', 'max_quantity', 1);
  end if;
  if p_kind = 'codes' and p_config is not null and jsonb_typeof(p_config) <> 'null' and p_config <> '{}'::jsonb then
    return jsonb_build_object('ok', false, 'reason', 'scope_chosen_at_redemption');
  end if;
  v_qty := case when p_kind = 'pack' then 1 else coalesce(p_quantity, 0) end;
  v_hash := md5(jsonb_build_object('product_key', p_product_key, 'kind', p_kind, 'quantity', v_qty,
    'config', case when p_kind = 'pack' then p_config end)::text);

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
  if not found or v_product.product_type <> 'applicant_package' then
    return jsonb_build_object('ok', false, 'reason', 'unknown_product');
  end if;
  if not v_product.active then
    return jsonb_build_object('ok', false, 'reason', 'not_on_sale');
  end if;
  if v_email is null or v_email !~ '^[^@[:space:]]+@[^@[:space:]]+$' then
    return jsonb_build_object('ok', false, 'reason', 'no_email');
  end if;

  begin
    v_snapshot := case when p_kind = 'pack' then public.sv_purchase_snapshot(p_product_key, p_config)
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

-- Gives a paid order what it bought, exactly once however often it's asked: the buyer's pack, or
-- the codes (only the ones still missing, so a retry after a failure never makes extra). A pack
-- then waits in fulfilment_pending until its question sets are ready (Step 2); codes are active
-- as soon as they exist. A code carries the package (its order keeps the terms) and nobody's
-- choice yet: purchase_config is filled in by the student who redeems it. Called by
-- sv_fulfill_payment once Paystack confirms the amount.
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
  else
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
  end if;

  update public.applicant_orders o
     set status = v_status, fulfilment_error = null, next_retry_at = null
   where o.id = v_order.id;
  return jsonb_build_object(
    'ok', true, 'order_id', v_order.id, 'kind', v_order.kind, 'status', v_status,
    'product_key', v_order.product_key, 'pack_id', v_pack, 'expires_at', v_until,
    'codes', v_have + v_made, 'codes_made', v_made
  );
end
$$;

-- What happened when a paid pack's question sets were prepared (Step 2's job calls this):
-- ready → active; partial → partially_fulfilled; failed → fulfilment_failed; retrying →
-- fulfilment_pending. Partial and failed are tried again from next_retry_at.
create or replace function public.sv_order_fulfilment_result(
  p_order uuid,
  p_outcome text,
  p_error text default null,
  p_retry_after interval default interval '15 minutes'
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_order public.applicant_orders%rowtype;
  v_status text;
begin
  select * into v_order from public.applicant_orders o where o.id = p_order for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'unknown_order');
  end if;
  if v_order.status not in ('paid', 'fulfilment_pending', 'partially_fulfilled', 'fulfilment_failed', 'active') then
    return jsonb_build_object('ok', false, 'reason', 'order_' || v_order.status);
  end if;
  v_status := case p_outcome
    when 'ready' then 'active'
    when 'partial' then 'partially_fulfilled'
    when 'failed' then 'fulfilment_failed'
    when 'retrying' then 'fulfilment_pending'
  end;
  if v_status is null then
    return jsonb_build_object('ok', false, 'reason', 'bad_outcome');
  end if;
  if v_order.status = 'active' then
    return jsonb_build_object('ok', true, 'already', true, 'status', 'active');
  end if;
  -- Some sets are already ready: a retry that fails keeps the order partly ready, to try again.
  if v_order.status = 'partially_fulfilled' and v_status = 'fulfilment_failed' then
    v_status := 'partially_fulfilled';
  end if;
  update public.applicant_orders o
     set status = v_status,
         fulfilment_attempts = o.fulfilment_attempts + 1,
         fulfilment_error = case when v_status = 'active' then null else left(p_error, 500) end,
         next_retry_at = case when v_status in ('partially_fulfilled', 'fulfilment_failed') then now() + p_retry_after end
   where o.id = v_order.id;
  return jsonb_build_object('ok', true, 'status', v_status);
end
$$;

-- A refund from Paystack (by the payment's reference; p_refund_id makes a repeat harmless).
-- A full refund ends the order's own pack, or revokes its codes nobody has used yet: students who
-- already redeemed one keep their pack. A part refund of a codes order revokes that many unused
-- codes (rounded up); a part refund of a pack leaves the pack.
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
  else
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
  end if;

  update public.applicant_orders o
     set refunded_kobo = v_total_refunded,
         refund_ids = o.refund_ids || p_refund_id,
         status = case when v_full then 'refunded' else o.status end,
         status_reason = case when v_full then 'refund' else 'partial_refund' end
   where o.id = v_order.id;
  return jsonb_build_object(
    'ok', true, 'full', v_full, 'refunded_kobo', v_total_refunded,
    'packs_revoked', v_packs, 'codes_revoked', v_codes, 'codes_kept_by_students', v_kept
  );
end
$$;

-- Called by the paystack-webhook and paystack-init Edge Functions (service role only) once
-- Paystack confirms a payment. It checks the amount, then fulfils the order the payment belongs
-- to, or (for the older products) grants the pass or makes the access codes, exactly once however
-- many times Paystack reports the payment. Unchanged for the older products.
create or replace function public.sv_fulfill_payment(p_reference text, p_amount_kobo bigint, p_currency text, p_gateway jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tx public.payment_transactions%rowtype;
  v_product public.sv_products%rowtype;
  v_order_id uuid;
  v_result jsonb;
  v_found boolean;
  v_quantity integer;
  v_days integer := 365;
  v_made integer := 0;
  v_tries integer;
  v_until timestamptz;
  v_key text;
  v_user uuid;
begin
  select * into v_tx from public.payment_transactions where reference = p_reference for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'unknown_reference');
  end if;
  if v_tx.fulfilled_at is not null then
    return jsonb_build_object('ok', true, 'already', true, 'entitlement_key', v_tx.entitlement_key, 'quantity', v_tx.quantity);
  end if;
  if v_tx.user_id is null then
    return jsonb_build_object('ok', false, 'reason', 'no_user');
  end if;
  v_user := v_tx.user_id::text::uuid;
  select o.id into v_order_id from public.applicant_orders o where o.payment_reference = v_tx.reference;
  if upper(coalesce(p_currency, 'NGN')) <> upper(coalesce(v_tx.currency, 'NGN')) or coalesce(p_amount_kobo, 0) < v_tx.amount_kobo then
    update public.payment_transactions
       set status = 'amount_mismatch', gateway_response = p_gateway, updated_at = now()
     where id = v_tx.id;
    if v_order_id is not null then
      update public.applicant_orders o
         set status = 'payment_failed', status_reason = 'amount_mismatch'
       where o.id = v_order_id and o.status = 'pending_payment';
    end if;
    return jsonb_build_object('ok', false, 'reason', 'amount_mismatch');
  end if;

  -- A package order: the order's snapshot decides what is given.
  if v_order_id is not null then
    v_result := public.sv_fulfill_order(v_order_id, p_amount_kobo);
    if coalesce((v_result ->> 'ok')::boolean, false) then
      update public.payment_transactions
         set status = 'success', paid_at = coalesce(paid_at, now()), fulfilled_at = now(),
             gateway_response = p_gateway, updated_at = now()
       where id = v_tx.id;
    end if;
    return v_result || jsonb_build_object('entitlement_key', v_tx.entitlement_key, 'quantity', v_tx.quantity);
  end if;

  select * into v_product from public.sv_products p where p.product_key = v_tx.product_key;
  v_found := found;
  if not v_found then
    select * into v_product
      from public.sv_products p
     where p.entitlement_key = v_tx.entitlement_key and p.quantity = greatest(coalesce(v_tx.quantity, 1), 1)
     order by p.sort
     limit 1;
    v_found := found;
  end if;
  -- A package or verification paid without an order: nothing is guessed; it waits for a person.
  if v_found and v_product.product_type in ('applicant_package', 'verification') then
    update public.payment_transactions
       set status = 'paid_unknown_product', paid_at = coalesce(paid_at, now()), gateway_response = p_gateway, updated_at = now()
     where id = v_tx.id;
    return jsonb_build_object('ok', false, 'reason', 'no_order');
  end if;
  if v_found then
    v_days := v_product.validity_days;
  end if;
  v_quantity := greatest(coalesce(v_tx.quantity, 1), 1);
  v_key := coalesce(v_tx.entitlement_key, v_product.entitlement_key);
  if v_key is null then
    update public.payment_transactions
       set status = 'paid_unknown_product', paid_at = coalesce(paid_at, now()), gateway_response = p_gateway, updated_at = now()
     where id = v_tx.id;
    return jsonb_build_object('ok', false, 'reason', 'unknown_product');
  end if;

  if v_quantity > 1 or (v_found and v_product.product_type = 'applicant_bulk_codes') then
    for i in 1..v_quantity loop
      v_tries := 0;
      loop
        begin
          insert into public.access_codes (code, status, entitlement_key, product_type, transaction_reference, created_by_user_id)
          values (public.sv_new_access_code(), 'unused', v_key, 'applicant_pack', v_tx.reference, v_user);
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
  else
    v_until := public.sv_grant_entitlement(v_user, v_key, v_days, 'paystack', v_tx.reference);
  end if;

  update public.payment_transactions
     set status = 'success', paid_at = coalesce(paid_at, now()), fulfilled_at = now(),
         gateway_response = p_gateway, updated_at = now()
   where id = v_tx.id;
  return jsonb_build_object(
    'ok', true,
    'entitlement_key', v_key,
    'quantity', v_quantity,
    'codes', v_made,
    'expires_at', v_until
  );
end
$$;

-- ---------------------------------------------------------------------------------------------
-- 6. Claiming a code: one student, once

-- Redeems an SV-XXXX-XXXX code for the signed-in student.
-- * A package code: the student chooses the exams, subjects and verified years (p_config, the
--   same shape as a pack order's) within the package's terms as they were paid for. Without a
--   choice nothing is claimed: the answer is choose_scope, with the package and its exams. The
--   choice is checked, then the code is claimed and the choice written onto it in one update, and
--   the pack starts: 365 days (the package's validity) from now.
-- * An older code grants or extends its pass as before; p_config is ignored.
-- The claim is one update that only matches while the code is unused, unexpired, and reserved for
-- nobody or for this student, so when two students try the same code at once, one gets it and the
-- other is told it's been used. After ten failed tries in an hour the student has to wait.
-- The old one-argument version is replaced: redeem_access_code(p_code) still works.
drop function if exists public.redeem_access_code(text);
create or replace function public.redeem_access_code(p_code text, p_config jsonb default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_clean text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
  v_code text;
  v_row public.access_codes%rowtype;
  v_id uuid;
  v_fails integer;
  v_reason text;
  v_days integer;
  v_until timestamptz;
  v_pack uuid;
  v_terms jsonb;
  v_snapshot jsonb;
  v_hint text;
  v_message text;
begin
  if v_user is null then
    return jsonb_build_object('ok', false, 'reason', 'signed_out');
  end if;
  select count(*) into v_fails
    from public.access_code_attempts a
   where a.user_id = v_user and not a.ok and a.at > now() - interval '1 hour';
  if v_fails >= 10 then
    return jsonb_build_object('ok', false, 'reason', 'too_many_attempts');
  end if;
  if v_clean !~ '^SV[A-Z0-9]{8}$' then
    insert into public.access_code_attempts (user_id, ok) values (v_user, false);
    return jsonb_build_object('ok', false, 'reason', 'bad_format');
  end if;
  v_code := 'SV-' || substr(v_clean, 3, 4) || '-' || substr(v_clean, 7, 4);

  select * into v_row from public.access_codes c where upper(c.code) = v_code limit 1;
  if not found then
    insert into public.access_code_attempts (user_id, ok) values (v_user, false);
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  v_id := v_row.id;

  -- Read again after a claim that matched nothing: someone may have just taken or reserved it.
  <<claim>>
  for i in 1 .. 2 loop
    if i = 2 then
      select * into v_row from public.access_codes c where c.id = v_id;
    end if;
    v_reason := case
      when v_row.redeemed_by_user_id::text = v_user::text then 'already_yours'
      when lower(coalesce(v_row.status, '')) <> 'unused' then 'already_used'
      when v_row.expires_at is not null and v_row.expires_at <= now() then 'expired'
      when v_row.issued_to_user_id is not null and v_row.issued_to_user_id::text <> v_user::text then 'reserved_for_someone_else'
    end;
    if v_reason is not null then
      insert into public.access_code_attempts (user_id, ok) values (v_user, false);
      return jsonb_build_object('ok', false, 'reason', v_reason)
        || case when v_reason = 'already_yours' then jsonb_build_object(
             'entitlement_key', v_row.entitlement_key,
             'kind', case when v_row.product_type = 'applicant_package' then 'pack' else 'pass' end)
           else '{}'::jsonb end;
    end if;
    exit claim when i = 2;

    if v_row.product_type = 'applicant_package' then
      -- The package's terms as they were paid for (the order keeps them); a code made by hand
      -- without an order uses the package as it is now.
      select o.purchase_config -> 'product' into v_terms from public.applicant_orders o where o.id = v_row.order_id;
      if v_terms is null then
        begin
          v_terms := public.sv_package_terms(v_row.entitlement_key);
        exception when sqlstate 'P0001' then
          return jsonb_build_object('ok', false, 'reason', 'unknown_package');
        end;
      end if;
      if p_config is null or jsonb_typeof(p_config) = 'null' or p_config = '{}'::jsonb then
        return jsonb_build_object(
          'ok', false, 'reason', 'choose_scope', 'code', v_code, 'product', v_terms,
          'reserved_for_you', v_row.issued_to_user_id is not null,
          'exams', coalesce((
            select jsonb_agg(jsonb_build_object(
                     'exam', x.exam, 'title', x.title, 'bank_exam_type', x.bank_exam_type, 'available', x.available,
                     'unavailable_reason', x.unavailable_reason, 'min_subjects', x.min_subjects,
                     'max_subjects', x.max_subjects, 'required_subjects', to_jsonb(x.required_subjects),
                     'subject_rule', x.subject_rule) order by x.sort)
              from public.applicant_package_exams x
             where x.exam in (select jsonb_array_elements_text(v_terms -> 'exam_types'))
          ), '[]'::jsonb)
        );
      end if;
      begin
        v_snapshot := public.sv_scope_snapshot(v_terms, p_config);
      exception when sqlstate 'P0001' then
        get stacked diagnostics v_message = message_text, v_hint = pg_exception_hint;
        return jsonb_build_object('ok', false, 'reason', coalesce(nullif(v_hint, ''), 'bad_config'), 'message', v_message);
      end;
      update public.access_codes c
         set status = 'redeemed', redeemed_by_user_id = v_user, redeemed_at = now(), purchase_config = v_snapshot
       where c.id = v_id
         and lower(coalesce(c.status, '')) = 'unused'
         and (c.expires_at is null or c.expires_at > now())
         and (c.issued_to_user_id is null or c.issued_to_user_id::text = v_user::text)
      returning * into v_row;
      continue claim when not found;

      insert into public.access_code_attempts (user_id, ok) values (v_user, true);
      v_days := nullif(v_snapshot #>> '{product,validity_days}', '')::integer;
      v_until := case when v_days is null then null else now() + make_interval(days => v_days) end;
      insert into public.applicant_pack_entitlements
        (user_id, product_key, source, order_id, access_code_id, purchase_config, features, starts_at, expires_at)
      values
        (v_user, coalesce(v_snapshot #>> '{product,key}', v_row.entitlement_key), 'code', v_row.order_id, v_row.id, v_snapshot,
         array(select jsonb_array_elements_text(v_snapshot #> '{product,features}')), now(), v_until)
      returning id into v_pack;
      perform public.sv_add_pack_scope(v_pack, v_snapshot);
      return jsonb_build_object('ok', true, 'kind', 'pack', 'entitlement_key', v_row.entitlement_key,
        'pack_id', v_pack, 'expires_at', v_until, 'code', v_code, 'scope', v_snapshot -> 'exams');
    end if;

    -- An older code: its pass, as before.
    update public.access_codes c
       set status = 'redeemed', redeemed_by_user_id = v_user, redeemed_at = now()
     where c.id = v_id
       and lower(coalesce(c.status, '')) = 'unused'
       and (c.expires_at is null or c.expires_at > now())
       and (c.issued_to_user_id is null or c.issued_to_user_id::text = v_user::text)
    returning * into v_row;
    continue claim when not found;

    insert into public.access_code_attempts (user_id, ok) values (v_user, true);
    select p.validity_days into v_days
      from public.sv_products p
     where p.entitlement_key = v_row.entitlement_key and p.quantity = 1
     order by p.active desc, p.sort
     limit 1;
    if not found then
      v_days := 365;
    end if;
    v_until := public.sv_grant_entitlement(v_user, v_row.entitlement_key, v_days, 'code', v_code);
    return jsonb_build_object('ok', true, 'kind', 'pass', 'entitlement_key', v_row.entitlement_key, 'expires_at', v_until, 'code', v_code);
  end loop;
  -- Not reached: the second pass always returns or finds a reason.
  insert into public.access_code_attempts (user_id, ok) values (v_user, false);
  return jsonb_build_object('ok', false, 'reason', 'already_used');
end
$$;

-- ---------------------------------------------------------------------------------------------
-- 7. What a student can use (read by Step 2's server checks)

-- True when the student can use `feature` (for an exam, subject and year when given): through an
-- old pass (any exam and year, per sv_legacy_pass_features) or a pack that is active, started,
-- not ended, includes the feature and covers what was asked.
create or replace function public.sv_has_feature(
  p_user uuid,
  p_feature text,
  p_exam text default null,
  p_subject text default null,
  p_year integer default null
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_user is not null and (
    exists (
      select 1
        from public.user_entitlements e
        join public.sv_legacy_pass_features l on l.entitlement_key = e.entitlement_key
       where e.user_id::text = p_user::text
         and coalesce(e.active, true)
         and (e.expires_at is null or e.expires_at > now())
         and p_feature = any (l.features)
    )
    or exists (
      select 1
        from public.applicant_pack_entitlements p
       where p.user_id = p_user
         and p.status = 'active'
         and p.starts_at <= now()
         and (p.expires_at is null or p.expires_at > now())
         and p_feature = any (p.features)
         and (p_exam is null or exists (
           select 1 from public.applicant_pack_scope s
            where s.entitlement_id = p.id
              and s.exam_type = p_exam
              and (p_subject is null or s.subject = p_subject)
              and (p_year is null or s.year = p_year)
         ))
    )
  )
$$;

-- The years of an exam's subject the student can use `feature` for: null means every year (an
-- old pass), an empty array none, otherwise the years their packs cover, oldest first.
create or replace function public.sv_owned_years(p_user uuid, p_exam text, p_subject text, p_feature text default 'questions')
returns integer[]
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_user is null then '{}'::integer[]
    when exists (
      select 1
        from public.user_entitlements e
        join public.sv_legacy_pass_features l on l.entitlement_key = e.entitlement_key
       where e.user_id::text = p_user::text
         and coalesce(e.active, true)
         and (e.expires_at is null or e.expires_at > now())
         and p_feature = any (l.features)
    ) then null
    else coalesce((
      select array_agg(distinct s.year order by s.year)
        from public.applicant_pack_entitlements p
        join public.applicant_pack_scope s on s.entitlement_id = p.id
       where p.user_id = p_user
         and p.status = 'active'
         and p.starts_at <= now()
         and (p.expires_at is null or p.expires_at > now())
         and p_feature = any (p.features)
         and s.exam_type = p_exam
         and s.subject = p_subject
    ), '{}'::integer[])
  end
$$;

-- ---------------------------------------------------------------------------------------------
-- 8. Reading the bank on a pack

-- When a question was checked against ALOC by the server (Step 2's fill), or by an admin.
-- Questions a student's phone added (bank_applicant_questions) have none. A pack is only served
-- checked questions, approved lecturer questions (added only from approved submissions) and
-- admin imports; old passes and the free drill read the whole bank as before.
alter table public.applicant_questions add column if not exists verified_at timestamptz;

create or replace function public.sv_pack_question(p_source text, p_ai boolean, p_verified_at timestamptz)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select not coalesce(p_ai, true) and (p_source in ('lecturer', 'import') or p_verified_at is not null)
$$;

-- A random pack from the bank. Replaces 20261216's, with packs added:
-- * an old pass holder gets as many as asked (up to 100) with their explanations, as before;
-- * a student whose packs cover this exam and subject gets up to 100 from the years their packs
--   cover (only the year asked, if it is one of them), checked questions only, with explanations
--   where a pack includes them; a year none of their packs covers is refused;
-- * anyone else, a free drill's ten without explanations (claim_free_drill gives the first two).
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
  v_exam text := upper(btrim(p_exam));
  v_subject text := lower(btrim(p_subject));
  v_legacy boolean;
  v_years integer[] := '{}';
  v_explained integer[] := '{}';
  v_pack boolean;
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
    v_explained := array(
      select y from unnest(coalesce(public.sv_owned_years(v_user, v_exam, v_subject, 'explanations'), '{}')) y
       where y = any (v_years)
    );
  end if;
  v_pack := not v_legacy and cardinality(v_years) > 0;
  if not v_legacy and not v_pack and not coalesce(p_free, false) then
    raise exception 'This needs the Exam & CBT Pack' using errcode = '42501';
  end if;
  v_limit := least(greatest(coalesce(p_count, 10), 1), case when v_legacy or v_pack then 100 else 10 end);
  if v_topic is not null then
    v_topic := '%' || replace(replace(replace(v_topic, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  end if;
  return query
    select q.question_hash, q.exam_type, q.subject, q.year, q.topic, q.question_text,
           q.option_a, q.option_b, q.option_c, q.option_d, q.option_e, q.correct_option,
           case when v_legacy or (v_pack and q.year = any (v_explained)) then q.explanation end, q.explanation is not null,
           q.passage, q.image_url, q.is_ai_generated, q.source
      from public.applicant_questions q
     where not q.hidden
       and q.exam_type = v_exam
       and q.subject = v_subject
       and (p_year is null or q.year = p_year)
       and (v_topic is null or q.topic ilike v_topic)
       and (not v_pack or (q.year = any (v_years) and public.sv_pack_question(q.source, q.is_ai_generated, q.verified_at)))
     order by random()
     limit v_limit;
end
$$;

-- Worked explanations for questions already on screen: a drill started before the pass or pack
-- was bought, or a Mistake Vault retake. Replaces 20261216's, with packs added: an old pass
-- holder gets any; a pack holder only those of checked questions in an exam, subject and year one
-- of their packs covers with explanations. Up to 100 at a time; nothing without either.
create or replace function public.applicant_explanations(p_hashes text[])
returns table (question_hash text, explanation text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_legacy boolean;
begin
  if v_user is null then
    return;
  end if;
  v_legacy := public.sv_entitled(v_user, 'aloc_full_access');
  return query
    select q.question_hash, q.explanation
      from public.applicant_questions q
     where q.question_hash = any ((coalesce(p_hashes, '{}'::text[]))[1:100])
       and q.explanation is not null
       and not q.hidden
       and (v_legacy or (
         q.year is not null
         and public.sv_pack_question(q.source, q.is_ai_generated, q.verified_at)
         and public.sv_has_feature(v_user, 'explanations', q.exam_type, q.subject, q.year)
       ));
end
$$;

-- Saves a worked explanation SchoolVault AI wrote for a question that had none, so other
-- students get it too. Replaces 20261216's, with packs added: an old pass holder can add them, a
-- pack holder for checked questions their packs cover with explanations, and anyone else only for
-- the first two questions of today's free drill. Up to 200 a day; an explanation already there is
-- never replaced.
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
begin
  if v_user is null or char_length(v_text) < 20 or char_length(v_text) > 4000 then
    return false;
  end if;
  if not exists (select 1 from public.applicant_questions q where q.question_hash = p_hash and q.explanation is null and not q.hidden) then
    return false;
  end if;
  if not public.sv_entitled(v_user, 'aloc_full_access') and not exists (
    select 1 from public.applicant_questions q
     where q.question_hash = p_hash and q.year is not null
       and public.sv_pack_question(q.source, q.is_ai_generated, q.verified_at)
       and public.sv_has_feature(v_user, 'explanations', q.exam_type, q.subject, q.year)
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
  update public.applicant_questions q
     set explanation = v_text, explanation_by = v_user
   where q.question_hash = p_hash and q.explanation is null and not q.hidden;
  return found;
end
$$;

-- ---------------------------------------------------------------------------------------------
-- 9. Who reads what

alter table public.applicant_orders enable row level security;
alter table public.applicant_pack_entitlements enable row level security;
alter table public.applicant_pack_scope enable row level security;
alter table public.sv_bulk_tiers enable row level security;
alter table public.applicant_package_exams enable row level security;
alter table public.sv_legacy_pass_features enable row level security;
alter table public.applicant_papers enable row level security;

drop policy if exists "sv: students read their own orders" on public.applicant_orders;
create policy "sv: students read their own orders"
  on public.applicant_orders for select to authenticated
  using (user_id = (select auth.uid()));
drop policy if exists "sv: only your own orders" on public.applicant_orders;
create policy "sv: only your own orders"
  on public.applicant_orders as restrictive for all to anon, authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists "sv: students read their own packs" on public.applicant_pack_entitlements;
create policy "sv: students read their own packs"
  on public.applicant_pack_entitlements for select to authenticated
  using (user_id = (select auth.uid()));
drop policy if exists "sv: only your own packs" on public.applicant_pack_entitlements;
create policy "sv: only your own packs"
  on public.applicant_pack_entitlements as restrictive for all to anon, authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

drop policy if exists "sv: students read what their packs cover" on public.applicant_pack_scope;
create policy "sv: students read what their packs cover"
  on public.applicant_pack_scope for select to authenticated
  using (exists (
    select 1 from public.applicant_pack_entitlements p
     where p.id = entitlement_id and p.user_id = (select auth.uid())
  ));

drop policy if exists "sv: anyone reads the bulk discounts" on public.sv_bulk_tiers;
create policy "sv: anyone reads the bulk discounts"
  on public.sv_bulk_tiers for select to anon, authenticated using (true);
drop policy if exists "sv: anyone reads the package exams" on public.applicant_package_exams;
create policy "sv: anyone reads the package exams"
  on public.applicant_package_exams for select to anon, authenticated using (true);
drop policy if exists "sv: anyone reads what old passes include" on public.sv_legacy_pass_features;
create policy "sv: anyone reads what old passes include"
  on public.sv_legacy_pass_features for select to anon, authenticated using (true);
drop policy if exists "sv: anyone reads the verified papers" on public.applicant_papers;
create policy "sv: anyone reads the verified papers"
  on public.applicant_papers for select to anon, authenticated using (withdrawn_at is null);

-- Read only, from the app. Writes come from the functions here and the payment Edge Functions.
revoke all on public.applicant_orders, public.applicant_pack_entitlements, public.applicant_pack_scope,
  public.sv_bulk_tiers, public.applicant_package_exams, public.sv_legacy_pass_features from public, anon, authenticated;
grant select on public.applicant_orders, public.applicant_pack_entitlements, public.applicant_pack_scope to authenticated;
grant select on public.sv_bulk_tiers, public.applicant_package_exams, public.sv_legacy_pass_features to anon, authenticated;
-- Which papers can be chosen and how much of each the bank holds; not the fill leases.
revoke all on public.applicant_papers from public, anon, authenticated;
grant select (exam_type, subject, year, verified_by, provider_questions, note, verified_at, withdrawn_at, bank_questions, filled_at)
  on public.applicant_papers to anon, authenticated;

-- Live updates: a pack appears, and an order moves to Ready, as soon as it happens.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime' and not puballtables) then
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'applicant_orders') then
      alter publication supabase_realtime add table public.applicant_orders;
    end if;
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'applicant_pack_entitlements') then
      alter publication supabase_realtime add table public.applicant_pack_entitlements;
    end if;
  end if;
end $$;

-- Functions are callable by everyone unless taken away: the new ones are for the service role
-- (the payment Edge Functions) only. Signed-in students keep redeem_access_code and the bank
-- reads, and get reserve_access_code and my_reserved_codes.
revoke execute on function
  public.sv_quote(text, integer),
  public.sv_package_terms(text),
  public.sv_scope_snapshot(jsonb, jsonb),
  public.sv_purchase_snapshot(text, jsonb),
  public.sv_paper_fill_claim(text, text, integer, integer),
  public.sv_paper_fill_done(text, text, integer, uuid, integer, text),
  public.applicant_package_exams_guard(),
  public.sv_pack_question(text, boolean, timestamptz),
  public.sv_open_order(uuid, text, text, integer, jsonb, text, text),
  public.sv_fulfill_order(uuid, bigint),
  public.sv_order_fulfilment_result(uuid, text, text, interval),
  public.sv_refund_order(text, bigint, text),
  public.sv_add_pack_scope(uuid, jsonb),
  public.sv_has_feature(uuid, text, text, text, integer),
  public.sv_owned_years(uuid, text, text, text),
  public.applicant_orders_guard(),
  public.applicant_pack_entitlements_guard(),
  public.access_codes_keep_snapshot(),
  public.sv_fulfill_payment(text, bigint, text, jsonb)
from public, anon, authenticated;
grant execute on function
  public.sv_quote(text, integer),
  public.sv_package_terms(text),
  public.sv_scope_snapshot(jsonb, jsonb),
  public.sv_purchase_snapshot(text, jsonb),
  public.sv_paper_fill_claim(text, text, integer, integer),
  public.sv_paper_fill_done(text, text, integer, uuid, integer, text),
  public.sv_open_order(uuid, text, text, integer, jsonb, text, text),
  public.sv_fulfill_order(uuid, bigint),
  public.sv_order_fulfilment_result(uuid, text, text, interval),
  public.sv_refund_order(text, bigint, text),
  public.sv_has_feature(uuid, text, text, text, integer),
  public.sv_owned_years(uuid, text, text, text),
  public.sv_fulfill_payment(text, bigint, text, jsonb)
to service_role;
revoke execute on function
  public.redeem_access_code(text, jsonb),
  public.reserve_access_code(uuid, uuid),
  public.my_reserved_codes()
from public, anon;
grant execute on function
  public.redeem_access_code(text, jsonb),
  public.reserve_access_code(uuid, uuid),
  public.my_reserved_codes()
to authenticated;

notify pgrst, 'reload schema';
