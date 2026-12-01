create table if not exists public.document_vector_figures (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.source_documents(id) on delete cascade,
  page_number integer not null check (page_number > 0),
  label text null check (label is null or char_length(label) <= 200),
  spec jsonb not null check (
    jsonb_typeof(spec) = 'object'
    and (spec->>'v') = '1'
    and jsonb_typeof(spec->'shapes') = 'array'
  ),
  shapes_count integer not null check (shapes_count > 0),
  spec_hash text not null check (spec_hash ~ '^[0-9a-f]{64}$'),
  created_by uuid null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint document_vector_figures_unique unique (document_id, page_number, spec_hash)
);
create index if not exists document_vector_figures_document_page_idx
  on public.document_vector_figures(document_id, page_number);
alter table public.document_vector_figures enable row level security;
drop policy if exists document_vector_figures_admin_all on public.document_vector_figures;
create policy document_vector_figures_admin_all on public.document_vector_figures
  for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
revoke all on table public.document_vector_figures from public, anon;
grant select, insert, update, delete on table public.document_vector_figures to authenticated;
grant all on table public.document_vector_figures to service_role;
