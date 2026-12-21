-- School Vault: safe links in Links & directories, and an in-app review for hidden links.
--
-- Run after 20261214120000_school_photos.sql (it uses app_admins and is_app_admin()): the
-- Supabase deploy workflow runs it (GitHub → Actions → Supabase deploy), or paste this whole
-- file into the SQL Editor and press Run. It is safe to run again.
--
-- What it adds:
-- * link_rules   Sites the directory refuses, checked whenever a link is added or its address
--                changes:
--                - checkout: payment, checkout and storefront pages (Paystack, Flutterwave,
--                  Stripe Checkout, PayPal, Selar, Gumroad and others). App stores don't allow
--                  an app to send people to an outside checkout, and SchoolVault's passes and
--                  codes are sold only on its own payment screen. School fee and exam
--                  registration portals (Remita and the like) are not on the list.
--                - shortener: link shorteners (bit.ly, TinyURL...), which hide where a link
--                  really goes.
--                A site covers its subdomains: paystack.com covers checkout.paystack.com. The
--                app keeps the same list (src/services/social/validate.ts) to explain a refusal
--                before saving. To refuse another site, run in the SQL Editor:
--                  insert into public.link_rules (host, kind) values ('example.com', 'checkout');
-- * Review       New links still go live as soon as they pass the rules: nothing waits for
--                approval. A link that 3 students report is hidden, as before, and now:
--                - the student who shared it gets a notification, and sees "Hidden while an
--                  admin checks it" on the link in the app;
--                - every admin gets a notification, and keeps the link (it shows again and its
--                  reports are cleared) or removes it in Settings → Review links. The student
--                  is told which.
--                Before this, a hidden link could only come back through the Table Editor.
-- * Links already in the directory that break the rules are hidden and wait for review.

do $$
begin
  if to_regclass('public.link_directory') is null then
    raise exception 'Run 20261209120000_campus_social.sql first, then this file.';
  end if;
  if to_regprocedure('public.is_app_admin()') is null then
    raise exception 'Run 20261214120000_school_photos.sql first, then this file.';
  end if;
end $$;

-- ---------------------------------------------------------------------------------------
-- The rules
-- ---------------------------------------------------------------------------------------

create table if not exists public.link_rules (
  host text primary key check (host ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'),
  kind text not null check (kind in ('checkout', 'shortener')),
  note text not null default '' check (char_length(note) <= 200),
  added_at timestamptz not null default now()
);

alter table public.link_rules enable row level security;
-- No policies: only the SQL Editor (and the functions below) read or change the rules.

-- Running the file again puts back a site from this list that was deleted from the table.
insert into public.link_rules (host, kind, note) values
  ('paystack.com', 'checkout', 'Paystack payment pages and checkout'),
  ('paystack.co', 'checkout', 'Paystack'),
  ('paystack.shop', 'checkout', 'Paystack storefronts'),
  ('flutterwave.com', 'checkout', 'Flutterwave payment links, checkout and stores'),
  ('ravepay.co', 'checkout', 'Flutterwave (Rave)'),
  ('checkout.stripe.com', 'checkout', 'Stripe Checkout'),
  ('buy.stripe.com', 'checkout', 'Stripe payment links'),
  ('donate.stripe.com', 'checkout', 'Stripe donation links'),
  ('invoice.stripe.com', 'checkout', 'Stripe invoices'),
  ('billing.stripe.com', 'checkout', 'Stripe billing'),
  ('paypal.com', 'checkout', 'PayPal'),
  ('paypal.me', 'checkout', 'PayPal.Me links'),
  ('korapay.com', 'checkout', 'Korapay checkout'),
  ('monnify.com', 'checkout', 'Monnify checkout'),
  ('squadco.com', 'checkout', 'Squad payment links'),
  ('opayweb.com', 'checkout', 'OPay checkout'),
  ('selar.co', 'checkout', 'Selar store pages'),
  ('selar.com', 'checkout', 'Selar store pages'),
  ('gumroad.com', 'checkout', 'Gumroad store pages'),
  ('gum.co', 'checkout', 'Gumroad short links'),
  ('payhip.com', 'checkout', 'Payhip store pages'),
  ('lemonsqueezy.com', 'checkout', 'Lemon Squeezy stores and checkout'),
  ('buymeacoffee.com', 'checkout', 'Buy Me a Coffee'),
  ('ko-fi.com', 'checkout', 'Ko-fi'),
  ('patreon.com', 'checkout', 'Patreon'),
  ('bit.ly', 'shortener', ''),
  ('bitly.com', 'shortener', ''),
  ('tinyurl.com', 'shortener', ''),
  ('t.co', 'shortener', ''),
  ('goo.gl', 'shortener', ''),
  ('cutt.ly', 'shortener', ''),
  ('rb.gy', 'shortener', ''),
  ('is.gd', 'shortener', ''),
  ('v.gd', 'shortener', ''),
  ('ow.ly', 'shortener', ''),
  ('buff.ly', 'shortener', ''),
  ('shorturl.at', 'shortener', ''),
  ('tiny.cc', 'shortener', ''),
  ('s.id', 'shortener', ''),
  ('t.ly', 'shortener', ''),
  ('rebrand.ly', 'shortener', ''),
  ('bl.ink', 'shortener', ''),
  ('lnkd.in', 'shortener', ''),
  ('shorte.st', 'shortener', ''),
  ('adf.ly', 'shortener', ''),
  ('ouo.io', 'shortener', '')
on conflict (host) do nothing;

-- The site a link opens, read the way a browser reads it: full-width letters and dots made
-- plain, lowercased, without a user name, port or trailing dot, and ending at a backslash as
-- well as at a slash. "https://x@Pay.Paystack.com.:443\a" -> "pay.paystack.com".
create or replace function public.link_host(url text)
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  host text := substring(url from '^[A-Za-z][A-Za-z0-9+.-]*:[/\\]*([^/?#\\]*)');
begin
  if host is null then
    return null;
  end if;
  -- ｐａｙｓｔａｃｋ．ｃｏｍ reads as paystack.com. Supabase databases are UTF-8; others skip it.
  if current_setting('server_encoding') = 'UTF8' then
    host := normalize(host, NFKC);
  end if;
  host := translate(lower(host), '。', '.');
  host := regexp_replace(host, '^.*@', '');
  host := regexp_replace(host, ':[0-9]*$', '');
  return nullif(rtrim(host, '.'), '');
end $$;

-- The rule a link breaks: 'checkout', 'shortener', 'invalid' (no site the rules can read, such
-- as one written in %-codes), or null when it can go in the directory.
create or replace function public.link_rule_of(url text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when url is null then null
    when h.host is null or h.host ~ '[%[:space:]]' then 'invalid'
    else (
      select r.kind from public.link_rules r
      where h.host = r.host or right(h.host, char_length(r.host) + 1) = '.' || r.host
      order by r.kind
      limit 1
    )
  end
  from (select public.link_host(url) as host) h
$$;

-- Refuses a link that breaks a rule, with a hint the app turns into its own words.
create or replace function public.link_rules_check(url text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  rule text := public.link_rule_of(url);
begin
  if rule = 'checkout' then
    raise exception 'Payment and checkout links can''t go in Links & directories.' using errcode = 'P0001', hint = 'link_checkout';
  elsif rule = 'shortener' then
    raise exception 'Shortened links can''t go in Links & directories: use the full web address.' using errcode = 'P0001', hint = 'link_shortener';
  elsif rule = 'invalid' then
    raise exception 'That web address can''t be checked.' using errcode = 'P0001', hint = 'link_invalid';
  end if;
end $$;

-- ---------------------------------------------------------------------------------------
-- Checking links as they are added or changed
-- ---------------------------------------------------------------------------------------

-- When an admin last kept the link: reports from before then were dealt with.
alter table public.link_directory add column if not exists reviewed_at timestamptz;

create or replace function public.link_directory_before_insert()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.submitted_by := coalesce(auth.uid(), new.submitted_by);
  new.report_count := 0;
  new.hidden := false;
  new.reviewed_at := null;
  perform public.link_rules_check(new.url);
  perform public.check_rate('link_directory', 'submitted_by', new.submitted_by, 10, interval '10 minutes');
  return new;
end $$;

-- The trigger itself was made by 20261209120000_campus_social.sql; this keeps it in place.
drop trigger if exists link_directory_before_insert on public.link_directory;
create trigger link_directory_before_insert before insert on public.link_directory
  for each row execute function public.link_directory_before_insert();

-- A link's address can't be changed to a site the rules refuse.
create or replace function public.link_directory_before_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.url is distinct from old.url then
    perform public.link_rules_check(new.url);
  end if;
  return new;
end $$;

drop trigger if exists link_directory_before_update on public.link_directory;
create trigger link_directory_before_update before update on public.link_directory
  for each row execute function public.link_directory_before_update();

-- ---------------------------------------------------------------------------------------
-- Telling people when a link is hidden
-- ---------------------------------------------------------------------------------------

alter table public.notifications drop constraint if exists notifications_type_check;
alter table public.notifications add constraint notifications_type_check
  check (type in (
    'like', 'comment', 'reply', 'system', 'friend_request', 'friend_accept', 'message',
    -- Links & directories: hidden after reports, kept or removed by an admin, and (for admins)
    -- one waiting for review. The body is the link's title.
    'link_hidden', 'link_kept', 'link_removed', 'link_review'
  ));

-- When reports hide a link (reports_after_insert), the student who shared it is told why it's
-- gone, and every admin is asked to check it.
create or replace function public.link_directory_after_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.hidden and not old.hidden then
    if new.submitted_by is not null then
      insert into public.notifications (user_id, type, body) values (new.submitted_by, 'link_hidden', left(new.title, 200));
    end if;
    insert into public.notifications (user_id, type, body)
    select a.user_id, 'link_review', left(new.title, 200)
    from public.app_admins a
    where exists (select 1 from public.profiles p where p.id = a.user_id)
      and a.user_id is distinct from new.submitted_by;
  end if;
  return new;
end $$;

drop trigger if exists link_directory_after_update on public.link_directory;
create trigger link_directory_after_update after update of hidden on public.link_directory
  for each row execute function public.link_directory_after_update();

-- ---------------------------------------------------------------------------------------
-- The review (Settings → Review links, admins only)
-- ---------------------------------------------------------------------------------------

-- Links for an admin to check: hidden ones first, then ones students reported that still show,
-- and any that break a rule added since they were shared. With each: who shared it, and the
-- reasons and notes from reports since an admin last kept it.
create or replace function public.link_review_queue()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_app_admin() then
    raise exception 'Only School Vault admins can review links.' using errcode = '42501';
  end if;
  return (
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', l.id,
      'title', l.title,
      'url', l.url,
      'category', l.category,
      'description', l.description,
      'course_code', l.course_code,
      'school_id', l.school_id,
      'created_at', l.created_at,
      'hidden', l.hidden,
      'report_count', l.report_count,
      'reviewed_at', l.reviewed_at,
      'rule', public.link_rule_of(l.url),
      'shared_by', (
        select jsonb_build_object('id', p.id, 'username', p.username, 'display_name', p.display_name)
        from public.profiles p where p.id = l.submitted_by
      ),
      'reasons', coalesce((
        select jsonb_object_agg(x.reason, x.n) from (
          select r.reason, count(*) as n from public.reports r
          where r.target_type = 'link' and r.target_id = l.id and (l.reviewed_at is null or r.created_at > l.reviewed_at)
          group by r.reason
        ) x
      ), '{}'::jsonb),
      'notes', coalesce((
        select jsonb_agg(x.details order by x.created_at desc) from (
          select r.details, r.created_at from public.reports r
          where r.target_type = 'link' and r.target_id = l.id and btrim(coalesce(r.details, '')) <> ''
            and (l.reviewed_at is null or r.created_at > l.reviewed_at)
          order by r.created_at desc
          limit 5
        ) x
      ), '[]'::jsonb)
    ) order by l.hidden desc, l.report_count desc, l.created_at desc), '[]'::jsonb)
    from (
      select * from public.link_directory d
      where d.hidden or d.report_count > 0 or public.link_rule_of(d.url) is not null
      order by d.hidden desc, d.report_count desc, d.created_at desc
      limit 200
    ) l
  );
end $$;

-- 'keep': it shows again and its reports are cleared (a link that breaks a rule can't be kept).
-- 'remove': it leaves the directory. Either way the student who shared it is told. Admins only.
create or replace function public.link_review_action(link uuid, action text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  item public.link_directory%rowtype;
begin
  if not public.is_app_admin() then
    raise exception 'Only School Vault admins can review links.' using errcode = '42501';
  end if;
  if action is null or action not in ('keep', 'remove') then
    raise exception 'Choose keep or remove.' using errcode = '22023';
  end if;
  select * into item from public.link_directory where id = link for update;
  if not found then
    raise exception 'That link is no longer in the directory.' using errcode = 'P0002';
  end if;
  if action = 'keep' then
    perform public.link_rules_check(item.url);
    update public.link_directory set hidden = false, report_count = 0, reviewed_at = now() where id = item.id;
    if item.hidden and item.submitted_by is not null then
      insert into public.notifications (user_id, type, body) values (item.submitted_by, 'link_kept', left(item.title, 200));
    end if;
  else
    delete from public.reports where target_type = 'link' and target_id = item.id;
    delete from public.link_directory where id = item.id;
    if item.submitted_by is not null then
      insert into public.notifications (user_id, type, body) values (item.submitted_by, 'link_removed', left(item.title, 200));
    end if;
  end if;
end $$;

-- ---------------------------------------------------------------------------------------
-- Links already shared that break the rules wait for review, hidden.
-- ---------------------------------------------------------------------------------------

update public.link_directory set hidden = true
where not hidden and public.link_rule_of(url) is not null;

-- ---------------------------------------------------------------------------------------
-- Who may call what
-- ---------------------------------------------------------------------------------------

revoke all on public.link_rules from anon, authenticated;

-- Supabase lets every role call new functions, so take that back. The helpers and trigger
-- functions run only from the triggers and functions above.
revoke execute on function
  public.link_host(text),
  public.link_rule_of(text),
  public.link_rules_check(text),
  public.link_directory_before_insert(),
  public.link_directory_before_update(),
  public.link_directory_after_update()
from public, anon, authenticated;

revoke execute on function public.link_review_queue(), public.link_review_action(uuid, text) from public, anon;
grant execute on function public.link_review_queue(), public.link_review_action(uuid, text) to authenticated;

notify pgrst, 'reload schema';
