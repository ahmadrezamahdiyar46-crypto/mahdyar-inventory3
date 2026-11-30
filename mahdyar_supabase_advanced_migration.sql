-- Mahdiyar advanced features migration
-- Run once in Supabase SQL Editor after backing up the project.

-- Usernames are display/login names. Existing six accounts use their department name.
alter table public.profiles add column if not exists username text;
update public.profiles set username = department where username is null or btrim(username) = '';
create unique index if not exists profiles_username_lower_uidx on public.profiles (lower(username));
grant select on public.profiles to authenticated;

-- Rich messages support normal messages, formal letters and file attachments.
alter table public.group_messages add column if not exists message_type text not null default 'message';
alter table public.group_messages add column if not exists subject text;
alter table public.group_messages add column if not exists attachments jsonb not null default '[]'::jsonb;
create index if not exists group_messages_created_at_idx on public.group_messages (created_at desc);

-- Private storage bucket for message and letter attachments.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'mahdiyar-files',
  'mahdiyar-files',
  false,
  8388608,
  array[
    'image/jpeg','image/png','image/webp','image/gif',
    'application/pdf','text/plain',
    'application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-powerpoint','application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/zip','application/x-zip-compressed'
  ]
)
on conflict (id) do update set public = false, file_size_limit = 8388608;

alter table storage.objects enable row level security;
drop policy if exists "Mahdiyar attachments authenticated read" on storage.objects;
create policy "Mahdiyar attachments authenticated read"
on storage.objects for select to authenticated
using (bucket_id = 'mahdiyar-files');

drop policy if exists "Mahdiyar attachments own folder upload" on storage.objects;
create policy "Mahdiyar attachments own folder upload"
on storage.objects for insert to authenticated
with check (bucket_id = 'mahdiyar-files' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "Mahdiyar attachments owner or admin delete" on storage.objects;
create policy "Mahdiyar attachments owner or admin delete"
on storage.objects for delete to authenticated
using (
  bucket_id = 'mahdiyar-files'
  and (
    (storage.foldername(name))[1] = auth.uid()::text
    or public.is_mahdiyar_admin()
  )
);

grant select, insert on public.group_messages to authenticated;
