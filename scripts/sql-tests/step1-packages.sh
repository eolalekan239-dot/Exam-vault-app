#!/usr/bin/env bash
# Tests Step 1 of the packages upgrade (20261226120000_applicant_orders_and_packs.sql and
# 20261226130000_read_receipts_and_sponsored_ads.sql) on a local Postgres 16 with PostGIS and
# pgRouting installed. It builds two databases from scratch and prints PASS or FAIL for each
# check, then the totals; it exits 1 if any check failed.
#   sv_step1_fresh  every migration in order on an empty project.
#   sv_step1_live   the payment tables shaped like the live project's (live-payment-tables.sql),
#                   with old passes, codes and payments in them, then every migration. Checks that
#                   the old rows are exactly as they were and still work.
# The two new files run twice before the checks, and once more after them, in both databases.
# Covered: prices and bulk tiers; who can call what; what a purchase covers (verified years only);
# orders, idempotency and races; paying for a pack; codes that carry only the package; redeeming a
# code with the student's own choice; reserving a code for one student; filling the bank from
# ALOC one request at a time; reading the bank on a pack (exact exam, subject and year); refunds;
# account deletion; read receipts; verified accounts (365 days from approval) and ads.
# Connection: the usual PGHOST, PGPORT and PGUSER (a superuser). For example:
#   PGHOST=/var/run/postgresql PGPORT=5432 PGUSER=postgres bash scripts/sql-tests/step1-packages.sh
# Local test databases only: it drops and recreates the two databases named above.
set -u
HERE=$(cd "$(dirname "$0")" && pwd)
MIG=$(cd "$HERE/../../supabase/migrations" && pwd)
export PGUSER=${PGUSER:-postgres}
NEW1=20261226120000_applicant_orders_and_packs.sql
NEW2=20261226130000_read_receipts_and_sponsored_ads.sql

passes=0; fails=0
ok() { passes=$((passes + 1)); echo "PASS $1"; }
bad() { fails=$((fails + 1)); echo "FAIL $1"; }
eq() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1 → got [$2], wanted [$3]"; fi; }
has() { if printf '%s' "$2" | grep -q -- "$3"; then ok "$1"; else bad "$1 → got [$2], wanted it to include [$3]"; fi; }
section() { echo; echo "--- $DB: $1"; }

pg() { psql -X -q -At -v ON_ERROR_STOP=1 -d "$DB" "$@"; }
# As the database owner, the service role (the payment Edge Functions), a signed-in student, or a
# visitor who isn't signed in. Each prints the result, or the error.
q() { pg -c "$1" 2>&1; }
svc() { pg -c "begin; set local role service_role; $1; commit;" 2>&1; }
as() { pg -c "begin; set local role authenticated; set local request.jwt.claims = '{\"sub\":\"$1\",\"role\":\"authenticated\"}'; $2; commit;" 2>&1; }
anon() { pg -c "begin; set local role anon; $1; commit;" 2>&1; }
# Keeps a function's jsonb answer under a name, to read its fields with r.
svc_r() { svc "insert into sv_test.r (k, v) values ('$1', $2)"; }
as_r() { as "$1" "insert into sv_test.r (k, v) values ('$2', $3)"; }
r() { q "select v ->> '$2' from sv_test.r where k = '$1'"; }

T=22222222-2222-4222-8222-222222222222   # Tolu: buys a Complete pack, redeems one of Kemi's codes
K=33333333-3333-4333-8333-333333333333   # Kemi: buys codes to hand out; a verified institution
M=44444444-4444-4444-8444-444444444444   # Musa: buys exam packages
R=55555555-5555-4555-8555-555555555555   # Ralph: taps twice, races for a code
A=66666666-6666-4666-8666-666666666666   # Ada: an admin; redeems an old code
P=77777777-7777-4777-8777-777777777777   # Precious: buys the old Exam & CBT Pack
B=88888888-8888-4888-8888-888888888888   # Bola: buys the old Mistake Vault & DE pack
N=99999999-9999-4999-8999-999999999999   # Nkem: Kemi reserves a code for her
GW='{"status":"success"}'

COMPLETE='{"exams":[
  {"exam":"WAEC","track":"science","subjects":[{"subject":"physics","years":[2020,2019]},{"subject":"chemistry","years":[2021]}]},
  {"exam":"JAMB","course":"medicine-and-surgery","subjects":[
    {"subject":"english","years":[2022,2021,2020]},{"subject":"biology","years":[2021]},
    {"subject":"chemistry","years":[2021]},{"subject":"physics","years":[2019]}]}]}'
JAMB='{"exams":[{"exam":"JAMB","course":"law","subjects":[{"subject":"english","years":[2018,2019,2020,2021]},
  {"subject":"literature","years":[2021]},{"subject":"government","years":[2021]},{"subject":"crs","years":[2021]}]}]}'
WAEC='{"exams":[{"exam":"WAEC","track":"arts","subjects":[{"subject":"literature","years":[2019,2020]}]}]}'
NECO='{"exams":[{"exam":"NECO","track":"commercial","subjects":[{"subject":"economics","years":[2020,2021]}]}]}'
# What Tolu chooses for the Complete code he redeems: his own choice, not the buyer's.
TOLU_CODE='{"exams":[
  {"exam":"JAMB","course":"medicine-and-surgery","subjects":[{"subject":"english","years":[2021]},{"subject":"biology","years":[2021]},
    {"subject":"chemistry","years":[2021]},{"subject":"physics","years":[2019]}]},
  {"exam":"NECO","track":"commercial","subjects":[{"subject":"economics","years":[2020,2021]}]}]}'
WAEC4='{"exams":[{"exam":"WAEC","track":"science","subjects":[{"subject":"physics","years":[2018,2019,2020,2021]}]}]}'
UNVERIFIED='{"exams":[{"exam":"JAMB","course":"law","subjects":[{"subject":"english","years":[2015]},{"subject":"literature","years":[2021]},
  {"subject":"government","years":[2021]},{"subject":"crs","years":[2021]}]}]}'
PUTME4='{"exams":[{"exam":"POST_UTME","subjects":[{"subject":"english","years":[2018,2019,2020,2021]}]}]}'
PUTME5='{"exams":[{"exam":"POST_UTME","subjects":[{"subject":"english","years":[2017,2018,2019,2020,2021]}]}]}'

apply() { # file, run number
  local out
  if out=$(pg --single-transaction -f "$MIG/$1" 2>&1); then ok "$1 applies (run $2)"; else bad "$1 failed on run $2: $(printf '%s' "$out" | grep -m2 ERROR)"; fi
}

build() { # db, fresh|live
  DB=$1
  psql -X -q -d postgres -c "drop database if exists $DB with (force)" -c "create database $DB template template0 encoding 'UTF8'" 2>&1 | grep -v NOTICE
  pg -f "$HERE/supabase-stubs.sql" 2>&1 | grep -E "ERROR" && { bad "$DB: stand-ins failed"; return 1; }
  local f v
  for f in "$MIG"/*.sql; do
    v=$(basename "$f" | cut -c1-14)
    [[ "$v" > "20261225999999" ]] && break
    if [ "$2" = live ] && [ "$v" = "20261216120000" ]; then
      pg -f "$HERE/live-payment-tables.sql" > /dev/null || { bad "$DB: live tables failed"; return 1; }
      old_rows
    fi
    if ! out=$(pg --single-transaction -f "$f" 2>&1); then bad "$DB: $(basename "$f") failed: $(printf '%s' "$out" | grep -m2 ERROR)"; return 1; fi
  done
  q "insert into auth.users (id, email) values ('$T', 'tolu@example.com'), ('$K', 'kemi@example.com'), ('$M', 'musa@example.com'),
     ('$R', 'ralph@example.com'), ('$A', 'ada@example.com'), ('$P', 'precious@example.com'), ('$B', 'bola@example.com'),
     ('$N', 'nkem@example.com')" > /dev/null
  echo "built $DB ($2) up to 20261225"
}

# Old passes, codes and payments, as a live project may hold them before 20261216.
L1=a1a1a1a1-0000-4000-8000-0000000000a1; L2=a2a2a2a2-0000-4000-8000-0000000000a2
L3=a3a3a3a3-0000-4000-8000-0000000000a3; L4=a4a4a4a4-0000-4000-8000-0000000000a4
L5=a5a5a5a5-0000-4000-8000-0000000000a5; L6=a6a6a6a6-0000-4000-8000-0000000000a6
old_rows() {
  pg > /dev/null <<SQL
insert into auth.users (id, email) values ('$L1', 'old-complete@example.com'), ('$L2', 'old-exam-cbt@example.com'),
  ('$L3', 'old-mistake@example.com'), ('$L4', 'old-expired@example.com'), ('$L5', 'old-bulk@example.com'), ('$L6', 'new-student@example.com');
insert into public.payment_transactions (user_id, reference, amount_kobo, status, product_type, entitlement_key, email) values
  ('$L1', 'OLD-REF-ALL', 250000, 'success', 'applicant_pack', 'applicant_all_access', 'old-complete@example.com'),
  ('$L3', 'OLD-REF-MDB', 130000, 'success', 'applicant_pack', 'mistake_de_bundle', 'old-mistake@example.com'),
  ('$L4', 'OLD-REF-EXP', 250000, 'success', 'applicant_pack', 'applicant_all_access', 'old-expired@example.com'),
  ('$L5', 'OLD-REF-BULK', 1100000, 'success', 'applicant_bulk_codes', 'applicant_all_access', 'old-bulk@example.com'),
  ('$L2', 'OLD-REF-FAILED', 200000, 'failed', 'applicant_pack', 'aloc_full_access', 'old-exam-cbt@example.com');
insert into public.access_codes (code, status, entitlement_key, product_type, batch_label, issued_to_user_id, created_by_user_id, redeemed_by_user_id, redeemed_at, transaction_reference) values
  ('SV-OLDA-0001', 'unused', 'applicant_all_access', 'applicant_pack', 'Old bulk', null, '$L5', null, null, 'OLD-REF-BULK'),
  ('SV-OLDA-0002', 'unused', 'applicant_all_access', 'applicant_pack', 'Old bulk', '$L5', '$L5', null, null, 'OLD-REF-BULK'),
  ('SV-OLDB-0001', 'redeemed', 'aloc_full_access', 'applicant_pack', null, null, null, '$L2', now() - interval '10 days', null),
  ('SV-OLDC-0001', 'revoked', 'mistake_de_bundle', 'applicant_pack', null, null, null, null, null, null);
insert into public.user_entitlements (user_id, entitlement_key, expires_at, active, source_code_id) values
  ('$L1', 'applicant_all_access', now() + interval '200 days', true, null),
  ('$L2', 'aloc_full_access', now() + interval '100 days', true, (select id from public.access_codes where code = 'SV-OLDB-0001')),
  ('$L3', 'mistake_de_bundle', now() + interval '300 days', true, null),
  ('$L4', 'applicant_all_access', now() - interval '10 days', true, null);
SQL
}

# A fingerprint of the old rows, over the columns they had before Step 1.
fingerprint() {
  q "select md5(coalesce((select string_agg(row(id, user_id, entitlement_key, expires_at, active)::text, '|' order by id) from public.user_entitlements), '')
            || coalesce((select string_agg(row(id, code, status, entitlement_key, product_type, batch_label, issued_to_user_id, created_by_user_id, redeemed_by_user_id, redeemed_at, transaction_reference, expires_at)::text, '|' order by id) from public.access_codes), '')
            || coalesce((select string_agg(row(id, user_id, reference, amount_kobo, status, product_type, entitlement_key, email)::text, '|' order by id) from public.payment_transactions), '')
            || coalesce((select string_agg(row(product_key, title, product_type, entitlement_key, price_kobo, quantity, validity_days, active, sort)::text, '|' order by product_key) from public.sv_products
                          where product_type not in ('applicant_package', 'verification')), ''))"
}

helpers() {
  pg > /dev/null <<'SQL'
create schema if not exists sv_test;
create table if not exists sv_test.r (k text primary key, v jsonb);
grant usage on schema sv_test to service_role, authenticated, anon;
grant all on sv_test.r to service_role, authenticated, anon;
-- The hint a purchase choice is refused with, or ok.
create or replace function sv_test.snapshot_hint(p_product text, p_config jsonb) returns text language plpgsql as $$
declare h text;
begin
  perform public.sv_purchase_snapshot(p_product, p_config);
  return 'ok';
exception when sqlstate 'P0001' then
  get stacked diagnostics h = pg_exception_hint;
  return h;
end $$;
-- The same for a package's terms, as an order keeps them.
create or replace function sv_test.snapshot_hint_terms(p_terms jsonb, p_config jsonb) returns text language plpgsql as $$
declare h text;
begin
  perform public.sv_scope_snapshot(p_terms, p_config);
  return 'ok';
exception when sqlstate 'P0001' then
  get stacked diagnostics h = pg_exception_hint;
  return h;
end $$;
-- The papers the tests choose from, as an admin would verify them (Post-UTME's come later).
insert into public.applicant_papers (exam_type, subject, year, verified_by, provider_questions)
select e, s, y, 'admin', 40 from (values
  ('JAMB', 'english', 2018), ('JAMB', 'english', 2019), ('JAMB', 'english', 2020), ('JAMB', 'english', 2021), ('JAMB', 'english', 2022),
  ('JAMB', 'biology', 2021), ('JAMB', 'chemistry', 2021), ('JAMB', 'physics', 2019), ('JAMB', 'literature', 2021),
  ('JAMB', 'government', 2021), ('JAMB', 'crs', 2021), ('JAMB', 'history', 2021),
  ('WAEC', 'physics', 2019), ('WAEC', 'physics', 2020), ('WAEC', 'physics', 2021), ('WAEC', 'chemistry', 2021),
  ('WAEC', 'literature', 2019), ('WAEC', 'literature', 2020), ('NECO', 'economics', 2020), ('NECO', 'economics', 2021)
) v (e, s, y)
on conflict do nothing;
SQL
}

checks() {
  section "prices and plans"
  eq "10 new plans, all off sale" "$(q "select count(*) || ' ' || count(*) filter (where active) from public.sv_products where product_type in ('applicant_package', 'verification')")" "10 0"
  eq "Complete: ₦2,500, up to 3 years, 7 exams, 6 features" "$(q "select price_kobo || ' ' || max_years_per_subject || ' ' || cardinality(exam_types) || ' ' || cardinality(features) from public.sv_products where product_key = 'applicant_complete'")" "250000 3 7 6"
  eq "7 exam packages: ₦1,150, up to 4 years, one exam each" "$(q "select count(*) from public.sv_products where product_key like 'exam\_package\_%' and price_kobo = 115000 and max_years_per_subject = 4 and cardinality(exam_types) = 1 and features = array['questions', 'explanations']")" "7"
  eq "Verified User ₦30,000, Verified Institution ₦50,000" "$(q "select string_agg(product_key || '=' || price_kobo, ' ' order by sort) from public.sv_products where product_type = 'verification'")" "verified_user=3000000 verified_institution=5000000"
  eq "the old products are still on sale at their prices" "$(q "select string_agg(product_key || '=' || price_kobo || ':' || active, ' ' order by product_key) from public.sv_products where product_type not in ('applicant_package', 'verification')")" "aloc_full_access=200000:true applicant_all_access=250000:true applicant_bulk_10=2000000:true applicant_bulk_25=4500000:true applicant_bulk_5=1100000:true applicant_bulk_50=8000000:true mistake_de_bundle=130000:true"
  has "a new plan can't go on sale before Step 3" "$(q "update public.sv_products set active = true where product_key = 'applicant_complete'")" "sv_products_new_plans_off_sale"
  eq "visitors see only what's on sale" "$(anon "select count(*) from public.sv_products")" "7"
  eq "anyone reads the bulk discounts" "$(anon "select string_agg(min_quantity || ':' || discount_kobo, ' ' order by min_quantity) from public.sv_bulk_tiers")" "1:0 10:10000 20:20000 50:25000"
  eq "Post-UTME, IJMB, JUPEB and Direct Entry: not available yet" "$(anon "select string_agg(exam || ':' || available, ' ' order by sort) from public.applicant_package_exams")" "JAMB:true WAEC:true NECO:true POST_UTME:false IJMB:false JUPEB:false DIRECT_ENTRY:false"
  has "Post-UTME says why" "$(anon "select unavailable_reason from public.applicant_package_exams where exam = 'POST_UTME'")" "haven't been verified"
  has "Post-UTME can't be made available before one of its papers is verified" "$(q "update public.applicant_package_exams set available = true where exam = 'POST_UTME'")" "Verify at least one Post-UTME past paper"
  eq "what each old pass unlocks" "$(anon "select string_agg(entitlement_key || ':' || cardinality(features), ' ' order by entitlement_key) from public.sv_legacy_pass_features")" "aloc_full_access:5 applicant_all_access:7 mistake_de_bundle:2"

  section "bulk prices"
  local spec
  for spec in "applicant_complete 1 250000" "applicant_complete 9 250000" "applicant_complete 10 240000" "applicant_complete 19 240000" \
              "applicant_complete 20 230000" "applicant_complete 49 230000" "applicant_complete 50 225000" "applicant_complete 200 225000" \
              "exam_package_waec 1 115000" "exam_package_waec 9 115000" "exam_package_waec 10 105000" "exam_package_waec 20 95000" \
              "exam_package_waec 50 90000" "exam_package_waec 120 90000"; do
    set -- $spec
    eq "$2 × $1: $3 kobo each" "$(svc "select public.sv_quote('$1', $2) ->> 'unit_price_kobo'")" "$3"
  done
  eq "200 Complete codes: ₦450,000" "$(svc "select public.sv_quote('applicant_complete', 200) ->> 'total_kobo'")" "45000000"
  eq "201 codes refused" "$(svc "select public.sv_quote('applicant_complete', 201) ->> 'reason'")" "bad_quantity"
  eq "0 codes refused" "$(svc "select public.sv_quote('applicant_complete', 0) ->> 'reason'")" "bad_quantity"
  eq "old products keep their fixed prices" "$(svc "select public.sv_quote('applicant_bulk_10', 1) ->> 'reason'")" "unknown_product"
  eq "a verification is one at a time, no discount" "$(svc "select (public.sv_quote('verified_user', 2) ->> 'reason') || ' ' || (public.sv_quote('verified_institution', 1) ->> 'unit_price_kobo')")" "bad_quantity 5000000"

  section "who can call what"
  local f
  for f in "sv_quote('applicant_complete', 1)" "sv_purchase_snapshot('applicant_complete', '{}')" \
           "sv_package_terms('applicant_complete')" "sv_scope_snapshot('{}', '{}')" \
           "sv_paper_fill_claim('JAMB', 'english', 2021)" "sv_paper_fill_done('JAMB', 'english', 2021, gen_random_uuid(), 1)" \
           "sv_open_order('$T', 'applicant_complete', 'pack', 1, '{}', 'abcdefgh', 'app')" "sv_fulfill_order(gen_random_uuid(), 1)" \
           "sv_order_fulfilment_result(gen_random_uuid(), 'ready')" "sv_refund_order('x', 1, 'r')" "sv_add_pack_scope(gen_random_uuid(), '{}')" \
           "sv_has_feature('$T', 'cbt')" "sv_owned_years('$T', 'JAMB', 'english')" "sv_fulfill_payment('x', 1, 'NGN', '{}')"; do
    has "students can't call ${f%%(*}" "$(as $T "select public.$f")" "permission denied"
  done
  has "visitors can't redeem codes" "$(anon "select public.redeem_access_code('SV-AAAA-BBBB')")" "permission denied"
  has "visitors can't reserve codes" "$(anon "select public.reserve_access_code(gen_random_uuid(), null)")" "permission denied"
  has "visitors have no reserved codes to read" "$(anon "select count(*) from public.my_reserved_codes()")" "permission denied"
  eq "anyone reads which papers are verified" "$(anon "select count(*) from public.applicant_papers")" "20"
  has "but not who is filling one" "$(anon "select fill_lease_id from public.applicant_papers")" "permission denied"
  has "students can't verify papers" "$(as $T "insert into public.applicant_papers (exam_type, subject, year, verified_by) values ('JAMB', 'english', 2015, 'admin')")" "permission denied"
  has "nor withdraw them" "$(as $T "update public.applicant_papers set withdrawn_at = now()")" "permission denied"
  has "visitors can't read orders" "$(anon "select count(*) from public.applicant_orders")" "permission denied"
  has "students can't write orders" "$(as $T "insert into public.applicant_orders (kind) values ('pack')")" "permission denied"
  has "students can't write packs" "$(as $T "insert into public.applicant_pack_entitlements (user_id) values ('$T')")" "permission denied"
  has "students can't write what a pack covers" "$(as $T "delete from public.applicant_pack_scope")" "permission denied"
  has "students can't change codes" "$(as $T "update public.access_codes set status = 'unused'")" "permission denied"

  section "what a purchase covers"
  hint() { q "select sv_test.snapshot_hint('$1', '$2'::jsonb)"; }
  eq "Complete: JAMB and WAEC, up to 3 years a subject" "$(hint applicant_complete "$COMPLETE")" "ok"
  eq "Complete: 4 years refused" "$(hint applicant_complete "$WAEC4")" "too_many_years"
  eq "only verified papers: JAMB English 2015 isn't one" "$(hint exam_package_jamb "$UNVERIFIED")" "year_not_verified"
  has "and the refusal names it" "$(q "select public.sv_purchase_snapshot('exam_package_jamb', '$UNVERIFIED'::jsonb)")" "english 2015 isn't a verified past paper"
  q "update public.applicant_papers set withdrawn_at = now() where exam_type = 'WAEC' and subject = 'literature' and year = 2019" > /dev/null
  eq "a withdrawn paper can't be chosen" "$(hint exam_package_waec "$WAEC")" "year_not_verified"
  q "update public.applicant_papers set withdrawn_at = null where exam_type = 'WAEC' and subject = 'literature' and year = 2019" > /dev/null
  eq "Post-UTME isn't available yet" "$(hint exam_package_post_utme "$PUTME4")" "exam_not_available"
  eq "nor in the Complete package" "$(hint applicant_complete '{"exams":[{"exam":"POST_UTME","subjects":[{"subject":"english","years":[2021]}]}]}')" "exam_not_available"
  # Once Post-UTME papers are verified, it can be switched on (in this test database only).
  q "insert into public.applicant_papers (exam_type, subject, year, verified_by, provider_questions)
     select 'POST_UTME', 'english', y, 'aloc', 25 from generate_series(2017, 2021) y" > /dev/null
  eq "with a verified paper, Post-UTME can be made available" "$(q "update public.applicant_package_exams set available = true where exam = 'POST_UTME' returning available")" "t"
  eq "Post-UTME package: 4 years accepted" "$(hint exam_package_post_utme "$PUTME4")" "ok"
  eq "Post-UTME package: 5 years refused" "$(hint exam_package_post_utme "$PUTME5")" "too_many_years"
  q "update public.applicant_package_exams set available = false where exam = 'POST_UTME'" > /dev/null
  eq "an exam package covers one exam" "$(hint exam_package_jamb '{"exams":[{"exam":"JAMB","course":"law","subjects":[]},{"exam":"WAEC","subjects":[]}]}')" "one_exam_only"
  eq "the JAMB package doesn't cover WAEC" "$(hint exam_package_jamb "$WAEC")" "exam_not_in_package"
  eq "IJMB isn't available yet" "$(hint applicant_complete '{"exams":[{"exam":"IJMB","subjects":[{"subject":"physics","years":[2020]}]}]}')" "exam_not_available"
  eq "nor is the IJMB package" "$(hint exam_package_ijmb '{"exams":[{"exam":"IJMB","subjects":[{"subject":"physics","years":[2020]}]}]}')" "exam_not_available"
  eq "nor Direct Entry" "$(hint exam_package_direct_entry '{"exams":[{"exam":"DIRECT_ENTRY","subjects":[{"subject":"physics","years":[2020]}]}]}')" "exam_not_available"
  eq "JAMB without Use of English" "$(hint exam_package_jamb '{"exams":[{"exam":"JAMB","course":"law","subjects":[{"subject":"literature","years":[2021]},{"subject":"government","years":[2021]},{"subject":"crs","years":[2021]},{"subject":"history","years":[2021]}]}]}')" "missing_required_subject"
  eq "JAMB with 3 subjects" "$(hint exam_package_jamb '{"exams":[{"exam":"JAMB","course":"law","subjects":[{"subject":"english","years":[2021]},{"subject":"government","years":[2021]},{"subject":"crs","years":[2021]}]}]}')" "subject_count"
  eq "JAMB without a course" "$(hint exam_package_jamb '{"exams":[{"exam":"JAMB","subjects":[{"subject":"english","years":[2021]},{"subject":"literature","years":[2021]},{"subject":"government","years":[2021]},{"subject":"crs","years":[2021]}]}]}')" "course_required"
  eq "WAEC without a track" "$(hint exam_package_waec '{"exams":[{"exam":"WAEC","subjects":[{"subject":"physics","years":[2021]}]}]}')" "track_required"
  eq "WAEC with an unknown track" "$(hint exam_package_waec '{"exams":[{"exam":"WAEC","track":"medicine","subjects":[{"subject":"physics","years":[2021]}]}]}')" "track_required"
  eq "the same year twice" "$(hint exam_package_waec '{"exams":[{"exam":"WAEC","track":"science","subjects":[{"subject":"physics","years":[2021,2021]}]}]}')" "duplicate_year"
  eq "a year before 1978" "$(hint exam_package_waec '{"exams":[{"exam":"WAEC","track":"science","subjects":[{"subject":"physics","years":[1977]}]}]}')" "bad_year"
  eq "a year after this one" "$(hint exam_package_waec "{\"exams\":[{\"exam\":\"WAEC\",\"track\":\"science\",\"subjects\":[{\"subject\":\"physics\",\"years\":[$(( $(date -u +%Y) + 1 ))]}]}]}")" "bad_year"
  eq "a year written as text" "$(hint exam_package_waec '{"exams":[{"exam":"WAEC","track":"science","subjects":[{"subject":"physics","years":["2021"]}]}]}')" "bad_year"
  eq "half a year" "$(hint exam_package_waec '{"exams":[{"exam":"WAEC","track":"science","subjects":[{"subject":"physics","years":[2020.5]}]}]}')" "bad_year"
  eq "the same subject twice" "$(hint exam_package_waec '{"exams":[{"exam":"WAEC","track":"science","subjects":[{"subject":"physics","years":[2021]},{"subject":"Physics","years":[2020]}]}]}')" "duplicate_subject"
  eq "a subject name School Vault doesn't use" "$(hint exam_package_waec '{"exams":[{"exam":"WAEC","track":"science","subjects":[{"subject":"English Lang","years":[2021]}]}]}')" "bad_subject"
  eq "the same exam twice" "$(hint applicant_complete '{"exams":[{"exam":"WAEC","track":"science","subjects":[{"subject":"physics","years":[2021]}]},{"exam":"waec","track":"science","subjects":[{"subject":"physics","years":[2021]}]}]}')" "duplicate_exam"
  eq "no exams" "$(hint applicant_complete '{"exams":[]}')" "no_exams"
  eq "exams not in a list" "$(hint applicant_complete '{"exams":{"exam":"WAEC"}}')" "no_exams"
  eq "not an object at all" "$(hint applicant_complete '[1, 2]')" "no_exams"
  eq "subjects not in a list" "$(hint exam_package_waec '{"exams":[{"exam":"WAEC","track":"science","subjects":{"subject":"physics"}}]}')" "subject_count"
  eq "years not in a list" "$(hint exam_package_waec '{"exams":[{"exam":"WAEC","track":"science","subjects":[{"subject":"physics","years":2021}]}]}')" "no_years"
  eq "no years" "$(hint exam_package_waec '{"exams":[{"exam":"WAEC","track":"science","subjects":[{"subject":"physics","years":[]}]}]}')" "no_years"
  eq "an old product isn't a package" "$(hint applicant_all_access "$WAEC")" "unknown_package"
  eq "choices are kept sorted: exams, subjects, years" "$(q "select string_agg((e ->> 'exam') || ':' || (select string_agg((s ->> 'subject') || '=' || (s -> 'years')::text, ',') from jsonb_array_elements(e -> 'subjects') s), ' ') from jsonb_array_elements(public.sv_purchase_snapshot('applicant_complete', '$COMPLETE') -> 'exams') e")" "JAMB:biology=[2021],chemistry=[2021],english=[2020, 2021, 2022],physics=[2019] WAEC:chemistry=[2021],physics=[2019, 2020]"
  eq "with the package's terms as they were" "$(q "select (s #>> '{product,key}') || ' ' || (s #>> '{product,max_years_per_subject}') || ' ' || (s #>> '{product,validity_days}') || ' ' || jsonb_array_length(s #> '{product,features}') || ' ' || (s #>> '{exams,0,course}') || ' ' || (s #>> '{exams,1,track}') from (select public.sv_purchase_snapshot('applicant_complete', '$COMPLETE') s) x")" "applicant_complete 3 365 6 medicine-and-surgery science"
  eq "the terms are checked, not just the choice" "$(q "select sv_test.snapshot_hint_terms('{\"key\":\"x\"}'::jsonb, '$COMPLETE'::jsonb)")" "unknown_package"

  section "orders"
  eq "nothing can be ordered before Step 3" "$(svc "select public.sv_open_order('$T', 'applicant_complete', 'pack', 1, '$COMPLETE'::jsonb, 'tolu-pay-0001', 'app') ->> 'reason'")" "not_on_sale"
  # What Step 3 will do: put the packages on sale (in this test database only).
  q "alter table public.sv_products drop constraint sv_products_new_plans_off_sale; update public.sv_products set active = true where product_type = 'applicant_package'" > /dev/null
  svc_r t1 "public.sv_open_order('$T', 'applicant_complete', 'pack', 1, '$COMPLETE'::jsonb, 'tolu-pay-0001', 'app')"
  eq "Tolu's order opens at ₦2,500" "$(r t1 ok)/$(r t1 status)/$(r t1 total_kobo)/$(r t1 email)" "true/pending_payment/250000/tolu@example.com"
  REF_T=$(r t1 reference); OT=$(r t1 order_id)
  eq "its reference fits the payment functions' pattern" "$(q "select '$REF_T' ~ '^sv_[a-z0-9_]{6,60}$'")" "t"
  eq "with a pending payment row at the same price" "$(q "select status || ' ' || amount_kobo || ' ' || product_key || ' ' || entitlement_key || ' ' || quantity || ' ' || product_type from public.payment_transactions where reference = '$REF_T'")" "pending 250000 applicant_complete applicant_complete 1 applicant_package"
  svc_r t1b "public.sv_open_order('$T', 'applicant_complete', 'pack', 1, '$COMPLETE'::jsonb, 'tolu-pay-0001', 'app')"
  eq "the same key again returns the same order" "$(r t1b order_id)/$(r t1b already)/$(r t1b reference)" "$OT/true/$REF_T"
  eq "and makes no second payment" "$(q "select (select count(*) from public.applicant_orders where user_id = '$T') || '/' || (select count(*) from public.payment_transactions where user_id = '$T')")" "1/1"
  eq "the same key for another choice is refused" "$(svc "select public.sv_open_order('$T', 'applicant_complete', 'pack', 1, '$PUTME4'::jsonb, 'tolu-pay-0001', 'app') ->> 'reason'")" "idempotency_conflict"
  eq "a pack is one at a time" "$(svc "select public.sv_open_order('$T', 'applicant_complete', 'pack', 2, '$COMPLETE'::jsonb, 'tolu-pay-0002', 'app') ->> 'reason'")" "bad_quantity"
  eq "a key must look like one" "$(svc "select public.sv_open_order('$T', 'applicant_complete', 'pack', 1, '$COMPLETE'::jsonb, 'short', 'app') ->> 'reason'")" "bad_idempotency_key"
  eq "an unknown student" "$(svc "select public.sv_open_order(gen_random_uuid(), 'applicant_complete', 'pack', 1, '$COMPLETE'::jsonb, 'nobody-0001', 'app') ->> 'reason'")" "no_user"
  eq "a refused choice says why" "$(svc "select public.sv_open_order('$T', 'applicant_complete', 'pack', 1, '$WAEC4'::jsonb, 'tolu-pay-0003', 'app') ->> 'reason'")" "too_many_years"
  eq "a pack needs verified papers" "$(svc "select public.sv_open_order('$T', 'exam_package_jamb', 'pack', 1, '$UNVERIFIED'::jsonb, 'tolu-pay-0005', 'app') ->> 'reason'")" "year_not_verified"
  eq "verification can't be ordered here yet" "$(svc "select public.sv_open_order('$T', 'verified_user', 'pack', 1, '{}'::jsonb, 'tolu-pay-0004', 'app') ->> 'reason'")" "unknown_product"
  eq "a refused order leaves nothing behind" "$(q "select count(*) from public.applicant_orders where user_id = '$T'")" "1"
  eq "codes carry only the package: a choice of exams is refused" "$(svc "select public.sv_open_order('$K', 'applicant_complete', 'codes', 25, '$COMPLETE'::jsonb, 'kemi-codes-0009', 'web') ->> 'reason'")" "scope_chosen_at_redemption"
  svc_r k25 "public.sv_open_order('$K', 'applicant_complete', 'codes', 25, null, 'kemi-codes-0001', 'web')"
  eq "25 Complete codes: ₦2,300 each, ₦57,500" "$(r k25 unit_price_kobo)/$(r k25 discount_kobo)/$(r k25 total_kobo)" "230000/20000/5750000"
  eq "the order keeps the package's terms and no exams" "$(q "select (purchase_config ? 'exams')::text || ' ' || (purchase_config #>> '{product,key}') || ' ' || (purchase_config #>> '{product,validity_days}') from public.applicant_orders where id = '$(r k25 order_id)'")" "false applicant_complete 365"
  svc_r k10 "public.sv_open_order('$K', 'exam_package_jamb', 'codes', 10, '{}'::jsonb, 'kemi-codes-0002', 'web')"
  eq "10 JAMB codes: ₦1,050 each" "$(r k10 unit_price_kobo)/$(r k10 total_kobo)" "105000/1050000"
  eq "asking again with no choice or an empty one is the same order" "$(svc "select public.sv_open_order('$K', 'exam_package_jamb', 'codes', 10, null, 'kemi-codes-0002', 'web') ->> 'already'")" "true"
  has "a paid-for choice can't change" "$(q "update public.applicant_orders set purchase_config = '{}' where id = '$OT'")" "can't change once it goes to payment"
  has "nor its price" "$(q "update public.applicant_orders set base_price_kobo = 100, unit_price_kobo = 100, total_kobo = 100 where id = '$OT'")" "can't change once it goes to payment"
  has "an order can't skip its payment" "$(q "update public.applicant_orders set status = 'active' where id = '$OT'")" "can't go from pending_payment to active"
  has "an order that went to payment is kept" "$(q "delete from public.applicant_orders where id = '$OT'")" "kept for receipts"
  has "an order stays with its student" "$(q "update public.applicant_orders set user_id = '$K' where id = '$OT'")" "stays with the student"
  has "a new order can't start as paid" "$(q "insert into public.applicant_orders (user_id, kind, product_key, base_price_kobo, unit_price_kobo, total_kobo, purchase_config, idempotency_key, request_hash, payment_reference, status) values ('$T', 'pack', 'applicant_complete', 250000, 250000, 250000, '{}', 'manual-0001', md5('x'), 'sv_manual_0001', 'active')")" "starts as draft or pending_payment"
  has "an order's price must add up" "$(q "insert into public.applicant_orders (user_id, kind, product_key, quantity, base_price_kobo, discount_kobo, unit_price_kobo, total_kobo, purchase_config, idempotency_key, request_hash) values ('$T', 'codes', 'applicant_complete', 10, 250000, 10000, 240000, 100, '{}', 'manual-0002', md5('x'))")" "applicant_orders_price_adds_up"
  eq "Tolu sees his own order" "$(as $T "select count(*) from public.applicant_orders")" "1"
  eq "Kemi sees her two" "$(as $K "select count(*) from public.applicant_orders")" "2"
  eq "Musa sees none" "$(as $M "select count(*) from public.applicant_orders")" "0"

  section "two taps at once"
  ( svc "insert into sv_test.r values ('race-a', public.sv_open_order('$R', 'exam_package_waec', 'pack', 1, '$WAEC'::jsonb, 'ralph-race-0001', 'app')); select pg_sleep(1.5)" > /dev/null ) &
  ( svc "select pg_sleep(0.5); insert into sv_test.r values ('race-b', public.sv_open_order('$R', 'exam_package_waec', 'pack', 1, '$WAEC'::jsonb, 'ralph-race-0001', 'app'))" > /dev/null ) &
  wait
  eq "one order" "$(q "select count(*) from public.applicant_orders where user_id = '$R' and idempotency_key = 'ralph-race-0001'")" "1"
  eq "the second tap waited and got the first one's order" "$(r race-b order_id)/$(r race-b already)" "$(r race-a order_id)/true"

  section "paying for a pack"
  svc_r f1 "public.sv_fulfill_payment('$REF_T', 250000, 'NGN', '$GW'::jsonb)"
  eq "Tolu's payment gives his pack" "$(r f1 ok)/$(r f1 kind)/$(r f1 status)" "true/pack/fulfilment_pending"
  eq "the payment is marked done" "$(q "select status || ' ' || (fulfilled_at is not null) from public.payment_transactions where reference = '$REF_T'")" "success true"
  eq "one pack covering 9 exam-subject-years" "$(q "select count(distinct e.id) || ' ' || count(s.*) from public.applicant_pack_entitlements e join public.applicant_pack_scope s on s.entitlement_id = e.id where e.user_id = '$T'")" "1 9"
  eq "it lasts 365 days from today" "$(q "select round(extract(epoch from expires_at - starts_at) / 86400) || ' ' || (starts_at > now() - interval '1 minute') from public.applicant_pack_entitlements where user_id = '$T'")" "365 true"
  eq "with the package's features" "$(q "select array_to_string(features, ',') from public.applicant_pack_entitlements where user_id = '$T'")" "questions,explanations,cbt,utme_mock,aggregate_calculator,mistake_vault"
  svc_r f2 "public.sv_fulfill_payment('$REF_T', 250000, 'NGN', '$GW'::jsonb)"
  svc_r f3 "public.sv_fulfill_payment('$REF_T', 250000, 'NGN', '$GW'::jsonb)"
  eq "two more reports of the same payment change nothing" "$(r f2 already)/$(r f3 already)/$(q "select count(*) from public.applicant_pack_entitlements where user_id = '$T'")" "true/true/1"
  eq "Tolu sees his pack and what it covers" "$(as $T "select (select count(*) from public.applicant_pack_entitlements) || '/' || (select count(*) from public.applicant_pack_scope)")" "1/9"
  eq "Kemi doesn't" "$(as $K "select (select count(*) from public.applicant_pack_entitlements) || '/' || (select count(*) from public.applicant_pack_scope)")" "0/0"
  svc_r m1 "public.sv_open_order('$M', 'exam_package_jamb', 'pack', 1, '$JAMB'::jsonb, 'musa-pay-0001', 'app')"
  REF_M=$(r m1 reference)
  ( svc "insert into sv_test.r values ('mf-a', public.sv_fulfill_payment('$REF_M', 115000, 'NGN', '$GW'::jsonb)); select pg_sleep(1.5)" > /dev/null ) &
  ( svc "select pg_sleep(0.5); insert into sv_test.r values ('mf-b', public.sv_fulfill_payment('$REF_M', 115000, 'NGN', '$GW'::jsonb))" > /dev/null ) &
  wait
  eq "the webhook and the app confirming at once give one pack" "$(r mf-a ok)/$(r mf-b already)/$(q "select count(*) from public.applicant_pack_entitlements where user_id = '$M'")" "true/true/1"
  svc_r m2 "public.sv_open_order('$M', 'exam_package_waec', 'pack', 1, '$WAEC'::jsonb, 'musa-pay-0002', 'app')"
  REF_M2=$(r m2 reference)
  svc_r m2a "public.sv_fulfill_payment('$REF_M2', 100000, 'NGN', '$GW'::jsonb)"
  eq "a short payment is refused" "$(r m2a reason)/$(q "select status from public.payment_transactions where reference = '$REF_M2'")" "amount_mismatch/amount_mismatch"
  eq "its order fails and nothing is given" "$(q "select o.status || ' ' || o.status_reason || ' ' || (select count(*) from public.applicant_pack_entitlements e where e.order_id = o.id) from public.applicant_orders o where o.payment_reference = '$REF_M2'")" "payment_failed amount_mismatch 0"
  eq "another currency is refused too" "$(svc "select public.sv_fulfill_payment('$REF_M2', 115000, 'USD', '$GW'::jsonb) ->> 'reason'")" "amount_mismatch"
  svc_r m2b "public.sv_fulfill_payment('$REF_M2', 115000, 'NGN', '$GW'::jsonb)"
  eq "the full amount reported later is honoured" "$(r m2b ok)/$(r m2b status)" "true/fulfilment_pending"
  q "insert into public.payment_transactions (user_id, reference, amount_kobo, currency, status, product_type, entitlement_key, product_key, quantity, email)
     values ('$M', 'sv_noorder_0001', 250000, 'NGN', 'pending', 'applicant_package', 'applicant_complete', 'applicant_complete', 1, 'musa@example.com')" > /dev/null
  svc_r no1 "public.sv_fulfill_payment('sv_noorder_0001', 250000, 'NGN', '$GW'::jsonb)"
  eq "a package paid without an order waits for a person" "$(r no1 reason)/$(q "select status from public.payment_transactions where reference = 'sv_noorder_0001'")" "no_order/paid_unknown_product"
  eq "and gives nothing" "$(q "select (select count(*) from public.user_entitlements where entitlement_key like '%complete%' or entitlement_key like 'exam_package%') || '/' || (select count(*) from public.applicant_pack_entitlements where user_id = '$M')")" "0/2"

  section "preparing a pack's question sets (Step 2 reports here)"
  svc_r fr1 "public.sv_order_fulfilment_result('$OT', 'partial', 'english 2020 isn''t in the bank yet')"
  eq "partly ready, tried again later" "$(r fr1 status)/$(q "select (next_retry_at > now()) || ' ' || fulfilment_attempts from public.applicant_orders where id = '$OT'")" "partially_fulfilled/true 1"
  svc_r fr2 "public.sv_order_fulfilment_result('$OT', 'failed', 'timeout')"
  eq "a failed retry keeps it partly ready" "$(r fr2 status)" "partially_fulfilled"
  svc_r fr3 "public.sv_order_fulfilment_result('$OT', 'ready')"
  eq "then ready" "$(r fr3 status)/$(q "select (fulfilment_error is null and next_retry_at is null and activated_at is not null) from public.applicant_orders where id = '$OT'")" "active/t"
  eq "ready again changes nothing" "$(svc "select public.sv_order_fulfilment_result('$OT', 'ready') ->> 'already'")" "true"
  eq "an unknown outcome is refused" "$(svc "select public.sv_order_fulfilment_result('$OT', 'maybe') ->> 'reason'")" "bad_outcome"
  eq "an unpaid order can't be ready" "$(svc "select public.sv_order_fulfilment_result('$(r k10 order_id)', 'ready') ->> 'reason'")" "order_pending_payment"

  section "codes to hand out"
  REF_K=$(r k25 reference)
  svc_r k25f "public.sv_fulfill_payment('$REF_K', 5750000, 'NGN', '$GW'::jsonb)"
  eq "Kemi's 25 codes are made and her order is done" "$(r k25f status)/$(r k25f codes)" "active/25"
  eq "each carries the package, nobody's choice yet, and names nobody" "$(q "select count(*) || ' ' || count(*) filter (where c.status = 'unused' and c.issued_to_user_id is null and c.product_type = 'applicant_package' and c.entitlement_key = 'applicant_complete' and c.purchase_config is null and c.created_by_user_id = '$K' and c.transaction_reference = o.payment_reference and c.batch_label = 'Complete Applicant Package × 25') from public.access_codes c join public.applicant_orders o on o.id = c.order_id where o.payment_reference = '$REF_K'")" "25 25"
  eq "a second report makes no more" "$(svc "select public.sv_fulfill_payment('$REF_K', 5750000, 'NGN', '$GW'::jsonb) ->> 'already'")/$(q "select count(*) from public.access_codes where transaction_reference = '$REF_K'")" "true/25"
  eq "Kemi sees the codes she bought" "$(as $K "select count(*) from public.access_codes where transaction_reference = '$REF_K'")" "25"
  eq "Musa doesn't" "$(as $M "select count(*) from public.access_codes where transaction_reference = '$REF_K'")" "0"
  svc_r k5 "public.sv_open_order('$K', 'exam_package_neco', 'codes', 5, null, 'kemi-codes-0003', 'web')"
  OK5=$(r k5 order_id); REF5=$(r k5 reference)
  q "update public.applicant_orders set status = 'paid', paid_kobo = total_kobo where id = '$OK5';
     insert into public.access_codes (code, status, entitlement_key, product_type, transaction_reference, created_by_user_id, order_id, batch_label)
     select public.sv_new_access_code(), 'unused', 'exam_package_neco', 'applicant_package', '$REF5', '$K', id, 'NECO Exam Package × 5'
       from public.applicant_orders, generate_series(1, 2) where id = '$OK5'" > /dev/null
  svc_r k5f "public.sv_fulfill_payment('$REF5', 575000, 'NGN', '$GW'::jsonb)"
  eq "a retry after 2 of 5 codes makes only the other 3" "$(r k5f codes_made)/$(r k5f codes)/$(q "select count(*) from public.access_codes where order_id = '$OK5'")" "3/5/5"

  section "redeeming a code: the student chooses"
  CODE1=$(q "select code from public.access_codes where transaction_reference = '$REF_K' order by code limit 1")
  CODE2=$(q "select code from public.access_codes where transaction_reference = '$REF_K' order by code offset 1 limit 1")
  CODE3=$(q "select code from public.access_codes where transaction_reference = '$REF_K' order by code offset 2 limit 1")
  as_r $T red0 "public.redeem_access_code(lower('$CODE1'))"
  eq "without a choice, nothing is claimed: Tolu is asked to choose" "$(r red0 ok)/$(r red0 reason)/$(q "select status from public.access_codes where code = '$CODE1'")" "false/choose_scope/unused"
  eq "he is shown the package Kemi paid for and its exams" "$(q "select (v #>> '{product,key}') || ' ' || (v #>> '{product,max_years_per_subject}') || ' ' || jsonb_array_length(v -> 'exams') || ' ' || (v #>> '{exams,0,exam}') || ' ' || (v #>> '{exams,3,available}') from sv_test.r where k = 'red0'")" "applicant_complete 3 7 JAMB false"
  as_r $T bad1 "public.redeem_access_code('$CODE1', '$UNVERIFIED'::jsonb)"
  eq "a year that isn't a verified paper is refused, and the code stays unused" "$(r bad1 reason)/$(q "select status from public.access_codes where code = '$CODE1'")" "year_not_verified/unused"
  eq "so is more years than the package allows" "$(as $T "select public.redeem_access_code('$CODE1', '$WAEC4'::jsonb) ->> 'reason'")" "too_many_years"
  as_r $T red1 "public.redeem_access_code(lower('$CODE1'), '$TOLU_CODE'::jsonb)"
  eq "Tolu redeems one of Kemi's codes with his own choice" "$(r red1 ok)/$(r red1 kind)/$(r red1 entitlement_key)" "true/pack/applicant_complete"
  eq "his packs stack: now 2" "$(q "select count(*) from public.applicant_pack_entitlements where user_id = '$T' and status = 'active'")" "2"
  eq "the new pack points to the code and Kemi's order" "$(q "select source || ' ' || (access_code_id = (select id from public.access_codes where code = '$CODE1')) || ' ' || (order_id = '$(r k25 order_id)') || ' ' || round(extract(epoch from expires_at - starts_at) / 86400) from public.applicant_pack_entitlements where id = '$(r red1 pack_id)'")" "code true true 365"
  eq "it covers what he chose: 6 exam-subject-years" "$(q "select string_agg(exam_type || ':' || subject || ':' || year, ' ' order by exam_type, subject, year) from public.applicant_pack_scope where entitlement_id = '$(r red1 pack_id)'")" "JAMB:biology:2021 JAMB:chemistry:2021 JAMB:english:2021 JAMB:physics:2019 NECO:economics:2020 NECO:economics:2021"
  eq "the code keeps his choice, on Kemi's terms" "$(q "select (c.purchase_config = e.purchase_config)::text || ' ' || (c.purchase_config #>> '{product,key}') || ' ' || jsonb_array_length(c.purchase_config -> 'exams') from public.access_codes c join public.applicant_pack_entitlements e on e.access_code_id = c.id where c.code = '$CODE1'")" "true applicant_complete 2"
  eq "the code is his now" "$(q "select status || ' ' || (redeemed_by_user_id = '$T') from public.access_codes where code = '$CODE1'")" "redeemed true"
  eq "again: it's already his" "$(as $T "select public.redeem_access_code('$CODE1') ->> 'reason'")" "already_yours"
  eq "someone else: already used" "$(as $M "select public.redeem_access_code('$CODE1', '$WAEC'::jsonb) ->> 'reason'")" "already_used"
  eq "Tolu now sees that code, Kemi still does" "$(as $T "select count(*) from public.access_codes where code = '$CODE1'")/$(as $K "select count(*) from public.access_codes where code = '$CODE1'")" "1/1"
  ( as $R "insert into sv_test.r values ('claim-a', public.redeem_access_code('$CODE2', '$WAEC'::jsonb)); select pg_sleep(1.5)" > /dev/null ) &
  ( as $A "select pg_sleep(0.5); insert into sv_test.r values ('claim-b', public.redeem_access_code('$CODE2', '$WAEC'::jsonb))" > /dev/null ) &
  wait
  eq "two students claim one code at once: one gets it" "$(r claim-a ok)/$(r claim-b reason)" "true/already_used"
  eq "one pack for that code" "$(q "select count(*) from public.applicant_pack_entitlements where access_code_id = (select id from public.access_codes where code = '$CODE2')")" "1"
  q "update public.access_codes set expires_at = now() - interval '1 day' where code = '$CODE3'" > /dev/null
  eq "an expired code" "$(as $M "select public.redeem_access_code('$CODE3') ->> 'reason'")" "expired"
  has "a redeemed code keeps the choice made with it" "$(q "update public.access_codes set purchase_config = '{}' where code = '$CODE1'")" "chosen once"
  has "and its package" "$(q "update public.access_codes set entitlement_key = 'applicant_all_access' where code = '$CODE1'")" "keeps the package"
  has "nobody can fill in a choice for an unused code" "$(q "update public.access_codes set purchase_config = '{\"v\":1}' where code = '$CODE3'")" "chosen once"
  eq "a code can still be revoked" "$(q "update public.access_codes set status = 'revoked' where code = (select code from public.access_codes where order_id = '$OK5' order by code limit 1) returning status")" "revoked"

  section "reserving a code for one student"
  CODE4=$(q "select code from public.access_codes where transaction_reference = '$REF_K' order by code offset 3 limit 1"); ID4=$(q "select id from public.access_codes where code = '$CODE4'")
  CODE5=$(q "select code from public.access_codes where transaction_reference = '$REF_K' order by code offset 4 limit 1"); ID5=$(q "select id from public.access_codes where code = '$CODE5'")
  CODE6=$(q "select code from public.access_codes where transaction_reference = '$REF_K' order by code offset 5 limit 1"); ID6=$(q "select id from public.access_codes where code = '$CODE6'")
  CODE7=$(q "select code from public.access_codes where transaction_reference = '$REF_K' order by code offset 6 limit 1"); ID7=$(q "select id from public.access_codes where code = '$CODE7'")
  eq "only the buyer can reserve a code" "$(as $T "select public.reserve_access_code('$ID4', '$N') ->> 'reason'")" "not_found"
  eq "for a student who exists" "$(as $K "select public.reserve_access_code('$ID4', gen_random_uuid()) ->> 'reason'")" "no_student"
  eq "Kemi reserves one for Nkem" "$(as $K "select public.reserve_access_code('$ID4', '$N') ->> 'ok'")/$(q "select issued_to_user_id from public.access_codes where id = '$ID4'")" "true/$N"
  eq "Nkem sees it among the codes reserved for her" "$(as $N "select count(*) || ' ' || min(product_key) || ' ' || min(title) || ' ' || bool_and(reserved_by = '$K') from public.my_reserved_codes()")" "1 applicant_complete Complete Applicant Package true"
  eq "nobody else does" "$(as $R "select count(*) from public.my_reserved_codes()")" "0"
  eq "nobody else can redeem it" "$(as $R "select public.redeem_access_code('$CODE4', '$WAEC'::jsonb) ->> 'reason'")/$(q "select status from public.access_codes where id = '$ID4'")" "reserved_for_someone_else/unused"
  eq "not even to see what it is" "$(as $R "select public.redeem_access_code('$CODE4') ->> 'reason'")" "reserved_for_someone_else"
  eq "Nkem is told it's for her" "$(as $N "select public.redeem_access_code('$CODE4') ->> 'reserved_for_you'")" "true"
  as_r $N nk1 "public.redeem_access_code('$CODE4', '$WAEC'::jsonb)"
  eq "and redeems it" "$(r nk1 ok)/$(r nk1 kind)/$(q "select redeemed_by_user_id from public.access_codes where id = '$ID4'")" "true/pack/$N"
  eq "a redeemed code can't be reserved" "$(as $K "select public.reserve_access_code('$ID4', '$R') ->> 'reason'")" "already_used"
  eq "an expired one neither" "$(as $K "select public.reserve_access_code((select id from public.access_codes where code = '$CODE3'), '$R') ->> 'reason'")" "expired"
  as $K "select public.reserve_access_code('$ID5', '$N')" > /dev/null
  eq "freed again, anyone can redeem it" "$(as $K "select coalesce(public.reserve_access_code('$ID5', null) ->> 'issued_to_user_id', 'nobody')")/$(as $R "select public.redeem_access_code('$CODE5', '$WAEC'::jsonb) ->> 'ok'")" "nobody/true"
  ( as $K "insert into sv_test.r values ('rr-a', public.reserve_access_code('$ID6', '$N')); select pg_sleep(1.5)" > /dev/null ) &
  ( as $R "select pg_sleep(0.5); insert into sv_test.r values ('rr-b', public.redeem_access_code('$CODE6', '$WAEC'::jsonb))" > /dev/null ) &
  wait
  eq "reserved while Ralph redeems it: the reservation wins, Ralph is refused" "$(r rr-a ok)/$(r rr-b reason)/$(q "select status from public.access_codes where id = '$ID6'")" "true/reserved_for_someone_else/unused"
  ( as $R "insert into sv_test.r values ('rr2-a', public.redeem_access_code('$CODE7', '$WAEC'::jsonb)); select pg_sleep(1.5)" > /dev/null ) &
  ( as $K "select pg_sleep(0.5); insert into sv_test.r values ('rr2-b', public.reserve_access_code('$ID7', '$N'))" > /dev/null ) &
  wait
  eq "redeemed while Kemi reserves it: the redemption wins, the reservation is refused" "$(r rr2-a ok)/$(r rr2-b reason)/$(q "select coalesce(issued_to_user_id::text, 'nobody') from public.access_codes where id = '$ID7'")" "true/already_used/nobody"
  has "students can't reserve by writing to the table" "$(as $K "update public.access_codes set issued_to_user_id = '$N' where id = '$ID6'")" "permission denied"

  section "the old products still work as before"
  q "insert into public.payment_transactions (user_id, reference, amount_kobo, currency, status, product_type, entitlement_key, product_key, quantity, email) values
     ('$A', 'sv_oldbulk_0001', 1100000, 'NGN', 'pending', 'applicant_bulk_codes', 'applicant_all_access', 'applicant_bulk_5', 5, 'ada@example.com'),
     ('$P', 'sv_oldpass_0001', 200000, 'NGN', 'pending', 'applicant_pack', 'aloc_full_access', 'aloc_full_access', 1, 'precious@example.com'),
     ('$B', 'sv_oldpass_0002', 130000, 'NGN', 'pending', 'applicant_pack', 'mistake_de_bundle', 'mistake_de_bundle', 1, 'bola@example.com')" > /dev/null
  svc_r ob "public.sv_fulfill_payment('sv_oldbulk_0001', 1100000, 'NGN', '$GW'::jsonb)"
  eq "an old bulk purchase makes 5 old codes" "$(r ob codes)/$(q "select count(*) from public.access_codes where transaction_reference = 'sv_oldbulk_0001' and purchase_config is null and order_id is null and product_type = 'applicant_pack'")" "5/5"
  OLDC=$(q "select code from public.access_codes where transaction_reference = 'sv_oldbulk_0001' order by code limit 1")
  as_r $A old1 "public.redeem_access_code('$OLDC')"
  eq "an old code gives its pass" "$(r old1 ok)/$(r old1 kind)/$(r old1 entitlement_key)/$(q "select count(*) from public.user_entitlements where user_id = '$A' and entitlement_key = 'applicant_all_access'")" "true/pass/applicant_all_access/1"
  eq "an old code can't be reserved" "$(as $A "select public.reserve_access_code((select id from public.access_codes where code = '$OLDC'), '$N') ->> 'reason'")" "not_a_package_code"
  has "an old code can't be given a pack later" "$(q "update public.access_codes set purchase_config = '{\"v\":1}' where code = '$OLDC'")" "chosen once"
  OLDC2=$(q "select code from public.access_codes where transaction_reference = 'sv_oldbulk_0001' order by code offset 1 limit 1")
  eq "an old code ignores a choice and gives its pass" "$(as $R "select public.redeem_access_code('$OLDC2', '$WAEC'::jsonb) ->> 'kind'")/$(q "select (purchase_config is null)::text from public.access_codes where code = '$OLDC2'")" "pass/true"
  svc_r op "public.sv_fulfill_payment('sv_oldpass_0001', 200000, 'NGN', '$GW'::jsonb)"
  svc_r op2 "public.sv_fulfill_payment('sv_oldpass_0002', 130000, 'NGN', '$GW'::jsonb)"
  eq "old single purchases give their passes" "$(r op ok)/$(r op2 ok)/$(q "select string_agg(entitlement_key, ' ' order by entitlement_key) from public.user_entitlements where user_id in ('$P', '$B')")" "true/true/aloc_full_access mistake_de_bundle"
  eq "and no packs" "$(q "select count(*) from public.applicant_pack_entitlements where user_id in ('$A', '$P', '$B')")" "0"

  section "what each student can use"
  feat() { svc "select public.sv_has_feature('$1', '$2'${3:+, '$3'}${4:+, '$4'}${5:+, $5})"; }
  years() { svc "select coalesce(public.sv_owned_years('$1', '$2', '$3', '${4:-questions}')::text, 'every year')"; }
  eq "Tolu: JAMB English 2021" "$(feat $T questions JAMB english 2021)" "t"
  eq "Tolu: not JAMB English 2015" "$(feat $T questions JAMB english 2015)" "f"
  eq "Tolu: NECO Economics 2021, from the code he redeemed" "$(feat $T questions NECO economics 2021)" "t"
  eq "Tolu: no NECO Physics" "$(feat $T questions NECO physics)" "f"
  eq "Tolu: Mistake Vault, CBT, UTME mock, Points calculator" "$(feat $T mistake_vault)$(feat $T cbt)$(feat $T utme_mock)$(feat $T aggregate_calculator)" "tttt"
  eq "Tolu: no offline packs (not in the Complete package)" "$(feat $T offline)" "f"
  eq "Tolu's JAMB English years" "$(years $T JAMB english)" "{2020,2021,2022}"
  eq "Musa: JAMB English 2018 and Literature 2021" "$(feat $M questions JAMB english 2018)$(feat $M explanations JAMB literature 2021)" "tt"
  eq "Musa: no CBT or Mistake Vault (exam packages are questions and solutions)" "$(feat $M cbt)$(feat $M mistake_vault)" "ff"
  eq "Musa's JAMB English years" "$(years $M JAMB english)" "{2018,2019,2020,2021}"
  eq "Musa: no NECO years" "$(years $M NECO economics)" "{}"
  eq "Ada (old Complete pass): everything, every year" "$(feat $A mistake_vault)$(feat $A offline)$(feat $A questions NECO economics 1999)/$(years $A NECO economics)" "ttt/every year"
  eq "Precious (old Exam & CBT pass): CBT and offline, no Mistake Vault" "$(feat $P cbt)$(feat $P offline)$(feat $P mistake_vault)/$(years $P JAMB english)" "ttf/every year"
  eq "Bola (old Mistake Vault & DE pass): Mistake Vault and Points, no questions" "$(feat $B mistake_vault)$(feat $B aggregate_calculator)$(feat $B questions)/$(years $B JAMB english)" "ttf/{}"
  eq "nobody signed in: nothing" "$(svc "select public.sv_has_feature(null, 'questions')")" "f"
  # A pack can't end before it started: this one started seconds ago, so it ends just after.
  eq "a pack's end date can be moved (support)" "$(q "update public.applicant_pack_entitlements set expires_at = starts_at + interval '1 millisecond' where user_id = '$M' and product_key = 'exam_package_waec' returning expires_at < now()")" "t"
  has "but not to before it started" "$(q "update public.applicant_pack_entitlements set expires_at = starts_at - interval '1 day' where user_id = '$M' and product_key = 'exam_package_waec'")" "applicant_pack_entitlements_dates"
  eq "an ended pack stops counting" "$(feat $M questions WAEC literature 2019)" "f"
  q "update public.user_entitlements set expires_at = now() - interval '1 minute' where user_id = '$P'" > /dev/null
  eq "so does an ended old pass" "$(feat $P cbt)" "f"

  section "filling the bank from ALOC, one request at a time"
  svc_r pf1 "public.sv_paper_fill_claim('JAMB', 'english', 2021)"
  eq "the first request takes the lease" "$(r pf1 ok)/$(r pf1 state)" "true/claimed"
  svc_r pf2 "public.sv_paper_fill_claim('jamb', ' English ', 2021)"
  eq "the next one waits: someone is copying it" "$(r pf2 state)/$(q "select (v ->> 'retry_after')::integer between 1 and 120 from sv_test.r where k = 'pf2'")" "busy/t"
  eq "a lease that isn't yours can't finish it" "$(svc "select public.sv_paper_fill_done('JAMB', 'english', 2021, gen_random_uuid(), 40) ->> 'reason'")" "lease_lost"
  eq "the holder finishes it" "$(svc "select public.sv_paper_fill_done('JAMB', 'english', 2021, '$(r pf1 lease_id)', 40) ->> 'state'")" "filled"
  eq "then every request reads the bank's copy" "$(svc "select public.sv_paper_fill_claim('JAMB', 'english', 2021) ->> 'state'")/$(anon "select bank_questions || ' ' || (filled_at is not null) from public.applicant_papers where exam_type = 'JAMB' and subject = 'english' and year = 2021")" "filled/40 true"
  eq "a paper that isn't verified is never fetched" "$(svc "select public.sv_paper_fill_claim('JAMB', 'english', 2015) ->> 'state'")" "unverified"
  svc_r pf3 "public.sv_paper_fill_claim('WAEC', 'physics', 2019)"
  eq "a failed copy opens it again" "$(svc "select public.sv_paper_fill_done('WAEC', 'physics', 2019, '$(r pf3 lease_id)', 0, 'ALOC timed out') ->> 'state'")/$(svc "select public.sv_paper_fill_claim('WAEC', 'physics', 2019) ->> 'state'")/$(q "select fill_attempts || ' ' || fill_error from public.applicant_papers where exam_type = 'WAEC' and subject = 'physics' and year = 2019")" "open/claimed/2 ALOC timed out"
  svc_r pf4 "public.sv_paper_fill_claim('NECO', 'economics', 2020, 10)"
  q "update public.applicant_papers set fill_lease_until = now() - interval '1 second' where exam_type = 'NECO' and subject = 'economics' and year = 2020" > /dev/null
  svc_r pf5 "public.sv_paper_fill_claim('NECO', 'economics', 2020)"
  eq "a lease that ran out is taken over, and the old holder can't finish" "$(r pf5 state)/$(svc "select public.sv_paper_fill_done('NECO', 'economics', 2020, '$(r pf4 lease_id)', 9) ->> 'reason'")" "claimed/lease_lost"
  ( svc "insert into sv_test.r values ('lc-a', public.sv_paper_fill_claim('JAMB', 'biology', 2021)); select pg_sleep(1.5)" > /dev/null ) &
  ( svc "select pg_sleep(0.5); insert into sv_test.r values ('lc-b', public.sv_paper_fill_claim('JAMB', 'biology', 2021))" > /dev/null ) &
  wait
  eq "two requests at once: one copies, the other waits" "$(r lc-a state)/$(r lc-b state)" "claimed/busy"
  q "update public.applicant_papers set withdrawn_at = now() where exam_type = 'JAMB' and subject = 'history' and year = 2021" > /dev/null
  eq "a withdrawn paper is no longer fetched or listed" "$(svc "select public.sv_paper_fill_claim('JAMB', 'history', 2021) ->> 'state'")/$(anon "select count(*) from public.applicant_papers where subject = 'history'")" "unverified/0"

  section "reading the bank on a pack: exact exam, subject and year"
  # Checked rows (server or admin), one a student's phone added, an AI one, an approved lecturer's,
  # and two from a year Tolu's packs don't cover.
  q "insert into public.applicant_questions (exam_type, subject, year, question_hash, question_text, option_a, option_b, option_c, option_d,
       correct_option, explanation, source, is_ai_generated, verified_at, contributed_by)
     select 'JAMB', 'english', v.y, encode(sha256(convert_to(v.k, 'UTF8')), 'hex'), 'Question ' || v.k, 'A', 'B', 'C', 'D', 'a', v.ex, v.src, v.ai, v.ver, v.who
       from (values
         ('b-2021-v1', 2021, 'Worked answer one.', 'aloc', false, now(), null::uuid),
         ('b-2021-v2', 2021, 'Worked answer two.', 'aloc', false, now(), null),
         ('b-2021-v3', 2021, null, 'aloc', false, now(), null),
         ('b-2021-u1', 2021, 'A phone wrote this.', 'aloc', false, null, '$K'),
         ('b-2021-ai', 2021, 'An AI wrote this.', 'ai', true, null, '$K'),
         ('b-2022-l1', 2022, 'A lecturer wrote this.', 'lecturer', false, null, null),
         ('b-2015-v1', 2015, 'An older answer.', 'aloc', false, now(), null),
         ('b-2015-v2', 2015, null, 'aloc', false, now(), null)
       ) v (k, y, ex, src, ai, ver, who)" > /dev/null
  hx() { q "select encode(sha256(convert_to('$1', 'UTF8')), 'hex')"; }
  bank() { as "$1" "select count(*) || '/' || count(explanation) from public.applicant_pack($2)" 2>&1; }
  eq "Tolu, JAMB English 2021 (a year he owns): the 3 checked questions, with their explanations" "$(bank $T "'JAMB', 'english', 2021, null, 50, false")" "3/2"
  eq "Tolu, JAMB English, any year: only the years he owns (2020–2022), checked questions" "$(bank $T "'JAMB', 'english', null, null, 50, false")" "4/3"
  has "Tolu, JAMB English 2015 (not his): refused" "$(bank $T "'JAMB', 'english', 2015, null, 50, false")" "This needs"
  eq "but the free drill still works for it, without explanations" "$(bank $T "'JAMB', 'english', 2015, null, 50, true")" "2/0"
  has "Kemi has no pack or pass: refused" "$(bank $K "'JAMB', 'english', 2021, null, 50, false")" "This needs"
  eq "Kemi's free drill: the whole bank, no explanations, as before" "$(bank $K "'JAMB', 'english', 2021, null, 50, true")" "5/0"
  eq "Ada's old pass: the whole bank with explanations, as before" "$(bank $A "'JAMB', 'english', 2021, null, 50, false")" "5/4"
  has "Musa's ended WAEC pack serves nothing" "$(bank $M "'WAEC', 'literature', 2019, null, 50, false")" "This needs"
  has "nobody signed in: refused" "$(anon "select count(*) from public.applicant_pack('JAMB', 'english', 2021, null, 50, false)")" "permission denied"
  HV1=$(hx b-2021-v1); HU1=$(hx b-2021-u1); HAI=$(hx b-2021-ai); HL1=$(hx b-2022-l1); HO1=$(hx b-2015-v1); HV3=$(hx b-2021-v3); HO2=$(hx b-2015-v2)
  expl() { as "$1" "select count(*) || ':' || coalesce(string_agg(explanation, '|' order by explanation), '') from public.applicant_explanations(array['$HV1', '$HU1', '$HAI', '$HL1', '$HO1'])"; }
  eq "Tolu's explanations: only checked questions in years he owns" "$(expl $T)" "2:A lecturer wrote this.|Worked answer one."
  eq "Ada's: all of them, as before" "$(expl $A)" "5:A lecturer wrote this.|A phone wrote this.|An AI wrote this.|An older answer.|Worked answer one."
  eq "Kemi's: none" "$(expl $K)" "0:"
  eq "Tolu can add an explanation to a checked question he owns" "$(as $T "select public.fill_applicant_explanation('$HV3', 'The answer is A because the sentence needs a plural verb.')")" "t"
  eq "but not to a year he doesn't own" "$(as $T "select public.fill_applicant_explanation('$HO2', 'The answer is A because the sentence needs a plural verb.')")" "f"
  eq "his 2021 read now has 3 explanations" "$(bank $T "'JAMB', 'english', 2021, null, 50, false")" "3/3"

  section "refunds"
  svc_r rf1 "public.sv_refund_order('$REF_T', null, 'rfnd_0001')"
  eq "a full refund of Tolu's order" "$(r rf1 full)/$(r rf1 packs_revoked)/$(q "select status from public.applicant_orders where id = '$OT'")" "true/1/refunded"
  eq "ends only that order's pack" "$(q "select string_agg(source || ':' || status || ':' || coalesce(revoke_reason, '-'), ' ' order by source) from public.applicant_pack_entitlements where user_id = '$T'")" "code:active:- order:revoked:refund"
  eq "his pack from Kemi's code still counts" "$(feat $T questions JAMB english 2021)" "t"
  eq "the same refund reported again changes nothing" "$(svc "select public.sv_refund_order('$REF_T', null, 'rfnd_0001') ->> 'already'")" "true"
  has "a revoked pack stays revoked" "$(q "update public.applicant_pack_entitlements set status = 'active', revoked_at = null, revoke_reason = null where user_id = '$T' and source = 'order'")" "stays revoked"
  has "a pack keeps what it was bought with" "$(q "update public.applicant_pack_entitlements set features = '{offline}' where user_id = '$T' and source = 'code'")" "keeps what it was bought with"
  svc_r rf2 "public.sv_refund_order('$REF_K', 575000, 'rfnd_0002')"
  eq "a part refund (2½ codes' worth) revokes 3 unused codes" "$(r rf2 full)/$(r rf2 codes_revoked)/$(q "select status || ' ' || status_reason from public.applicant_orders where payment_reference = '$REF_K'")" "false/3/active partial_refund"
  svc_r rf3 "public.sv_refund_order('$REF_K', null, 'rfnd_0003')"
  eq "the full refund revokes the rest; students keep the codes they redeemed" "$(r rf3 full)/$(r rf3 codes_revoked)/$(r rf3 codes_kept_by_students)" "true/17/5"
  eq "Tolu's pack from that code stays" "$(q "select status from public.applicant_pack_entitlements where id = '$(r red1 pack_id)'")" "active"
  eq "a refund needs its Paystack id" "$(svc "select public.sv_refund_order('$REF_K', 1, '') ->> 'reason'")" "no_refund_id"
  eq "an unknown payment" "$(svc "select public.sv_refund_order('sv_nope_0001', 1, 'rfnd_0004') ->> 'reason'")" "unknown_order"
  eq "an unpaid order" "$(svc "select public.sv_refund_order('$(r k10 reference)', null, 'rfnd_0005') ->> 'reason'")" "not_paid"

  section "deleting an account"
  q "delete from auth.users where id = '$T'" > /dev/null
  eq "Tolu's order stays, without his name" "$(q "select count(*) || ' ' || count(user_id) from public.applicant_orders where id = '$OT'")" "1 0"
  eq "his packs go with his account" "$(q "select count(*) from public.applicant_pack_entitlements where user_id = '$T'")" "0"
  eq "his payment stays" "$(q "select count(*) || ' ' || count(user_id) from public.payment_transactions where reference = '$REF_T'")" "1 0"
  eq "the code he redeemed stays redeemed" "$(q "select status || ' ' || coalesce(redeemed_by_user_id::text, 'nobody') from public.access_codes where code = '$CODE1'")" "redeemed nobody"

  section "private messages"
  eq "read_at is there" "$(q "select data_type from information_schema.columns where table_schema = 'public' and table_name = 'direct_messages' and column_name = 'read_at'")" "timestamp with time zone"
  eq "live updates for orders, packs and private messages" "$(q "select string_agg(tablename, ' ' order by tablename) from pg_publication_tables where pubname = 'supabase_realtime' and tablename in ('applicant_orders', 'applicant_pack_entitlements', 'direct_messages')")" "applicant_orders applicant_pack_entitlements direct_messages"
  eq "the unread index is there" "$(q "select count(*) from pg_indexes where indexname = 'direct_messages_unread_idx'")" "1"

  section "verified accounts and ads"
  q "insert into public.account_verifications (user_id, tier, display_name) values ('$K', 'institution', 'Kemi Tutors')" > /dev/null
  eq "a request waits for review" "$(as $K "select coalesce(public.verification_tier('$K'), 'none')")" "none"
  eq "approving it dates it: 365 days from the approval" "$(q "update public.account_verifications set status = 'approved' where user_id = '$K' returning round(extract(epoch from expires_at - approved_at) / 86400) || ' ' || (approved_at > now() - interval '1 minute') || ' ' || (reviewed_at is not null)")" "365 true true"
  eq "the dates don't depend on Kemi's packages or orders" "$(q "select count(*) filter (where user_id = '$K') > 0 from public.applicant_orders")/$(q "select (expires_at::date = (approved_at + interval '365 days')::date) from public.account_verifications where user_id = '$K'")" "t/t"
  eq "Kemi is a verified institution" "$(as $K "select public.verification_tier('$K')")" "institution"
  has "an approval keeps its end date" "$(q "update public.account_verifications set expires_at = null where user_id = '$K'")" "account_verifications_approved_dated"
  has "which comes after the approval" "$(q "update public.account_verifications set expires_at = approved_at - interval '1 day' where user_id = '$K'")" "account_verifications_approved_dated"
  eq "support can move the end date" "$(q "update public.account_verifications set expires_at = approved_at + interval '400 days' where user_id = '$K' returning round(extract(epoch from expires_at - approved_at) / 86400)")" "400"
  eq "an approval written in one go is dated the same way" "$(q "insert into public.account_verifications (user_id, tier, status) values ('$R', 'user', 'approved') returning round(extract(epoch from expires_at - approved_at) / 86400)")" "365"
  q "delete from public.account_verifications where user_id = '$R'" > /dev/null
  has "a student who isn't verified can't add an ad" "$(as $M "insert into public.sponsored_ads (advertiser_name, title) values ('Musa', 'Lessons')")" "row-level security"
  eq "a verified account adds a draft" "$(as $K "insert into public.sponsored_ads (advertiser_name, title, body, link_url) values ('Kemi Tutors', 'JAMB lessons', 'Weekend classes in Ilorin', 'https://example.com/lessons') returning status")" "draft"
  AD=$(q "select id from public.sponsored_ads where owner_id = '$K'")
  has "and can't approve it" "$(as $K "update public.sponsored_ads set status = 'approved' where id = '$AD'")" "row-level security"
  has "nor fill in the review" "$(as $K "update public.sponsored_ads set reviewed_by = '$K' where id = '$AD'")" "permission denied"
  has "a payment link is refused" "$(as $K "insert into public.sponsored_ads (advertiser_name, title, link_url) values ('Kemi Tutors', 'Pay here', 'https://paystack.com/pay/kemi-tutors')")" "Payment and checkout links"
  has "so is a shortened link" "$(as $K "insert into public.sponsored_ads (advertiser_name, title, link_url) values ('Kemi Tutors', 'Details', 'https://bit.ly/abc123')")" "Shortened links"
  eq "sent for review" "$(as $K "update public.sponsored_ads set status = 'pending_review' where id = '$AD' returning status")" "pending_review"
  eq "students don't see it yet" "$(as $M "select count(*) from public.sponsored_ads")" "0"
  eq "a student can't approve ads" "$(as $M "select public.review_sponsored_ad('$AD', true) ->> 'reason'")" "not_admin"
  q "insert into public.app_admins (user_id) values ('$A') on conflict do nothing" > /dev/null
  eq "an admin approves it" "$(as $A "select public.review_sponsored_ad('$AD', true, 'Fine') ->> 'status'")" "approved"
  eq "students see it while it runs" "$(as $M "select count(*) from public.sponsored_ads")" "1"
  has "visitors don't" "$(anon "select count(*) from public.sponsored_ads")" "permission denied"
  has "an approved ad can't be edited while it stays approved" "$(as $K "update public.sponsored_ads set title = 'New title' where id = '$AD'")" "row-level security"
  eq "an edit sends it back for review" "$(as $K "update public.sponsored_ads set title = 'New title', status = 'pending_review' where id = '$AD' returning status")" "pending_review"
  eq "and students stop seeing it" "$(as $M "select count(*) from public.sponsored_ads")" "0"
  q "update public.account_verifications set approved_at = now() - interval '366 days', expires_at = now() - interval '1 day' where user_id = '$K'" > /dev/null
  eq "a verification approved 366 days ago has ended" "$(as $K "select coalesce(public.verification_tier('$K'), 'none')")" "none"
  has "an ended verification can't add ads" "$(as $K "insert into public.sponsored_ads (advertiser_name, title) values ('Kemi Tutors', 'More')")" "row-level security"
  eq "nor have one approved" "$(as $A "select public.review_sponsored_ad('$AD', true) ->> 'reason'")" "not_waiting_for_review"
  q "insert into public.account_verifications (user_id, tier) values ('$M', 'user')" > /dev/null
  has "one open request per account" "$(q "insert into public.account_verifications (user_id, tier) values ('$M', 'user')")" "account_verifications_one_open"
  eq "each student reads only their own" "$(as $M "select count(*) from public.account_verifications")/$(as $A "select count(*) from public.account_verifications")" "1/2"
  has "students can't verify themselves" "$(as $M "update public.account_verifications set status = 'approved'")" "permission denied"
  eq "owners delete their ads" "$(as $K "delete from public.sponsored_ads where id = '$AD' returning 1")" "1"

  section "running the two files again, with all of the above in the tables"
  local orders
  orders=$(q "select count(*) from public.applicant_orders")
  apply $NEW1 3
  apply $NEW2 3
  eq "the packages stay on sale (Step 3's switch is kept)" "$(q "select count(*) from public.sv_products where product_type = 'applicant_package' and active")" "8"
  eq "nothing else changed" "$(q "select (select count(*) from public.applicant_orders) || '/' || (select count(*) from public.sv_bulk_tiers) || '/' || (select count(*) from public.sv_legacy_pass_features)")" "$orders/4/3"
}

live_checks() {
  section "old rows in the live-shaped tables"
  eq "every old pass, code and payment is exactly as it was" "$(fingerprint)" "$BEFORE"
  eq "nobody was given a new pack" "$(q "select count(*) from public.applicant_pack_entitlements")" "0"
  eq "old codes got no pack" "$(q "select count(*) from public.access_codes where purchase_config is not null or order_id is not null")" "0"
  eq "the old named code is still named" "$(q "select coalesce(issued_to_user_id::text, 'nobody') from public.access_codes where code = 'SV-OLDA-0002'")" "$L5"
  eq "old Complete pass: everything" "$(svc "select public.sv_has_feature('$L1', 'mistake_vault')::text || public.sv_has_feature('$L1', 'utme_mock')::text")" "truetrue"
  eq "old Exam & CBT pass: CBT, no Mistake Vault" "$(svc "select public.sv_has_feature('$L2', 'cbt')::text || public.sv_has_feature('$L2', 'mistake_vault')::text")" "truefalse"
  eq "old Mistake Vault & DE pass: Mistake Vault, no questions" "$(svc "select public.sv_has_feature('$L3', 'mistake_vault')::text || public.sv_has_feature('$L3', 'questions')::text")" "truefalse"
  eq "an ended old pass: nothing" "$(svc "select public.sv_has_feature('$L4', 'questions')::text")" "false"
  as_r $L6 oldlive "public.redeem_access_code('SV-OLDA-0001')"
  eq "an unused old code still gives its pass" "$(r oldlive ok)/$(r oldlive kind)/$(q "select count(*) from public.user_entitlements where user_id = '$L6' and entitlement_key = 'applicant_all_access'")" "true/pass/1"
  eq "a revoked old code stays revoked" "$(as $L6 "select public.redeem_access_code('SV-OLDC-0001') ->> 'reason'")" "already_used"
  eq "an old code named for someone can only be redeemed by them" "$(as $L6 "select public.redeem_access_code('SV-OLDA-0002') ->> 'reason'")/$(as $L5 "select public.redeem_access_code('SV-OLDA-0002') ->> 'kind'")" "reserved_for_someone_else/pass"
  eq "each old buyer still sees only their own payments" "$(as $L1 "select string_agg(reference, ' ') from public.payment_transactions")" "OLD-REF-ALL"
}

# step1-rollback.sh borrows the helpers above and stops here.
if [ "${STEP1_HELPERS_ONLY:-0}" = 1 ]; then return 0; fi

for mode in fresh live; do
  build "sv_step1_$mode" "$mode" || continue
  [ "$mode" = live ] && BEFORE=$(fingerprint)
  section "applying Step 1"
  apply $NEW1 1; apply $NEW2 1; apply $NEW1 2; apply $NEW2 2
  helpers
  [ "$mode" = live ] && live_checks
  checks
done
echo
echo "$passes passed, $fails failed"
[ "$fails" -eq 0 ]
