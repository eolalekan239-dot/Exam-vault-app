-- School Vault: an optional relationship status in a campus profile's About you.
--
-- Run after 20261228130000_study_mode.sql: the Supabase deploy workflow runs it (GitHub →
-- Actions → Supabase deploy), or paste this whole file into the SQL Editor and press Run. It is
-- safe to run again.
--
-- What it does:
-- * Adds `profiles.relationship_status`: 'single', 'in_relationship', 'prefer_not_to_say', or
--   empty (null), which is what every existing profile starts with. Nothing else changes, and a
--   profile can always be saved without it.
-- * Students can set, change and clear their own (the same column rights as the rest of their
--   profile). Who can read it is the same as the rest of About you: signed-in students, through
--   the existing profile policy. Signed-out visitors can't. It isn't added to the feed's author
--   columns or to anything else that lists students.

alter table public.profiles add column if not exists relationship_status text;

alter table public.profiles drop constraint if exists profiles_relationship_status_check;
alter table public.profiles add constraint profiles_relationship_status_check
  check (relationship_status is null or relationship_status in ('single', 'in_relationship', 'prefer_not_to_say'));

grant insert (relationship_status) on public.profiles to authenticated;
grant update (relationship_status) on public.profiles to authenticated;

notify pgrst, 'reload schema';
