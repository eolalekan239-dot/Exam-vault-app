-- School Vault: the Links & directories link rules, now for posts, comments and chats too.
--
-- Run after 20261221120000_link_safety.sql (it uses link_rules): the Supabase deploy workflow
-- runs it (GitHub → Actions → Supabase deploy), or paste this whole file into the SQL Editor and
-- press Run. It is safe to run again.
--
-- What it does:
-- * Feed posts, comments, room messages and private messages refuse a payment, checkout or
--   shortened link (the sites in link_rules), in the link box or written in the text, when they
--   are sent or edited. Only web addresses are checked:
--   - refused: "https://paystack.com/pay/x", "paystack.com/pay/x", "www.paystack.com",
--     "shop.paystack.shop", "bit.ly/x";
--   - fine: account numbers, bank and wallet names (GTBank, Opay, Palmpay...), prices, phone
--     numbers, pickup spots, email addresses, Google Maps and WhatsApp links, and a site's
--     bare name used in a sentence ("I paid on paystack.com").
--   Posts and messages sent before this file ran are not changed.
-- * Links & directories also checks a link's title and description, not only its address. Links
--   already there with such a site in their title or description are hidden and wait for review
--   (Settings → Review links), like links whose address breaks the rules.
-- * goo.gl is no longer refused as a link shortener: Google Maps share links use it
--   (maps.app.goo.gl), and Google stopped making new goo.gl short links in 2019.
-- * A web address is read more the way a browser reads it: invisible characters are dropped,
--   and the site ends at punctuation ("(https://paystack.com)" is paystack.com).

do $$
begin
  if to_regclass('public.link_rules') is null then
    raise exception 'Run 20261221120000_link_safety.sql first, then this file.';
  end if;
end $$;

delete from public.link_rules where host = 'goo.gl';

-- ---------------------------------------------------------------------------------------
-- Reading web addresses
-- ---------------------------------------------------------------------------------------

-- Text as a browser reads a web address in it: ｆｕｌｌ-ｗｉｄｔｈ letters and dots made plain,
-- invisible characters (zero-width spaces, soft hyphens, direction marks) dropped, other spaces
-- made plain spaces, and lowercased. The app does the same (src/services/social/validate.ts).
-- Supabase databases are UTF-8; others only lowercase.
create or replace function public.link_text(body text)
returns text
language plpgsql
stable
set search_path = ''
as $$
begin
  if body is null then
    return null;
  end if;
  if current_setting('server_encoding') = 'UTF8' then
    body := normalize(body, NFKC);
    body := regexp_replace(body, '[\u00ad\u034f\u180b-\u180f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufe00-\ufe0f\ufeff]', '', 'g');
    body := regexp_replace(body, '[\u0085\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]', ' ', 'g');
    return translate(lower(body), chr(12290), '.');
  end if;
  return lower(body);
end $$;

-- The site a web address opens: without a user name or port, ending at a slash, backslash or
-- any other character a site can't have, and without a trailing dot.
-- "https://x@Pay.Paystack.com.:443\a" -> "pay.paystack.com"; "(https://paystack.com)" -> the same
-- without the bracket.
create or replace function public.link_host(url text)
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  host text := substring(public.link_text(url) from '^[a-z][a-z0-9+.-]*:[/\\]*([^/?#\\]*)');
begin
  host := regexp_replace(host, '^.*@', '');
  host := substring(host from '^[^][:space:]!"$&''()*+,:;<=>?@\\^`{|}~/#[]*');
  return nullif(rtrim(host, '.'), '');
end $$;

-- The rule a site breaks: 'checkout', 'shortener', or null. A site covers its subdomains.
create or replace function public.host_rule(site text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select r.kind from public.link_rules r
  where site = r.host or right(site, char_length(r.host) + 1) = '.' || r.host
  order by r.kind
  limit 1
$$;

-- The rule a link breaks: 'checkout', 'shortener', 'invalid' (no site the rules can read, such
-- as one written in %-codes), or null when it's fine.
create or replace function public.link_rule_of(url text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when url is null then null
    when h.site is null or h.site ~ '[%[:space:]]' then 'invalid'
    else public.host_rule(h.site)
  end
  from (select public.link_host(url) as site) h
$$;

-- The rule broken by a web address written in a piece of text, or null. It reads:
-- 1. addresses that start with http:// or https://, by the site they open ('invalid' for one
--    written in %-codes);
-- 2. addresses written without it: "site.com/page", "www.site.com", "shop.site.com". Not email
--    addresses, and not a site's bare name on its own ("site.com"), which is talk about the site
--    rather than a link to a page on it.
-- Nothing else in the text is checked, so account numbers, prices and the like always pass.
create or replace function public.text_link_rule(body text)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  t text := public.link_text(body);
  m text[];
  site text;
  rule text;
begin
  if t is null or t !~ '[.%]' then
    return null;
  end if;
  for m in select regexp_matches(t, 'https?:[^[:space:]]*', 'g') loop
    site := public.link_host(m[1]);
    continue when site is null;
    if site ~ '%' then
      return 'invalid';
    end if;
    rule := public.host_rule(site);
    if rule is not null then
      return rule;
    end if;
  end loop;
  t := regexp_replace(t, 'https?:[^[:space:]]*', ' ', 'g');
  -- m[1]: the site, starting and ending where a site can (so not inside an email address);
  -- m[2]: what follows it when that starts a page: "/", "\", ":443", "?q", "#x".
  for m in select regexp_matches(
    t,
    '(?<![a-z0-9_@-])(?<![a-z0-9_@-]\.)([a-z0-9_-]+(?:\.[a-z0-9_-]+)+)(?![a-z0-9_@-]|\.[a-z0-9_-])((?::[0-9]|[/\\]|[?#][a-z0-9_=&%-])?)',
    'g'
  ) loop
    rule := public.host_rule(m[1]);
    continue when rule is null;
    continue when m[2] = '' and exists (select 1 from public.link_rules r where r.host = m[1]);
    return rule;
  end loop;
  return null;
end $$;

-- The rule broken by a link box (`link`) or any of `texts`, the link first.
create or replace function public.content_link_rule(link text, texts text[])
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  rule text := public.link_rule_of(link);
  item text;
begin
  if rule is null and texts is not null then
    foreach item in array texts loop
      rule := public.text_link_rule(item);
      exit when rule is not null;
    end loop;
  end if;
  return rule;
end $$;

-- Refuses what breaks `rule`, with a hint the app turns into its own words. `place` is
-- 'directory' (Links & directories) or 'message' (posts, comments and chats).
create or replace function public.link_rule_refuse(rule text, place text)
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  if rule is null then
    return;
  end if;
  if place = 'directory' then
    if rule = 'checkout' then
      raise exception 'Payment and checkout links can''t go in Links & directories.' using errcode = 'P0001', hint = 'link_checkout';
    elsif rule = 'shortener' then
      raise exception 'Shortened links can''t go in Links & directories: use the full web address.' using errcode = 'P0001', hint = 'link_shortener';
    end if;
    raise exception 'That web address can''t be checked.' using errcode = 'P0001', hint = 'link_invalid';
  end if;
  if rule = 'checkout' then
    raise exception 'Payment and checkout links can''t be shared in posts or chats. Account numbers, prices and pickup spots are fine.' using errcode = 'P0001', hint = 'message_link_checkout';
  elsif rule = 'shortener' then
    raise exception 'Shortened links can''t be shared in posts or chats: use the full web address.' using errcode = 'P0001', hint = 'message_link_shortener';
  end if;
  raise exception 'That web address can''t be checked.' using errcode = 'P0001', hint = 'message_link_invalid';
end $$;

-- Kept for anything that still calls it: refuses a Links & directories address.
create or replace function public.link_rules_check(url text)
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform public.link_rule_refuse(public.link_rule_of(url), 'directory');
end $$;

-- ---------------------------------------------------------------------------------------
-- Posts, comments and chats
-- ---------------------------------------------------------------------------------------

-- One check for all four tables: the link box (posts, room and private messages), the text, and
-- a post's link title. Counters and read receipts change other columns, so they never run it.
create or replace function public.message_link_rules()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  item jsonb := to_jsonb(new);
begin
  perform public.link_rule_refuse(
    public.content_link_rule(item ->> 'link_url', array[item ->> 'body', item ->> 'link_title']),
    'message'
  );
  return new;
end $$;

drop trigger if exists posts_link_rules on public.posts;
create trigger posts_link_rules before insert or update of body, link_url, link_title on public.posts
  for each row execute function public.message_link_rules();

drop trigger if exists post_comments_link_rules on public.post_comments;
create trigger post_comments_link_rules before insert or update of body on public.post_comments
  for each row execute function public.message_link_rules();

drop trigger if exists chat_messages_link_rules on public.chat_messages;
create trigger chat_messages_link_rules before insert or update of body, link_url on public.chat_messages
  for each row execute function public.message_link_rules();

drop trigger if exists direct_messages_link_rules on public.direct_messages;
create trigger direct_messages_link_rules before insert or update of body, link_url on public.direct_messages
  for each row execute function public.message_link_rules();

-- ---------------------------------------------------------------------------------------
-- Links & directories: the title and description too
-- ---------------------------------------------------------------------------------------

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
  perform public.link_rule_refuse(public.content_link_rule(new.url, array[new.title, new.description]), 'directory');
  perform public.check_rate('link_directory', 'submitted_by', new.submitted_by, 10, interval '10 minutes');
  return new;
end $$;

drop trigger if exists link_directory_before_insert on public.link_directory;
create trigger link_directory_before_insert before insert on public.link_directory
  for each row execute function public.link_directory_before_insert();

-- A link's address, title or description can't be changed to break the rules. Reports and
-- reviews change other columns, so they never run the check.
create or replace function public.link_directory_before_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.url is distinct from old.url or new.title is distinct from old.title or new.description is distinct from old.description then
    perform public.link_rule_refuse(public.content_link_rule(new.url, array[new.title, new.description]), 'directory');
  end if;
  return new;
end $$;

drop trigger if exists link_directory_before_update on public.link_directory;
create trigger link_directory_before_update before update on public.link_directory
  for each row execute function public.link_directory_before_update();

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
      'rule', l.rule,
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
      select d.*, public.content_link_rule(d.url, array[d.title, d.description]) as rule
      from public.link_directory d
      where d.hidden or d.report_count > 0 or public.content_link_rule(d.url, array[d.title, d.description]) is not null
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
    perform public.link_rule_refuse(public.content_link_rule(item.url, array[item.title, item.description]), 'directory');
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

-- Links already shared with such a site in their title or description wait for review, hidden.
update public.link_directory set hidden = true
where not hidden and public.content_link_rule(null, array[title, description]) is not null;

-- ---------------------------------------------------------------------------------------
-- Who may call what
-- ---------------------------------------------------------------------------------------

-- Supabase lets every role call new functions, so take that back. These run only from the
-- triggers and functions above; the app keeps its own copy of the rules to explain a refusal.
revoke execute on function
  public.link_text(text),
  public.link_host(text),
  public.host_rule(text),
  public.link_rule_of(text),
  public.text_link_rule(text),
  public.content_link_rule(text, text[]),
  public.link_rule_refuse(text, text),
  public.link_rules_check(text),
  public.message_link_rules(),
  public.link_directory_before_insert(),
  public.link_directory_before_update()
from public, anon, authenticated;

revoke execute on function public.link_review_queue(), public.link_review_action(uuid, text) from public, anon;
grant execute on function public.link_review_queue(), public.link_review_action(uuid, text) to authenticated;

notify pgrst, 'reload schema';
