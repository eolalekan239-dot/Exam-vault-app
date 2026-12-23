#!/usr/bin/env bash
# Tests the emergency undo for Step 1 (supabase/rollback/20261226_applicant_packages_step1.sql) on
# a local Postgres 16 with PostGIS and pgRouting, in two databases built as step1-packages.sh
# builds them: a fresh install and one with live-shaped payment tables and old rows.
#   1. Schema dump after 20261225, then Step 1 (with a draft order), then the undo, then a dump
#      again: the two dumps must match, and old codes, passes, payments and products stay.
#      A fresh install keeps access_codes.batch_label and issued_to_user_id, as documented.
#   2. Step 1 applies again afterwards (the undo also clears it from the deploy history).
#   3. The undo refuses, changing nothing, once a paper is verified, a question is marked
#      checked, or a verification is requested.
# Connection: the usual PGHOST, PGPORT and PGUSER (a superuser), as for step1-packages.sh.
# Local test databases only: it drops and recreates sv_rollback_fresh and sv_rollback_live.
STEP1_HELPERS_ONLY=1
source "$(cd "$(dirname "$0")" && pwd)/step1-packages.sh"
RB=$HERE/../../supabase/rollback/20261226_applicant_packages_step1.sql
OUT=$(mktemp -d)
trap 'rm -rf "$OUT"' EXIT
dump() {
  pg_dump --schema-only --no-owner -d "$DB" | grep -v -e '^--' -e '^$' -e '^\\restrict' -e '^\\unrestrict'
}
# On a fresh install Step 1 adds these two access_codes columns (the live project had them
# already) and the undo keeps them: take them out of the dump before comparing.
known() {
  python3 -I -c "
import re, sys
t = open(sys.argv[1]).read()
t = t.replace('    created_by_user_id uuid,\n    batch_label text,\n    issued_to_user_id uuid\n', '    created_by_user_id uuid\n')
t = re.sub(r'ALTER TABLE ONLY public.access_codes\n    ADD CONSTRAINT access_codes_issued_to_user_id_fkey [^\n]*\n', '', t)
sys.stdout.write(t)" "$1"
}
rows() {
  echo "$(q "select count(*) from public.access_codes")/$(q "select count(*) from public.user_entitlements")/$(q "select count(*) from public.payment_transactions")/$(q "select count(*) from public.sv_products")"
}
undo() { pg --single-transaction -f "$RB" 2>&1; }

for mode in fresh live; do
  build "sv_rollback_$mode" "$mode" > /dev/null || continue
  section "undoing Step 1"
  q "create schema if not exists supabase_migrations;
     create table if not exists supabase_migrations.schema_migrations (version text primary key, name text)" > /dev/null
  dump > "$OUT/before.sql"
  before_rows=$(rows)
  apply $NEW1 1; apply $NEW2 1
  q "insert into supabase_migrations.schema_migrations values ('20261226120000', 'step 1'), ('20261226130000', 'step 1')" > /dev/null
  svc "select public.sv_open_order('$T', 'applicant_complete', 'codes', 3, null, 'undo-draft-0001', 'web')" > /dev/null
  if out=$(undo); then ok "the undo runs"; else bad "the undo failed: $(printf '%s' "$out" | grep -m3 ERROR)"; fi
  dump > "$OUT/after.sql"
  if [ "$mode" = fresh ]; then known "$OUT/after.sql" > "$OUT/after-known.sql"; else cp "$OUT/after.sql" "$OUT/after-known.sql"; fi
  if diff -q "$OUT/before.sql" "$OUT/after-known.sql" > /dev/null; then
    ok "the schema is exactly as after 20261225 ($(wc -l < "$OUT/before.sql") lines, rights included)"
  else
    bad "the schema differs: $(diff "$OUT/before.sql" "$OUT/after-known.sql" | head -20)"
  fi
  eq "old codes, passes, payments and products are kept" "$(rows)" "$before_rows"
  eq "the deploy history forgot both files" "$(q "select count(*) from supabase_migrations.schema_migrations where version like '20261226%'")" "0"
  eq "redeem_access_code(text) is back, for signed-in students" "$(q "select string_agg(r, ',' order by r) from (values ('anon'), ('authenticated'), ('service_role')) v (r) where has_function_privilege(r, 'public.redeem_access_code(text)', 'execute')")" "authenticated,service_role"
  apply $NEW1 2; apply $NEW2 2

  section "when the undo refuses"
  q "insert into public.applicant_papers (exam_type, subject, year, verified_by) values ('JAMB', 'english', 2021, 'admin')" > /dev/null
  has "a verified past paper" "$(undo)" "verified past papers"
  eq "and nothing changed" "$(q "select count(*) from public.applicant_papers")/$(q "select count(*) from pg_proc where proname = 'reserve_access_code'")" "1/1"
  q "delete from public.applicant_papers" > /dev/null
  q "insert into public.applicant_questions (exam_type, subject, year, question_hash, question_text, option_a, option_b, option_c, option_d,
       correct_option, source, verified_at)
     values ('JAMB', 'english', 2021, repeat('a', 64), 'Question one', 'A', 'B', 'C', 'D', 'a', 'aloc', now())" > /dev/null
  has "a question marked as checked" "$(undo)" "checked questions"
  q "delete from public.applicant_questions where question_hash = repeat('a', 64)" > /dev/null
  q "insert into public.account_verifications (user_id, tier) values ('$M', 'user')" > /dev/null
  has "a verification request" "$(undo)" "1 verification requests"
done
echo
echo "$passes passed, $fails failed"
[ "$fails" -eq 0 ]
