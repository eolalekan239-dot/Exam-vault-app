-- School Vault: the Suggestions & App Reports room.
--
-- Run after 20261216120000_applicant_workspace.sql, the same way (Supabase dashboard → SQL
-- Editor → paste → Run). Safe to run again.
--
-- What it changes:
-- * The Suggestions room becomes "Suggestions & App Reports", School Vault's official room for
--   feature suggestions and bug reports. Its sort puts it first; the app pins it at the top of
--   Rooms either way.
-- * Room messages can say which part of the app they are about (chat_messages.area): applicant,
--   undergraduate, postgraduate, lecturer, help_center, payments, portals, study_tools, social,
--   ai, campus_map or other. Like the tag (feature = Suggestion, bug = Bug report), it is
--   optional and shows as a badge on the message.
--
-- To read the reports here instead of in the app:
--   select created_at, tag, area, body from public.chat_messages
--   where room_id = 'suggestions' and not hidden order by created_at desc;

insert into public.chat_rooms (id, name, description, sort) values
  ('suggestions', 'Suggestions & App Reports', 'Suggest a feature or report a bug in School Vault. The team reads every message.', -10)
on conflict (id) do update
set name = excluded.name, description = excluded.description, sort = excluded.sort;

alter table public.chat_messages add column if not exists area text;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.chat_messages'::regclass and conname = 'chat_messages_area_check'
  ) then
    alter table public.chat_messages
      add constraint chat_messages_area_check check (
        area is null or area in (
          'applicant', 'undergraduate', 'postgraduate', 'lecturer', 'help_center', 'payments',
          'portals', 'study_tools', 'social', 'ai', 'campus_map', 'other'
        )
      );
  end if;
end $$;

create index if not exists chat_messages_area_idx on public.chat_messages (room_id, area, created_at desc) where area is not null;

grant insert (area) on public.chat_messages to authenticated;
