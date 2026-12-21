-- School Vault: the link rules for campus profiles too.
--
-- Run after 20261222120000_post_and_chat_link_rules.sql (it uses its content_link_rule): the
-- Supabase deploy workflow runs it (GitHub → Actions → Supabase deploy), or paste this whole file
-- into the SQL Editor and press Run. It is safe to run again.
--
-- What it does:
-- * The text a student writes in their profile refuses a payment, checkout or shortened link (the
--   sites in link_rules), read the same way as in posts and chats: their name, About you (bio),
--   school name, faculty, department and level.
--   - refused: "https://paystack.com/pay/x", "paystack.com/pay/x", "www.paystack.com", "bit.ly/x";
--   - fine: account numbers, phone numbers, email addresses, Google Maps and WhatsApp links, and a
--     site's bare name used in a sentence ("I paid on paystack.com").
-- * A new profile is checked whole. A change is checked only in the text that changed, so a
--   profile saved before this file ran can still change its photo, school or level. The app asks
--   the student to take an older link out when they next edit their profile.
-- * Profiles saved before this file ran are not changed.

do $$
begin
  if to_regprocedure('public.content_link_rule(text, text[])') is null then
    raise exception 'Run 20261222120000_post_and_chat_link_rules.sql first, then this file.';
  end if;
end $$;

-- Refuses a profile whose new or changed text has such a link. Its hints (profile_link_checkout,
-- profile_link_shortener, profile_link_invalid) let the app word the refusal for a profile.
create or replace function public.profile_link_rules()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  texts text[] := array[new.display_name, new.bio, new.school_name, new.faculty, new.department, new.level];
  was text[];
  rule text;
begin
  if tg_op = 'UPDATE' then
    was := array[old.display_name, old.bio, old.school_name, old.faculty, old.department, old.level];
    for i in 1 .. array_length(texts, 1) loop
      if texts[i] is not distinct from was[i] then
        texts[i] := null;
      end if;
    end loop;
  end if;
  rule := public.content_link_rule(null, texts);
  if rule = 'checkout' then
    raise exception 'Payment and checkout links can''t go in a profile.' using errcode = 'P0001', hint = 'profile_link_checkout';
  elsif rule = 'shortener' then
    raise exception 'Shortened links can''t go in a profile: use the full web address.' using errcode = 'P0001', hint = 'profile_link_shortener';
  elsif rule is not null then
    raise exception 'That web address can''t be checked.' using errcode = 'P0001', hint = 'profile_link_invalid';
  end if;
  return new;
end $$;

drop trigger if exists profiles_link_rules on public.profiles;
create trigger profiles_link_rules before insert or update of display_name, bio, school_name, faculty, department, level on public.profiles
  for each row execute function public.profile_link_rules();

revoke execute on function public.profile_link_rules() from public, anon, authenticated;

notify pgrst, 'reload schema';
