alter table public.lesson_sessions
  add column if not exists is_available boolean not null default true;

create table if not exists public.lesson_session_progress (
  user_id uuid not null references auth.users(id) on delete cascade,
  session_id uuid not null references public.lesson_sessions(id) on delete cascade,
  completed_at timestamptz not null default now(),
  primary key (user_id, session_id)
);

create index if not exists lesson_session_progress_session_id_idx
  on public.lesson_session_progress (session_id);

alter table public.lesson_session_progress enable row level security;

drop policy if exists lesson_session_progress_select_own on public.lesson_session_progress;
create policy lesson_session_progress_select_own
  on public.lesson_session_progress
  for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists lesson_session_progress_insert_own on public.lesson_session_progress;
create policy lesson_session_progress_insert_own
  on public.lesson_session_progress
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists lesson_session_progress_update_own on public.lesson_session_progress;
create policy lesson_session_progress_update_own
  on public.lesson_session_progress
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

grant select, insert, update on public.lesson_session_progress to authenticated;
