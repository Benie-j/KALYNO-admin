create table if not exists public.student_streaks (
  user_id uuid primary key references auth.users(id) on delete cascade,
  streak integer not null default 0 check (streak >= 0),
  last_completion_day bigint not null default -1,
  updated_at timestamptz not null default now()
);

alter table public.student_streaks enable row level security;

drop policy if exists "Students can read own streak" on public.student_streaks;
create policy "Students can read own streak"
on public.student_streaks for select
to authenticated
using (auth.uid() = user_id);

drop policy if exists "Students can insert own streak" on public.student_streaks;
create policy "Students can insert own streak"
on public.student_streaks for insert
to authenticated
with check (auth.uid() = user_id);

drop policy if exists "Students can update own streak" on public.student_streaks;
create policy "Students can update own streak"
on public.student_streaks for update
to authenticated
using (auth.uid() = user_id)
with check (auth.uid() = user_id);

grant select, insert, update on public.student_streaks to authenticated;
