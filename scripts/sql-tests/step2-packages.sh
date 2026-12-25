#!/usr/bin/env bash
# Tests Step 2 of the packages upgrade (20261228120000_applicant_packages_step2.sql) on a local
# Postgres 16 with PostGIS and pgRouting installed. It builds two databases from scratch and prints
# PASS or FAIL for each check, then the totals; it exits 1 if any check failed.
#   sv_step2_fresh  every migration in order on an empty project.
#   sv_step2_live   the payment tables shaped like the live project's (live-payment-tables.sql),
#                   with an old pass and old codes in them, then every migration.
# The Step 2 file runs twice before the checks and once more after them, in both databases.
# Covered: the bank closed to direct reads and writes; submissions and their review; course and
# track rules; ALOC fetch jobs (claim, lease, progress, backoff, resume, races); saving ALOC's
# rows (and correcting an unchecked copy); the catalogue; what each request may fetch; reading a
# pack (exact exam, subject and owned years only); the server's free drill; the UTME mock;
# preparing a paid pack and its order's status; Verified User and Institution orders, renewals and
# refunds; who can call what.
# Connection: the usual PGHOST, PGPORT and PGUSER (a superuser). For example:
#   PGHOST=/var/run/postgresql PGPORT=5432 PGUSER=postgres bash scripts/sql-tests/step2-packages.sh
# Local test databases only: it drops and recreates the two databases named above.
set -u
HERE=$(cd "$(dirname "$0")" && pwd)
MIG=$(cd "$HERE/../../supabase/migrations" && pwd)
export PGUSER=${PGUSER:-postgres}
NEW=20261228120000_applicant_packages_step2.sql

passes=0; fails=0
ok() { passes=$((passes + 1)); echo "PASS $1"; }
bad() { fails=$((fails + 1)); echo "FAIL $1"; }
eq() { if [ "$2" = "$3" ]; then ok "$1"; else bad "$1 → got [$2], wanted [$3]"; fi; }
has() { if printf '%s' "$2" | grep -q -- "$3"; then ok "$1"; else bad "$1 → got [$2], wanted it to include [$3]"; fi; }
section() { echo; echo "--- $DB: $1"; }

pg() { psql -X -q -At -v ON_ERROR_STOP=1 -d "$DB" "$@"; }
q() { pg -c "$1" 2>&1; }
svc() { pg -c "begin; set local role service_role; $1; commit;" 2>&1; }
as() { pg -c "begin; set local role authenticated; set local request.jwt.claims = '{\"sub\":\"$1\",\"role\":\"authenticated\"}'; $2; commit;" 2>&1; }
anon() { pg -c "begin; set local role anon; $1; commit;" 2>&1; }
# The state, SQL state and hint a statement ends with: "ok", or "42501:hint:message".
try_as() { as "$1" "select sv_test.try('$2')"; }
try_svc() { svc "select sv_test.try('$1')"; }
svc_r() { svc "insert into sv_test.r (k, v) values ('$1', $2) on conflict (k) do update set v = excluded.v"; }
as_r() { as "$1" "insert into sv_test.r (k, v) values ('$2', $3) on conflict (k) do update set v = excluded.v"; }
r() { q "select v #>> '{$2}' from sv_test.r where k = '$1'"; }

T=22222222-2222-4222-8222-222222222222   # Tolu: buys the Complete package
M=44444444-4444-4444-8444-444444444444   # Musa: buys the JAMB package
F=55555555-5555-4555-8555-555555555555   # Funmi: free drills only
A=66666666-6666-4666-8666-666666666666   # Ada: an admin
L=77777777-7777-4777-8777-777777777777   # Lola: an old aloc_full_access pass
V=88888888-8888-4888-8888-888888888888   # Victor: buys Verified User, renews it
I=99999999-9999-4999-8999-999999999999   # Ife: buys Verified Institution
GW='{"status":"success"}'

COMPLETE='{"exams":[
  {"exam":"JAMB","course":"medicine","subjects":[{"subject":"english","years":[2021,2020]},{"subject":"biology","years":[2021]},
    {"subject":"chemistry","years":[2021]},{"subject":"physics","years":[2019]}]},
  {"exam":"WAEC","track":"science","subjects":[{"subject":"physics","years":[2020]}]}]}'
JAMB_LAW='{"exams":[{"exam":"JAMB","course":"law","subjects":[{"subject":"english","years":[2021]},
  {"subject":"literature","years":[2021]},{"subject":"government","years":[2021]},{"subject":"crs","years":[2021]}]}]}'

apply() { # file, run number
  local out
  if out=$(pg --single-transaction -f "$MIG/$1" 2>&1); then ok "$1 applies (run $2)"; else bad "$1 failed on run $2: $(printf '%s' "$out" | grep -m2 ERROR)"; fi
}

build() { # db, fresh|live
  DB=$1
  psql -X -q -d postgres -c "drop database if exists $DB with (force)" -c "create database $DB template template0 encoding 'UTF8'" 2>&1 | grep -v NOTICE
  pg -f "$HERE/supabase-stubs.sql" 2>&1 | grep -E "ERROR" && { bad "$DB: stand-ins failed"; return 1; }
  local f v out
  for f in "$MIG"/*.sql; do
    v=$(basename "$f" | cut -c1-14)
    [ "$(basename "$f")" = "$NEW" ] && continue
    [[ "$v" > "20261228120000" ]] && continue
    if [ "$2" = live ] && [ "$v" = "20261216120000" ]; then
      pg -f "$HERE/live-payment-tables.sql" > /dev/null || { bad "$DB: live tables failed"; return 1; }
    fi
    if ! out=$(pg --single-transaction -f "$f" 2>&1); then bad "$DB: $(basename "$f") failed: $(printf '%s' "$out" | grep -m2 ERROR)"; return 1; fi
  done
  q "insert into auth.users (id, email) values ('$T', 'tolu@example.com'), ('$M', 'musa@example.com'), ('$F', 'funmi@example.com'),
     ('$A', 'ada@example.com'), ('$L', 'lola@example.com'), ('$V', 'victor@example.com'), ('$I', 'ife@example.com')" > /dev/null
  echo "built $DB ($2) up to Step 1"
}

seed() {
  pg > /dev/null <<SQL
create schema if not exists sv_test;
create table if not exists sv_test.r (k text primary key, v jsonb);
grant usage on schema sv_test to service_role, authenticated, anon;
grant all on sv_test.r to service_role, authenticated, anon;
create or replace function sv_test.try(p_sql text) returns text language plpgsql as \$f\$
declare h text; s text; m text;
begin
  execute p_sql;
  return 'ok';
exception when others then
  get stacked diagnostics h = pg_exception_hint, s = returned_sqlstate, m = message_text;
  return s || ':' || coalesce(nullif(h, ''), '-') || ':' || m;
end \$f\$;
grant execute on function sv_test.try(text) to anon, authenticated, service_role;
-- A question for the bank: n-th of a paper, checked (verified) or not.
create or replace function sv_test.add_q(p_exam text, p_subject text, p_year integer, p_n integer, p_checked boolean,
  p_source text default 'aloc', p_ai boolean default false, p_answer text default 'a', p_expl text default null) returns text
language sql as \$f\$
  insert into public.applicant_questions (exam_type, subject, year, question_hash, question_text, option_a, option_b, option_c, option_d,
    correct_option, explanation, source, is_ai_generated, verified_at)
  values (p_exam, p_subject, p_year,
    public.sv_question_hash(p_exam, p_subject, 'Q' || p_n || ' ' || p_subject || ' ' || coalesce(p_year::text, 'any'), 'A', 'B', 'C', 'D', null),
    'Q' || p_n || ' ' || p_subject || ' ' || coalesce(p_year::text, 'any'), 'A', 'B', 'C', 'D', p_answer, p_expl, p_source, p_ai,
    case when p_checked then now() end)
  on conflict (question_hash) do nothing
  returning question_hash
\$f\$;
insert into public.app_admins (user_id, note) values ('$A', 'test admin') on conflict do nothing;
insert into public.user_entitlements (user_id, entitlement_key, expires_at, active) values ('$L', 'aloc_full_access', now() + interval '100 days', true);
insert into public.applicant_papers (exam_type, subject, year, verified_by, provider_questions)
select e, s, y, 'admin', 40 from (values
  ('JAMB', 'english', 2019), ('JAMB', 'english', 2020), ('JAMB', 'english', 2021), ('JAMB', 'biology', 2021),
  ('JAMB', 'chemistry', 2021), ('JAMB', 'physics', 2019), ('JAMB', 'government', 2021), ('JAMB', 'literature', 2021),
  ('JAMB', 'crs', 2021), ('JAMB', 'physics', 2021), ('JAMB', 'mathematics', 2021), ('WAEC', 'physics', 2020),
  ('WAEC', 'chemistry', 2020), ('WAEC', 'literature', 2020), ('NECO', 'economics', 2021)
) v (e, s, y)
on conflict do nothing;
-- The bank: checked questions for most papers, five unchecked ones for JAMB English 2020, a few
-- reviewed AI questions for IJMB.
select sv_test.add_q('JAMB', 'english', 2021, n, true, 'aloc', false, 'a', case when n <= 3 then 'Worked steps for question ' || n || ', in full.' end) from generate_series(1, 12) n;
select sv_test.add_q('JAMB', 'english', 2020, n, false) from generate_series(1, 5) n;
select sv_test.add_q('JAMB', 'english', 2019, n, true) from generate_series(1, 4) n;
select sv_test.add_q('JAMB', 'biology', 2021, n, true) from generate_series(1, 12) n;
select sv_test.add_q('JAMB', 'chemistry', 2021, n, true) from generate_series(1, 12) n;
select sv_test.add_q('JAMB', 'physics', 2019, n, true) from generate_series(1, 12) n;
select sv_test.add_q('JAMB', 'physics', 2021, n, true) from generate_series(1, 6) n;
select sv_test.add_q('WAEC', 'physics', 2020, n, true) from generate_series(1, 3) n;
select sv_test.add_q('IJMB', 'biology', null, n, true, 'ai', true) from generate_series(1, 3) n;
SQL
}

checks() {
  section "the bank is closed to the app"
  has "students can't read the bank" "$(as $T "select count(*) from public.applicant_questions")" "permission denied"
  has "visitors can't read the bank" "$(anon "select count(*) from public.applicant_questions")" "permission denied"
  has "students can't add to the bank" "$(as $T "select * from public.bank_applicant_questions('[]'::jsonb)")" "permission denied"
  has "students can't choose a free drill's questions" "$(as $T "select public.claim_free_drill(array['00'])")" "permission denied"
  has "students can't write their day's usage" "$(as $T "insert into public.applicant_daily_usage (user_id) values ('$T')")" "permission denied"
  eq "the service role still reads the bank" "$(svc "select count(*) > 0 from public.applicant_questions")" "t"
  has "students can't read the fetch jobs" "$(as $T "select count(*) from public.aloc_fetch_jobs")" "permission denied"
  for fn in "sv_aloc_job_claim('paper', 'JAMB', 'english', 2021)" "sv_bank_provider_rows('JAMB', 'english', 2021, '[]')" \
            "sv_record_aloc_catalogue('JAMB', '[]')" "sv_fill_candidates('$T', 'JAMB', 'english')" "sv_pack_settle('$T')" \
            "sv_pack_papers('$T', '$T')" "sv_verification_request('$T', 'verified_user', '{}')" "sv_check_track('WAEC', 'science', '{}')"; do
    has "students can't call ${fn%%(*}" "$(as $T "select public.$fn")" "permission denied"
  done
  has "the old fill lease is retired" "$(svc "select public.sv_paper_fill_claim('JAMB', 'english', 2021)")" "permission denied"

  section "course and track rules"
  hint() { try_svc "select public.sv_scope_snapshot(public.sv_package_terms(''applicant_complete''), ''$1''::jsonb)" | cut -d: -f1-2; }
  jamb() { printf '{"exams":[{"exam":"JAMB","course":"%s","subjects":[{"subject":"english","years":[2021]},{"subject":"%s","years":[2021]},{"subject":"%s","years":[2021]},{"subject":"%s","years":[2021]}]}]}' "$@"; }
  eq "medicine with biology, chemistry, physics" "$(hint "$(jamb medicine biology chemistry physics)")" "ok"
  eq "medicine without physics" "$(hint "$(jamb medicine biology chemistry government)")" "P0001:course_needs_subject"
  has "the message names what's missing" "$(try_svc "select public.sv_scope_snapshot(public.sv_package_terms(''applicant_complete''), ''$(jamb medicine biology chemistry government)''::jsonb)")" "Medicine and Surgery needs Physics"
  eq "law with literature, government, CRS" "$(hint "$(jamb law literature government crs)")" "ok"
  eq "law with sciences" "$(hint "$(jamb law literature physics chemistry)")" "P0001:course_subject_not_accepted"
  eq "computer science needs one of its slot" "$(hint "$(jamb computer-science mathematics physics government)")" "P0001:course_needs_subject"
  eq "computer science with chemistry fills the slot" "$(hint "$(jamb computer-science mathematics physics chemistry)")" "ok"
  eq "another course takes any three" "$(hint "$(jamb other government literature physics)")" "ok"
  eq "an unknown course" "$(hint "$(jamb astrology biology chemistry physics)")" "P0001:course_unknown"
  eq "still a verified year first" "$(hint "$(jamb other government literature history)")" "P0001:year_not_verified"
  eq "WAEC science physics and chemistry" "$(hint '{"exams":[{"exam":"WAEC","track":"science","subjects":[{"subject":"physics","years":[2020]},{"subject":"chemistry","years":[2020]}]}]}')" "ok"
  eq "WAEC science with literature" "$(hint '{"exams":[{"exam":"WAEC","track":"science","subjects":[{"subject":"physics","years":[2020]},{"subject":"literature","years":[2020]}]}]}')" "P0001:subject_not_in_track"
  eq "WAEC arts with literature" "$(hint '{"exams":[{"exam":"WAEC","track":"arts","subjects":[{"subject":"literature","years":[2020]}]}]}')" "ok"
  eq "NECO commercial economics" "$(hint '{"exams":[{"exam":"NECO","track":"commercial","subjects":[{"subject":"economics","years":[2021]}]}]}')" "ok"
  eq "anyone reads the course rules" "$(anon "select count(*) > 20 from public.applicant_jamb_courses")" "t"

  section "ALOC fetch jobs"
  eq "an unverified paper is never fetched" "$(svc "select public.sv_aloc_job_claim('paper', 'JAMB', 'english', 1999) ->> 'state'")" "unverified"
  svc_r j1 "public.sv_aloc_job_claim('paper', 'JAMB', 'mathematics', 2021, 'order')"
  eq "a verified paper is claimed" "$(r j1 state)" "claimed"
  eq "a second request waits" "$(svc "select public.sv_aloc_job_claim('paper', 'JAMB', 'mathematics', 2021) ->> 'state'")" "busy"
  eq "progress needs the lease" "$(svc "select public.sv_aloc_job_progress('$(r j1 job_id)', gen_random_uuid(), 'c1') ->> 'reason'")" "lease_lost"
  eq "progress keeps the cursor" "$(svc "select public.sv_aloc_job_progress('$(r j1 job_id)', '$(r j1 lease_id)', 'cursor-2', 1, 15, 15, 480) ->> 'ok'")" "true"
  eq "ALOC busy: tried again later" "$(svc "select public.sv_aloc_job_finish('$(r j1 job_id)', '$(r j1 lease_id)', 'failed', 429, 'ALOC is busy') ->> 'status'")" "failed"
  eq "busy waits at least 30 minutes" "$(q "select next_attempt_at > now() + interval '29 minutes' from public.aloc_fetch_jobs where id = '$(r j1 job_id)'")" "t"
  eq "a failed paper waits for its time" "$(svc "select public.sv_aloc_job_claim('paper', 'JAMB', 'mathematics', 2021) ->> 'state'")" "backoff"
  eq "the paper shows why" "$(q "select fill_error from public.applicant_papers where exam_type = 'JAMB' and subject = 'mathematics' and year = 2021")" "ALOC is busy"
  q "update public.aloc_fetch_jobs set next_attempt_at = now() - interval '1 second' where id = '$(r j1 job_id)'" > /dev/null
  svc_r j2 "public.sv_aloc_job_claim('paper', 'JAMB', 'mathematics', 2021)"
  eq "the retry is claimed" "$(r j2 state)" "claimed"
  eq "the retry carries on from the cursor" "$(r j2 cursor)" "cursor-2"
  eq "the retry is the second attempt" "$(r j2 attempts)" "2"
  eq "the old lease is dead" "$(svc "select public.sv_aloc_job_finish('$(r j1 job_id)', '$(r j1 lease_id)', 'done') ->> 'reason'")" "lease_lost"
  ROWS='[{"question_text":"What is 2+2?","option_a":"3","option_b":"4","option_c":"5","option_d":"6","correct_option":"b"},
         {"question_text":"What is 3+3?","option_a":"5","option_b":"6","option_c":"7","option_d":"8","correct_option":"b","topic":"Number"},
         {"question_text":"No options","option_a":"1","correct_option":"a"}]'
  svc_r b1 "public.sv_bank_provider_rows('JAMB', 'mathematics', 2021, '$ROWS'::jsonb)"
  eq "ALOC's rows go in as checked questions" "$(r b1 added)/$(r b1 skipped)" "2/1"
  svc_r b2 "public.sv_bank_provider_rows('JAMB', 'mathematics', 2021, '$ROWS'::jsonb)"
  eq "the same rows again change nothing" "$(r b2 added)/$(r b2 kept)" "0/2"
  # An unchecked copy saved by a student's app before Step 2, with the wrong answer.
  q "insert into public.applicant_questions (exam_type, subject, year, question_hash, question_text, option_a, option_b, option_c, option_d, correct_option, explanation, source, contributed_by)
     values ('JAMB', 'mathematics', null, public.sv_question_hash('JAMB', 'mathematics', 'What is 5+5?', '9', '10', '11', '12', null), 'What is 5+5?', '9', '10', '11', '12', 'a', 'Wrong steps for the wrong answer.', 'aloc', '$F')" > /dev/null
  svc_r b3 "public.sv_bank_provider_rows('JAMB', 'mathematics', 2021, '[{\"question_text\":\"What is 5+5?\",\"option_a\":\"9\",\"option_b\":\"10\",\"option_c\":\"11\",\"option_d\":\"12\",\"correct_option\":\"b\"}]'::jsonb)"
  eq "an unchecked copy is checked against ALOC" "$(r b3 confirmed)" "1"
  eq "it takes ALOC's answer and year, and loses the wrong steps" "$(q "select correct_option || year || coalesce(explanation, '-') || (verified_at is not null) from public.applicant_questions where question_text = 'What is 5+5?'")" "b2021-true"
  eq "the paper's lease ends with it done" "$(svc "select public.sv_aloc_job_finish('$(r j2 job_id)', '$(r j2 lease_id)', 'done', 200, null, 3) ->> 'bank_questions'")" "3"
  eq "the paper is marked filled" "$(q "select (filled_at is not null) || '/' || bank_questions || '/' || coalesce(fill_error, '-') from public.applicant_papers where exam_type = 'JAMB' and subject = 'mathematics' and year = 2021")" "true/3/-"
  eq "a filled paper isn't fetched again" "$(svc "select public.sv_aloc_job_claim('paper', 'JAMB', 'mathematics', 2021) ->> 'state'")" "done"
  # Two requests at once: one fetches, the other waits.
  ( svc "insert into sv_test.r values ('race-a', public.sv_aloc_job_claim('paper', 'JAMB', 'crs', 2021)); select pg_sleep(1)" > /dev/null ) &
  ( svc "insert into sv_test.r values ('race-b', public.sv_aloc_job_claim('paper', 'JAMB', 'crs', 2021)); select pg_sleep(1)" > /dev/null ) &
  wait
  eq "two requests at once: one claim" "$(q "select string_agg(v ->> 'state', ',' order by v ->> 'state') from sv_test.r where k in ('race-a', 'race-b')")" "busy,claimed"
  eq "one job per paper" "$(q "select count(*) from public.aloc_fetch_jobs where exam_type = 'JAMB' and subject = 'crs'")" "1"
  q "update public.aloc_fetch_jobs set lease_until = now() - interval '1 second' where exam_type = 'JAMB' and subject = 'crs'" > /dev/null
  eq "a lease that ran out can be taken over" "$(svc "select public.sv_aloc_job_claim('paper', 'JAMB', 'crs', 2021) ->> 'state'")" "claimed"
  svc_r jn "public.sv_aloc_job_claim('paper', 'JAMB', 'literature', 2021)"
  svc "select public.sv_aloc_job_finish('$(r jn job_id)', '$(r jn lease_id)', 'none', 404, 'ALOC has no questions for that choice.')" > /dev/null
  eq "no questions: tried again in a day" "$(q "select next_attempt_at > now() + interval '23 hours' from public.aloc_fetch_jobs where id = '$(r jn job_id)'")" "t"
  eq "an admin's paper stays on sale" "$(q "select withdrawn_at is null from public.applicant_papers where exam_type = 'JAMB' and subject = 'literature' and year = 2021")" "t"
  svc_r jp "public.sv_aloc_job_claim('paper', 'JAMB', 'government', 2021)"
  svc "select public.sv_aloc_job_progress('$(r jp job_id)', '$(r jp lease_id)', 'g-2', 1, 15, 15)" > /dev/null
  eq "out of time between pages: paused" "$(svc "select public.sv_aloc_job_finish('$(r jp job_id)', '$(r jp lease_id)', 'paused') ->> 'status'")" "paused"
  svc_r jp2 "public.sv_aloc_job_claim('paper', 'JAMB', 'government', 2021)"
  eq "the next request carries on from the same page" "$(r jp2 state)/$(r jp2 cursor)/$(r jp2 attempts)" "claimed/g-2/1"
  svc "select public.sv_aloc_job_finish('$(r jp2 job_id)', '$(r jp2 lease_id)', 'paused')" > /dev/null

  section "ALOC's catalogue"
  CAT='[{"subject":"english","year":2015,"questions":50},{"subject":"english","year":2016,"questions":5},{"subject":"English!","year":2017,"questions":60},
        {"subject":"english","year":2019,"questions":70}]'
  svc_r c1 "public.sv_record_aloc_catalogue('JAMB', '$CAT'::jsonb)"
  eq "listed papers with enough questions are verified" "$(r c1 added)/$(r c1 too_small)/$(r c1 skipped)" "1/1/1"
  eq "an admin's paper is left as it is" "$(q "select verified_by || provider_questions from public.applicant_papers where exam_type = 'JAMB' and subject = 'english' and year = 2019")" "admin40"
  svc_r c2 "public.sv_record_aloc_catalogue('JAMB', '[{\"subject\":\"english\",\"year\":2015,\"questions\":55}]'::jsonb)"
  eq "a new count updates ALOC's paper" "$(r c2 updated)" "1"
  svc_r jw "public.sv_aloc_job_claim('paper', 'JAMB', 'english', 2015)"
  svc "select public.sv_aloc_job_finish('$(r jw job_id)', '$(r jw lease_id)', 'none', 404, 'ALOC has no questions for that choice.')" > /dev/null
  eq "a catalogue paper ALOC has nothing for goes off sale" "$(q "select withdrawn_at is not null from public.applicant_papers where exam_type = 'JAMB' and subject = 'english' and year = 2015")" "t"
  eq "so it can't be bought" "$(hint '{"exams":[{"exam":"JAMB","course":"other","subjects":[{"subject":"english","years":[2015]},{"subject":"biology","years":[2021]},{"subject":"chemistry","years":[2021]},{"subject":"physics","years":[2019]}]}]}')" "P0001:year_not_verified"
  svc "select public.sv_record_aloc_catalogue('JAMB', '[{\"subject\":\"english\",\"year\":2014,\"questions\":30}]'::jsonb)" > /dev/null
  svc_r je "public.sv_aloc_job_claim('paper', 'JAMB', 'english', 2014)"
  eq "a fetch that brings no usable question" "$(svc "select public.sv_aloc_job_finish('$(r je job_id)', '$(r je lease_id)', 'done', 200) ->> 'empty'")" "true"
  eq "also goes off sale" "$(q "select withdrawn_at is not null from public.applicant_papers where exam_type = 'JAMB' and subject = 'english' and year = 2014")" "t"
  eq "Post-UTME needs an admin" "$(svc "select public.sv_record_aloc_catalogue('POST_UTME', '$CAT'::jsonb) ->> 'reason'")" "post_utme_needs_admin"
  eq "Post-UTME stays off sale" "$(q "select available from public.applicant_package_exams where exam = 'POST_UTME'")" "f"

  section "buying packs (sales are turned on for the tests only)"
  q "alter table public.sv_products drop constraint if exists sv_products_new_plans_off_sale; update public.sv_products set active = true where product_type in ('applicant_package', 'verification')" > /dev/null
  svc_r ot "public.sv_open_order('$T', 'applicant_complete', 'pack', 1, '$COMPLETE'::jsonb, 'tolu-complete-01', 'app')"
  eq "Tolu's Complete order opens" "$(r ot ok)" "true"
  svc "select public.sv_fulfill_payment('$(r ot reference)', 250000, 'NGN', '$GW'::jsonb)" > /dev/null
  eq "paid, it waits for its papers" "$(q "select status from public.applicant_orders where id = '$(r ot order_id)'")" "fulfilment_pending"
  PACK_T=$(q "select id from public.applicant_pack_entitlements where order_id = '$(r ot order_id)'")
  svc_r om "public.sv_open_order('$M', 'exam_package_jamb', 'pack', 1, '$JAMB_LAW'::jsonb, 'musa-jamb-0001', 'app')"
  svc "select public.sv_fulfill_payment('$(r om reference)', 115000, 'NGN', '$GW'::jsonb)" > /dev/null
  eq "a course that doesn't fit is refused at checkout" "$(svc "select public.sv_open_order('$M', 'exam_package_jamb', 'pack', 1, '$(jamb medicine biology chemistry government)'::jsonb, 'musa-jamb-0002', 'app') ->> 'reason'")" "course_needs_subject"

  section "reading a pack: the exact exam, subject and owned years"
  eq "Tolu gets owned English years only (2021 checked; 2020 unchecked)" "$(as $T "select string_agg(distinct year::text, ',') from public.applicant_pack('JAMB', 'english', null, null, 100)")" "2021"
  eq "all of 2021's checked questions" "$(as $T "select count(*) from public.applicant_pack('JAMB', 'english', 2021, null, 100)")" "12"
  has "a year he doesn't own is refused" "$(try_as $T "select count(*) from public.applicant_pack(''JAMB'', ''english'', 2019)")" "42501:not_covered"
  has "a subject he doesn't own is refused" "$(try_as $T "select count(*) from public.applicant_pack(''JAMB'', ''government'', null)")" "42501:not_covered"
  has "an exam he doesn't own is refused" "$(try_as $T "select count(*) from public.applicant_pack(''NECO'', ''economics'', null)")" "42501:not_covered"
  has "no free path: Funmi gets nothing from applicant_pack" "$(try_as $F "select count(*) from public.applicant_pack(''JAMB'', ''english'', null, null, 10, true)")" "42501:not_covered"
  eq "explanations come with a pack that includes them" "$(as $T "select count(*) from public.applicant_pack('JAMB', 'english', 2021, null, 100) where explanation is not null")" "3"
  eq "Musa's JAMB package covers his course" "$(as $M "select count(*) from public.applicant_pack('JAMB', 'english', 2021, null, 100)")" "12"
  eq "an old pass reads any year, checked questions only" "$(as $L "select string_agg(distinct year::text, ',' order by year::text) from public.applicant_pack('JAMB', 'english', null, null, 100)")" "2019,2021"
  eq "the bank counts what students can be shown" "$(as $F "select questions from public.applicant_bank_subjects('JAMB') where subject = 'english'")" "16"

  section "what a request may fetch from ALOC"
  eq "Tolu: his unfilled papers" "$(svc "select string_agg(year::text, ',' order by year) from public.sv_fill_candidates('$T', 'JAMB', 'english')")" "2020,2021"
  eq "Tolu: never a year he doesn't own" "$(svc "select count(*) from public.sv_fill_candidates('$T', 'JAMB', 'english', 2019)")" "0"
  eq "Funmi owns nothing to fetch" "$(svc "select count(*) from public.sv_fill_candidates('$F', 'JAMB', 'english')")" "0"
  eq "a free drill may fetch one paper" "$(svc "select count(*) from public.sv_fill_candidates('$F', 'JAMB', 'english', null, 'free', 5)")" "1"
  eq "an old pass may fetch any verified paper still on sale (2019-2021, not 2015)" "$(svc "select string_agg(year::text, ',' order by year) from public.sv_fill_candidates('$L', 'JAMB', 'english', null, 'owned', 10)")" "2019,2020,2021"

  section "preparing a paid pack"
  svc_r pp "public.sv_pack_papers('$T', '$PACK_T')"
  eq "Tolu's pack lists its papers" "$(q "select jsonb_array_length(v -> 'papers') from sv_test.r where k = 'pp'")" "6"
  eq "someone else can't see it" "$(svc "select public.sv_pack_papers('$F', '$PACK_T') ->> 'reason'")" "not_found"
  eq "nothing fetched yet: still to do" "$(svc "select public.sv_pack_settle('$PACK_T') ->> 'outcome'")" "retrying"
  # Fill four of the six papers, and fail one.
  for p in "english 2021" "biology 2021" "chemistry 2021" "physics 2019"; do
    set -- $p
    svc_r fill "public.sv_aloc_job_claim('paper', 'JAMB', '$1', $2, 'order')"
    svc "select public.sv_aloc_job_finish('$(r fill job_id)', '$(r fill lease_id)', 'done', 200)" > /dev/null
  done
  svc_r fill "public.sv_aloc_job_claim('paper', 'JAMB', 'english', 2020, 'order')"
  svc "select public.sv_aloc_job_finish('$(r fill job_id)', '$(r fill lease_id)', 'failed', 500, 'ALOC isn''t answering')" > /dev/null
  svc_r st1 "public.sv_pack_settle('$PACK_T')"
  eq "some ready, one failing: partly ready" "$(r st1 outcome)/$(r st1 ready)/$(r st1 failed)" "partial/4/1"
  eq "the order shows it and waits to retry" "$(q "select status || '/' || (next_retry_at > now()) from public.applicant_orders where id = '$(r ot order_id)'")" "partially_fulfilled/true"
  eq "the student sees each paper's state" "$(as $T "select string_agg(p ->> 'state', ',' order by p ->> 'subject', p ->> 'year') from jsonb_array_elements(public.my_applicant_packs() -> 0 -> 'papers') p")" "ready,ready,retrying,ready,ready,waiting"
  q "update public.aloc_fetch_jobs set next_attempt_at = now() - interval '1 second' where exam_type = 'JAMB' and subject = 'english' and year = 2020" > /dev/null
  for p in "JAMB english 2020" "WAEC physics 2020"; do
    set -- $p
    svc_r fill "public.sv_aloc_job_claim('paper', '$1', '$2', $3, 'order')"
    svc "select public.sv_aloc_job_finish('$(r fill job_id)', '$(r fill lease_id)', 'done', 200)" > /dev/null
  done
  eq "every paper ready: the order is active" "$(svc "select public.sv_pack_settle('$PACK_T') ->> 'order_status'")" "active"
  eq "a checked copy of 2020 replaces nothing that wasn't fetched" "$(as $T "select count(*) from public.applicant_pack('JAMB', 'english', 2020, null, 100)")" "0"

  section "the free drill, chosen by the server"
  svc_r fd0 "public.free_drill_status()"
  eq "too few questions: not counted" "$(as $F "select public.applicant_free_drill('WAEC', 'physics') ->> 'reason'")" "too_few"
  eq "the drill wasn't used up" "$(as $F "select public.free_drill_status() ->> 'used'")" "0"
  as_r $F fd1 "public.applicant_free_drill('JAMB', 'english')"
  eq "ten questions" "$(q "select jsonb_array_length(v -> 'questions') from sv_test.r where k = 'fd1'")" "10"
  eq "only checked questions" "$(q "select count(*) from sv_test.r, jsonb_array_elements(v -> 'questions') x where k = 'fd1' and (x ->> 'year')::int = 2020")" "0"
  eq "explanations for the first two only" "$(q "select count(*) from sv_test.r, jsonb_array_elements(v -> 'questions') with ordinality x(e, n) where k = 'fd1' and e ->> 'explanation' is not null and n > 2")" "0"
  as_r $F fd2 "public.applicant_free_drill('JAMB', 'english')"
  eq "asked again: the same questions" "$(q "select (select v -> 'questions' from sv_test.r where k = 'fd1') = (select v -> 'questions' from sv_test.r where k = 'fd2')")" "t"
  eq "marked as a repeat" "$(r fd2 repeat)" "true"
  eq "another subject the same day: used" "$(as $F "select public.applicant_free_drill('JAMB', 'biology') ->> 'reason'")" "used"
  eq "one drill a day" "$(as $F "select public.free_drill_status() ->> 'used'")" "1"
  eq "the status names the drill" "$(as $F "select public.free_drill_status() ->> 'subject'")" "english"
  eq "IJMB with too few, topped up by AI" "$(as $T "select (x ->> 'ok') || '/' || jsonb_array_length(x -> 'questions') || '/' || (x ->> 'need_ai') from public.applicant_free_drill('IJMB', 'biology', true) x")" "true/3/7"
  has "visitors can't start one" "$(anon "select public.applicant_free_drill('JAMB', 'english')")" "permission denied"
  # Explanations from a free drill wait for review.
  H1=$(q "select v -> 'questions' -> 0 ->> 'question_hash' from sv_test.r where k = 'fd1'")
  H9=$(q "select v -> 'questions' -> 8 ->> 'question_hash' from sv_test.r where k = 'fd1'")
  q "update public.applicant_questions set explanation = null where question_hash in ('$H1', '$H9')" > /dev/null
  eq "an explanation for a free question goes to review" "$(as $F "select public.fill_applicant_explanation('$H1', 'Step one, then step two, then the answer.')")" "t"
  eq "not into the bank yet" "$(q "select explanation is null from public.applicant_questions where question_hash = '$H1'")" "t"
  eq "only for the first two free questions" "$(as $F "select public.fill_applicant_explanation('$H9', 'Step one, then step two, then the answer.')")" "f"

  section "the UTME mock"
  has "Musa's JAMB package has no mock" "$(try_as $M "select count(*) from public.applicant_utme_mock(array[''literature'', ''government'', ''crs''])")" "42501:needs_complete"
  eq "Tolu's mock: his subjects and years" "$(as $T "select string_agg(subject || ':' || n, ',' order by subject) from (select subject, count(*) n from public.applicant_utme_mock(array['biology', 'chemistry', 'physics']) group by subject) x")" "biology:12,chemistry:12,english:12,physics:12"
  eq "never a year he doesn't own" "$(as $T "select count(*) from public.applicant_utme_mock(array['biology', 'chemistry', 'physics']) where subject = 'physics' and year <> 2019")" "0"
  has "a subject his packs don't cover" "$(try_as $T "select count(*) from public.applicant_utme_mock(array[''biology'', ''chemistry'', ''mathematics''])")" "42501:subject_not_owned"
  has "three subjects besides English" "$(try_as $T "select count(*) from public.applicant_utme_mock(array[''biology'', ''chemistry''])")" "P0001:mock_subjects"
  eq "an old pass takes the mock from any year, checked questions only (12 + 4)" "$(as $L "select count(*) from public.applicant_utme_mock(array['biology', 'chemistry', 'physics']) where subject = 'english'")" "16"

  section "submissions and review"
  SUB='[{"subject":"biology","question_text":"Which organelle makes ATP?","option_a":"Nucleus","option_b":"Mitochondrion","option_c":"Ribosome","option_d":"Vacuole","correct_option":"b","source":"ai"},
        {"subject":"biology","question_text":"Broken","option_a":"x","correct_option":"a"}]'
  as_r $F s1 "public.submit_applicant_questions('IJMB', '$SUB'::jsonb)"
  eq "a good question waits for review, a broken one is skipped" "$(r s1 queued)/$(r s1 skipped)" "1/1"
  as_r $F s2 "public.submit_applicant_questions('IJMB', '$SUB'::jsonb)"
  eq "the same question isn't queued twice" "$(r s2 queued)/$(r s2 known)" "0/1"
  eq "it isn't in the bank" "$(q "select count(*) from public.applicant_questions where question_text = 'Which organelle makes ATP?'")" "0"
  eq "Funmi sees her submission" "$(as $F "select count(*) from public.applicant_question_submissions where submitted_by = '$F' and kind = 'question'")" "1"
  eq "Tolu doesn't" "$(as $T "select count(*) from public.applicant_question_submissions where kind = 'question'")" "0"
  has "only admins review" "$(try_as $F "select * from public.applicant_submissions_for_review()")" "42501"
  SID=$(as $A "select id from public.applicant_submissions_for_review() where kind = 'question'")
  eq "an admin approves it" "$(as $A "select public.review_applicant_submission('$SID', true) ->> 'in_bank'")" "true"
  eq "approved, it's a checked AI question" "$(q "select is_ai_generated || '/' || (verified_at is not null) || '/' || source from public.applicant_questions where question_text = 'Which organelle makes ATP?'")" "true/true/ai"
  EID=$(as $A "select id from public.applicant_submissions_for_review() where kind = 'explanation'")
  eq "an admin turns down the explanation" "$(as $A "select public.review_applicant_submission('$EID', false, 'Too short') ->> 'status'")" "rejected"
  eq "a rejected explanation never reaches the bank" "$(q "select explanation is null from public.applicant_questions where question_hash = '$H1'")" "t"
  eq "the queue is empty" "$(as $A "select count(*) from public.applicant_submissions_for_review()")" "0"

  section "Verified User and Verified Institution"
  svc_r v1 "public.sv_open_order('$V', 'verified_user', 'verification', 1, '{\"display_name\":\"Victor A.\"}'::jsonb, 'victor-verify-01', 'app')"
  eq "Victor's order opens at ₦30,000" "$(r v1 total_kobo)" "3000000"
  eq "one at a time" "$(svc "select public.sv_open_order('$V', 'verified_user', 'verification', 2, '{}'::jsonb, 'victor-verify-02', 'app') ->> 'reason'")" "bad_quantity"
  eq "an institution needs its name" "$(svc "select public.sv_open_order('$I', 'verified_institution', 'verification', 1, '{}'::jsonb, 'ife-verify-0001', 'app') ->> 'reason'")" "display_name_required"
  svc_r vi "public.sv_open_order('$I', 'verified_institution', 'verification', 1, '{\"display_name\":\"Lokoja Tutors\",\"school_id\":\"ful-lokoja\"}'::jsonb, 'ife-verify-0002', 'app')"
  eq "with its name: ₦50,000" "$(r vi total_kobo)" "5000000"
  eq "a short payment fails" "$(svc "select public.sv_fulfill_payment('$(r v1 reference)', 100, 'NGN', '$GW'::jsonb) ->> 'reason'")" "amount_mismatch"
  svc_r vp "public.sv_fulfill_payment('$(r v1 reference)', 3000000, 'NGN', '$GW'::jsonb)"
  eq "paid: a request waits for review" "$(q "select status || '/' || tier || '/' || display_name from public.account_verifications where payment_reference = '$(r v1 reference)'")" "pending/user/Victor A."
  eq "the order is done" "$(q "select status from public.applicant_orders where id = '$(r v1 order_id)'")" "active"
  eq "Paystack again: nothing twice" "$(svc "select public.sv_fulfill_payment('$(r v1 reference)', 3000000, 'NGN', '$GW'::jsonb) ->> 'already'")" "true"
  eq "a second paid request is refused" "$(svc "select public.sv_open_order('$V', 'verified_user', 'verification', 1, '{}'::jsonb, 'victor-verify-03', 'app') ->> 'reason'")" "verification_pending"
  VID=$(q "select id from public.account_verifications where user_id = '$V'")
  has "only admins approve" "$(try_as $V "select public.review_account_verification(''$VID'', true)")" "42501"
  as $A "select public.review_account_verification('$VID', true, 'Checked')" > /dev/null
  eq "approved for 365 days" "$(q "select status || '/' || (expires_at::date - now()::date) from public.account_verifications where id = '$VID'")" "approved/365"
  eq "the badge shows" "$(q "select public.verification_tier('$V')")" "user"
  eq "the other tier is refused while this one lasts" "$(svc "select public.sv_open_order('$V', 'verified_institution', 'verification', 1, '{\"display_name\":\"V Co\"}'::jsonb, 'victor-verify-04', 'app') ->> 'reason'")" "verified_other_tier"
  svc_r v2 "public.sv_open_order('$V', 'verified_user', 'verification', 1, '{}'::jsonb, 'victor-renew-001', 'app')"
  svc "select public.sv_fulfill_payment('$(r v2 reference)', 3000000, 'NGN', '$GW'::jsonb)" > /dev/null
  eq "a renewal adds 365 days to the end" "$(q "select expires_at::date - now()::date from public.account_verifications where id = '$VID'")" "730"
  eq "refunding the renewal takes them back" "$(svc "select public.sv_refund_order('$(r v2 reference)', null, 'rf-renew-1') ->> 'verifications_changed'")/$(q "select expires_at::date - now()::date from public.account_verifications where id = '$VID'")" "1/365"
  eq "refunding the first payment revokes the badge" "$(svc "select public.sv_refund_order('$(r v1 reference)', null, 'rf-first-1') ->> 'verifications_changed'")/$(q "select status from public.account_verifications where id = '$VID'")" "1/revoked"
  eq "a refund repeat changes nothing" "$(svc "select public.sv_refund_order('$(r v1 reference)', null, 'rf-first-1') ->> 'already'")" "true"
  svc "select public.sv_fulfill_payment('$(r vi reference)', 5000000, 'NGN', '$GW'::jsonb)" > /dev/null
  eq "Ife's institution request names the school" "$(q "select tier || '/' || display_name || '/' || school_id from public.account_verifications where user_id = '$I'")" "institution/Lokoja Tutors/ful-lokoja"
  eq "a refund of a waiting request turns it down" "$(svc "select public.sv_refund_order('$(r vi reference)', null, 'rf-ife-1') ->> 'verifications_changed'")/$(q "select status from public.account_verifications where user_id = '$I'")" "1/rejected"

  section "the Paystack page is kept for a retry"
  eq "an https page is kept" "$(svc "update public.payment_transactions set authorization_url = 'https://checkout.paystack.com/abc' where reference = '$(r ot reference)' returning 1")" "1"
  has "anything else is refused" "$(svc "update public.payment_transactions set authorization_url = 'javascript:alert(1)' where reference = '$(r ot reference)'")" "payment_transactions_authorization_url_check"
}

for kind in fresh live; do
  build "sv_step2_$kind" "$kind" || continue
  apply "$NEW" 1
  apply "$NEW" 2
  seed
  checks
  before=$(q "select (select count(*) from public.applicant_questions) || '/' || (select count(*) from public.aloc_fetch_jobs) || '/' || (select count(*) from public.applicant_question_submissions) || '/' || (select count(*) from public.account_verifications)")
  apply "$NEW" 3
  eq "running it again keeps every row" "$(q "select (select count(*) from public.applicant_questions) || '/' || (select count(*) from public.aloc_fetch_jobs) || '/' || (select count(*) from public.applicant_question_submissions) || '/' || (select count(*) from public.account_verifications)")" "$before"
  has "and the bank stays closed" "$(as $T "select count(*) from public.applicant_questions")" "permission denied"
done

echo
echo "$passes passed, $fails failed"
[ "$fails" -eq 0 ]
