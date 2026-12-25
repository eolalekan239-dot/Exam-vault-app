-- School Vault: what the question bank really holds, after Step 2 of the packages upgrade
-- (20261228120000_applicant_packages_step2.sql) is deployed.
--
-- Read only: it changes nothing. Paste it into Supabase → SQL Editor and press Run. It shows counts
-- by exam, subject and year only: no student names, emails or ids, and no question text. Run it
-- here, not in GitHub Actions, because this repository and its Actions logs are public.
--
-- What each section tells us:
--   1 exams      each package exam, whether it's open for packages, and how many verified papers
--                it has. An exam that's open with 0 papers can't be bought or redeemed yet: read
--                ALOC's list first (Settings → Question bank, admins only).
--   2 papers     verified papers per exam and subject: their years, how many are copied into the
--                bank, and how many were withdrawn.
--   3 bank       questions per exam: checked on the server (served to packs) and not yet checked
--                (copies from before Step 2, served to no one until they're checked).
--   4 sources    where checked questions came from.
--   5 copying    ALOC copy jobs by exam and state; failed ones with their last error.
--   6 review     questions sent for review (SchoolVault AI drills, lecturers), by state.
--   7 on sale    the packages and verification products, and whether each is on sale.

select section, item, value
from (
  -- 1. exams
  select 1 as s, 'exams' as section, e.exam || ' (' || e.title || ')' as item,
         case when e.available then 'open for packages' else 'not available yet' end
         || ' · ' || (select count(*) from public.applicant_papers p where p.exam_type = e.exam and p.withdrawn_at is null) || ' verified papers'
         || coalesce(' · ' || e.unavailable_reason, '') as value
  from public.applicant_package_exams e

  -- 2. papers
  union all
  select 2, 'papers', p.exam_type || ' ' || p.subject,
         count(*) filter (where p.withdrawn_at is null) || ' verified ('
         || count(*) filter (where p.withdrawn_at is null and p.filled_at is not null) || ' copied into the bank)'
         || coalesce('; years: ' || string_agg(p.year::text, ', ' order by p.year desc) filter (where p.withdrawn_at is null), '')
         || case when count(*) filter (where p.withdrawn_at is not null) > 0
                 then '; withdrawn: ' || string_agg(p.year::text, ', ' order by p.year desc) filter (where p.withdrawn_at is not null)
                 else '' end
  from public.applicant_papers p
  group by p.exam_type, p.subject

  -- 3. bank
  union all
  select 3, 'bank', q.exam_type,
         count(*) filter (where q.verified_at is not null) || ' checked, '
         || count(*) filter (where q.verified_at is null) || ' not yet checked; '
         || count(distinct q.subject) || ' subjects, '
         || coalesce(min(q.year) || '–' || max(q.year), 'no years')
  from public.applicant_questions q
  where not coalesce(q.hidden, false) and not coalesce(q.is_ai_generated, false) and coalesce(q.source, '') <> 'ai'
  group by q.exam_type

  -- 4. sources
  union all
  select 4, 'sources', t.exam_type, string_agg(t.src || ' ' || t.n, ', ' order by t.src)
  from (select q.exam_type, q.source as src, count(*) as n
          from public.applicant_questions q
         where q.verified_at is not null
         group by q.exam_type, q.source) t
  group by t.exam_type

  -- 5. copying
  union all
  select 5, 'copying', j.kind || ' ' || j.exam_type,
         string_agg(t.status || ' ' || t.n, ', ' order by t.status)
  from (select j2.kind, j2.exam_type, j2.status, count(*) as n
          from public.aloc_fetch_jobs j2
         group by j2.kind, j2.exam_type, j2.status) t
  join (select distinct kind, exam_type from public.aloc_fetch_jobs) j on j.kind = t.kind and j.exam_type = t.exam_type
  group by j.kind, j.exam_type
  union all
  select 5, 'copying', 'failed: ' || j.exam_type || ' ' || j.subject || coalesce(' ' || nullif(j.year, 0)::text, ''),
         j.attempts || ' tries; next at ' || to_char(j.next_attempt_at, 'YYYY-MM-DD HH24:MI')
         || coalesce('; HTTP ' || j.last_http_status, '') || coalesce('; ' || left(j.last_error, 120), '')
  from public.aloc_fetch_jobs j
  where j.status = 'failed'

  -- 6. review
  union all
  select 6, 'review', r.kind || ' ' || r.status, count(*)::text
  from public.applicant_question_submissions r
  group by r.kind, r.status

  -- 7. on sale
  union all
  select 7, 'on sale', p.product_key,
         case when p.active then 'on sale' else 'off sale' end || ' · ₦' || to_char(p.price_kobo / 100.0, 'FM999,999,990')
  from public.sv_products p
  where p.product_type in ('applicant_package', 'verification')
) t
order by s, item;
