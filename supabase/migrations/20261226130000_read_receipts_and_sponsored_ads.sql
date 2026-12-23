-- School Vault: read receipts for private messages, and the first tables for verified accounts
-- and sponsored ads (Step 1 of the packages upgrade).
--
-- Run after 20261226120000_applicant_orders_and_packs.sql (its sv_products rows hold the
-- verification prices): the Supabase deploy workflow runs it (GitHub → Actions → Supabase deploy),
-- or paste this whole file into the SQL Editor and press Run. It is safe to run again.
--
-- What it does:
-- * Private messages: public.direct_messages (there is no table called "messages") keeps read_at,
--   when the other student read the message, and stays in the supabase_realtime publication so a
--   sender's "Seen" can update live. Both were added on 10 Dec with mark_conversation_read(); this
--   only makes sure they're there.
-- * account_verifications: a Verified User (₦30,000) or Verified Institution (₦50,000) request
--   and its review. The prices are the verified_user and verified_institution rows in
--   sv_products, off sale. Nothing in the app asks for one yet; an admin approves one in the
--   Table Editor by setting status to approved. A verification lasts 365 days (the tier's
--   validity_days) from that approval, whatever packages the account has: approved_at and
--   expires_at are filled in as it is approved.
-- * sponsored_ads: ads from verified accounts. Only an account with an approved, unexpired
--   verification can add or edit one; owners write drafts and send them for review, and only an
--   admin approves (review_sponsored_ad). Students see approved ads while they run. Links follow
--   the same rules as posts and chats: no payment, checkout or shortened links.
-- Rollback: supabase/rollback/20261226_applicant_packages_step1.sql (see docs/applicant-packages.md).

set local lock_timeout = '15s';

do $$
begin
  if to_regclass('public.direct_messages') is null then
    raise exception 'Run 20261210120000_friends_and_private_chat.sql first: this file checks its private messages.';
  end if;
  if to_regprocedure('public.link_rule_refuse(text, text)') is null or to_regprocedure('public.is_app_admin()') is null then
    raise exception 'Run the migrations up to 20261222120000_post_and_chat_link_rules.sql first: ads use their link rules and admin list.';
  end if;
end $$;

-- ---------------------------------------------------------------------------------------------
-- 1. Read receipts

alter table public.direct_messages add column if not exists read_at timestamptz;
create index if not exists direct_messages_unread_idx
  on public.direct_messages (recipient_id, sender_id) where read_at is null;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime' and not puballtables)
     and not exists (select 1 from pg_publication_tables
                      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'direct_messages') then
    alter publication supabase_realtime add table public.direct_messages;
  end if;
end $$;

-- ---------------------------------------------------------------------------------------------
-- 2. Verified accounts

create table if not exists public.account_verifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  tier text not null check (tier in ('user', 'institution')),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'revoked')),
  -- The name shown with the badge: the institution's name, or the person's.
  display_name text check (char_length(btrim(display_name)) between 1 and 120),
  -- The institution's id in SchoolVault's school directory, when it is one.
  school_id text check (school_id ~ '^[a-z0-9][a-z0-9-]{1,99}$'),
  evidence_note text check (char_length(evidence_note) <= 1000),
  payment_reference text,
  review_note text check (char_length(review_note) <= 500),
  reviewed_by uuid references auth.users (id) on delete set null,
  reviewed_at timestamptz,
  approved_at timestamptz,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint account_verifications_institution_named check (tier <> 'institution' or display_name is not null),
  constraint account_verifications_approved_dated check (
    status <> 'approved' or (approved_at is not null and expires_at is not null and expires_at > approved_at)
  )
);
-- The same rule on a project that ran an earlier copy of this file.
alter table public.account_verifications drop constraint if exists account_verifications_approved_dated;
alter table public.account_verifications add constraint account_verifications_approved_dated check (
  status <> 'approved' or (approved_at is not null and expires_at is not null and expires_at > approved_at)
);
-- One open request or approval per account.
create unique index if not exists account_verifications_one_open
  on public.account_verifications (user_id) where status in ('pending', 'approved');

drop trigger if exists account_verifications_updated_at on public.account_verifications;
create trigger account_verifications_updated_at
  before update on public.account_verifications
  for each row execute function public.set_updated_at();

-- Approval dates the verification: it starts now and ends the tier's validity_days (365) later,
-- separate from any package. Support can still move expires_at afterwards.
create or replace function public.account_verifications_dates()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_days integer;
begin
  if new.status = 'approved' and (tg_op = 'INSERT' or old.status is distinct from 'approved') then
    select p.validity_days into v_days from public.sv_products p where p.product_key = 'verified_' || new.tier;
    new.approved_at := now();
    new.expires_at := now() + make_interval(days => coalesce(v_days, 365));
    new.reviewed_at := coalesce(new.reviewed_at, now());
  end if;
  return new;
end
$$;

drop trigger if exists account_verifications_dates on public.account_verifications;
create trigger account_verifications_dates
  before insert or update of status on public.account_verifications
  for each row execute function public.account_verifications_dates();
revoke execute on function public.account_verifications_dates() from public, anon, authenticated;

alter table public.account_verifications enable row level security;
drop policy if exists "account_verifications: own and admins read" on public.account_verifications;
create policy "account_verifications: own and admins read"
  on public.account_verifications for select to authenticated
  using (user_id = (select auth.uid()) or public.is_app_admin());
revoke all on public.account_verifications from public, anon, authenticated;
grant select on public.account_verifications to authenticated;

-- 'institution', 'user' or null: the account's approved, unexpired verification.
create or replace function public.verification_tier(p_user uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select v.tier
    from public.account_verifications v
   where v.user_id = p_user
     and v.status = 'approved'
     and (v.expires_at is null or v.expires_at > now())
   order by case v.tier when 'institution' then 0 else 1 end
   limit 1
$$;

-- ---------------------------------------------------------------------------------------------
-- 3. Sponsored ads

create table if not exists public.sponsored_ads (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  advertiser_name text not null check (char_length(btrim(advertiser_name)) between 1 and 80),
  title text not null check (char_length(btrim(title)) between 1 and 80),
  body text not null default '' check (char_length(body) <= 300),
  link_url text check (public.link_ok(link_url)),
  image_url text check (image_url is null or (char_length(image_url) <= 500 and image_url ~ '^https://[^[:space:]"''<>]+$')),
  placement text not null default 'feed' check (placement in ('feed', 'home', 'school_hub')),
  -- Empty: every school, and every workspace.
  target_school_ids text[] not null default '{}' check (cardinality(target_school_ids) <= 50),
  target_workspaces text[] not null default '{}'
    check (target_workspaces <@ array['applicant', 'undergraduate', 'postgraduate', 'lecturer']),
  starts_at timestamptz,
  ends_at timestamptz,
  status text not null default 'draft'
    check (status in ('draft', 'pending_review', 'approved', 'rejected', 'paused', 'ended')),
  review_note text check (char_length(review_note) <= 500),
  reviewed_by uuid references auth.users (id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint sponsored_ads_dates check (ends_at is null or starts_at is null or ends_at > starts_at)
);
create index if not exists sponsored_ads_running on public.sponsored_ads (placement, starts_at) where status = 'approved';
create index if not exists sponsored_ads_owner on public.sponsored_ads (owner_id, created_at desc);

-- The same link rules as posts and chats, on the link box and the words.
create or replace function public.sponsored_ads_link_rules()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.link_rule_refuse(
    public.content_link_rule(new.link_url, array[new.advertiser_name, new.title, new.body]),
    'message'
  );
  return new;
end
$$;
drop trigger if exists sponsored_ads_link_rules on public.sponsored_ads;
create trigger sponsored_ads_link_rules
  before insert or update of advertiser_name, title, body, link_url on public.sponsored_ads
  for each row execute function public.sponsored_ads_link_rules();

drop trigger if exists sponsored_ads_updated_at on public.sponsored_ads;
create trigger sponsored_ads_updated_at
  before update on public.sponsored_ads
  for each row execute function public.set_updated_at();

alter table public.sponsored_ads enable row level security;

drop policy if exists "sponsored_ads: students see running ads" on public.sponsored_ads;
create policy "sponsored_ads: students see running ads"
  on public.sponsored_ads for select to authenticated
  using (status = 'approved' and (starts_at is null or starts_at <= now()) and (ends_at is null or ends_at > now()));
drop policy if exists "sponsored_ads: owners and admins read" on public.sponsored_ads;
create policy "sponsored_ads: owners and admins read"
  on public.sponsored_ads for select to authenticated
  using (owner_id = (select auth.uid()) or public.is_app_admin());
-- Verified accounts write their own drafts and send them for review; approving is for admins.
drop policy if exists "sponsored_ads: verified accounts add ads" on public.sponsored_ads;
create policy "sponsored_ads: verified accounts add ads"
  on public.sponsored_ads for insert to authenticated
  with check (
    owner_id = (select auth.uid())
    and public.verification_tier((select auth.uid())) is not null
    and status in ('draft', 'pending_review')
  );
-- An edit takes an approved ad out of approved: changed ads go back for review.
drop policy if exists "sponsored_ads: verified owners edit their ads" on public.sponsored_ads;
create policy "sponsored_ads: verified owners edit their ads"
  on public.sponsored_ads for update to authenticated
  using (owner_id = (select auth.uid()))
  with check (
    owner_id = (select auth.uid())
    and public.verification_tier((select auth.uid())) is not null
    and status in ('draft', 'pending_review', 'paused', 'ended')
  );
drop policy if exists "sponsored_ads: owners delete their ads" on public.sponsored_ads;
create policy "sponsored_ads: owners delete their ads"
  on public.sponsored_ads for delete to authenticated
  using (owner_id = (select auth.uid()));

revoke all on public.sponsored_ads from public, anon, authenticated;
grant select, delete on public.sponsored_ads to authenticated;
-- The review columns aren't in these lists, so only review_sponsored_ad sets them.
grant insert (advertiser_name, title, body, link_url, image_url, placement, target_school_ids,
  target_workspaces, starts_at, ends_at, status) on public.sponsored_ads to authenticated;
grant update (advertiser_name, title, body, link_url, image_url, placement, target_school_ids,
  target_workspaces, starts_at, ends_at, status) on public.sponsored_ads to authenticated;

-- An admin approves or rejects an ad waiting for review, while its owner is still verified.
create or replace function public.review_sponsored_ad(p_ad uuid, p_approve boolean, p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_app_admin() then
    return jsonb_build_object('ok', false, 'reason', 'not_admin');
  end if;
  update public.sponsored_ads a
     set status = case when p_approve then 'approved' else 'rejected' end,
         review_note = left(p_note, 500),
         reviewed_by = (select auth.uid()),
         reviewed_at = now()
   where a.id = p_ad
     and a.status = 'pending_review'
     and (not p_approve or public.verification_tier(a.owner_id) is not null);
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_waiting_for_review');
  end if;
  return jsonb_build_object('ok', true, 'status', case when p_approve then 'approved' else 'rejected' end);
end
$$;

revoke execute on function
  public.verification_tier(uuid),
  public.sponsored_ads_link_rules(),
  public.review_sponsored_ad(uuid, boolean, text)
from public, anon, authenticated;
grant execute on function public.verification_tier(uuid), public.review_sponsored_ad(uuid, boolean, text) to authenticated;
grant execute on function public.verification_tier(uuid) to service_role;

notify pgrst, 'reload schema';
