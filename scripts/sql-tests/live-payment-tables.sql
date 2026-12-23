-- The live project's three payment tables as its schema export of 22 Dec 2026 shows them, before
-- 20261216 added to them: columns, types, defaults, constraints, indexes and policies (layout only,
-- no rows). Nullability isn't in the export: columns only the live project has are nullable here,
-- the rest follow the repo. step1-packages.sh loads this after 20261215 and before 20261216, so
-- the migrations are tested on tables shaped like the live ones as well as on a fresh install.
create table public.payment_transactions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete cascade,
  reference text not null unique,
  amount_kobo integer not null check (amount_kobo > 0),
  currency text default 'NGN',
  status text default 'pending' check (status in ('pending', 'success', 'failed')),
  product_type text,
  entitlement_key text,
  email text,
  raw_event jsonb,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);
create index idx_tx_user on public.payment_transactions (user_id);

create table public.access_codes (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  status text default 'unused' check (status in ('unused', 'redeemed', 'revoked')),
  entitlement_key text,
  product_type text,
  batch_label text,
  issued_to_user_id uuid references auth.users (id) on delete set null,
  created_by_user_id uuid references auth.users (id) on delete set null,
  redeemed_by_user_id uuid references auth.users (id) on delete set null,
  redeemed_at timestamptz,
  transaction_reference text references public.payment_transactions (reference),
  expires_at timestamptz,
  created_at timestamptz default now()
);
create index idx_codes_tx_ref on public.access_codes (transaction_reference);
create index idx_codes_user on public.access_codes (issued_to_user_id);

create table public.user_entitlements (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete cascade,
  entitlement_key text,
  source_code_id uuid references public.access_codes (id) on delete set null,
  activated_at timestamptz default now(),
  expires_at timestamptz,
  active boolean default true,
  unique (user_id, entitlement_key)
);
create index idx_entitlements_user on public.user_entitlements (user_id, active);

-- What a table made in the SQL Editor gets.
grant all on public.user_entitlements, public.payment_transactions, public.access_codes to anon, authenticated, service_role;
alter table public.user_entitlements enable row level security;
alter table public.payment_transactions enable row level security;
alter table public.access_codes enable row level security;
create policy "Users view own transactions" on public.payment_transactions for select using (auth.uid() = user_id);
create policy "Users view own entitlements" on public.user_entitlements for select using (auth.uid() = user_id);
create policy "Users view own issued or redeemed codes" on public.access_codes for select
  using (auth.uid() = issued_to_user_id or auth.uid() = redeemed_by_user_id);
