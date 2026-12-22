-- School Vault: deleting a campus account keeps its payment records.
--
-- Run after 20261224120000_payment_status_and_isolation.sql: the Supabase deploy workflow runs it
-- (GitHub → Actions → Supabase deploy), or paste this whole file into the SQL Editor and press Run.
-- It is safe to run again.
--
-- A project that had payment_transactions before 20261216 kept its own link from
-- payment_transactions.user_id to auth.users, and in the SchoolVault project that link is
-- ON DELETE CASCADE. Deleting an account (Campus account → Delete campus account, or
-- Authentication → Users in the dashboard) then deleted the student's payment records too, and
-- failed for a student who had bought codes in bulk: each of those codes points at its payment
-- (access_codes_transaction_reference_fkey), so the payment couldn't go.
--
-- What it does:
-- * payment_transactions.user_id gets one link to auth.users, ON DELETE SET NULL, as a fresh
--   install has: deleting an account keeps its payments with the student removed, and codes
--   bought with them stay linked to them. Other links on that column are replaced, whatever their
--   name or rule.
-- * Each column of the payment tables that deleting an account empties (ON DELETE SET NULL)
--   allows null, so the delete can't fail there: the student on a payment, the buyer and the
--   redeemer of a code, and on older projects the student a code was issued to and the code a
--   pass came from.
-- Nothing else changes: a student's passes still end with their account, and codes they bought
-- keep working for whoever has them.

-- Wait at most 15 seconds for a table another session is using, so sign-ins never queue behind
-- this file. If it times out, nothing changes: run it again.
set local lock_timeout = '15s';

do $$
begin
  if to_regclass('public.payment_transactions') is null then
    raise exception 'Run 20261216120000_applicant_workspace.sql first, then this file.';
  end if;
end $$;

-- ---------------------------------------------------------------------------------------------
-- 1. A payment keeps its record when the student's account is deleted

-- Every link on user_id alone, whatever its name or rule: the one below replaces them.
do $$
declare
  k record;
begin
  for k in
    select c.conname
      from pg_catalog.pg_constraint c
      join pg_catalog.pg_attribute a on a.attrelid = c.conrelid and a.attname = 'user_id'
     where c.conrelid = 'public.payment_transactions'::regclass
       and c.contype = 'f'
       and c.conkey = array[a.attnum]
  loop
    execute format('alter table public.payment_transactions drop constraint %I', k.conname);
  end loop;
end $$;

alter table public.payment_transactions alter column user_id drop not null;

alter table public.payment_transactions
  add constraint payment_transactions_user_fkey
  foreign key (user_id) references auth.users (id) on delete set null not valid;

-- Payments saved so far are checked too, unless one names an account that no longer exists.
do $$
begin
  alter table public.payment_transactions validate constraint payment_transactions_user_fkey;
exception when foreign_key_violation then
  raise notice 'Some payments name an account that no longer exists. They stay as they are; the link checks new and changed payments.';
end $$;

-- ---------------------------------------------------------------------------------------------
-- 2. Columns that deleting an account empties allow null

do $$
declare
  k record;
begin
  for k in
    select distinct n.nspname, t.relname, a.attname
      from pg_catalog.pg_constraint c
      join pg_catalog.pg_class t on t.oid = c.conrelid
      join pg_catalog.pg_namespace n on n.oid = t.relnamespace
      join pg_catalog.pg_attribute a on a.attrelid = c.conrelid and a.attnum = any (c.conkey)
     where c.contype = 'f'
       and c.confdeltype = 'n'
       and c.conrelid in ('public.payment_transactions'::regclass, 'public.access_codes'::regclass,
                          'public.user_entitlements'::regclass)
       and a.attnotnull
  loop
    execute format('alter table %I.%I alter column %I drop not null', k.nspname, k.relname, k.attname);
    raise notice '%.% now allows null, so deleting an account can''t fail on it.', k.relname, k.attname;
  end loop;
end $$;

notify pgrst, 'reload schema';
