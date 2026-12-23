-- School Vault: undo Step 1 of the packages upgrade (20261226130000_read_receipts_and_sponsored_ads.sql,
-- then 20261226120000_applicant_orders_and_packs.sql), back to how the database was after 20261225.
--
-- For an emergency only, before anything has been sold or requested with Step 1. It checks first
-- and stops, changing nothing, if any order went to payment, any pack or pack code (reserved
-- for a student or not) exists, any payment names one of the new products, or any
-- verification request or ad exists: those are students' and advertisers' purchases and must be
-- refunded or moved by hand first. It also stops if any past paper was verified or any question
-- was marked as checked, because undoing would lose that work: export those rows first.
-- How to run: Supabase → SQL Editor, paste this whole file, press Run. It runs as one transaction:
-- if any part fails, nothing changes.
--
-- What it puts back:
-- * sv_fulfill_payment(), redeem_access_code(text), applicant_pack(), applicant_explanations() and
--   fill_applicant_explanation() exactly as 20261216 wrote them, with the same rights.
-- * sv_products without the new rows and plan columns; access_codes without purchase_config and
--   order_id; applicant_questions without verified_at; and without the new tables (applicant_papers
--   among them), functions, triggers and policies.
-- * The deploy history forgets the two files, so the Supabase deploy workflow runs them again later.
-- What it leaves:
-- * Old passes, codes, payments and products: never touched by Step 1 or by this file.
-- * access_codes.batch_label and issued_to_user_id (nullable): the live project had both before
--   Step 1; on a fresh install Step 1 added them and they stay, empty.
-- * direct_messages.read_at, its unread index and its live updates: there since 10 Dec.

begin;
set local lock_timeout = '15s';

do $$
declare
  v_orders bigint := 0;
  v_packs bigint := 0;
  v_codes bigint := 0;
  v_payments bigint := 0;
  v_verifications bigint := 0;
  v_ads bigint := 0;
  v_papers bigint := 0;
  v_checked bigint := 0;
begin
  if to_regclass('public.applicant_orders') is not null then
    select count(*) into v_orders from public.applicant_orders where status <> 'draft';
  end if;
  if to_regclass('public.applicant_pack_entitlements') is not null then
    select count(*) into v_packs from public.applicant_pack_entitlements;
  end if;
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'access_codes' and column_name = 'purchase_config') then
    execute 'select count(*) from public.access_codes where purchase_config is not null or order_id is not null' into v_codes;
  end if;
  if to_regclass('public.applicant_papers') is not null then
    select count(*) into v_papers from public.applicant_papers;
  end if;
  if exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'applicant_questions' and column_name = 'verified_at') then
    execute 'select count(*) from public.applicant_questions where verified_at is not null' into v_checked;
  end if;
  select count(*) into v_payments from public.payment_transactions p
   where coalesce(to_jsonb(p) ->> 'product_key', p.entitlement_key) in ('applicant_complete', 'exam_package_jamb', 'exam_package_waec', 'exam_package_neco', 'exam_package_post_utme', 'exam_package_ijmb', 'exam_package_jupeb', 'exam_package_direct_entry', 'verified_user', 'verified_institution');
  if to_regclass('public.account_verifications') is not null then
    select count(*) into v_verifications from public.account_verifications;
  end if;
  if to_regclass('public.sponsored_ads') is not null then
    select count(*) into v_ads from public.sponsored_ads;
  end if;
  if v_orders + v_packs + v_codes + v_payments + v_verifications + v_ads > 0 then
    raise exception 'Not undone, nothing changed: % orders went to payment, % packs, % codes with packs, % payments for the new products, % verification requests and % ads exist.',
      v_orders, v_packs, v_codes, v_payments, v_verifications, v_ads
      using hint = 'Those are purchases and requests: refund or move them first, then run this again.';
  end if;
  if v_papers + v_checked > 0 then
    raise exception 'Not undone, nothing changed: % verified past papers and % checked questions would be lost.', v_papers, v_checked
      using hint = 'Export applicant_papers and the checked questions (verified_at) first, delete them, then run this again.';
  end if;
end $$;

-- 1. Verified accounts and ads (the second file). The read receipts stay.
drop table if exists public.sponsored_ads;
drop function if exists public.sponsored_ads_link_rules();
drop function if exists public.review_sponsored_ad(uuid, boolean, text);
drop table if exists public.account_verifications;
drop function if exists public.account_verifications_dates();
drop function if exists public.verification_tier(uuid);

-- 2. The payment, code and bank-read functions as 20261216 wrote them. redeem_access_code took
-- a second argument in Step 1, so the old one is made again and given its rights again.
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

drop function if exists public.redeem_access_code(text, jsonb);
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
revoke execute on function public.redeem_access_code(text) from public, anon;
grant execute on function public.redeem_access_code(text) to authenticated;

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


-- 3. Codes that carry a pack, and reserving them.
drop function if exists public.my_reserved_codes();
drop function if exists public.reserve_access_code(uuid, uuid);
drop trigger if exists access_codes_keep_snapshot on public.access_codes;
drop function if exists public.access_codes_keep_snapshot();
alter table public.access_codes drop constraint if exists access_codes_order_fkey;
drop index if exists public.access_codes_order;
alter table public.access_codes drop column if exists order_id;
alter table public.access_codes drop column if exists purchase_config;

-- 4. Orders, packs, and the functions around them.
drop function if exists public.sv_has_feature(uuid, text, text, text, integer);
drop function if exists public.sv_owned_years(uuid, text, text, text);
drop function if exists public.sv_refund_order(text, bigint, text);
drop function if exists public.sv_order_fulfilment_result(uuid, text, text, interval);
drop function if exists public.sv_fulfill_order(uuid, bigint);
drop function if exists public.sv_open_order(uuid, text, text, integer, jsonb, text, text);
drop function if exists public.sv_add_pack_scope(uuid, jsonb);
drop function if exists public.sv_purchase_snapshot(text, jsonb);
drop function if exists public.sv_scope_snapshot(jsonb, jsonb);
drop function if exists public.sv_package_terms(text);
drop function if exists public.sv_quote(text, integer);
drop function if exists public.sv_pack_question(text, boolean, timestamptz);
drop function if exists public.sv_paper_fill_done(text, text, integer, uuid, integer, text);
drop function if exists public.sv_paper_fill_claim(text, text, integer, integer);
drop table if exists public.applicant_pack_scope;
drop table if exists public.applicant_pack_entitlements;
drop function if exists public.applicant_pack_entitlements_guard();
drop table if exists public.applicant_orders;
drop function if exists public.applicant_orders_guard();

-- 5. Prices and plans.
drop table if exists public.sv_legacy_pass_features;
drop table if exists public.applicant_papers;
drop table if exists public.applicant_package_exams;
drop function if exists public.applicant_package_exams_guard();
alter table public.applicant_questions drop column if exists verified_at;
drop table if exists public.sv_bulk_tiers;
delete from public.sv_products where product_key in ('applicant_complete', 'exam_package_jamb', 'exam_package_waec', 'exam_package_neco', 'exam_package_post_utme', 'exam_package_ijmb', 'exam_package_jupeb', 'exam_package_direct_entry', 'verified_user', 'verified_institution');
alter table public.sv_products drop constraint if exists sv_products_new_plans_off_sale;
alter table public.sv_products drop constraint if exists sv_products_package_plan_check;
alter table public.sv_products drop constraint if exists sv_products_plan_check;
alter table public.sv_products
  drop column if exists exam_types,
  drop column if exists max_years_per_subject,
  drop column if exists features,
  drop column if exists max_order_quantity;

-- 6. The deploy history, so a later deploy runs both files again.
do $$
begin
  if to_regclass('supabase_migrations.schema_migrations') is not null then
    delete from supabase_migrations.schema_migrations where version in ('20261226120000', '20261226130000');
  end if;
end $$;

notify pgrst, 'reload schema';
commit;
