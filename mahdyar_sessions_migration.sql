-- Mahdiyar Inventory: session history migration
-- Run once in Supabase Dashboard > SQL Editor > New query.
create table if not exists public.app_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete set null,
  department text not null,
  user_email text not null default '',
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  status text not null default 'فعال',
  created_at timestamptz not null default now()
);

create index if not exists app_sessions_started_at_idx
  on public.app_sessions (started_at desc);
create index if not exists app_sessions_user_id_idx
  on public.app_sessions (user_id);

alter table public.app_sessions enable row level security;

drop policy if exists "sessions insert own" on public.app_sessions;
create policy "sessions insert own" on public.app_sessions
for insert to authenticated
with check (
  user_id = auth.uid()
  and department = public.current_department()
  and user_email = coalesce(auth.jwt()->>'email','')
);

drop policy if exists "sessions update own" on public.app_sessions;
create policy "sessions update own" on public.app_sessions
for update to authenticated
using (user_id = auth.uid())
with check (user_id = auth.uid());

drop policy if exists "sessions read own or admin" on public.app_sessions;
create policy "sessions read own or admin" on public.app_sessions
for select to authenticated
using (user_id = auth.uid() or public.is_mahdiyar_admin());

grant select, insert, update on public.app_sessions to authenticated;
