-- School Vault: what's in the live database before Step 1 of the packages upgrade is deployed
-- (20261226120000_applicant_orders_and_packs.sql and 20261226130000_read_receipts_and_sponsored_ads.sql).
--
-- Read only: it changes nothing. Paste it into Supabase → SQL Editor and press Run. It shows counts
-- and names of tables, products and subjects only: no student names, emails or ids. Run it here,
-- not in GitHub Actions, because this repository and its Actions logs are public.
--
-- What each section tells us:
--   1 ready      the tables and functions Step 1 builds on are there, and none of its new names
--                is taken (a table that already exists with another shape would be skipped).
--   2 products   what is on sale now, at what price.
--   3 passes     old passes by kind: active, ended, and any with no payment or code on record
--                (granted by hand?). Step 1 leaves every one of them as it is.
--   4 codes      access codes by status and kind; unused codes named for someone.
--   5 payments   payments by status and product.
--   6 bank       past questions in the shared bank by exam, subject and year (AI and hidden ones
--                left out): which years a package can honestly offer, Post-UTME included. Also
--                where they came from: a pack serves only lecturer or import rows, and rows the
--                server has checked (Step 2), never ones a student's phone added.
--   7 messages   private messages' read_at column and live updates.

select section, item, value
from (
  -- 1. ready
  select 1 as s, 'ready' as section, 'public tables' as item,
         (select string_agg(tablename, ', ' order by tablename) from pg_tables where schemaname = 'public') as value
  union all
  select 1, 'ready', 'tables Step 1 needs (missing ones listed)',
         coalesce((select string_agg(n, ', ') from unnest(array['sv_products', 'access_codes', 'payment_transactions', 'user_entitlements',
           'applicant_questions', 'access_code_attempts', 'direct_messages', 'app_admins']) n
           where to_regclass('public.' || n) is null), 'all there')
  union all
  select 1, 'ready', 'functions Step 1 needs (missing ones listed)',
         coalesce((select string_agg(f, ', ') from unnest(array['public.sv_new_access_code()',
           'public.sv_grant_entitlement(uuid, text, integer, text, text)', 'public.link_ok(text)',
           'public.content_link_rule(text, text[])', 'public.link_rule_refuse(text, text)', 'public.is_app_admin()',
           'public.set_updated_at()']) f
           where to_regprocedure(f) is null), 'all there')
  union all
  select 1, 'ready', 'Step 1 table names already taken',
         coalesce((select string_agg(n, ', ') from unnest(array['sv_bulk_tiers', 'applicant_package_exams', 'sv_legacy_pass_features',
           'applicant_orders', 'applicant_pack_entitlements', 'applicant_pack_scope', 'applicant_papers', 'account_verifications',
           'sponsored_ads']) n
           where to_regclass('public.' || n) is not null), 'none')
  union all
  select 1, 'ready', 'Step 1 function names already taken',
         coalesce((select string_agg(distinct p.proname, ', ') from pg_proc p join pg_namespace ns on ns.oid = p.pronamespace
           where ns.nspname = 'public' and p.proname in ('sv_quote', 'sv_purchase_snapshot', 'sv_open_order', 'sv_fulfill_order',
             'sv_order_fulfilment_result', 'sv_refund_order', 'sv_add_pack_scope', 'sv_has_feature', 'sv_owned_years',
             'sv_package_terms', 'sv_scope_snapshot', 'sv_paper_fill_claim', 'sv_paper_fill_done', 'sv_pack_question',
             'reserve_access_code', 'my_reserved_codes', 'verification_tier', 'review_sponsored_ad')), 'none')
  union all
  select 1, 'ready', 'access_codes columns',
         (select string_agg(column_name, ', ' order by ordinal_position) from information_schema.columns
           where table_schema = 'public' and table_name = 'access_codes')
  union all
  select 1, 'ready', 'payment references are unique (orders link to them)',
         case when exists (
           select 1 from pg_index i join pg_attribute a on a.attrelid = i.indrelid and a.attnum = i.indkey[0]
            where i.indrelid = 'public.payment_transactions'::regclass and i.indisunique and i.indnatts = 1
              and i.indpred is null and i.indexprs is null and a.attname = 'reference'
         ) then 'yes' else 'no: orders will find payments by reference without a foreign key' end

  -- 2. products
  union all
  select 2, 'products', p.product_key,
         p.price_kobo || ' kobo × ' || p.quantity || ', ' || coalesce(p.validity_days || ' days', 'no end') || ', '
         || case when p.active then 'on sale' else 'off sale' end || ', ' || p.product_type
  from public.sv_products p

  -- 3. passes
  union all
  select 3, 'passes', e.entitlement_key || ': active now', count(*) filter (where coalesce(e.active, true) and (e.expires_at is null or e.expires_at > now()))::text
  from public.user_entitlements e group by e.entitlement_key
  union all
  select 3, 'passes', e.entitlement_key || ': ended or switched off', count(*) filter (where not (coalesce(e.active, true) and (e.expires_at is null or e.expires_at > now())))::text
  from public.user_entitlements e group by e.entitlement_key
  union all
  select 3, 'passes', e.entitlement_key || ': no payment or code on record',
         count(*) filter (where to_jsonb(e) ->> 'source_code_id' is null
           and not exists (select 1 from public.payment_transactions p
                            where p.user_id::text = e.user_id::text and p.entitlement_key = e.entitlement_key and p.status = 'success')
           and not exists (select 1 from public.access_codes c
                            where c.redeemed_by_user_id::text = e.user_id::text and c.entitlement_key = e.entitlement_key))::text
  from public.user_entitlements e group by e.entitlement_key

  -- 4. codes
  union all
  select 4, 'codes', coalesce(c.entitlement_key, '(none)') || ' / ' || coalesce(c.product_type, '(none)') || ': ' || coalesce(c.status, '(none)'), count(*)::text
  from public.access_codes c group by c.entitlement_key, c.product_type, c.status
  union all
  select 4, 'codes', 'unused and named for someone', count(*)::text
  from public.access_codes c where lower(coalesce(c.status, '')) = 'unused' and to_jsonb(c) ->> 'issued_to_user_id' is not null
  union all
  select 4, 'codes', 'unused but past their end date', count(*)::text
  from public.access_codes c where lower(coalesce(c.status, '')) = 'unused' and c.expires_at <= now()
  union all
  select 4, 'codes', 'redeemed with nobody on record', count(*)::text
  from public.access_codes c where lower(coalesce(c.status, '')) = 'redeemed' and c.redeemed_by_user_id is null

  -- 5. payments
  union all
  select 5, 'payments', coalesce(to_jsonb(p) ->> 'product_key', p.entitlement_key, '(none)') || ' (' || coalesce(p.product_type, '(none)') || '): '
         || coalesce(p.status, '(none)'), count(*)::text
  from public.payment_transactions p
  group by coalesce(to_jsonb(p) ->> 'product_key', p.entitlement_key, '(none)'), p.product_type, p.status
  union all
  select 5, 'payments', 'with nobody on record', count(*)::text
  from public.payment_transactions p where p.user_id is null

  -- 6. bank
  union all
  select 6, 'bank', q.exam_type || ': questions, subjects, years',
         count(*) || ' questions, ' || count(distinct q.subject) || ' subjects, '
         || coalesce(min(q.year) || '–' || max(q.year), 'no years')
  from public.applicant_questions q
  where not coalesce(q.hidden, false) and not coalesce(q.is_ai_generated, false) and coalesce(q.source, '') <> 'ai'
  group by q.exam_type
  union all
  select 6, 'bank', q.exam_type || ' ' || q.subject,
         count(*) || ' questions; years: '
         || coalesce((select string_agg(y || ' (' || n || ')', ', ' order by y)
                        from (select q2.year y, count(*) n from public.applicant_questions q2
                               where q2.exam_type = q.exam_type and q2.subject = q.subject and q2.year is not null
                                 and not coalesce(q2.hidden, false) and not coalesce(q2.is_ai_generated, false) and coalesce(q2.source, '') <> 'ai'
                               group by q2.year) t), 'none')
  from public.applicant_questions q
  where not coalesce(q.hidden, false) and not coalesce(q.is_ai_generated, false) and coalesce(q.source, '') <> 'ai'
  group by q.exam_type, q.subject
  union all
  select 6, 'bank', q.exam_type || ': where they came from',
         string_agg(t.src || ' ' || t.n, ', ' order by t.src)
  from (select q.exam_type, coalesce(q.source, 'unknown')
                 || case when q.contributed_by is not null then ' (added from a phone)' else '' end as src,
               count(*) n
          from public.applicant_questions q
         where not coalesce(q.hidden, false)
         group by 1, 2) t
  join (select distinct exam_type from public.applicant_questions) q using (exam_type)
  group by q.exam_type

  -- 7. private messages
  union all
  select 7, 'messages', 'direct_messages has read_at',
         case when exists (select 1 from information_schema.columns
                            where table_schema = 'public' and table_name = 'direct_messages' and column_name = 'read_at') then 'yes' else 'no' end
  union all
  select 7, 'messages', 'direct_messages sends live updates',
         case when exists (select 1 from pg_publication_tables
                            where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'direct_messages') then 'yes' else 'no' end
) x
order by s, section, item;
