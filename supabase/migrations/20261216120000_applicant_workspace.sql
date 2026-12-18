-- Applicant workspace: the shared question bank (applicant_questions), the daily free drill
-- (applicant_daily_usage), the Mistake Vault (applicant_missed_questions), and Applicant passes
-- paid with Paystack or redeemed with SV-XXXX-XXXX access codes.
--
-- Run it once in the Supabase SQL Editor, after 20261215120000_school_media.sql. It is safe to
-- run again: tables and columns are only added, products already in sv_products keep their
-- prices, and existing rows in payment_transactions, access_codes and user_entitlements are kept.
--
-- How it stays safe:
--   - Signed-in students can read the bank, but no one writes it directly. Questions go in through
--     bank_applicant_questions, which checks every row, works out its key (question_hash) on the
--     server and limits how many new questions one account adds in a day.
--   - Worked explanations are paid content, so the explanation column can't be read directly. They
--     come out through applicant_pack (for a pass holder) and claim_free_drill (the first two
--     questions of the day's free drill).
--   - The free drill count only goes up, and only claim_free_drill records a drill, so clearing the
--     app or editing the row can't give a second free drill on the same day.
--   - Passes are granted only on the server: by sv_fulfill_payment (which only the Paystack Edge
--     Functions can call, with the service role key) and by redeem_access_code (an unused code,
--     once). Students can read their own passes, payments and codes, and change none of them.

-- ---------------------------------------------------------------------------------------------
-- 1. Helpers.

-- Text as the bank's key sees it: A–Z lower-cased, every run of spaces, tabs and new lines made one
-- space, and the ends trimmed. The app works out the same key (src/services/applicant/hash.ts).
create or replace function public.sv_qnorm(value text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select btrim(
    regexp_replace(translate(coalesce(value, ''), 'ABCDEFGHIJKLMNOPQRSTUVWXYZ', 'abcdefghijklmnopqrstuvwxyz'), '[ \t\n\r\f\v]+', ' ', 'g'),
    ' '
  )
$$;

-- A question's key in the bank: its exam, subject, wording and options, so the same question
-- fetched twice, by anyone, is stored once.
create or replace function public.sv_question_hash(
  p_exam text, p_subject text, p_question text, p_a text, p_b text, p_c text, p_d text, p_e text
)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select encode(
    sha256(convert_to(concat_ws('|',
      public.sv_qnorm(p_exam), public.sv_qnorm(p_subject), public.sv_qnorm(p_question),
      public.sv_qnorm(p_a), public.sv_qnorm(p_b), public.sv_qnorm(p_c), public.sv_qnorm(p_d), public.sv_qnorm(p_e)
    ), 'UTF8')),
    'hex'
  )
$$;

-- ---------------------------------------------------------------------------------------------
-- 2. applicant_questions: the shared bank. Questions from ALOC (JAMB, WAEC, NECO, Post-UTME) and
-- from SchoolVault AI drills (IJMB, JUPEB, NCE, Pre-Degree) are saved here the first time anyone
-- fetches them, so the next student gets them without another ALOC credit or AI call.

create table if not exists public.applicant_questions (
  id uuid primary key default gen_random_uuid(),
  exam_type text not null
    check (exam_type in ('JAMB', 'WAEC', 'NECO', 'POST_UTME', 'IJMB', 'JUPEB', 'NCE', 'PRE_DEGREE')),
  subject text not null check (subject ~ '^[a-z0-9][a-z0-9-]{1,39}$'),
  year integer check (year is null or year between 1978 and 2100),
  topic text check (topic is null or char_length(topic) between 1 and 120),
  question_hash text not null unique check (question_hash ~ '^[0-9a-f]{64}$'),
  question_text text not null check (char_length(question_text) between 2 and 2500),
  option_a text not null check (char_length(option_a) between 1 and 400),
  option_b text not null check (char_length(option_b) between 1 and 400),
  option_c text not null check (char_length(option_c) between 1 and 400),
  option_d text not null check (char_length(option_d) between 1 and 400),
  option_e text check (option_e is null or char_length(option_e) between 1 and 400),
  correct_option text not null check (correct_option in ('a', 'b', 'c', 'd', 'e')),
  explanation text check (explanation is null or char_length(explanation) between 1 and 4000),
  is_ai_generated boolean not null default false,
  created_at timestamptz not null default now(),
  -- Beyond the brief: what some questions need to show properly (a comprehension passage or a
  -- diagram), where each came from, who added it, and a switch to take a bad one out.
  passage text check (passage is null or char_length(passage) between 1 and 6000),
  image_url text check (image_url is null or (char_length(image_url) <= 500 and image_url ~ '^https://[^[:space:]"''<>]+$')),
  source text not null default 'aloc' check (source in ('aloc', 'ai', 'lecturer', 'import')),
  source_ref text check (source_ref is null or char_length(source_ref) <= 80),
  contributed_by uuid references auth.users (id) on delete set null,
  explanation_by uuid references auth.users (id) on delete set null,
  hidden boolean not null default false,
  constraint applicant_questions_answer_has_option check (correct_option <> 'e' or option_e is not null)
);

create index if not exists applicant_questions_pick
  on public.applicant_questions (exam_type, subject, year) where not hidden;
create index if not exists applicant_questions_topic
  on public.applicant_questions (exam_type, subject, lower(topic)) where not hidden and topic is not null;

alter table public.applicant_questions enable row level security;

drop policy if exists "applicant_questions: signed-in students read" on public.applicant_questions;
create policy "applicant_questions: signed-in students read"
  on public.applicant_questions for select to authenticated
  using (not hidden);

-- Every column but the explanation. Explanations come out through applicant_pack and
-- claim_free_drill, which check the pass or the free drill first.
revoke all on public.applicant_questions from anon, authenticated;
grant select (
  id, exam_type, subject, year, topic, question_hash, question_text, option_a, option_b, option_c,
  option_d, option_e, correct_option, is_ai_generated, created_at, passage, image_url, source, hidden
) on public.applicant_questions to authenticated;

-- ---------------------------------------------------------------------------------------------
-- 3. applicant_daily_usage: one row per student per day (UTC). free_drills_used is the free
-- 10-question drill; the extra columns hold that drill's questions (so its first two explanations
-- can be shown) and how much the student added to the bank that day.

create table if not exists public.applicant_daily_usage (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  usage_date date not null default ((now() at time zone 'utc')::date),
  free_drills_used integer not null default 0 check (free_drills_used >= 0),
  free_drill_hashes text[] check (free_drill_hashes is null or cardinality(free_drill_hashes) <= 10),
  free_drill_at timestamptz,
  banked_rows integer not null default 0 check (banked_rows >= 0),
  explanations_written integer not null default 0 check (explanations_written >= 0),
  unique (user_id, usage_date)
);

-- The app's own functions run as the table's owner and may record a drill. A student writing
-- through the API may only start today's row at zero and never lower a count, change the day or
-- touch the drill's questions.
create or replace function public.applicant_daily_usage_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if current_user not in ('anon', 'authenticated') then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if new.usage_date is distinct from (now() at time zone 'utc')::date
       or new.free_drills_used <> 0 or new.banked_rows <> 0 or new.explanations_written <> 0
       or new.free_drill_hashes is not null or new.free_drill_at is not null then
      raise exception 'A day''s usage starts at zero' using errcode = '42501';
    end if;
    return new;
  end if;
  if new.user_id is distinct from old.user_id or new.usage_date is distinct from old.usage_date
     or new.free_drills_used < old.free_drills_used or new.banked_rows < old.banked_rows
     or new.explanations_written < old.explanations_written
     or new.free_drill_hashes is distinct from old.free_drill_hashes
     or new.free_drill_at is distinct from old.free_drill_at then
    raise exception 'Usage can''t be changed this way' using errcode = '42501';
  end if;
  return new;
end
$$;

drop trigger if exists applicant_daily_usage_guard on public.applicant_daily_usage;
create trigger applicant_daily_usage_guard
  before insert or update on public.applicant_daily_usage
  for each row execute function public.applicant_daily_usage_guard();

alter table public.applicant_daily_usage enable row level security;

drop policy if exists "applicant_daily_usage: own rows read" on public.applicant_daily_usage;
create policy "applicant_daily_usage: own rows read"
  on public.applicant_daily_usage for select to authenticated
  using (user_id = auth.uid());
drop policy if exists "applicant_daily_usage: own rows insert" on public.applicant_daily_usage;
create policy "applicant_daily_usage: own rows insert"
  on public.applicant_daily_usage for insert to authenticated
  with check (user_id = auth.uid());
drop policy if exists "applicant_daily_usage: own rows update" on public.applicant_daily_usage;
create policy "applicant_daily_usage: own rows update"
  on public.applicant_daily_usage for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- No delete: removing today's row would reset the count.
revoke all on public.applicant_daily_usage from anon, authenticated;
grant select, insert, update on public.applicant_daily_usage to authenticated;

-- ---------------------------------------------------------------------------------------------
-- 4. applicant_missed_questions: the Mistake Vault. Every question a student gets wrong in an
-- Applicant drill, with how often, and how many times in a row they've since got it right. Two
-- in a row and it counts as mastered.

create table if not exists public.applicant_missed_questions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  source_exam_type text not null
    check (source_exam_type in ('JAMB', 'WAEC', 'NECO', 'POST_UTME', 'IJMB', 'JUPEB', 'NCE', 'PRE_DEGREE')),
  subject text not null check (subject ~ '^[a-z0-9][a-z0-9-]{1,39}$'),
  topic text check (topic is null or char_length(topic) between 1 and 120),
  question_hash text not null check (question_hash ~ '^[0-9a-f]{64}$'),
  question_payload jsonb not null
    check (jsonb_typeof(question_payload) = 'object' and pg_column_size(question_payload) <= 16000),
  times_missed integer not null default 1 check (times_missed >= 0),
  consecutive_correct integer not null default 0 check (consecutive_correct >= 0),
  mastered boolean not null default false,
  last_missed_at timestamptz not null default now(),
  -- Beyond the brief.
  created_at timestamptz not null default now(),
  last_answered_at timestamptz not null default now(),
  unique (user_id, question_hash)
);

create index if not exists applicant_missed_questions_open
  on public.applicant_missed_questions (user_id, mastered, subject);

alter table public.applicant_missed_questions enable row level security;

drop policy if exists "applicant_missed_questions: own rows read" on public.applicant_missed_questions;
create policy "applicant_missed_questions: own rows read"
  on public.applicant_missed_questions for select to authenticated
  using (user_id = auth.uid());
drop policy if exists "applicant_missed_questions: own rows insert" on public.applicant_missed_questions;
create policy "applicant_missed_questions: own rows insert"
  on public.applicant_missed_questions for insert to authenticated
  with check (user_id = auth.uid());
drop policy if exists "applicant_missed_questions: own rows update" on public.applicant_missed_questions;
create policy "applicant_missed_questions: own rows update"
  on public.applicant_missed_questions for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "applicant_missed_questions: own rows delete" on public.applicant_missed_questions;
create policy "applicant_missed_questions: own rows delete"
  on public.applicant_missed_questions for delete to authenticated
  using (user_id = auth.uid());

revoke all on public.applicant_missed_questions from anon, authenticated;
grant select, insert, update, delete on public.applicant_missed_questions to authenticated;

-- ---------------------------------------------------------------------------------------------
-- 5. Passes, payments and access codes. payment_transactions, access_codes and user_entitlements
-- may already exist on your project: they're created only when missing, existing rows are kept,
-- and only the columns below are added.

create table if not exists public.user_entitlements (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  entitlement_key text not null,
  expires_at timestamptz,
  active boolean not null default true
);
alter table public.user_entitlements add column if not exists created_at timestamptz default now();
alter table public.user_entitlements add column if not exists source text;
alter table public.user_entitlements add column if not exists reference text;
create index if not exists user_entitlements_user on public.user_entitlements (user_id);

create table if not exists public.payment_transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete set null,
  reference text not null,
  amount_kobo bigint not null check (amount_kobo > 0),
  currency text not null default 'NGN',
  status text not null default 'pending',
  product_type text,
  entitlement_key text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  email text
);
alter table public.payment_transactions add column if not exists quantity integer not null default 1;
alter table public.payment_transactions add column if not exists product_key text;
alter table public.payment_transactions add column if not exists paid_at timestamptz;
alter table public.payment_transactions add column if not exists fulfilled_at timestamptz;
alter table public.payment_transactions add column if not exists gateway_response jsonb;
create index if not exists payment_transactions_user on public.payment_transactions (user_id);

create table if not exists public.access_codes (
  id uuid primary key default gen_random_uuid(),
  code text not null,
  status text not null default 'unused',
  entitlement_key text not null,
  product_type text,
  redeemed_at timestamptz,
  transaction_reference text,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  redeemed_by_user_id uuid references auth.users (id) on delete set null,
  created_by_user_id uuid references auth.users (id) on delete set null
);
create index if not exists access_codes_buyer on public.access_codes (created_by_user_id);
create index if not exists access_codes_reference on public.access_codes (transaction_reference);
create index if not exists access_codes_code_upper on public.access_codes (upper(code));

-- One row per payment reference and per code. Skipped (not failed) when older rows already
-- repeat one, so the rest of the file still runs; the functions below lock rows either way.
do $$
begin
  if not exists (select 1 from public.payment_transactions group by reference having count(*) > 1) then
    create unique index if not exists payment_transactions_reference_key on public.payment_transactions (reference);
  end if;
  if not exists (select 1 from public.access_codes group by upper(code) having count(*) > 1) then
    create unique index if not exists access_codes_code_key on public.access_codes (upper(code));
  end if;
end
$$;

-- The products students can buy, with prices in kobo. Paystack is always charged the price
-- stored here, never one sent by the app, so change a price in this table (Table Editor) and
-- the app shows it too. Rows already here are left as they are when this file runs again.
create table if not exists public.sv_products (
  product_key text primary key check (product_key ~ '^[a-z0-9_]{3,40}$'),
  title text not null check (char_length(title) between 1 and 80),
  product_type text not null,
  entitlement_key text not null,
  price_kobo integer not null check (price_kobo > 0),
  -- How many access codes a bulk purchase makes; 1 for a pass for the buyer.
  quantity integer not null default 1 check (quantity between 1 and 100),
  -- How long a pass lasts from the day it's paid for or redeemed; empty for no end date.
  validity_days integer check (validity_days is null or validity_days between 1 and 3650),
  active boolean not null default true,
  sort integer not null default 0
);

insert into public.sv_products (product_key, title, product_type, entitlement_key, price_kobo, quantity, validity_days, sort) values
  ('applicant_all_access', 'Complete Applicant Pass', 'applicant_pack', 'applicant_all_access', 250000, 1, 365, 1),
  ('aloc_full_access', 'Exam & CBT Pack', 'applicant_pack', 'aloc_full_access', 200000, 1, 365, 2),
  ('mistake_de_bundle', 'Mistake Vault & Direct Entry Points Pack', 'applicant_addon', 'mistake_de_bundle', 130000, 1, 365, 3),
  ('applicant_bulk_5', '5 Complete Applicant Pass codes', 'applicant_bulk_codes', 'applicant_all_access', 1100000, 5, 365, 11),
  ('applicant_bulk_10', '10 Complete Applicant Pass codes', 'applicant_bulk_codes', 'applicant_all_access', 2000000, 10, 365, 12),
  ('applicant_bulk_25', '25 Complete Applicant Pass codes', 'applicant_bulk_codes', 'applicant_all_access', 4500000, 25, 365, 13),
  ('applicant_bulk_50', '50 Complete Applicant Pass codes', 'applicant_bulk_codes', 'applicant_all_access', 8000000, 50, 365, 14)
on conflict (product_key) do nothing;

-- Failed code redemptions, to slow down anyone guessing codes.
create table if not exists public.access_code_attempts (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  ok boolean not null,
  at timestamptz not null default now()
);
create index if not exists access_code_attempts_user on public.access_code_attempts (user_id, at);

alter table public.user_entitlements enable row level security;
alter table public.payment_transactions enable row level security;
alter table public.access_codes enable row level security;
alter table public.sv_products enable row level security;
alter table public.access_code_attempts enable row level security;

-- user_id is compared as text so these also work if an older table stored it as text.
drop policy if exists "sv: students read their own passes" on public.user_entitlements;
create policy "sv: students read their own passes"
  on public.user_entitlements for select to authenticated
  using (user_id::text = auth.uid()::text);
drop policy if exists "sv: students read their own payments" on public.payment_transactions;
create policy "sv: students read their own payments"
  on public.payment_transactions for select to authenticated
  using (user_id::text = auth.uid()::text);
drop policy if exists "sv: buyers and redeemers read their codes" on public.access_codes;
create policy "sv: buyers and redeemers read their codes"
  on public.access_codes for select to authenticated
  using (created_by_user_id::text = auth.uid()::text or redeemed_by_user_id::text = auth.uid()::text);
drop policy if exists "sv: anyone reads the products on sale" on public.sv_products;
create policy "sv: anyone reads the products on sale"
  on public.sv_products for select to anon, authenticated
  using (active);

-- Read only, from the app. Writes come from the functions below and the Paystack Edge Functions.
revoke all on public.user_entitlements, public.payment_transactions, public.access_codes,
  public.sv_products, public.access_code_attempts from anon, authenticated;
grant select on public.user_entitlements, public.payment_transactions, public.access_codes to authenticated;
grant select on public.sv_products to anon, authenticated;

-- ---------------------------------------------------------------------------------------------
-- 6. Passes: who has which, and granting one.

-- True when the student holds the pass, or the Complete Applicant Pass, which includes the Exam &
-- CBT Pack and the Mistake Vault & Direct Entry Points Pack.
create or replace function public.sv_entitled(p_user uuid, p_key text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_user is not null and exists (
    select 1
    from public.user_entitlements e
    where e.user_id::text = p_user::text
      and coalesce(e.active, true)
      and (e.expires_at is null or e.expires_at > now())
      and (
        e.entitlement_key = p_key
        or (e.entitlement_key = 'applicant_all_access' and p_key in ('aloc_full_access', 'mistake_de_bundle'))
      )
  )
$$;

-- Grants a pass, or extends one: a new purchase adds its days to what's left, or starts today if
-- the pass had run out. Returns the new end date (null: no end date).
create or replace function public.sv_grant_entitlement(p_user uuid, p_key text, p_days integer, p_source text, p_reference text)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_expires timestamptz;
  v_active boolean;
  v_found boolean;
  v_until timestamptz;
begin
  perform pg_advisory_xact_lock(hashtext('sv_entitlement:' || p_user::text || ':' || p_key));
  select e.id::text::uuid, e.expires_at, coalesce(e.active, true)
    into v_id, v_expires, v_active
    from public.user_entitlements e
   where e.user_id::text = p_user::text and e.entitlement_key = p_key
   order by coalesce(e.active, true) desc, e.expires_at desc nulls first
   limit 1;
  v_found := found;
  if p_days is null then
    v_until := null;
  elsif v_found and v_active and v_expires is null then
    v_until := null;
  elsif v_found and v_active and v_expires > now() then
    v_until := v_expires + make_interval(days => p_days);
  else
    v_until := now() + make_interval(days => p_days);
  end if;
  if v_found then
    update public.user_entitlements e
       set active = true, expires_at = v_until, source = p_source, reference = p_reference
     where e.id::text = v_id::text;
  else
    insert into public.user_entitlements (user_id, entitlement_key, expires_at, active, source, reference)
    values (p_user, p_key, v_until, true, p_source, p_reference);
  end if;
  return v_until;
end
$$;

-- A new code like SV-7KQ2-M9XD: 40 random bits as eight characters from an alphabet without 0/O
-- or 1/I, so it reads aloud and types without mistakes.
create or replace function public.sv_new_access_code()
returns text
language plpgsql
volatile
set search_path = ''
as $$
declare
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_bytes bytea := decode(replace(gen_random_uuid()::text, '-', ''), 'hex');
  v_bits bigint := 0;
  v_out text := '';
  i integer;
begin
  -- The first five bytes of a version-4 uuid are all random.
  for i in 0..4 loop
    v_bits := (v_bits << 8) | get_byte(v_bytes, i);
  end loop;
  for i in 0..7 loop
    v_out := v_out || substr(v_alphabet, ((v_bits >> (35 - 5 * i)) & 31)::integer + 1, 1);
  end loop;
  return 'SV-' || substr(v_out, 1, 4) || '-' || substr(v_out, 5, 4);
end
$$;

-- Called by the paystack-webhook and paystack-init Edge Functions (service role only) once
-- Paystack confirms a payment. It checks the amount, then grants the pass, or makes the access
-- codes for a bulk purchase, exactly once however many times Paystack reports the payment.
create or replace function public.sv_fulfill_payment(p_reference text, p_amount_kobo bigint, p_currency text, p_gateway jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tx public.payment_transactions%rowtype;
  v_product public.sv_products%rowtype;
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
  if upper(coalesce(p_currency, 'NGN')) <> upper(coalesce(v_tx.currency, 'NGN')) or coalesce(p_amount_kobo, 0) < v_tx.amount_kobo then
    update public.payment_transactions
       set status = 'amount_mismatch', gateway_response = p_gateway, updated_at = now()
     where id = v_tx.id;
    return jsonb_build_object('ok', false, 'reason', 'amount_mismatch');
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

-- Redeems an SV-XXXX-XXXX code for the signed-in student. A code works once; after ten wrong
-- tries in an hour the student has to wait.
create or replace function public.redeem_access_code(p_code text)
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
  v_exists boolean;
  v_fails integer;
  v_days integer;
  v_until timestamptz;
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

  update public.access_codes c
     set status = 'redeemed', redeemed_by_user_id = v_user, redeemed_at = now()
   where upper(c.code) = v_code and lower(c.status) = 'unused' and (c.expires_at is null or c.expires_at > now())
  returning * into v_row;
  if not found then
    select * into v_row from public.access_codes c where upper(c.code) = v_code limit 1;
    v_exists := found;
    insert into public.access_code_attempts (user_id, ok) values (v_user, false);
    if not v_exists then
      return jsonb_build_object('ok', false, 'reason', 'not_found');
    end if;
    if v_row.redeemed_by_user_id::text = v_user::text then
      return jsonb_build_object('ok', false, 'reason', 'already_yours', 'entitlement_key', v_row.entitlement_key);
    end if;
    if v_row.expires_at is not null and v_row.expires_at <= now() then
      return jsonb_build_object('ok', false, 'reason', 'expired');
    end if;
    return jsonb_build_object('ok', false, 'reason', 'already_used');
  end if;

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
  return jsonb_build_object('ok', true, 'entitlement_key', v_row.entitlement_key, 'expires_at', v_until, 'code', v_code);
end
$$;

-- ---------------------------------------------------------------------------------------------
-- 7. The bank: reading a pack, adding questions, and worked explanations.

-- A random pack from the bank. A pass holder gets as many as asked (up to 100) with their
-- explanations; anyone else only a free drill's ten, without explanations (claim_free_drill
-- gives the first two). has_explanation says which have one, so the app can put those first.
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
  v_paid boolean;
  v_limit integer;
  v_topic text := nullif(btrim(coalesce(p_topic, '')), '');
begin
  if v_user is null then
    raise exception 'Sign in to use the question bank' using errcode = '42501';
  end if;
  v_paid := public.sv_entitled(v_user, 'aloc_full_access');
  if not v_paid and not coalesce(p_free, false) then
    raise exception 'This needs the Exam & CBT Pack' using errcode = '42501';
  end if;
  v_limit := least(greatest(coalesce(p_count, 10), 1), case when v_paid then 100 else 10 end);
  if v_topic is not null then
    v_topic := '%' || replace(replace(replace(v_topic, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  end if;
  return query
    select q.question_hash, q.exam_type, q.subject, q.year, q.topic, q.question_text,
           q.option_a, q.option_b, q.option_c, q.option_d, q.option_e, q.correct_option,
           case when v_paid then q.explanation end, q.explanation is not null,
           q.passage, q.image_url, q.is_ai_generated, q.source
      from public.applicant_questions q
     where not q.hidden
       and q.exam_type = upper(btrim(p_exam))
       and q.subject = lower(btrim(p_subject))
       and (p_year is null or q.year = p_year)
       and (v_topic is null or q.topic ilike v_topic)
     order by random()
     limit v_limit;
end
$$;

-- How many questions the bank holds for each subject of an exam, and from which years.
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
   group by q.subject
   order by count(*) desc
$$;

-- Adds questions to the bank (up to 60 at a time, and up to 600 new ones per student per day).
-- Each row is checked; one that breaks a rule is skipped. Returns every accepted row's key
-- (row_index counts from 1), and whether it was new.
create or replace function public.bank_applicant_questions(p_rows jsonb)
returns table (row_index integer, hash text, is_new boolean)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_today date := (now() at time zone 'utc')::date;
  v_room integer;
  v_added integer := 0;
  v_item jsonb;
  v_index integer := 0;
  v_exam text;
  v_subject text;
  v_source text;
  v_hash text;
  v_year integer;
  v_explanation text;
  v_new boolean;
begin
  if v_user is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) > 60 then
    raise exception 'Send up to 60 questions at a time' using errcode = '22023';
  end if;
  insert into public.applicant_daily_usage (user_id, usage_date) values (v_user, v_today)
  on conflict (user_id, usage_date) do nothing;
  select 600 - u.banked_rows into v_room
    from public.applicant_daily_usage u
   where u.user_id = v_user and u.usage_date = v_today
   for update;

  for v_item in select value from jsonb_array_elements(p_rows) loop
    v_index := v_index + 1;
    begin
      if jsonb_typeof(v_item) is distinct from 'object' then
        continue;
      end if;
      v_exam := upper(btrim(coalesce(v_item ->> 'exam_type', '')));
      v_subject := lower(btrim(coalesce(v_item ->> 'subject', '')));
      v_source := coalesce(nullif(v_item ->> 'source', ''), 'aloc');
      -- Lecturers' questions reach the bank when they're approved (section 10); students add ALOC
      -- and AI questions.
      if v_source not in ('aloc', 'ai') then
        continue;
      end if;
      v_hash := public.sv_question_hash(
        v_exam, v_subject, btrim(v_item ->> 'question_text'),
        btrim(v_item ->> 'option_a'), btrim(v_item ->> 'option_b'), btrim(v_item ->> 'option_c'),
        btrim(v_item ->> 'option_d'), nullif(btrim(coalesce(v_item ->> 'option_e', '')), '')
      );
      if exists (select 1 from public.applicant_questions q where q.question_hash = v_hash) then
        row_index := v_index;
        hash := v_hash;
        is_new := false;
        return next;
        continue;
      end if;
      if v_room - v_added <= 0 then
        continue;
      end if;
      v_year := case when (v_item ->> 'year') ~ '^[0-9]{4}$' then (v_item ->> 'year')::integer end;
      v_explanation := nullif(left(btrim(coalesce(v_item ->> 'explanation', '')), 4000), '');
      insert into public.applicant_questions (
        exam_type, subject, year, topic, question_hash, question_text,
        option_a, option_b, option_c, option_d, option_e, correct_option, explanation,
        is_ai_generated, passage, image_url, source, source_ref, contributed_by, explanation_by
      ) values (
        v_exam, v_subject, v_year, nullif(left(btrim(coalesce(v_item ->> 'topic', '')), 120), ''), v_hash,
        btrim(v_item ->> 'question_text'),
        btrim(v_item ->> 'option_a'), btrim(v_item ->> 'option_b'), btrim(v_item ->> 'option_c'), btrim(v_item ->> 'option_d'),
        nullif(btrim(coalesce(v_item ->> 'option_e', '')), ''),
        lower(btrim(v_item ->> 'correct_option')), v_explanation,
        v_source = 'ai', nullif(left(btrim(coalesce(v_item ->> 'passage', '')), 6000), ''),
        nullif(btrim(coalesce(v_item ->> 'image_url', '')), ''), v_source,
        nullif(left(btrim(coalesce(v_item ->> 'source_ref', '')), 80), ''), v_user,
        case when v_explanation is not null then v_user end
      )
      on conflict on constraint applicant_questions_question_hash_key do nothing;
      v_new := found;
      if v_new then
        v_added := v_added + 1;
      end if;
      row_index := v_index;
      hash := v_hash;
      is_new := v_new;
      return next;
    exception
      when check_violation or not_null_violation or invalid_text_representation or string_data_right_truncation or numeric_value_out_of_range then
        continue;
    end;
  end loop;

  if v_added > 0 then
    update public.applicant_daily_usage u
       set banked_rows = u.banked_rows + v_added
     where u.user_id = v_user and u.usage_date = v_today;
  end if;
end
$$;

-- Saves a worked explanation SchoolVault AI wrote for a question that had none, so other
-- students get it too. A pass holder can add them; anyone else only for the first two questions
-- of today's free drill. Up to 200 a day; an explanation already there is never replaced.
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

-- Worked explanations for questions a pass holder already has on screen: a drill started before
-- the pass was bought, or a Mistake Vault retake. Up to 100 at a time; nothing without the pass.
create or replace function public.applicant_explanations(p_hashes text[])
returns table (question_hash text, explanation text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.sv_entitled(auth.uid(), 'aloc_full_access') then
    return;
  end if;
  return query
    select q.question_hash, q.explanation
      from public.applicant_questions q
     where q.question_hash = any ((coalesce(p_hashes, '{}'::text[]))[1:100])
       and q.explanation is not null
       and not q.hidden;
end
$$;

-- For admins (app_admins, from 20261214120000_school_photos.sql): take a bad question out of the
-- bank, or put it back.
create or replace function public.set_applicant_question_hidden(p_hash text, p_hidden boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_app_admin() then
    raise exception 'Only SchoolVault admins can do this' using errcode = '42501';
  end if;
  update public.applicant_questions q set hidden = coalesce(p_hidden, true) where q.question_hash = p_hash;
  return found;
end
$$;

-- ---------------------------------------------------------------------------------------------
-- 8. The daily free drill.

-- Whether today's free drill is still there, and when the next one comes (midnight UTC).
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
  v_used integer;
begin
  if v_user is null then
    return jsonb_build_object('signed_in', false);
  end if;
  select u.free_drills_used into v_used
    from public.applicant_daily_usage u
   where u.user_id = v_user and u.usage_date = v_today;
  return jsonb_build_object(
    'signed_in', true,
    'entitled', public.sv_entitled(v_user, 'aloc_full_access'),
    'used', coalesce(v_used, 0),
    'limit', 1,
    'resets_at', ((v_today + 1)::timestamp at time zone 'utc')
  );
end
$$;

-- Starts today's free drill with these questions (up to 10, in the order they'll be asked).
-- Fails if today's drill was already taken. Returns the explanations of the first two, the ones
-- a free drill shows in full.
create or replace function public.claim_free_drill(p_hashes text[])
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_today date := (now() at time zone 'utc')::date;
  v_hashes text[];
  v_explanations jsonb;
begin
  if v_user is null then
    return jsonb_build_object('ok', false, 'reason', 'signed_out');
  end if;
  if public.sv_entitled(v_user, 'aloc_full_access') then
    return jsonb_build_object('ok', true, 'entitled', true);
  end if;
  select coalesce(array_agg(t.h order by t.n), '{}')
    into v_hashes
    from unnest(coalesce(p_hashes, '{}'::text[])) with ordinality as t(h, n)
   where t.h ~ '^[0-9a-f]{64}$' and t.n <= 10;
  if cardinality(v_hashes) = 0 then
    return jsonb_build_object('ok', false, 'reason', 'no_questions');
  end if;
  insert into public.applicant_daily_usage (user_id, usage_date) values (v_user, v_today)
  on conflict (user_id, usage_date) do nothing;
  update public.applicant_daily_usage u
     set free_drills_used = u.free_drills_used + 1, free_drill_hashes = v_hashes, free_drill_at = now()
   where u.user_id = v_user and u.usage_date = v_today and u.free_drills_used < 1;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'used', 'resets_at', ((v_today + 1)::timestamp at time zone 'utc'));
  end if;
  select coalesce(jsonb_object_agg(q.question_hash, q.explanation), '{}'::jsonb)
    into v_explanations
    from public.applicant_questions q
   where q.question_hash = any (v_hashes[1:2]) and q.explanation is not null and not q.hidden;
  return jsonb_build_object('ok', true, 'explanations', v_explanations, 'resets_at', ((v_today + 1)::timestamp at time zone 'utc'));
end
$$;

-- ---------------------------------------------------------------------------------------------
-- 9. The Mistake Vault: answers from a drill. A wrong answer adds the question (or counts another
-- miss and starts its streak again); a right answer to a question already there adds to its
-- streak, and two in a row marks it mastered.
create or replace function public.applicant_log_answers(p_answers jsonb)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_item jsonb;
  v_logged integer := 0;
begin
  if v_user is null then
    raise exception 'Sign in first' using errcode = '42501';
  end if;
  if jsonb_typeof(p_answers) is distinct from 'array' or jsonb_array_length(p_answers) > 200 then
    raise exception 'Send up to 200 answers at a time' using errcode = '22023';
  end if;
  for v_item in select value from jsonb_array_elements(p_answers) loop
    if jsonb_typeof(v_item -> 'correct') is distinct from 'boolean' or coalesce(v_item ->> 'hash', '') !~ '^[0-9a-f]{64}$' then
      continue;
    end if;
    begin
    if (v_item ->> 'correct')::boolean then
      update public.applicant_missed_questions m
         set consecutive_correct = m.consecutive_correct + 1,
             mastered = m.consecutive_correct + 1 >= 2,
             last_answered_at = now()
       where m.user_id = v_user and m.question_hash = v_item ->> 'hash';
    else
      insert into public.applicant_missed_questions (
        user_id, source_exam_type, subject, topic, question_hash, question_payload
      ) values (
        v_user,
        upper(v_item ->> 'exam_type'),
        lower(v_item ->> 'subject'),
        nullif(left(btrim(coalesce(v_item ->> 'topic', '')), 120), ''),
        v_item ->> 'hash',
        coalesce(v_item -> 'payload', '{}'::jsonb)
      )
      on conflict (user_id, question_hash) do update
        set times_missed = public.applicant_missed_questions.times_missed + 1,
            consecutive_correct = 0,
            mastered = false,
            last_missed_at = now(),
            last_answered_at = now(),
            topic = coalesce(excluded.topic, public.applicant_missed_questions.topic),
            question_payload = excluded.question_payload;
    end if;
    v_logged := v_logged + 1;
    exception
      when check_violation or not_null_violation or invalid_text_representation or string_data_right_truncation then
        continue;
    end;
  end loop;
  return v_logged;
end
$$;

-- ---------------------------------------------------------------------------------------------
-- 10. Lecturers' questions. A multiple-choice question a lecturer adds in the Faculty Hub for an
-- entry or pre-degree exam (question_bank, from 20261213120000_roles_and_suggestions.sql) joins
-- this bank once SchoolVault approves it, and leaves it again if it's rejected, hidden or deleted.
-- Questions the bank can't hold (fewer than four options, or too long) stay in the Faculty Hub.

create or replace function public.sv_sync_lecturer_question(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row record;
  v_exam text;
  v_subject text;
  v_option_e text;
  v_solution text;
begin
  if to_regclass('public.question_bank') is null then
    return;
  end if;
  select b.id, b.author_id, b.subject, b.exam_type, b.exam_year, b.section, b.question,
         b.option_a, b.option_b, b.option_c, b.option_d, b.option_e, b.answer, b.solution,
         b.image, b.kind, b.topic, b.status, b.hidden
    into v_row
    from public.question_bank b
   where b.id = p_id;
  if not found or v_row.status <> 'approved' or coalesce(v_row.hidden, false) then
    update public.applicant_questions q
       set hidden = true
     where q.source = 'lecturer' and q.source_ref = p_id::text and not q.hidden;
    return;
  end if;

  -- Approved again after being taken out: show it again.
  update public.applicant_questions q
     set hidden = false
   where q.source = 'lecturer' and q.source_ref = p_id::text;
  if found then
    return;
  end if;

  v_exam := case lower(coalesce(v_row.exam_type, ''))
    when 'utme' then 'JAMB'
    when 'waec' then 'WAEC'
    when 'neco' then 'NECO'
    when 'post_utme' then 'POST_UTME'
    when 'ijmb' then 'IJMB'
    when 'jupeb' then 'JUPEB'
    when 'nce' then 'NCE'
    when 'predegree' then 'PRE_DEGREE'
  end;
  if v_exam is null or v_row.kind is distinct from 'mcq'
     or v_row.option_c is null or v_row.option_d is null or v_row.answer is null then
    return;
  end if;
  v_subject := replace(lower(btrim(v_row.subject)), '_', '-');
  v_option_e := nullif(btrim(coalesce(v_row.option_e, '')), '');
  v_solution := nullif(left(btrim(coalesce(v_row.solution, '')), 4000), '');
  begin
    insert into public.applicant_questions (
      exam_type, subject, year, topic, question_hash, question_text,
      option_a, option_b, option_c, option_d, option_e, correct_option, explanation,
      is_ai_generated, passage, image_url, source, source_ref, contributed_by, explanation_by
    ) values (
      v_exam, v_subject,
      case when v_row.exam_year >= 1978 then v_row.exam_year end,
      nullif(left(btrim(coalesce(v_row.topic, '')), 120), ''),
      public.sv_question_hash(
        v_exam, v_subject, btrim(v_row.question),
        btrim(v_row.option_a), btrim(v_row.option_b), btrim(v_row.option_c), btrim(v_row.option_d), v_option_e
      ),
      btrim(v_row.question),
      btrim(v_row.option_a), btrim(v_row.option_b), btrim(v_row.option_c), btrim(v_row.option_d), v_option_e,
      v_row.answer, v_solution, false,
      nullif(btrim(coalesce(v_row.section, '')), ''),
      case when v_row.image ~ '^https://[^[:space:]"''<>]+$' and char_length(v_row.image) <= 500 then v_row.image end,
      'lecturer', p_id::text, v_row.author_id,
      case when v_solution is not null then v_row.author_id end
    )
    on conflict on constraint applicant_questions_question_hash_key do nothing;
  exception
    when check_violation or not_null_violation or foreign_key_violation or string_data_right_truncation or numeric_value_out_of_range then
      null;
  end;
end
$$;

create or replace function public.sv_bank_lecturer_question()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.sv_sync_lecturer_question(case when tg_op = 'DELETE' then old.id else new.id end);
  return null;
end
$$;

do $$
begin
  if to_regclass('public.question_bank') is null then
    return;
  end if;
  drop trigger if exists question_bank_to_applicant_bank on public.question_bank;
  create trigger question_bank_to_applicant_bank
    after insert or delete or update of status, hidden on public.question_bank
    for each row execute function public.sv_bank_lecturer_question();
  -- Questions approved before this ran.
  perform public.sv_sync_lecturer_question(b.id)
     from public.question_bank b
    where b.status = 'approved' and b.kind = 'mcq' and not b.hidden;
end
$$;

-- ---------------------------------------------------------------------------------------------
-- 11. Live updates: a buyer's codes turn from Unused to Redeemed as students use them, and a
-- student's pass appears as soon as the payment is confirmed.

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime' and not puballtables) then
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'access_codes') then
      alter publication supabase_realtime add table public.access_codes;
    end if;
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'user_entitlements') then
      alter publication supabase_realtime add table public.user_entitlements;
    end if;
  end if;
end
$$;

-- ---------------------------------------------------------------------------------------------
-- 12. Who may call what. Functions are callable by everyone unless taken away, so each is
-- opened only to the roles that need it.

revoke execute on function public.sv_entitled(uuid, text) from public, anon, authenticated;
revoke execute on function public.sv_grant_entitlement(uuid, text, integer, text, text) from public, anon, authenticated;
revoke execute on function public.sv_new_access_code() from public, anon, authenticated;
revoke execute on function public.sv_fulfill_payment(text, bigint, text, jsonb) from public, anon, authenticated;
revoke execute on function public.applicant_daily_usage_guard() from public, anon, authenticated;
revoke execute on function public.sv_sync_lecturer_question(uuid) from public, anon, authenticated;
revoke execute on function public.sv_bank_lecturer_question() from public, anon, authenticated;
grant execute on function public.sv_fulfill_payment(text, bigint, text, jsonb) to service_role;

revoke execute on function public.redeem_access_code(text) from public, anon;
revoke execute on function public.applicant_pack(text, text, integer, text, integer, boolean) from public, anon;
revoke execute on function public.applicant_bank_subjects(text) from public, anon;
revoke execute on function public.bank_applicant_questions(jsonb) from public, anon;
revoke execute on function public.fill_applicant_explanation(text, text) from public, anon;
revoke execute on function public.applicant_explanations(text[]) from public, anon;
revoke execute on function public.set_applicant_question_hidden(text, boolean) from public, anon;
revoke execute on function public.free_drill_status() from public, anon;
revoke execute on function public.claim_free_drill(text[]) from public, anon;
revoke execute on function public.applicant_log_answers(jsonb) from public, anon;
grant execute on function
  public.redeem_access_code(text),
  public.applicant_pack(text, text, integer, text, integer, boolean),
  public.applicant_bank_subjects(text),
  public.bank_applicant_questions(jsonb),
  public.fill_applicant_explanation(text, text),
  public.applicant_explanations(text[]),
  public.set_applicant_question_hidden(text, boolean),
  public.free_drill_status(),
  public.claim_free_drill(text[]),
  public.applicant_log_answers(jsonb)
to authenticated;
