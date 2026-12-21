-- School Vault: every payment status the payment functions write, and payment rows kept to their
-- owners.
--
-- Run after 20261216120000_applicant_workspace.sql (it uses its tables and sv_fulfill_payment):
-- the Supabase deploy workflow runs it (GitHub → Actions → Supabase deploy), or paste this whole
-- file into the SQL Editor and press Run. It is safe to run again.
--
-- What it does:
-- * payment_transactions_status_check allows every status the payment functions write. A project
--   that had payment_transactions before 20261216 kept its own rule, which allowed only pending,
--   success and failed and so refused the rest:
--     pending                paystack-init: the payment has started
--     init_failed            paystack-init: Paystack wouldn't start it
--     failed, abandoned,     paystack-init ("I've paid, check now"): Paystack's own result
--       reversed
--     success                sv_fulfill_payment, called by paystack-init and paystack-webhook:
--                            paid, and the pass added or the codes made
--     amount_mismatch        sv_fulfill_payment: Paystack took a different amount or currency
--     paid_unknown_product   sv_fulfill_payment: paid, for no pass the app knows
--   Any other rule on the status column alone gives way to this one. Payments saved earlier with
--   a status outside the list stay as they are, and the rule then checks new and changed ones.
-- * A student reads only their own payments and passes, and only the access codes they bought or
--   redeemed, whatever other policies these tables have: each table gets an owner-only policy
--   that every other policy must also pass (a restrictive policy). Older policies that let
--   everyone, anon or authenticated users in are removed; the app's own ("sv: …") stay.
-- * Students can only read these tables; the payment functions and the database's own functions
--   write them. Rights given to PUBLIC are taken back too.
-- * A view over these tables that students can read now runs with the reader's rights
--   (security_invoker), so it shows them only their own rows. Students can't read a materialized
--   view over them at all.
-- The Supabase deploy workflow's summary, written before this file runs, lists the older policies
-- with what they allowed, and any function that runs with its owner's rights, reads these tables
-- and can be called by students.

do $$
begin
  if to_regprocedure('public.sv_fulfill_payment(text, bigint, text, jsonb)') is null then
    raise exception 'Run 20261216120000_applicant_workspace.sql first, then this file.';
  end if;
end $$;

-- ---------------------------------------------------------------------------------------------
-- 1. Payment statuses

-- Other rules on the status column alone: payment_transactions_status_check below replaces them.
do $$
declare
  k record;
begin
  for k in
    select c.conname
      from pg_catalog.pg_constraint c
      join pg_catalog.pg_attribute a on a.attrelid = c.conrelid and a.attname = 'status'
     where c.conrelid = 'public.payment_transactions'::regclass
       and c.contype = 'c'
       and c.conkey = array[a.attnum]
       and c.conname <> 'payment_transactions_status_check'
  loop
    execute format('alter table public.payment_transactions drop constraint %I', k.conname);
  end loop;
end $$;

alter table public.payment_transactions drop constraint if exists payment_transactions_status_check;

alter table public.payment_transactions add constraint payment_transactions_status_check check (status in (
  'pending', 'init_failed', 'failed', 'abandoned', 'reversed', 'success', 'amount_mismatch', 'paid_unknown_product'
)) not valid;

-- Payments saved so far are checked too, unless one has a status outside the list.
do $$
begin
  alter table public.payment_transactions validate constraint payment_transactions_status_check;
exception when check_violation then
  raise notice 'Some payments saved earlier have a status outside the list. They stay as they are; the rule checks new and changed payments.';
end $$;

-- ---------------------------------------------------------------------------------------------
-- 2. Each student sees only their own rows

-- Owner-only rules. A restrictive policy has to pass as well as a permissive one, so no other
-- policy on these tables, older or newer, can show a student someone else's rows.
drop policy if exists "sv: only your own payments" on public.payment_transactions;
create policy "sv: only your own payments"
  on public.payment_transactions as restrictive for all to anon, authenticated
  using (user_id::text = (select auth.uid())::text)
  with check (user_id::text = (select auth.uid())::text);

drop policy if exists "sv: only your own passes" on public.user_entitlements;
create policy "sv: only your own passes"
  on public.user_entitlements as restrictive for all to anon, authenticated
  using (user_id::text = (select auth.uid())::text)
  with check (user_id::text = (select auth.uid())::text);

drop policy if exists "sv: only codes you bought or redeemed" on public.access_codes;
create policy "sv: only codes you bought or redeemed"
  on public.access_codes as restrictive for all to anon, authenticated
  using (created_by_user_id::text = (select auth.uid())::text or redeemed_by_user_id::text = (select auth.uid())::text)
  with check (created_by_user_id::text = (select auth.uid())::text or redeemed_by_user_id::text = (select auth.uid())::text);

-- Older permissive policies for everyone, anon or authenticated users. The app's own ("sv: …")
-- give students what they need; policies for other roles stay.
do $$
declare
  p record;
begin
  for p in
    select pol.polname, c.relname
      from pg_catalog.pg_policy pol
      join pg_catalog.pg_class c on c.oid = pol.polrelid
      join pg_catalog.pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public'
       and c.relname in ('payment_transactions', 'access_codes', 'user_entitlements')
       and pol.polpermissive
       and pol.polname not like 'sv: %'
       and (0::oid = any (pol.polroles) or exists (
             select 1 from pg_catalog.pg_roles r
              where r.oid = any (pol.polroles) and r.rolname in ('anon', 'authenticated')))
  loop
    execute format('drop policy %I on public.%I', p.polname, p.relname);
  end loop;
end $$;

-- Students only read these tables.
revoke all on public.user_entitlements, public.payment_transactions, public.access_codes
  from public, anon, authenticated;
grant select on public.user_entitlements, public.payment_transactions, public.access_codes to authenticated;

-- A view runs with its owner's rights unless it says otherwise, and that skips the policies
-- above. A view over these tables (directly or through other views) that students can read now
-- runs with the reader's rights; before Postgres 15, and for a materialized view, which has no
-- policies, students lose access to it instead.
do $$
declare
  v record;
begin
  for v in
    with recursive reads (oid) as (
      select c.oid
        from pg_catalog.pg_class c
       where c.oid in ('public.payment_transactions'::regclass, 'public.access_codes'::regclass,
                       'public.user_entitlements'::regclass)
      union
      select rw.ev_class
        from reads
        join pg_catalog.pg_depend d
          on d.refobjid = reads.oid
         and d.refclassid = 'pg_catalog.pg_class'::regclass
         and d.classid = 'pg_catalog.pg_rewrite'::regclass
        join pg_catalog.pg_rewrite rw on rw.oid = d.objid
       where rw.ev_class <> reads.oid
    )
    select n.nspname, c.relname, c.relkind
      from reads
      join pg_catalog.pg_class c on c.oid = reads.oid
      join pg_catalog.pg_namespace n on n.oid = c.relnamespace
     where c.relkind in ('v', 'm')
       and exists (
             select 1 from pg_catalog.pg_roles r
              where r.rolname in ('anon', 'authenticated')
                and pg_catalog.has_any_column_privilege(r.oid, c.oid, 'select'))
  loop
    if v.relkind = 'v' and current_setting('server_version_num')::integer >= 150000 then
      execute format('alter view %I.%I set (security_invoker = true)', v.nspname, v.relname);
    else
      execute format('revoke all on %I.%I from public, anon, authenticated', v.nspname, v.relname);
    end if;
  end loop;
end $$;

notify pgrst, 'reload schema';
