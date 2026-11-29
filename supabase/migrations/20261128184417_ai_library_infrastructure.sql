create or replace function public.library_touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create table public.document_library_settings (
  id boolean primary key default true check (id),
  max_file_size_bytes bigint not null default 26214400
    check (max_file_size_bytes between 1048576 and 52428800),
  max_job_attempts smallint not null default 4 check (max_job_attempts between 1 and 10),
  stale_job_minutes smallint not null default 10 check (stale_job_minutes between 2 and 120),
  updated_at timestamptz not null default now()
);
insert into public.document_library_settings (id) values (true) on conflict do nothing;
create trigger trg_library_settings_touch before update on public.document_library_settings
  for each row execute function public.library_touch_updated_at();

create table public.source_documents (
  id uuid primary key default gen_random_uuid(),
  filename text not null check (length(btrim(filename)) between 1 and 255),
  storage_path text not null unique,
  mime_type text not null,
  file_size bigint not null check (file_size > 0),
  checksum text not null check (checksum ~ '^[0-9a-f]{64}$'),
  status text not null default 'uploaded'
    check (status in ('uploaded','queued','extracting','analyzing','validating','published','failed')),
  progress smallint not null default 0 check (progress between 0 and 100),
  page_count integer check (page_count is null or page_count >= 0),
  analysis jsonb not null default '{}'::jsonb,
  quality_report jsonb not null default '{}'::jsonb,
  processing_error text,
  extracted_at timestamptz,
  published_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index source_documents_checksum_key on public.source_documents (checksum);
create index source_documents_status_idx on public.source_documents (status, created_at desc);
create index source_documents_created_by_idx on public.source_documents (created_by);
create trigger trg_source_documents_touch before update on public.source_documents
  for each row execute function public.library_touch_updated_at();

create table public.document_pages (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.source_documents(id) on delete cascade,
  page_number integer not null check (page_number >= 1),
  content text not null default '',
  formulas jsonb not null default '[]'::jsonb,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (document_id, page_number)
);

create table public.document_chunks (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.source_documents(id) on delete cascade,
  page_id uuid references public.document_pages(id) on delete cascade,
  page_number integer not null check (page_number >= 1),
  position integer not null check (position >= 0),
  content text not null check (length(btrim(content)) > 0),
  metadata jsonb not null default '{}'::jsonb,
  content_tsv tsvector generated always as (to_tsvector('french', content)) stored,
  created_at timestamptz not null default now(),
  unique (document_id, position)
);
create index document_chunks_tsv_idx on public.document_chunks using gin (content_tsv);
create index document_chunks_page_idx on public.document_chunks (page_id);

create table public.document_processing_jobs (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.source_documents(id) on delete cascade,
  stage text not null check (stage in ('extract','analyze','validate','publish')),
  state text not null default 'queued' check (state in ('queued','running','succeeded','failed','dead')),
  attempts smallint not null default 0 check (attempts >= 0),
  max_attempts smallint not null default 4 check (max_attempts between 1 and 10),
  next_attempt_at timestamptz not null default now(),
  locked_at timestamptz,
  locked_by text,
  cursor jsonb not null default '{}'::jsonb,
  last_error text,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index document_jobs_one_active_idx
  on public.document_processing_jobs (document_id, stage)
  where state in ('queued','running');
create index document_jobs_due_idx
  on public.document_processing_jobs (next_attempt_at) where state = 'queued';
create index document_jobs_document_idx on public.document_processing_jobs (document_id);
create trigger trg_document_jobs_touch before update on public.document_processing_jobs
  for each row execute function public.library_touch_updated_at();

create table public.document_processing_events (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.source_documents(id) on delete cascade,
  job_id uuid references public.document_processing_jobs(id) on delete set null,
  stage text,
  event_type text not null,
  message text,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index document_events_document_idx on public.document_processing_events (document_id, created_at desc);
create index document_events_job_idx on public.document_processing_events (job_id);

create table public.document_content_links (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.source_documents(id) on delete restrict,
  chunk_id uuid references public.document_chunks(id) on delete set null,
  page_number integer check (page_number is null or page_number >= 1),
  target_table text not null check (target_table in ('subjects','chapters','capsules','lesson_sessions')),
  target_id uuid not null,
  created_at timestamptz not null default now(),
  unique (document_id, target_table, target_id)
);
create index document_links_target_idx on public.document_content_links (target_table, target_id);
create index document_links_chunk_idx on public.document_content_links (chunk_id);

alter table public.document_library_settings enable row level security;
alter table public.source_documents enable row level security;
alter table public.document_pages enable row level security;
alter table public.document_chunks enable row level security;
alter table public.document_processing_jobs enable row level security;
alter table public.document_processing_events enable row level security;
alter table public.document_content_links enable row level security;

create policy library_settings_admin_all on public.document_library_settings
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy source_documents_admin_all on public.source_documents
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy document_pages_admin_all on public.document_pages
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy document_chunks_admin_all on public.document_chunks
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy document_jobs_admin_select on public.document_processing_jobs
  for select to authenticated using ((select public.is_admin()));
create policy document_events_admin_select on public.document_processing_events
  for select to authenticated using ((select public.is_admin()));
create policy document_links_admin_all on public.document_content_links
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

revoke all on public.document_library_settings, public.source_documents, public.document_pages,
  public.document_chunks, public.document_processing_jobs, public.document_processing_events,
  public.document_content_links from anon, public;
grant select, insert, update, delete on public.document_library_settings, public.source_documents,
  public.document_pages, public.document_chunks, public.document_content_links to authenticated;
grant select on public.document_processing_jobs, public.document_processing_events to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'kalyno-documents', 'kalyno-documents', false, 52428800,
  array[
    'application/pdf',
    'image/jpeg','image/png','image/webp',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'text/plain','text/csv','application/rtf','text/rtf'
  ]
)
on conflict (id) do nothing;

create policy kalyno_documents_admin_select on storage.objects
  for select to authenticated using (bucket_id = 'kalyno-documents' and (select public.is_admin()));
create policy kalyno_documents_admin_insert on storage.objects
  for insert to authenticated with check (bucket_id = 'kalyno-documents' and (select public.is_admin()));
create policy kalyno_documents_admin_update on storage.objects
  for update to authenticated using (bucket_id = 'kalyno-documents' and (select public.is_admin()))
  with check (bucket_id = 'kalyno-documents' and (select public.is_admin()));
create policy kalyno_documents_admin_delete on storage.objects
  for delete to authenticated using (bucket_id = 'kalyno-documents' and (select public.is_admin()));

create or replace function public.claim_document_job(p_worker text)
returns setof public.document_processing_jobs
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_stale interval;
  v_job public.document_processing_jobs;
begin
  select make_interval(mins => stale_job_minutes) into v_stale from public.document_library_settings where id;

  update public.document_processing_jobs
     set state = case when attempts >= max_attempts then 'dead' else 'queued' end,
         last_error = coalesce(last_error, 'Traitement interrompu (délai dépassé).'),
         locked_at = null, locked_by = null,
         next_attempt_at = now(),
         finished_at = case when attempts >= max_attempts then now() else null end
   where state = 'running' and locked_at < now() - v_stale;

  select * into v_job
    from public.document_processing_jobs
   where state = 'queued' and next_attempt_at <= now()
   order by next_attempt_at, created_at
   limit 1
   for update skip locked;

  if not found then
    return;
  end if;

  update public.document_processing_jobs
     set state = 'running', attempts = attempts + 1, locked_at = now(), locked_by = p_worker,
         started_at = coalesce(started_at, now())
   where id = v_job.id
   returning * into v_job;

  return next v_job;
end;
$$;
revoke all on function public.claim_document_job(text) from public, anon, authenticated;
grant execute on function public.claim_document_job(text) to service_role;

create or replace function public.search_document_chunks(p_query text, p_limit integer default 8)
returns table (
  chunk_id uuid, document_id uuid, filename text, page_number integer,
  chunk_position integer, snippet text, rank real
)
language sql
stable
security invoker
set search_path = ''
as $$
  select c.id, c.document_id, d.filename, c.page_number, c."position",
         ts_headline('french', c.content, q.tsq, 'MaxWords=40, MinWords=15'),
         ts_rank(c.content_tsv, q.tsq)
    from public.document_chunks c
    join public.source_documents d on d.id = c.document_id
    cross join lateral (select websearch_to_tsquery('french', p_query) as tsq) q
   where d.status = 'published' and c.content_tsv @@ q.tsq
   order by 7 desc
   limit least(greatest(coalesce(p_limit, 8), 1), 25);
$$;
revoke all on function public.search_document_chunks(text, integer) from public, anon;
grant execute on function public.search_document_chunks(text, integer) to authenticated, service_role;

create or replace function public.document_dependents(p_document_id uuid)
returns table (target_table text, target_count bigint)
language sql
stable
security invoker
set search_path = ''
as $$
  select l.target_table, count(*) from public.document_content_links l
   where l.document_id = p_document_id group by l.target_table;
$$;
revoke all on function public.document_dependents(uuid) from public, anon;
grant execute on function public.document_dependents(uuid) to authenticated, service_role;
