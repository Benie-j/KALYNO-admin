-- KALYNO: base persistante des exercices générés par IA.
-- Additif : ne modifie ni les cartes FSRS ni les tentatives Room existantes.
begin;

create table if not exists public.generation_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  idempotency_key text not null,
  source_fingerprint text not null,
  status text not null default 'pending'
    check (status in ('pending','running','succeeded','skipped','failed')),
  provider text check (provider in ('gemini','groq')),
  model text,
  generated_count integer not null default 0 check (generated_count >= 0),
  error_code text,
  metadata jsonb not null default '{}'::jsonb
    check (jsonb_typeof(metadata) = 'object'),
  started_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (user_id, idempotency_key),
  unique (id, user_id)
);

create index if not exists generation_runs_user_created_idx
  on public.generation_runs(user_id, created_at desc);

create table if not exists public.generated_exercises (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  generation_run_id uuid,
  subject_id uuid references public.subjects(id) on delete set null,
  chapter_id uuid references public.chapters(id) on delete set null,
  title text not null default '',
  statement text not null check (char_length(btrim(statement)) > 0),
  kind text not null check (kind in ('qcm','multiple_choice','free_text','table')),
  payload jsonb not null default '{}'::jsonb
    check (jsonb_typeof(payload) = 'object'),
  source_refs jsonb not null default '[]'::jsonb
    check (jsonb_typeof(source_refs) = 'array'),
  difficulty text not null default 'medium'
    check (difficulty in ('easy','medium','hard')),
  status text not null default 'new'
    check (status in ('new','in_progress','completed','archived')),
  dedupe_hash text not null check (dedupe_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz,
  constraint generated_exercises_id_user_unique unique (id,user_id),
  constraint generated_exercises_generation_run_fk
    foreign key (generation_run_id,user_id)
    references public.generation_runs(id,user_id) on delete set null
);

create unique index if not exists generated_exercises_user_dedupe_idx
  on public.generated_exercises(user_id,dedupe_hash);

create index if not exists generated_exercises_user_created_idx
  on public.generated_exercises(user_id,created_at desc);

create index if not exists generated_exercises_user_status_idx
  on public.generated_exercises(user_id,status,created_at desc);

create index if not exists generated_exercises_subject_chapter_idx
  on public.generated_exercises(user_id,subject_id,chapter_id);

create table if not exists public.exercise_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  exercise_id uuid not null,
  client_attempt_id uuid not null,
  submitted_answer jsonb not null,
  duration_ms bigint check (duration_ms is null or duration_ms >= 0),
  verdict text check (verdict in ('CORRECT','PARTIAL','INCORRECT')),
  score numeric(5,2) check (score is null or (score >= 0 and score <= 100)),
  feedback text,
  correction jsonb,
  created_at timestamptz not null default now(),
  graded_at timestamptz,
  constraint exercise_attempts_exercise_owner_fk
    foreign key (exercise_id,user_id)
    references public.generated_exercises(id,user_id) on delete cascade,
  constraint exercise_attempts_client_id_unique unique (user_id,client_attempt_id)
);

create index if not exists exercise_attempts_user_created_idx
  on public.exercise_attempts(user_id,created_at desc);

create index if not exists exercise_attempts_exercise_created_idx
  on public.exercise_attempts(user_id,exercise_id,created_at desc);

-- Les corrigés ne sont pas dans la table lisible par l'application avant la réponse.
-- Ils sont réservés aux fonctions backend utilisant service_role.
create schema if not exists private;
revoke all on schema private from public, anon, authenticated;
grant usage on schema private to service_role;

create table if not exists private.generated_exercise_solutions (
  exercise_id uuid not null,
  user_id uuid not null,
  answer_key jsonb not null,
  explanation text,
  grading_rubric jsonb not null default '{}'::jsonb
    check (jsonb_typeof(grading_rubric) = 'object'),
  created_at timestamptz not null default now(),
  primary key (exercise_id),
  constraint generated_exercise_solutions_owner_fk
    foreign key (exercise_id,user_id)
    references public.generated_exercises(id,user_id) on delete cascade
);

alter table public.generation_runs enable row level security;
alter table public.generated_exercises enable row level security;
alter table public.exercise_attempts enable row level security;
alter table private.generated_exercise_solutions enable row level security;

-- Runs et corrigés : aucun accès direct depuis le client.
revoke all on public.generation_runs from public, anon, authenticated;
revoke all on private.generated_exercise_solutions from public, anon, authenticated;
grant all on public.generation_runs to service_role;
grant all on private.generated_exercise_solutions to service_role;

-- Exercices : lecture personnelle et mise à jour limitée au statut/archivage.
revoke all on public.generated_exercises from public, anon, authenticated;
grant select on public.generated_exercises to authenticated;
grant update (status, archived_at, updated_at) on public.generated_exercises to authenticated;

drop policy if exists generated_exercises_select_own on public.generated_exercises;
create policy generated_exercises_select_own
  on public.generated_exercises for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists generated_exercises_update_own on public.generated_exercises;
create policy generated_exercises_update_own
  on public.generated_exercises for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

grant all on public.generated_exercises to service_role;

-- Tentatives : insertion personnelle et historique en lecture seule.
-- Les colonnes de notation/correction ne sont pas modifiables par le client.
revoke all on public.exercise_attempts from public, anon, authenticated;
grant select on public.exercise_attempts to authenticated;
grant insert (user_id, exercise_id, client_attempt_id, submitted_answer, duration_ms)
  on public.exercise_attempts to authenticated;

drop policy if exists exercise_attempts_select_own on public.exercise_attempts;
create policy exercise_attempts_select_own
  on public.exercise_attempts for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists exercise_attempts_insert_own on public.exercise_attempts;
create policy exercise_attempts_insert_own
  on public.exercise_attempts for insert to authenticated
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.generated_exercises e
      where e.id = exercise_id and e.user_id = (select auth.uid())
    )
  );

grant all on public.exercise_attempts to service_role;

commit;
