create table if not exists public.exam_content_drafts (
  id uuid primary key default gen_random_uuid(),
  exam_track text not null check (exam_track in ('cafop','police','fonction_publique','ena','injs')),
  content_type text not null check (content_type in ('course','exercise','dictation','mock_exam')),
  title text not null check (char_length(btrim(title)) between 3 and 180),
  objective text not null default '',
  difficulty text not null default 'intermediate' check (difficulty in ('foundation','intermediate','advanced')),
  estimated_minutes integer not null default 20 check (estimated_minutes between 1 and 600),
  content jsonb not null default '{}'::jsonb check (jsonb_typeof(content) = 'object'),
  source_note text,
  status text not null default 'draft' check (status in ('draft','review','approved','archived')),
  origin text not null default 'chatgpt' check (origin in ('chatgpt','admin')),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists exam_content_drafts_track_status_idx
  on public.exam_content_drafts (exam_track, status, updated_at desc);
create index if not exists exam_content_drafts_type_idx
  on public.exam_content_drafts (content_type, updated_at desc);

alter table public.exam_content_drafts enable row level security;
revoke all on table public.exam_content_drafts from anon, authenticated;
grant select, insert, update, delete on table public.exam_content_drafts to authenticated;

drop policy if exists exam_content_drafts_admin_select on public.exam_content_drafts;
create policy exam_content_drafts_admin_select
  on public.exam_content_drafts for select to authenticated
  using (is_admin());

drop policy if exists exam_content_drafts_admin_insert on public.exam_content_drafts;
create policy exam_content_drafts_admin_insert
  on public.exam_content_drafts for insert to authenticated
  with check (is_admin());

drop policy if exists exam_content_drafts_admin_update on public.exam_content_drafts;
create policy exam_content_drafts_admin_update
  on public.exam_content_drafts for update to authenticated
  using (is_admin())
  with check (is_admin());

drop policy if exists exam_content_drafts_admin_delete on public.exam_content_drafts;
create policy exam_content_drafts_admin_delete
  on public.exam_content_drafts for delete to authenticated
  using (is_admin());

comment on table public.exam_content_drafts is
  'Brouillons pédagogiques de français destinés à la préparation des concours ivoiriens. Non visibles dans l’application élève tant qu’ils ne sont pas intégrés au parcours KALYNO.';
