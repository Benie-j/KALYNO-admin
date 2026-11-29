create table if not exists public.generation_run_events (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.generation_runs(id) on delete cascade,
  function_name text not null default 'kalyno-generate',
  operation text not null default 'generate',
  event_type text not null,
  provider text,
  model text,
  attempt integer,
  error_code text,
  error_message text,
  http_status integer,
  duration_ms integer,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint generation_run_events_attempt_positive check (attempt is null or attempt > 0),
  constraint generation_run_events_duration_nonnegative check (duration_ms is null or duration_ms >= 0),
  constraint generation_run_events_http_status_valid check (http_status is null or http_status between 100 and 599),
  constraint generation_run_events_details_object check (jsonb_typeof(details) = 'object')
);

create index if not exists generation_run_events_created_at_idx
  on public.generation_run_events (created_at desc);
create index if not exists generation_run_events_run_id_created_at_idx
  on public.generation_run_events (run_id, created_at asc);
create index if not exists generation_run_events_event_type_idx
  on public.generation_run_events (event_type, created_at desc);

alter table public.generation_run_events enable row level security;

drop policy if exists "Admins can read generation run events" on public.generation_run_events;
create policy "Admins can read generation run events"
  on public.generation_run_events
  for select to authenticated
  using (public.is_admin());

revoke all on public.generation_run_events from anon, authenticated;
grant select on public.generation_run_events to authenticated;
grant insert on public.generation_run_events to service_role;
